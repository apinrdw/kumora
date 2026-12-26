// What the Disclosures page's run log shows: the disclosure runs, the
// register-report and ownership-change parse runs and the attachment
// migration runs by WIB day,
// which of
// them a closed day still shows, which an open day folds away, and how each
// reads (spec apinrdw/kumora#854, "Run log").
import { type WibDate, wibDateAt } from "@workspace/relay"
import { DateTime, Effect, Schema } from "effect"

import { dayLogKey } from "@/lib/day-log"
import { figure, runsText } from "@/lib/disclosure-run-text"
import { count, plain } from "@/lib/format"
import {
  type DisclosureRunSummary,
  isBudgetSpent,
  MAX_NOT_STORED_SHOWN,
} from "@/server/disclosures/run-result"
import type { AttachmentMigrationSummary } from "@/server/attachment-migration/run-result"
import type { OwnershipChangeSummary } from "@/server/ownership-changes/run-result"
import type { RegisterReportSummary } from "@/server/register-reports/run-result"

export const RunLogFilter = Schema.Literals(["all", "not-complete"])
export type RunLogFilter = typeof RunLogFilter.Type

/** What every disclosure run is called. */
export const DISCLOSURE_RUN_NAME = "Disclosure run"

/** The job that parses the register reports, and what its runs are called. */
export const REGISTER_REPORT_JOB = "Register reports"
export const REGISTER_REPORT_RUN_NAME = "Register-report parse run"

/** Why Parse now is refused, and disabled, while parsing register reports is
 * off (server/admin/register-reports.ts). */
export const REGISTER_REPORTS_OFF = "Parsing register reports is off."

/** The job that reads the ownership changes by rules and Workers AI, and what its runs
 * are called. */
export const OWNERSHIP_CHANGE_JOB = "Ownership changes"
export const OWNERSHIP_CHANGE_RUN_NAME = "Ownership-change parse run"

/** Why Parse now is refused, and disabled, while parsing ownership changes
 * is off (server/admin/ownership-changes.ts). */
export const OWNERSHIP_CHANGES_OFF = "Parsing ownership changes is off."

/** Each parsed category's note while parsing it is off: why its scheduled
 * run is skipped and its Parse now refused. */
export const PARSING_OFF = {
  "register-report": REGISTER_REPORTS_OFF,
  "ownership-change": OWNERSHIP_CHANGES_OFF,
} as const

/** Ticks of 1e-10 USD to the dollar: the unit every Workers AI cost is
 * counted in, from the answer (server/ownership-changes/workers-ai.ts) to
 * the daily cap (spend.ts) and what the page shows. */
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
const TICKS_PER_DOLLAR = 1e10

// Workers AI's price, $0.011 for 1,000 neurons, in ticks: what an answer
// costs (server/ownership-changes/workers-ai.ts), and the daily cap's size
// (spend.ts).
export const TICKS_PER_NEURON = (0.011 * TICKS_PER_DOLLAR) / 1000

// "$0.0091" or "$2.99", from ticks: one read costs under a cent.
export const spendDollars = (ticks: number) =>
  Effect.succeed(
    `$${(ticks / TICKS_PER_DOLLAR).toFixed(ticks >= TICKS_PER_DOLLAR ? 2 : 4)}`
  )

// "10,000 neurons ($0.1100)", from ticks: the daily cap as Workers AI's
// free allowance names it, and what it costs past that.
export const spendNeurons = Effect.fnUntraced(function* (ticks: number) {
  return `${yield* plain(Math.round(ticks / TICKS_PER_NEURON))} neurons (${yield* spendDollars(ticks)})`
})

// Ownership changes a run left for the next WIB day at the spend cap.
export const overCapOf = Effect.fnUntraced(function* (changesOverCap: number) {
  return `${yield* count(
    changesOverCap,
    "ownership change waits",
    "ownership changes wait"
  )} for tomorrow: Workers AI spend reached the daily cap.`
})

/** The job that moves attachments onto their files stored once, and what
 * its runs are called. */
export const ATTACHMENT_MIGRATION_JOB = "Attachment migration"
export const ATTACHMENT_MIGRATION_RUN_NAME = "Attachment migration run"

