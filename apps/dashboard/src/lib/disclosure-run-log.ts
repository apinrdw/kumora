// What the Disclosures page's run log shows: the disclosure runs and the
// register-report parse runs by WIB day, which of
// them a closed day still shows, which an open day folds away, and how each
// reads (spec apinrdw/kumora#854, "Run log").
import { type WibDate, wibDateAt } from "@workspace/relay"
import { DateTime, Effect, Schema } from "effect"

import { dayLogKey } from "@/lib/day-log"
import { figure, runsText } from "@/lib/disclosure-run-text"
import { count } from "@/lib/format"
import {
  type DisclosureRunSummary,
  isBudgetSpent,
  MAX_NOT_STORED_SHOWN,
} from "@/server/disclosures/run-result"
import type { RegisterReportSummary } from "@/server/register-reports/run-result"

export const RunLogFilter = Schema.Literals(["all", "not-complete"])
export type RunLogFilter = typeof RunLogFilter.Type

/** What every run of the disclosure archive is called. */
export const DISCLOSURE_RUN_NAME = "Disclosure run"

/** The job that parses the register reports, and what its runs are called. */
export const REGISTER_REPORT_JOB = "Register reports"
export const REGISTER_REPORT_RUN_NAME = "Register-report parse run"

export type RunLogRun =
  | (DisclosureRunSummary & { readonly kind: "archive" })
  | (RegisterReportSummary & { readonly kind: "parse-register-report" })

/** Both kinds' runs as one list, newest first. */
export const mergedRuns = Effect.fnUntraced(function* (
  disclosures: ReadonlyArray<DisclosureRunSummary>,
  registerReports: ReadonlyArray<RegisterReportSummary>
) {
  return [
    ...disclosures.map((run): RunLogRun => ({ ...run, kind: "archive" })),
    ...registerReports.map((run): RunLogRun => ({
      ...run,
      kind: "parse-register-report",
    })),
  ].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
})

/** `runs` that started on `day` in WIB or since, and those before. */
export const sinceDay = Effect.fnUntraced(function* (
  runs: ReadonlyArray<RegisterReportSummary>,
  day: WibDate
) {
  const started = yield* Effect.forEach(runs, (run) =>
    Effect.map(wibDateAt(DateTime.makeUnsafe(run.startedAt)), (date) => ({
      run,
      since: date >= day,
    }))
  )
  return {
    since: started.flatMap(({ run, since }) => (since ? [run] : [])),
    before: started.flatMap(({ run, since }) => (since ? [] : [run])),
  }
})

export interface LoggedDisclosureRun {
  readonly run: RunLogRun
  // Names it among the log's runs: an id alone repeats across kinds.
  readonly key: string
  // A partial run that only spent its budget: what it left waiting is a
  // later run's to take up, and nothing went wrong.
  readonly budgetSpent: boolean
  // A run that isn't complete, except one that only spent its budget.
  readonly problem: boolean
  // `4 versions, 10 attachments`, from what the run recorded.
  readonly result: string
}

export interface RunLogDay {
  readonly date: WibDate
  // `96 runs, 2 failed` and `4 versions, 10 attachments`.
  readonly runsText: string
  readonly countsText: string
  // Newest first: every run, those that stored something or had a problem,
  // and those with a problem. A held run is among the last two, whatever it
  // has become.
  readonly runs: ReadonlyArray<LoggedDisclosureRun>
  readonly shown: ReadonlyArray<LoggedDisclosureRun>
  readonly problems: ReadonlyArray<LoggedDisclosureRun>
}

const didSomething = (run: RunLogRun) =>
  Effect.succeed(
    run.kind === "archive"
      ? run.versionsAdded > 0 || run.attachmentsStored > 0
      : run.reportsParsed > 0
  )

// The versions and attachments stored, those above 0.
const storedPhrases = Effect.fnUntraced(function* ({
  versionsAdded,
  attachmentsStored,
}: Pick<DisclosureRunSummary, "versionsAdded" | "attachmentsStored">) {
  return [
    ...(versionsAdded === 0
      ? []
      : [yield* figure(versionsAdded, "version", "versions")]),
    ...(attachmentsStored === 0
      ? []
      : [yield* figure(attachmentsStored, "attachment", "attachments")]),
  ]
})

// What a run couldn't do, from its counts. Its record names no more than
// MAX_NOT_STORED_SHOWN attachments.
const missedPhrases = Effect.fnUntraced(function* ({
  notStoredCount,
  unlistedCount,
  entriesSkipped,
}: DisclosureRunSummary) {
  return [
    ...(notStoredCount === 0
      ? []
      : [
          `${notStoredCount}${notStoredCount < MAX_NOT_STORED_SHOWN ? "" : " or more"} not stored`,
        ]),
    ...(unlistedCount === 0
      ? []
      : [`${yield* count(unlistedCount, "day", "days")} not listed`]),
    ...(entriesSkipped === 0
      ? []
      : [`${yield* figure(entriesSkipped, "entry", "entries")} skipped`]),
  ]
})

