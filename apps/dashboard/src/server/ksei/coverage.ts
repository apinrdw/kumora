// The KSEI coverage (GLOSSARY.md): every month from FIRST_MONTH to the last
// ended one, and how far each KSEI report kind got in it, with the kind's
// parse coverage (spec apinrdw/kumora#836, "The wall").
import { wibDateAt } from "@workspace/relay"
import { Array as Arr, DateTime, Effect, Schema, Struct } from "effect"

import type { ListedObject } from "../archive/bucket.ts"
import { monthGrid } from "../archive/month-grid.ts"
import { ParseCoverageMonth } from "../holdings/parse-coverage.ts"
import { kindPrefix } from "./keys.ts"
import { KseiReportKind } from "./kind.ts"
import { unlistedReport } from "./listing.ts"
import { kseiListingRange } from "./listing-range.ts"
import { KseiVersion } from "./report-index.ts"
import type { DeepFinds, KseiRunResult } from "./run-result.ts"
import type { KseiListsRead } from "./runs.ts"
import { kseiDeadline } from "./schedule.ts"

// The archive's first month, as YYYY-MM: the first the grid shows, the first
// a Deep backfill probes (deep.ts), and the first whose reports a run stores
// (archive-run.ts, deep.ts).
// Decision: the KSEI archive keeps November 2018 on, probed up to KSEI's lists
// (apps/dashboard/docs/adr/0049-the-ksei-archive-starts-at-november-2018.md)
const FIRST_MONTH = "2018-11"

export const FIRST_YEAR = Number(FIRST_MONTH.slice(0, 4))

// Whether `period`, a period end (YYYY-MM-DD) or a month (YYYY-MM), is in
// the archive: from FIRST_MONTH on. Both compare as text.
export const inArchive = Effect.fnUntraced(function* (period: string) {
  return period >= FIRST_MONTH
})

// A held month of one kind.
const HeldMonth = Schema.Struct({
  // held: of a kind no parse run reads. The others are the parse coverage's
  // states.
  state: Schema.Literals([
    "held",
    "parsed",
    "stale",
    "parse-failed",
    "not-parsed",
  ]),
  // Its versions, newest first.
  versions: Schema.NonEmptyArray(KseiVersion.mapFields(Struct.omit(["kind"]))),
  // Null for a kind no parse run reads.
  parse: Schema.NullOr(ParseCoverageMonth),
})
export type HeldMonth = typeof HeldMonth.Type

// A month of one kind that the archive lacks.
const AbsentMonth = Schema.Union([
  // In the KSEI listing range, or the running month: a run still looks for
  // it. Late past its deadline (GLOSSARY.md, "Late KSEI report").
  Schema.Struct({
    state: Schema.Literals(["not-archived-yet", "late"]),
    // An ISO instant.
    deadline: Schema.String,
  }),
  // The latest deep run with finds probed it and found nothing.
  Schema.Struct({ state: Schema.Literal("not-found") }),
  // It didn't look, or its look gave neither a stored file nor "not found".
  Schema.Struct({
    state: Schema.Literal("never-looked-for"),
    // What came of that run's look. Null when the run didn't probe for it, or
    // before any.
    probe: Schema.NullOr(
      Schema.Union([
        Schema.Struct({
          outcome: Schema.Literal("failed"),
          message: Schema.String,
        }),
        // The run couldn't store its file.
        Schema.Struct({
          outcome: Schema.Literal("not-stored"),
          filename: Schema.String,
        }),
        // It found a file, which KSEI then didn't serve.
        Schema.Struct({ outcome: Schema.Literal("nothing-stored") }),
      ])
    ),
  }),
])
export type AbsentMonth = typeof AbsentMonth.Type

export type KseiMonth = HeldMonth | AbsentMonth

const CoverageMonth = Schema.Struct({
  // YYYY-MM.
  month: Schema.String,
  kinds: Schema.Record(KseiReportKind, Schema.Union([HeldMonth, AbsentMonth])),
})
export type CoverageMonth = typeof CoverageMonth.Type

const KseiCoverage = Schema.Struct({
  // Oldest first; the last year ends at the last month.
  years: Schema.Array(
    Schema.Struct({
      year: Schema.Number,
      // January first; null before FIRST_MONTH.
      months: Schema.Array(Schema.NullOr(CoverageMonth)),
    })
  ),
  // The newest month whose period has ended, YYYY-MM.
  newestEnded: Schema.String,
})
export type KseiCoverage = typeof KseiCoverage.Type

// The months of `kind` with a record in `objects`, a listing of reports/, as
// YYYY-MM. A record is written after its zip, so it marks a whole version.
export const monthsHeld = Effect.fnUntraced(function* (
  objects: ReadonlyArray<ListedObject>,
  kind: KseiReportKind
) {
  const prefix = yield* kindPrefix(kind)
  return new Set(
    objects
      .filter(({ key }) => key.startsWith(prefix) && key.endsWith(".json"))
      // reports/<kind>/<YYYY-MM-DD>/<record>.json
      .map(({ key }) => key.slice(prefix.length, prefix.length + 7))
  )
})

const PARSE_STATE = {
  parsed: "parsed",
  stale: "stale",
  failed: "parse-failed",
  "not-parsed": "not-parsed",
} as const satisfies Record<ParseCoverageMonth["state"], HeldMonth["state"]>

// The latest deep run with finds, as it left the months it has no file of.
interface DeepRun {
  readonly finds: DeepFinds
  // The KSEI listing range's first month at its start: it probed the months
  // before that the archive lacked, and left the rest to KSEI's lists.
  readonly firstListed: string
  // Per kind and month (notStoredKey), a filename it couldn't store.
  readonly notStored: ReadonlyMap<string, string>
}