export type RunLogRun =
  | (DisclosureRunSummary & { readonly kind: "archive" })
  | (RegisterReportSummary & { readonly kind: "parse-register-report" })
  | (AttachmentMigrationSummary & { readonly kind: "migrate-attachments" })
  | (OwnershipChangeSummary & { readonly kind: "parse-ownership-change" })

/** Every kind's runs as one list, newest first. */
export const mergedRuns = Effect.fnUntraced(function* (
  disclosures: ReadonlyArray<DisclosureRunSummary>,
  registerReports: ReadonlyArray<RegisterReportSummary>,
  migrations: ReadonlyArray<AttachmentMigrationSummary>,
  ownershipChanges: ReadonlyArray<OwnershipChangeSummary> = []
) {
  return [
    ...disclosures.map((run): RunLogRun => ({ ...run, kind: "archive" })),
    ...registerReports.map((run): RunLogRun => ({
      ...run,
      kind: "parse-register-report",
    })),
    ...migrations.map((run): RunLogRun => ({
      ...run,
      kind: "migrate-attachments",
    })),
    ...ownershipChanges.map((run): RunLogRun => ({
      ...run,
      kind: "parse-ownership-change",
    })),
  ].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
})

/** `runs` that started on `day` in WIB or since, and those before. */
export const sinceDay = Effect.fnUntraced(function* <
  Summary extends { readonly startedAt: string },
>(runs: ReadonlyArray<Summary>, day: WibDate) {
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

export interface LoggedRun {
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
  readonly runs: ReadonlyArray<LoggedRun>
  readonly shown: ReadonlyArray<LoggedRun>
  readonly problems: ReadonlyArray<LoggedRun>
}

const didSomething = Effect.fnUntraced(function* (run: RunLogRun) {
  switch (run.kind) {
    case "archive":
      return (
        run.versionsAdded > 0 ||
        run.revisionsAdded > 0 ||
        run.attachmentsStored > 0
      )
    case "parse-register-report":
      return run.reportsParsed > 0
    case "parse-ownership-change":
      return run.changesParsed > 0
    case "migrate-attachments":
      return run.attachmentsMoved > 0
  }
})

// The versions, revisions and attachments stored, those above 0.
const storedPhrases = Effect.fnUntraced(function* ({
  versionsAdded,
  revisionsAdded,
  attachmentsStored,
}: Pick<
  DisclosureRunSummary,
  "versionsAdded" | "revisionsAdded" | "attachmentsStored"
>) {
  return [
    ...(versionsAdded === 0
      ? []
      : [yield* figure(versionsAdded, "version", "versions")]),
    ...(revisionsAdded === 0
      ? []
      : [yield* figure(revisionsAdded, "revision", "revisions")]),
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

const changePhrases = Effect.fnUntraced(function* ({
  changesParsed,
  changesFailed,
  changesWaiting,
  changesOverCap,
}: OwnershipChangeSummary) {
  const ownershipChanges = (n: number) =>
    figure(n, "ownership change", "ownership changes")
  return [
    ...(changesParsed === 0
      ? []
      : [`${yield* ownershipChanges(changesParsed)} parsed`]),
    ...(changesFailed === 0
      ? []
      : [`${yield* ownershipChanges(changesFailed)} not parsed`]),
    ...(changesWaiting === 0
      ? []
      : [`${yield* ownershipChanges(changesWaiting)} left waiting`]),
    ...(changesOverCap === 0
      ? []
      : [
          `${yield* ownershipChanges(changesOverCap)} left for tomorrow at the Workers AI cap`,
        ]),
  ]
})

const movedPhrases = Effect.fnUntraced(function* ({
  attachmentsMoved,
  attachmentsFailed,
}: AttachmentMigrationSummary) {
  return [
    ...(attachmentsMoved === 0
      ? []
      : [
          `${yield* figure(attachmentsMoved, "attachment", "attachments")} moved`,
        ]),
    ...(attachmentsFailed === 0
      ? []
      : [
          `${yield* figure(attachmentsFailed, "attachment", "attachments")} not moved`,
        ]),
  ]
})

const phrasesOf = Effect.fnUntraced(function* (run: RunLogRun) {
  switch (run.kind) {
    case "archive":
      return [...(yield* storedPhrases(run)), ...(yield* missedPhrases(run))]
    case "parse-register-report":
      return yield* reportPhrases(run)
    case "parse-ownership-change":
      return yield* changePhrases(run)
    case "migrate-attachments":
      return yield* movedPhrases(run)
  }
})

const NOTHING_DONE: Record<RunLogRun["kind"], string> = {
  archive: "Nothing stored",
  "parse-register-report": "Nothing parsed",
  "parse-ownership-change": "Nothing parsed",
  "migrate-attachments": "Nothing moved",
}

// A partial run that only spent its budget: a migration run that left more
// with nothing failed.
const spentBudget = Effect.fnUntraced(function* (run: RunLogRun) {
  if (run.kind === "archive") return yield* isBudgetSpent(run)
  return (
    run.kind === "migrate-attachments" &&
    run.outcome === "partial" &&
    run.more &&
    run.attachmentsFailed === 0 &&
    run.error === null
  )
})

// A run still running, or that ended without recording how, has recorded no
// counts.
const resultText = Effect.fnUntraced(function* (run: RunLogRun) {
  if (run.outcome === "running") return "In progress"
  if (run.finishedAt === null) return "Ended without recording its result"
  const phrases = yield* phrasesOf(run)
  if (phrases.length > 0) return phrases.join(", ")
  if (run.outcome !== "failed") return "Nothing new"
  return NOTHING_DONE[run.kind]
})

const logRun = Effect.fnUntraced(function* (run: RunLogRun) {
  const budgetSpent = yield* spentBudget(run)
  return {
    run,
    key: yield* dayLogKey(run),
    budgetSpent,
    problem: run.outcome !== "complete" && !budgetSpent,
    result: yield* resultText(run),
  } satisfies LoggedRun
})

const dayOf = Effect.fnUntraced(function* (
  date: WibDate,
  runs: ReadonlyArray<LoggedRun>,
  held: ReadonlySet<string>
) {
  const problems = runs.filter(({ key, problem }) => problem || held.has(key))
  const disclosures = runs.flatMap(({ run }) =>
    run.kind === "archive" ? [run] : []
  )
  const parsed = runs.reduce(
    (sum, { run }) =>
      sum + (run.kind === "parse-register-report" ? run.reportsParsed : 0),
    0
  )
  const changes = runs.reduce(
    (sum, { run }) =>
      sum + (run.kind === "parse-ownership-change" ? run.changesParsed : 0),
    0
  )
  const moved = runs.reduce(
    (sum, { run }) =>
      sum + (run.kind === "migrate-attachments" ? run.attachmentsMoved : 0),
    0
  )
  const did = [
    ...(yield* storedPhrases({
      versionsAdded: disclosures.reduce(
        (sum, run) => sum + run.versionsAdded,
        0
      ),
      revisionsAdded: disclosures.reduce(
        (sum, run) => sum + run.revisionsAdded,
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
    ...(changes === 0
      ? []
      : [
          `${yield* figure(changes, "ownership change", "ownership changes")} parsed`,
        ]),
    ...(moved === 0
      ? []
      : [`${yield* figure(moved, "attachment", "attachments")} moved`]),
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
  const byDay = new Map<WibDate, Array<LoggedRun>>()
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

/** What each kind's runs are called. */
export const RUN_NAMES: Record<RunLogRun["kind"], string> = {
  archive: DISCLOSURE_RUN_NAME,
  "parse-register-report": REGISTER_REPORT_RUN_NAME,
  "parse-ownership-change": OWNERSHIP_CHANGE_RUN_NAME,
  "migrate-attachments": ATTACHMENT_MIGRATION_RUN_NAME,
}

/** `run` as its end is announced. */
export const announcedRun = Effect.fnUntraced(function* (run: RunLogRun) {
  const { budgetSpent, result } = yield* logRun(run)
  return {
    kind: run.kind,
    id: run.id,
    name: RUN_NAMES[run.kind],
    outcome: run.outcome,
    result: budgetSpent
      ? `Budget spent, ${result.charAt(0).toLowerCase()}${result.slice(1)}`
      : result,
  }
})
