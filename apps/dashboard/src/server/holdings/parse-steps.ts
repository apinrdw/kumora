// The steps that parse an archive's months into parsed holdings: `reconcile`
// picks the months to parse (months-to-parse.ts), then one `parse:<date>`
// step per month; for a kind that derives from its parsed holdings, then
// `derive-reconcile` and one `derive:<date>` step per stale date. Every parse run (parse-runs.ts) runs them: the
// classification parse run on classification reports, the investor-type
// parse run on holdings by investor type reports, the KSEI parse run on Securities
// holdings reports.
import {
  NonRetryable,
  type StepFailed,
  type WorkflowSteps,
} from "@workspace/server"
import { DateTime, Effect, Result, Schema } from "effect"

import type { ArchiveDb, ArchiveDbError } from "../archive/archive-db.ts"
import { ArchiveBucket, type BucketError } from "../archive/bucket.ts"
import type { NewestVersion } from "../archive/report-index.ts"
import { ParseFailure, type Run, type RunId, runError } from "../archive/run.ts"
import type { HoldingsDb, HoldingsDbError } from "./db.ts"
import {
  type MonthTables,
  newestVersions,
  parsedVersions,
  recordUnparsed,
  UnparsedMonth,
  unparsedMonths,
  unparsedOf,
} from "./months-to-parse.ts"
import type { ParseTrigger } from "./parse-run-result.ts"

// A file the parser rejects, with why.
interface Unreadable {
  readonly _tag: `${string}Unreadable`
  readonly message: string
}

// Reports kept outside the archive, for the dates it holds none of: the
// holders-above-5% lists IDX published as disclosures
// (../shareholding/above-5-disclosures.ts), read with the services `R`.
export interface OtherReports<R> {
  // Reads what is new there, in steps of its own before `reconcile`; what it
  // couldn't. Fails only when it can't tell what is new.
  readonly prepare: (
    steps: WorkflowSteps<ArchiveDb | HoldingsDb | R>
  ) => Effect.Effect<ReadonlyArray<typeof ParseFailure.Type>, StepFailed>
  // Each date they hold, oldest first, with its newest version.
  readonly newest: Effect.Effect<
    ReadonlyArray<NewestVersion>,
    HoldingsDbError,
    HoldingsDb
  >
  // A version's bytes; undefined when there is none.
  readonly bytes: (
    date: string,
    sha256: string
  ) => Effect.Effect<
    Uint8Array | undefined,
    HoldingsDbError | BucketError | Unreadable,
    HoldingsDb | R
  >
}

// `held`, the archive's dates, and those only `others` holds, oldest first.
// Decision: the above-5% list is read from its PDF before the xlsx reports
// (apps/dashboard/docs/adr/0202-the-above-5-list-is-read-from-its-pdf-before-the-xlsx-reports.md)
export const withOthers = Effect.fnUntraced(function* <R>(
  held: ReadonlyArray<NewestVersion>,
  others: OtherReports<R> | undefined
) {
  if (others === undefined) return held
  const dates = new Set(held.map(({ date }) => date))
  return [
    ...held,
    ...(yield* others.newest).filter(({ date }) => !dates.has(date)),
  ].sort((a, b) => (a.date < b.date ? -1 : 1))
})

// One archive's months, as the steps read and parse them.
export interface MonthSource<R = never> {
  // Every archived version's record of the report kind sits under it.
  readonly prefix: Effect.Effect<string>
  // Where a month's version is archived.
  readonly reportKey: (date: string, sha256: string) => Effect.Effect<string>
  // Its parsed holdings tables.
  readonly tables: MonthTables
  readonly parserVersion: number
  // Replaces the month's parsed holdings with the version's; the number of
  // stocks parsed, or "empty" for an empty holdings report (KSEI's only),
  // from which nothing is parsed.
  readonly parse: (
    date: string,
    sha256: string,
    bytes: Uint8Array,
    parsedAt: string
  ) => Effect.Effect<number | "empty", HoldingsDbError | Unreadable, HoldingsDb>
  readonly others?: OtherReports<R>
}

// What the steps parsed.
export interface Parses {
  readonly monthsParsed: number
  readonly parseFailures: ReadonlyArray<typeof ParseFailure.Type>
}

// A month to parse: its date and the SHA-256 of its newest version.
const MonthToParse = Schema.Struct({
  date: Schema.String,
  sha256: Schema.String,
})
type MonthToParse = typeof MonthToParse.Type

// The months for a run of `trigger` to parse: an admin's leaves out none that
// an earlier run parsed nothing from.
const reconcile = Effect.fnUntraced(function* <R>(
  source: MonthSource<R>,
  trigger: ParseTrigger
) {
  const months = yield* unparsedOf(
    yield* withOthers(
      yield* newestVersions(yield* source.prefix),
      source.others
    ),
    yield* parsedVersions(source.tables),
    // Decision: a rejected report waits for a new version or an admin's run
    // (apps/dashboard/docs/adr/0165-a-rejected-report-waits-for-a-new-version.md)
    trigger === "admin" ? new Map() : yield* unparsedMonths(source.tables),
    source.parserVersion
  )
  return months.map((month) => MonthToParse.make(month))
})

const otherBytes = Effect.fnUntraced(function* <R>(
  others: OtherReports<R> | undefined,
  date: string,
  sha256: string
) {
  if (others === undefined) return undefined
  return yield* others.bytes(date, sha256)
})

