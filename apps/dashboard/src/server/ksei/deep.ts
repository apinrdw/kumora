// A Deep backfill's own steps, after the scheduled pass: `seed`, the seeded
// filenames still to fetch, `probes`, the months to probe, and
// `probe:<kind>:<year>`, which guesses each one's period end. archive-run.ts
// stores what they return with its `report:` steps. Spec apinrdw/kumora#327,
// "Deep backfill".
import { DateTime, Effect, Schema, Semaphore } from "effect"
import { HttpClient } from "effect/http"

import { ArchiveBucket } from "../archive/bucket.ts"
import { readCapped } from "../archive/capped-body.ts"
import { monthGrid } from "../archive/month-grid.ts"
import { REPORTS_PREFIX } from "../archive/run.ts"
import { isEmptyHoldingsReport } from "../holdings/ksei.ts"
import { newestVersions } from "../holdings/months-to-parse.ts"
import { monthsHeld } from "./coverage.ts"
import { FIRST_YEAR, inArchive } from "./first-month.ts"
import { recordsByFilename } from "./held.ts"
import { MAX_KSEI_REPORT_BYTES } from "./http.ts"
import { kindPrefix, reportKey } from "./keys.ts"
import { KseiReportKind } from "./kind.ts"
import {
  kseiFilenames,
  ListedKseiReport,
  MOST_NAMES_A_DAY,
  unlistedReport,
} from "./listing.ts"
import { kseiListingRange } from "./listing-range.ts"
import { WAYBACK_SEED } from "./wayback-seed.ts"

// The calendar days a probe tries per month, from the month's last.
const PROBE_DAYS = 7

// Months probed at once in one step, out of courtesy to KSEI. Within a month
// the HEADs go one at a time, to stop at the first find.
const PROBE_CONCURRENCY = 4

// The most requests a probe step sends one after another: its months go
// PROBE_CONCURRENCY at once, each up to PROBE_DAYS days under every name,
// and a GET of each day's Securities holdings file found, which may be
// empty.
export const PROBE_REQUESTS_IN_TURN =
  Math.ceil(12 / PROBE_CONCURRENCY) * PROBE_DAYS * (MOST_NAMES_A_DAY + 1)

// The seeded filenames from FIRST_MONTH on that the archive doesn't hold,
// leaving out those this run already tried (`tried`): a step name may name
// one file only once.
export const seed = Effect.fnUntraced(function* (tried: ReadonlyArray<string>) {
  const held = yield* recordsByFilename()
  const skip = new Set(tried)
  const reports = yield* Effect.forEach(
    WAYBACK_SEED.filter((name) => !held.has(name) && !skip.has(name)),
    unlistedReport
  )
  return yield* Effect.filter(
    reports.filter((report) => report !== undefined),
    ({ periodEnd }) => inArchive(periodEnd)
  )
})

const Probed = Schema.Struct({
  // At most one a month that isn't an empty holdings report.
  found: Schema.Array(ListedKseiReport),
  // Those with no find but empty holdings reports, YYYY-MM, oldest first.
  notFound: Schema.Array(Schema.String),
})
export type Probed = typeof Probed.Type

// A month to probe, and the day of it, 1 to 31, its guesses start from.
const ProbeMonth = Schema.Struct({
  // YYYY-MM.
  month: Schema.String,
  fromDay: Schema.Number,
})
type ProbeMonth = typeof ProbeMonth.Type

// The month's last day.
const lastDay = Effect.fnUntraced(function* (month: string) {
  return new Date(
    Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)
  ).getUTCDate()
})

// The Securities holdings months before `first` whose every held period end
// is an empty holdings report, each with its earliest such period end. Each
// period end's newest version is read from the archive, one at a time.
// Decision: a month's KSEI report is its latest non-empty one
// (apps/dashboard/docs/adr/0164-a-months-ksei-report-is-its-latest-non-empty-one.md)
const emptyMonths = Effect.fnUntraced(function* (first: string) {
  const kind = "securities-holdings"
  const bucket = yield* ArchiveBucket
  // Each month's empty period ends, null once one isn't.
  const byMonth = new Map<string, Array<string> | null>()
  for (const { date, sha256 } of yield* newestVersions(
    yield* kindPrefix(kind)
  )) {
    const month = date.slice(0, 7)
    if (month >= first || byMonth.get(month) === null) continue
    const bytes = yield* bucket.getBytes(yield* reportKey(kind, date, sha256))
    const empty = bytes !== undefined && (yield* isEmptyHoldingsReport(bytes))
    byMonth.set(month, empty ? [...(byMonth.get(month) ?? []), date] : null)
  }
  return new Map(
    [...byMonth].flatMap(([month, dates]) =>
      dates?.[0] === undefined ? [] : [[month, dates[0]] as const]
    )
  )
})

