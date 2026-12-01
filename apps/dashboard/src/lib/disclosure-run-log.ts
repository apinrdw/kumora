// What the Disclosures page's run log shows: the runs by WIB day, which of
// them a closed day still shows, which an open day folds away, and how each
// reads (spec apinrdw/kumora#854, "Run log").
import { type WibDate, wibDateAt } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { count, plain } from "@/lib/format"
import type { RunId } from "@/server/archive/run"
import {
  type DisclosureRunSummary,
  isBudgetSpent,
  MAX_NOT_STORED_SHOWN,
} from "@/server/disclosures/run-result"

export type RunLogFilter = "all" | "not-complete"

/** What every run of the disclosure archive is called. */
export const DISCLOSURE_RUN_NAME = "Disclosure run"

export interface LoggedDisclosureRun {
  readonly run: DisclosureRunSummary
  // A partial run that only spent its budget: what it left waiting is the
  // next run's to take up, and nothing went wrong.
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

const figure = Effect.fnUntraced(function* (
  n: number,
  one: string,
  many: string
) {
  return `${yield* plain(n)} ${n === 1 ? one : many}`
})

const storedSomething = (run: DisclosureRunSummary) =>
  Effect.succeed(run.versionsAdded > 0 || run.attachmentsStored > 0)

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

// A run still running, or that ended without recording how, has recorded no
// counts.
const resultText = Effect.fnUntraced(function* (run: DisclosureRunSummary) {
  if (run.outcome === "running") return "In progress"
  if (run.finishedAt === null) return "Ended without recording its result"
  const phrases = [
    ...(yield* storedPhrases(run)),
    ...(yield* missedPhrases(run)),
  ]
  if (phrases.length > 0) return phrases.join(", ")
  return run.outcome === "failed" ? "Nothing stored" : "Nothing new"
})

const logRun = Effect.fnUntraced(function* (run: DisclosureRunSummary) {
  const budgetSpent = yield* isBudgetSpent(run)
  return {
    run,
    budgetSpent,
    problem: run.outcome !== "complete" && !budgetSpent,
    result: yield* resultText(run),
  } satisfies LoggedDisclosureRun
})

const dayOf = Effect.fnUntraced(function* (
  date: WibDate,
  runs: ReadonlyArray<LoggedDisclosureRun>,
  held: ReadonlySet<RunId>
) {
  const ended = (outcome: DisclosureRunSummary["outcome"]) =>
    runs.filter(({ run }) => run.outcome === outcome).length
  const failed = ended("failed")
  const running = ended("running")
  const problems = runs.filter(
    ({ run, problem }) => problem || held.has(run.id)
  )
  const stored = yield* storedPhrases({
    versionsAdded: runs.reduce((sum, { run }) => sum + run.versionsAdded, 0),
    attachmentsStored: runs.reduce(
      (sum, { run }) => sum + run.attachmentsStored,
      0
    ),
  })
  return {
    date,
    runsText: [
      yield* count(runs.length, "run", "runs"),
      ...(failed === 0 ? [] : [`${failed} failed`]),
      ...(running === 0 ? [] : [`${running} running`]),
    ].join(", "),
    countsText: stored.length === 0 ? "Nothing new" : stored.join(", "),
    runs,
    shown: yield* Effect.filter(runs, (each) =>
      problems.includes(each) ? Effect.succeed(true) : storedSomething(each.run)
    ),
    problems,
  } satisfies RunLogDay
})

/**
 * The WIB days, newest first, that `runs`, newest first, started on. Under
 * Not complete, those with a problem. A run whose id is `held` keeps its row.
 */
export const runLogDays = Effect.fnUntraced(function* (
  runs: ReadonlyArray<DisclosureRunSummary>,
  filter: RunLogFilter,
  held: ReadonlySet<RunId>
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
export const announcedRun = Effect.fnUntraced(function* (
  run: DisclosureRunSummary
) {
  const { budgetSpent, result } = yield* logRun(run)
  return {
    kind: "archive",
    id: run.id,
    name: DISCLOSURE_RUN_NAME,
    outcome: run.outcome,
    result: budgetSpent
      ? `Budget spent, ${result.charAt(0).toLowerCase()}${result.slice(1)}`
      : result,
  } as const
})
