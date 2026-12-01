// What a day log shows (components/admin/archive/day-log.tsx): an archive's
// runs by WIB day, which of a day's runs fold away, and which a filter keeps.
// Spec apinrdw/kumora#824, "Day log".
import { type WibDate, wibDateAt } from "@workspace/relay"
import { type Array as Arr, DateTime, Effect, Schema } from "effect"

import type { RunId, RunKind, RunOutcome } from "@/server/archive/run"

/** A run as a day log shows it: its archive words its name and its result. */
export interface DayLogRun {
  readonly kind: RunKind
  // Unique among its kind's runs only.
  readonly id: RunId
  // As "Archive run".
  readonly name: string
  // An ISO instant.
  readonly startedAt: string
  readonly outcome: RunOutcome
  // As "Stored 1 report".
  readonly result: string
  // Whether it recorded a count above 0.
  readonly didSomething: boolean
}

type RunOfLog = Pick<DayLogRun, "kind" | "id" | "startedAt" | "outcome"> & {
  // An ISO instant, null until the run ends.
  readonly finishedAt: string | null
}

// How a run that recorded no count above 0 reads. A run still running, or
// that ended without recording how, has recorded no counts yet.
const nothing = Effect.fnUntraced(function* (run: RunOfLog) {
  if (run.outcome === "running") return "In progress"
  if (run.finishedAt === null) return "Ended without recording its result"
  if (run.outcome === "complete") return "Nothing new"
  return run.kind.startsWith("parse-") ? "Nothing parsed" : "Nothing stored"
})

/** `run` as a day log shows it, its counts above 0 as phrases in `did`. */
export const dayLogRun = Effect.fnUntraced(function* (
  run: RunOfLog,
  name: string,
  did: ReadonlyArray<string>
) {
  const result = did.length === 0 ? yield* nothing(run) : did.join(", ")
  return {
    kind: run.kind,
    id: run.id,
    name,
    startedAt: run.startedAt,
    outcome: run.outcome,
    result: result.charAt(0).toUpperCase() + result.slice(1),
    didSomething: did.length > 0,
  } satisfies DayLogRun
})

/** A run the schedule is still to start. */
export interface ScheduledLogRun {
  // As "Archive run".
  readonly name: string
  // An ISO instant.
  readonly at: string
}

/** Names a run among a log's: an id alone repeats across kinds. */
export const dayLogKey = ({ kind, id }: Pick<DayLogRun, "kind" | "id">) =>
  Effect.succeed(`${kind}/${id}`)

export const DayLogFilter = Schema.Literals([
  "all",
  "archive",
  "parse",
  "not-complete",
])
export type DayLogFilter = typeof DayLogFilter.Type

export interface LoggedDay {
  readonly date: WibDate
  readonly today: boolean
  // Today's runs still to come. None on an earlier day.
  readonly scheduled: ReadonlyArray<ScheduledLogRun>
  // Newest first.
  readonly runs: ReadonlyArray<DayLogRun>
  // Those that show while the day's quiet runs are folded.
  readonly shown: ReadonlyArray<DayLogRun>
}

const matches = (run: DayLogRun, filter: DayLogFilter) => {
  switch (filter) {
    case "all":
      return Effect.succeed(true)
    case "archive":
      return Effect.succeed(run.kind === "archive")
    case "parse":
      return Effect.succeed(run.kind.startsWith("parse-"))
    case "not-complete":
      return Effect.succeed(run.outcome !== "complete")
  }
}

// A quiet run folds: it was complete and did nothing.
const isQuiet = (run: DayLogRun) =>
  Effect.succeed(run.outcome === "complete" && !run.didSomething)

/**
 * The days, newest first, of the `runs`, newest first, that `filter` keeps.
 * Only an earlier day's quiet runs fold, and none under a filter. A run whose
 * key is `held` shows whatever it has become. With no filter, today has its
 * `scheduled` runs, and is a day for them alone too.
 */
export const loggedDays = Effect.fnUntraced(function* (
  runs: ReadonlyArray<DayLogRun>,
  filter: DayLogFilter,
  today: WibDate,
  held: ReadonlySet<string>,
  scheduled: ReadonlyArray<ScheduledLogRun>
) {
  const toCome = filter === "all" ? scheduled : []
  const days = new Map<
    WibDate,
    { runs: Array<DayLogRun>; shown: Array<DayLogRun> }
  >()
  // First, since no run is of a later day.
  if (toCome.length > 0) days.set(today, { runs: [], shown: [] })
  for (const run of runs) {
    const keeps = held.has(yield* dayLogKey(run))
    if (!keeps && !(yield* matches(run, filter))) continue
    const date = yield* wibDateAt(DateTime.makeUnsafe(run.startedAt))
    const day = days.get(date) ?? { runs: [], shown: [] }
    days.set(date, day)
    day.runs.push(run)
    if (keeps || filter !== "all" || date === today || !(yield* isQuiet(run)))
      day.shown.push(run)
  }
  return [...days].map(([date, day]): LoggedDay => ({
    date,
    today: date === today,
    scheduled: date === today ? toCome : [],
    ...day,
  }))
})

/** Days of the log that show as one, newest first. */
export interface DaySpan {
  // Whether they show no run while their quiet runs are folded.
  readonly quiet: boolean
  readonly days: Arr.NonEmptyReadonlyArray<LoggedDay>
}

/**
 * `days` with each run of quiet days, next to each other in the log, as one
 * span: earlier days that show no run while their quiet runs are folded.
 * Every other day is a span of its own, today among them, and without
 * `foldQuietDays` every day is.
 */
export const daySpans = (
  days: ReadonlyArray<LoggedDay>,
  foldQuietDays: boolean
) =>
  Effect.sync(() => {
    const spans: Array<DaySpan> = []
    for (const day of days) {
      const last = spans.at(-1)
      // Today can have scheduled runs alone.
      const quiet = foldQuietDays && !day.today && day.shown.length === 0
      if (quiet && last?.quiet)
        spans.splice(-1, 1, { quiet, days: [...last.days, day] })
      else spans.push({ quiet, days: [day] })
    }
    return spans
  })

/** The key of each quiet day's span, by date. */
export type SpanKeys = ReadonlyMap<WibDate, number>

/**
 * The keys of `spans`' quiet days: a span keeps the key a day of it had in
 * `before`, whichever days leave it or join it.
 */
export const spanKeys = (spans: ReadonlyArray<DaySpan>, before: SpanKeys) =>
  Effect.sync((): SpanKeys => {
    const keys = new Map<WibDate, number>()
    const taken = new Set<number>()
    let next = Math.max(0, ...before.values())
    for (const { quiet, days } of spans) {
      if (!quiet) continue
      // Of two spans a day split, the newer keeps its key.
      const kept = days
        .map(({ date }) => before.get(date))
        .find((key) => key !== undefined && !taken.has(key))
      const key = kept ?? (next += 1)
      taken.add(key)
      for (const { date } of days) keys.set(date, key)
    }
    return keys
  })