// The probes of a run started at `startedAt`, never the clock's time, which a
// replay would move: per kind and year, the months the archive lacks from
// FIRST_MONTH to the month before the KSEI listing range, whose reports the
// scheduled pass stores, guessed from their last day. A Securities holdings
// month whose held reports are all empty is lacked too, and guessed from the
// day before the earliest. A year with none gets no probe.
// Decision: the KSEI archive keeps November 2018 on, probed up to KSEI's lists
// (apps/dashboard/docs/adr/0049-the-ksei-archive-starts-at-november-2018.md)
export const probes = Effect.fnUntraced(function* (startedAt: Date) {
  const objects = yield* (yield* ArchiveBucket).list(REPORTS_PREFIX)
  const { first } = yield* kseiListingRange(DateTime.fromDateUnsafe(startedAt))
  const empty = yield* emptyMonths(first)
  const byKind = yield* Effect.forEach(
    KseiReportKind.literals,
    Effect.fnUntraced(function* (kind) {
      const held = yield* monthsHeld(objects, kind)
      const years = yield* monthGrid(
        FIRST_YEAR,
        first,
        Effect.fnUntraced(function* (month): Effect.fn.Return<
          ReadonlyArray<ProbeMonth>
        > {
          if (month >= first || !(yield* inArchive(month))) return []
          const earliestEmpty =
            kind === "securities-holdings" ? empty.get(month) : undefined
          if (earliestEmpty !== undefined)
            return [{ month, fromDay: Number(earliestEmpty.slice(8, 10)) - 1 }]
          return held.has(month)
            ? []
            : [{ month, fromDay: yield* lastDay(month) }]
        })
      )
      return years.flatMap(({ year, months: cells }) => {
        const months = cells.flat()
        return months.length === 0 ? [] : [{ kind, year, months }]
      })
    })
  )
  return byKind.flat()
})

// The names to try for a month, newest day first, each day under every
// name: PROBE_DAYS days from `fromDay` back, none before the 1st, times the
// kind's names, at most 14.
const candidates = Effect.fnUntraced(function* (
  kind: KseiReportKind,
  { month, fromDay }: ProbeMonth
) {
  const [year, mm] = [month.slice(0, 4), month.slice(5, 7)]
  const names = yield* Effect.forEach(
    Array.from({ length: PROBE_DAYS }, (_, i) => fromDay - i).filter(
      (day) => day >= 1
    ),
    (day) => kseiFilenames(kind, `${year}${mm}${String(day).padStart(2, "0")}`)
  )
  return names.flat()
})

// KSEI answered a probe with neither a file nor its "no file" redirect.
class ProbeUnanswered extends Schema.TaggedError<ProbeUnanswered>()(
  "ProbeUnanswered",
  { message: Schema.String }
) {}

// Whether KSEI serves `url`: a 2xx is a file, a 3xx (KSEI's `302 /id`) none.
// Anything else, a 4xx such as a 429 included, fails the step, whose retries
// ask again; a step that still fails is a probe failure, not a month not
// found.
const served = Effect.fnUntraced(function* (url: string) {
  const response = yield* (yield* HttpClient.HttpClient).head(url)
  if (response.status >= 200 && response.status < 300) return true
  if (response.status >= 300 && response.status < 400) return false
  return yield* new ProbeUnanswered({
    message: `KSEI answered ${response.status} to HEAD ${url}`,
  })
})

// Whether the Securities holdings file at `url` is an empty holdings report:
// a GET of it, read whole. One too big to read, or that KSEI no longer
// serves, isn't: the `report:` step that stores it decides.
const servesEmpty = Effect.fnUntraced(function* (url: string) {
  const response = yield* (yield* HttpClient.HttpClient).get(url)
  if (response.status < 200 || response.status >= 300) return false
  const bytes = yield* readCapped(
    response,
    MAX_KSEI_REPORT_BYTES,
    `KSEI's report at ${url}`
  ).pipe(Effect.option)
  return bytes._tag === "Some" && (yield* isEmptyHoldingsReport(bytes.value))
})

// One step's probe: for each of its months, a HEAD to each candidate name
// until the first file that isn't an empty holdings report. Each Securities
// holdings file found is read, one at a time across the step, so its heap
// holds one: an empty one is kept as a find and the guesses go on. At most
// 12 months of PROBE_DAYS days under two names, 168 HEADs, and a GET a day.
export const probe = Effect.fnUntraced(function* (
  kind: KseiReportKind,
  months: ReadonlyArray<ProbeMonth>
) {
  // One read at a time keeps the step's heap within a parse's bound.
  const oneRead = yield* Semaphore.make(1)
  const answers = yield* Effect.forEach(
    months,
    Effect.fnUntraced(function* (month) {
      const found: Array<ListedKseiReport> = []
      for (const filename of yield* candidates(kind, month)) {
        const report = yield* unlistedReport(filename)
        // A day's file is found under one of its names.
        if (
          report === undefined ||
          found.some(({ periodEnd }) => periodEnd === report.periodEnd) ||
          !(yield* served(report.url))
        )
          continue
        found.push(report)
        // Decision: a month's KSEI report is its latest non-empty one
        // (apps/dashboard/docs/adr/0164-a-months-ksei-report-is-its-latest-non-empty-one.md)
        const empty =
          kind === "securities-holdings" &&
          (yield* oneRead.withPermits(1)(servesEmpty(report.url)))
        if (!empty) return { month: month.month, found, report: true }
      }
      return { month: month.month, found, report: false }
    }),
    { concurrency: PROBE_CONCURRENCY }
  )
  return Probed.make({
    found: answers.flatMap(({ found }) => found),
    notFound: answers.flatMap(({ month, report }) => (report ? [] : [month])),
  })
})
