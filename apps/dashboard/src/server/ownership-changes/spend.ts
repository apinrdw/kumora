// What xAI's answers cost, in ArchiveDb (archive-migrations/0026_xai_spend.sql):
// one row an answer, counted across runs by WIB day against the daily cap.
//
// Decision: ownership changes are read by Grok and checked by rules
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
import { wibDateAt } from "@workspace/relay"
import { DateTime, Effect, Schema } from "effect"

import { ArchiveDb } from "../archive/archive-db.ts"
import type { PageRead } from "../archive/page-read.ts"
import { decodeRows } from "../d1.ts"
import type { DisclosureKey } from "../disclosures/key.ts"
import { OWNERSHIP_PARSER_VERSION } from "./version.ts"

// The owner's cap on a WIB day's xAI spend, $3 (docs/research/
// xai-ownership-changes/README.md, "The owner's decisions"), in xAI's ticks
// of 1e-10 USD. A day past it reads nothing more until the next.
export const DAILY_SPEND_CAP_TICKS = 3 * 1e10

// Records what an xAI answer for the attachment `path` of `disclosure` cost,
// as it comes: a read that then fails spent it too.
export const recordSpend = Effect.fnUntraced(function* (
  disclosure: DisclosureKey,
  path: string,
  costTicks: number
) {
  const now = yield* DateTime.now
  yield* (yield* ArchiveDb).batch([
    {
      sql:
        "INSERT INTO xai_spend (day, spent_at, disclosure_key, path, " +
        "parser_version, cost_ticks) VALUES (?, ?, ?, ?, ?, ?)",
      params: [
        yield* wibDateAt(now),
        DateTime.formatIso(now),
        disclosure,
        path,
        OWNERSHIP_PARSER_VERSION,
        Math.round(costTicks),
      ],
    },
  ])
})

const Spent = Schema.Struct({ ticks: Schema.Number })

const SPENT_ON =
  "SELECT COALESCE(SUM(cost_ticks), 0) AS ticks FROM xai_spend WHERE day = ?"

const spentOf = Effect.fnUntraced(function* (
  rows: ReadonlyArray<Record<string, unknown>>
) {
  return (yield* decodeRows(Spent)(rows))[0]?.ticks ?? 0
})

// What xAI's answers cost on the WIB day of now, in ticks.
export const spentToday = Effect.gen(function* () {
  const [rows = []] = yield* (yield* ArchiveDb).batch([
    { sql: SPENT_ON, params: [yield* wibDateAt(yield* DateTime.now)] },
  ])
  return yield* spentOf(rows)
})

const Answered = Schema.Struct({ answeredAt: Schema.NullOr(Schema.String) })

/** The day's spend against the cap, and when xAI last answered. */
interface XaiSpend {
  // In ticks, on the WIB day of the page's now.
  readonly spentToday: number
  readonly capTicks: number
  // An ISO instant, null when xAI never answered.
  readonly answeredAt: string | null
}

// The spend as a part of the disclosures page's read, on the WIB day of
// `now`. The last answer is found through the day index: the newest day's
// rows, then their newest.
export const xaiSpendRead = Effect.fnUntraced(function* (now: DateTime.Utc) {
  return {
    kinds: [],
    statements: [
      { sql: SPENT_ON, params: [yield* wibDateAt(now)] },
      {
        sql:
          "SELECT MAX(spent_at) AS answeredAt FROM xai_spend " +
          "WHERE day = (SELECT MAX(day) FROM xai_spend)",
        params: [],
      },
    ],
    read: ([spent = [], answered = []]) =>
      Effect.gen(function* () {
        return {
          spentToday: yield* spentOf(spent),
          capTicks: DAILY_SPEND_CAP_TICKS,
          answeredAt:
            (yield* decodeRows(Answered)(answered))[0]?.answeredAt ?? null,
        }
      }),
  } satisfies PageRead<XaiSpend>
})