const reportPhrases = Effect.fnUntraced(function* ({
  reportsParsed,
  reportsFailed,
}: RegisterReportSummary) {
  return [
    ...(reportsParsed === 0
      ? []
      : [
          `${yield* figure(reportsParsed, "register report", "register reports")} parsed`,
        ]),
    ...(reportsFailed === 0
      ? []
      : [
          `${yield* figure(reportsFailed, "register report", "register reports")} not parsed`,
        ]),
  ]
})

const phrasesOf = Effect.fnUntraced(function* (run: RunLogRun) {
  return run.kind === "archive"
    ? [...(yield* storedPhrases(run)), ...(yield* missedPhrases(run))]
    : yield* reportPhrases(run)
})

// A run still running, or that ended without recording how, has recorded no
// counts.
const resultText = Effect.fnUntraced(function* (run: RunLogRun) {
  if (run.outcome === "running") return "In progress"
  if (run.finishedAt === null) return "Ended without recording its result"
  const phrases = yield* phrasesOf(run)
  if (phrases.length > 0) return phrases.join(", ")
  if (run.outcome !== "failed") return "Nothing new"
  return run.kind === "archive" ? "Nothing stored" : "Nothing parsed"
})

const logRun = Effect.fnUntraced(function* (run: RunLogRun) {
  const budgetSpent = run.kind === "archive" && (yield* isBudgetSpent(run))
  return {
    run,
    key: yield* dayLogKey(run),
    budgetSpent,
    problem: run.outcome !== "complete" && !budgetSpent,
    result: yield* resultText(run),
  } satisfies LoggedDisclosureRun
})

const dayOf = Effect.fnUntraced(function* (
  date: WibDate,
  runs: ReadonlyArray<LoggedDisclosureRun>,
  held: ReadonlySet<string>
) {
  const problems = runs.filter(({ key, problem }) => problem || held.has(key))
  const disclosures = runs.flatMap(({ run }) =>
    run.kind === "archive" ? [run] : []
  )
  const parsed = runs.reduce(
    (sum, { run }) => sum + (run.kind === "archive" ? 0 : run.reportsParsed),
    0
  )
  const did = [
    ...(yield* storedPhrases({
      versionsAdded: disclosures.reduce(
        (sum, run) => sum + run.versionsAdded,
        0
      ),
      attachmentsStored: disclosures.reduce(
        (sum, run) => sum + run.attachmentsStored,
        0
      ),
    })),
    ...(parsed === 0
      ? []
      : [
          `${yield* figure(parsed, "register report", "register reports")} parsed`,
        ]),
  ]
  return {
    date,
    runsText: yield* runsText(runs.map(({ run }) => run)),
    countsText: did.length === 0 ? "Nothing new" : did.join(", "),
    runs,
    shown: yield* Effect.filter(runs, (each) =>
      problems.includes(each) ? Effect.succeed(true) : didSomething(each.run)
    ),
    problems,
  } satisfies RunLogDay
})

/**
 * The WIB days, newest first, that `runs`, newest first, started on. Under
 * Not complete, those with a problem. A run whose key is `held` keeps its row.
 */
export const runLogDays = Effect.fnUntraced(function* (
  runs: ReadonlyArray<RunLogRun>,
  filter: RunLogFilter,
  held: ReadonlySet<string>
) {
  const byDay = new Map<WibDate, Array<LoggedDisclosureRun>>()
  for (const run of runs) {
    const date = yield* wibDateAt(DateTime.makeUnsafe(run.startedAt))
    const ofDay = byDay.get(date)
    const logged = yield* logRun(run)
    if (ofDay === undefined) byDay.set(date, [logged])
    else ofDay.push(logged)
  }
  const days = yield* Effect.forEach([...byDay], ([date, ofDay]) =>
    dayOf(date, ofDay, held)
  )
  return filter === "all"
    ? days
    : days.filter(({ problems }) => problems.length > 0)
})

/**
 * The rows of `day` that show without unfolding its quiet runs, `open` or
 * closed. Under Not complete a day has no more than its problems.
 */
export const unfoldedRows = (
  { shown, problems }: RunLogDay,
  filter: RunLogFilter,
  open: boolean
) => Effect.succeed(filter === "all" && open ? shown : problems)

/** `run` as its end is announced. */
export const announcedRun = Effect.fnUntraced(function* (run: RunLogRun) {
  const { budgetSpent, result } = yield* logRun(run)
  return {
    kind: run.kind,
    id: run.id,
    name:
      run.kind === "archive" ? DISCLOSURE_RUN_NAME : REGISTER_REPORT_RUN_NAME,
    outcome: run.outcome,
    result: budgetSpent
      ? `Budget spent, ${result.charAt(0).toLowerCase()}${result.slice(1)}`
      : result,
  }
})