// Parses one month's archived version for the run `run`. A file the parser
// rejects fails without retries, with why as its message: its bytes won't
// change. The rejection is recorded first, so later scheduled runs leave the
// month until its report or the parser has a new version.
const parseMonth = Effect.fnUntraced(function* <R>(
  source: MonthSource<R>,
  run: RunId,
  { date, sha256 }: MonthToParse
) {
  const key = yield* source.reportKey(date, sha256)
  const bytes =
    (yield* (yield* ArchiveBucket).getBytes(key)) ??
    (yield* otherBytes(source.others, date, sha256))
  if (bytes === undefined)
    return yield* new NonRetryable({ message: `The archive has no ${key}` })
  const readAt = DateTime.formatIso(yield* DateTime.now)
  const unparsed = (
    outcome: UnparsedMonth["outcome"],
    message: string | null
  ) =>
    recordUnparsed(
      source.tables,
      date,
      UnparsedMonth.make({
        sha256,
        parserVersion: source.parserVersion,
        outcome,
        message,
        run,
      }),
      readAt
    )
  const parsed = yield* source.parse(date, sha256, bytes, readAt).pipe(
    Effect.catchIf(
      (error): error is Unreadable => error._tag !== "HoldingsDbError",
      Effect.fnUntraced(function* ({ message }) {
        // Decision: a rejected report waits for a new version or an admin's run
        // (apps/dashboard/docs/adr/0165-a-rejected-report-waits-for-a-new-version.md)
        yield* unparsed("rejected", message)
        return yield* new NonRetryable({ message })
      })
    )
  )
  // Decision: a month's KSEI report is its latest non-empty one
  // (apps/dashboard/docs/adr/0164-a-months-ksei-report-is-its-latest-non-empty-one.md)
  if (parsed === "empty") yield* unparsed("empty", null)
  return parsed
})

// The steps of the source's other reports, if it has any, then `reconcile`,
// then a `parse:` step per month it picked, for the run `run`. Fails only when
// one that picks what to read does.
// A month that fails to parse doesn't stop the run; its parsed holdings stay
// as they were and the run ends partial. The next run's reconcile picks the
// month again, unless the parser rejected it: then only an admin's does, or
// one after a new version of its report or of the parser.
export const parseMonths = Effect.fnUntraced(function* <R>(
  steps: WorkflowSteps<ArchiveBucket | ArchiveDb | HoldingsDb | R>,
  source: MonthSource<R>,
  run: Run<ParseTrigger>
): Effect.fn.Return<Parses, StepFailed> {
  const notRead =
    source.others === undefined ? [] : yield* source.others.prepare(steps)
  const months = yield* steps.do("reconcile", reconcile(source, run.trigger))
  const parsed = yield* Effect.forEach(months, (month) =>
    steps.do(`parse:${month.date}`, parseMonth(source, run.id, month)).pipe(
      Effect.mapError(({ message }) => ({ date: month.date, message })),
      Effect.result
    )
  )
  return {
    monthsParsed: parsed.filter(
      (month) => Result.isSuccess(month) && month.success !== "empty"
    ).length,
    parseFailures: [
      ...notRead,
      ...(yield* Effect.forEach(
        parsed.filter(Result.isFailure),
        ({ failure: { date, message } }) =>
          Effect.map(runError(message), (reason) =>
            ParseFailure.make({ date, message: reason })
          )
      )),
    ],
  }
})

// What a kind derives from its parsed holdings, a date at a time, after its
// months are parsed: Investor Tides' Daily lines from the above-5% days
// (above-5-moves.ts), and its Monthly lines from the above-1% months
// (above-1-moves.ts).
export interface Derived {
  // How a failure names what failed to derive, as "Holder moves".
  readonly name: string
  // The dates whose derived rows are stale, oldest first.
  readonly stale: Effect.Effect<
    ReadonlyArray<string>,
    HoldingsDbError | ArchiveDbError,
    HoldingsDb | ArchiveDb
  >
  // Replaces a date's derived rows.
  readonly derive: (
    date: string
  ) => Effect.Effect<
    unknown,
    HoldingsDbError | ArchiveDbError,
    HoldingsDb | ArchiveDb
  >
}

// `derive-reconcile`, then a `derive:` step per stale date. Fails only when
// `derive-reconcile` does. A date that fails to derive keeps its derived
// rows as they were, stale, and the next run's `derive-reconcile` picks it
// again; its failure is the run's, named by the date.
export const deriveDates = Effect.fnUntraced(function* (
  steps: WorkflowSteps<HoldingsDb | ArchiveDb>,
  derived: Derived
): Effect.fn.Return<ReadonlyArray<typeof ParseFailure.Type>, StepFailed> {
  const dates = yield* steps.do("derive-reconcile", derived.stale)
  const failed = yield* Effect.forEach(dates, (date) =>
    steps.do(`derive:${date}`, derived.derive(date)).pipe(
      Effect.flip,
      Effect.map(({ message }) => ({ date, message })),
      Effect.option
    )
  )
  return yield* Effect.forEach(
    failed.flatMap((each) => (each._tag === "Some" ? [each.value] : [])),
    ({ date, message }) =>
      Effect.map(runError(`${derived.name}: ${message}`), (reason) =>
        ParseFailure.make({ date, message: reason })
      )
  )
})