const notStoredKey = (kind: KseiReportKind, month: string) =>
  Effect.succeed(`${kind}/${month}`)

const deepRunOf = Effect.fnUntraced(function* (
  run: KseiRunResult | undefined
): Effect.fn.Return<DeepRun | undefined> {
  if (run === undefined || run.deep === null) return undefined
  const { first } = yield* kseiListingRange(DateTime.makeUnsafe(run.startedAt))
  const notStored = new Map<string, string>()
  for (const filename of run.notStored) {
    const report = yield* unlistedReport(filename)
    if (report !== undefined)
      notStored.set(
        yield* notStoredKey(report.kind, report.periodEnd.slice(0, 7)),
        filename
      )
  }
  return { finds: run.deep, firstListed: first, notStored }
})

// What came of `deep`'s look for a month it didn't find absent.
const probeOf = Effect.fnUntraced(function* (
  kind: KseiReportKind,
  month: string,
  deep: DeepRun
): Effect.fn.Return<
  Extract<AbsentMonth, { state: "never-looked-for" }>["probe"]
> {
  const filename = deep.notStored.get(yield* notStoredKey(kind, month))
  if (filename !== undefined) return { outcome: "not-stored", filename }
  // A month its run left to the lists had no probe.
  if (month >= deep.firstListed) return null
  const failure = deep.finds.probeFailures.find(
    (probe) => probe.kind === kind && probe.year === Number(month.slice(0, 4))
  )
  return failure === undefined
    ? { outcome: "nothing-stored" }
    : { outcome: "failed", message: failure.message }
})

// A month of `kind` the archive lacks: as KSEI's lists would still give it,
// else as `deep` left it. The lists come first: an older deep run's months
// not found can be in them.
const absentMonth = Effect.fnUntraced(function* (
  kind: KseiReportKind,
  month: string,
  firstListed: string,
  deep: DeepRun | undefined,
  listsRead: KseiListsRead | null
): Effect.fn.Return<AbsentMonth> {
  if (month >= firstListed) {
    const deadline = yield* kseiDeadline(month)
    const late = yield* isLate(kind, deadline, listsRead)
    return { state: late ? "late" : "not-archived-yet", deadline }
  }
  if (deep === undefined) return { state: "never-looked-for", probe: null }
  if (deep.finds.monthsNotFound[kind].includes(month))
    return { state: "not-found" }
  return {
    state: "never-looked-for",
    probe: yield* probeOf(kind, month, deep),
  }
})

// Whether `kind`'s report due by `deadline` is late, judged when its month is
// still looked for and the archive lacks it.
// Decision: a KSEI report is late only once its kind's list was read past its deadline
// (apps/dashboard/docs/adr/0156-a-ksei-report-is-late-only-once-its-kinds-list-was-read-past-its-deadline.md)
const isLate = Effect.fnUntraced(function* (
  kind: KseiReportKind,
  deadline: string,
  listsRead: KseiListsRead | null
) {
  const readAt = listsRead?.[kind] ?? null
  return readAt !== null && readAt >= Date.parse(deadline)
})

// Every month to the last that ended at `now` in WIB, and the running month
// once either kind holds it. `versions` is newest first, `parsed` the parse
// coverage of Securities holdings, `lastDeepRun` the latest with finds, and
// `listsRead` when each kind's list was last read, null where nothing is
// late: on a stage that runs no schedule.
export const kseiCoverage = Effect.fnUntraced(function* (
  versions: ReadonlyArray<KseiVersion>,
  parsed: ReadonlyArray<ParseCoverageMonth>,
  lastDeepRun: KseiRunResult | undefined,
  listsRead: KseiListsRead | null,
  now: DateTime.DateTime
) {
  const deep = yield* deepRunOf(lastDeepRun)
  const range = yield* kseiListingRange(now)
  const runningMonth = (yield* wibDateAt(now)).slice(0, 7)
  // An empty archive asks for its first run alone: none of its months is late.
  const lateBy = versions.length === 0 ? null : listsRead
  const byMonth = Arr.groupBy(versions, ({ date }) => date.slice(0, 7))
  const parseOf = new Map(parsed.map((cell) => [cell.date, cell]))
  const monthOf = Effect.fnUntraced(function* (
    kind: KseiReportKind,
    month: string
  ): Effect.fn.Return<KseiMonth> {
    const [newest, ...older] = (byMonth[month] ?? []).flatMap(
      ({ kind: of, ...version }) => (of === kind ? [version] : [])
    )
    if (newest === undefined)
      return yield* absentMonth(kind, month, range.first, deep, lateBy)
    // Should a month hold two period ends, the later one's.
    const parse =
      kind === "securities-holdings" ? (parseOf.get(newest.date) ?? null) : null
    return {
      state: parse === null ? "held" : PARSE_STATE[parse.state],
      versions: [newest, ...older],
      parse,
    }
  })
  return KseiCoverage.make({
    years: yield* monthGrid(
      FIRST_YEAR,
      runningMonth in byMonth ? runningMonth : range.last,
      Effect.fnUntraced(function* (month) {
        if (!(yield* inArchive(month))) return null
        return {
          month,
          kinds: yield* Effect.all({
            "securities-statistics": monthOf("securities-statistics", month),
            "securities-holdings": monthOf("securities-holdings", month),
          }),
        }
      })
    ),
    newestEnded: range.last,
  })
})
