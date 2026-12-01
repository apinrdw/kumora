// A Deep backfill's own steps, after the scheduled pass: `seed`, the seeded
// filenames still to fetch, `probes`, the months to probe, and
// `probe:<kind>:<year>`, which guesses each one's period end. archive-run.ts
// stores what they return with its `report:` steps. Spec apinrdw/kumora#327,
// "Deep backfill".
import { DateTime, Effect, Schema } from "effect"
import { HttpClient } from "effect/http"

import { ArchiveBucket } from "../archive/bucket.ts"
import { monthGrid } from "../archive/month-grid.ts"
import { REPORTS_PREFIX } from "../archive/run.ts"
import { monthsHeld } from "./coverage.ts"
import { FIRST_YEAR, inArchive } from "./first-month.ts"
import { recordsByFilename } from "./held.ts"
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

// The most HEADs a probe step sends one after another: its months go
// PROBE_CONCURRENCY at once, each up to PROBE_DAYS days under every name.
export const PROBE_HEADS_IN_TURN =
  Math.ceil(12 / PROBE_CONCURRENCY) * PROBE_DAYS * MOST_NAMES_A_DAY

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
  // At most one a month.
  found: Schema.Array(ListedKseiReport),
  // YYYY-MM, oldest first.
  notFound: Schema.Array(Schema.String),
})
export type Probed = typeof Probed.Type

// The probes of a run started at `startedAt`, never the clock's time, which a
// replay would move: per kind and year, the months the archive lacks from
// FIRST_MONTH to the month before the KSEI listing range, whose reports the
// scheduled pass stores. A year with none gets no probe.
// Decision: the KSEI archive keeps November 2018 on, probed up to KSEI's lists
// (apps/dashboard/docs/adr/0049-the-ksei-archive-starts-at-november-2018.md)
export const probes = Effect.fnUntraced(function* (startedAt: Date) {
  const objects = yield* (yield* ArchiveBucket).list(REPORTS_PREFIX)
  const { first } = yield* kseiListingRange(DateTime.fromDateUnsafe(startedAt))
  const byKind = yield* Effect.forEach(
    KseiReportKind.literals,
    Effect.fnUntraced(function* (kind) {
      const held = yield* monthsHeld(objects, kind)
      const years = yield* monthGrid(
        FIRST_YEAR,
        first,
        Effect.fnUntraced(function* (month) {
          return !held.has(month) && month < first && (yield* inArchive(month))
            ? [month]
            : []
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
// name: PROBE_DAYS days times the kind's names, at most 14.
const candidates = Effect.fnUntraced(function* (
  kind: KseiReportKind,
  month: string
) {
  const [year, mm] = [month.slice(0, 4), month.slice(5, 7)]
  const last = new Date(Date.UTC(Number(year), Number(mm), 0)).getUTCDate()
  const names = yield* Effect.forEach(
    Array.from({ length: PROBE_DAYS }, (_, i) => last - i),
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

// One step's probe: for each of its months, a HEAD to each candidate name
// until the first file. At most 12 months of PROBE_DAYS days under two names,
// 168 HEADs.
export const probe = Effect.fnUntraced(function* (
  kind: KseiReportKind,
  months: ReadonlyArray<string>
) {
  const answers = yield* Effect.forEach(
    months,
    Effect.fnUntraced(function* (month) {
      for (const filename of yield* candidates(kind, month)) {
        const report = yield* unlistedReport(filename)
        if (report !== undefined && (yield* served(report.url)))
          return { month, report }
      }
      return { month, report: undefined }
    }),
    { concurrency: PROBE_CONCURRENCY }
  )
  return Probed.make({
    found: answers.flatMap(({ report }) =>
      report === undefined ? [] : [report]
    ),
    notFound: answers.flatMap(({ month, report }) =>
      report === undefined ? [month] : []
    ),
  })
})
