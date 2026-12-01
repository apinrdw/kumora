// What the archive holds of each recent day, for the admin page's Last 7
// days: its state and what it waits for are the coverage's (coverage.ts),
// and its runs the recent runs' (spec apinrdw/kumora#854, ticket #856).
import { WibDate, wibDateAt } from "@workspace/relay"
import { type DateTime, Effect, Schema } from "effect"

import type { PageRead } from "../archive/page-read.ts"
import { decodeRows } from "../d1.ts"
import { daysRange, IN_RANGE } from "./days-range.ts"
import { recentFromOn } from "./disclosure-day.ts"

const RecentDayCounts = Schema.Struct({
  date: WibDate,
  // Disclosures of the day the archive holds a version of.
  disclosures: Schema.Number,
  // Its attachments stored.
  stored: Schema.Number,
})
export type RecentDayCounts = typeof RecentDayCounts.Type

const decodeVersions = decodeRows(
  Schema.Struct({ day: WibDate, disclosures: Schema.Number })
)
const decodeAttachments = decodeRows(
  Schema.Struct({ day: WibDate, stored: Schema.Number })
)

// Each recent day at `now` the archive holds a disclosure of, oldest first,
// as a part of the admin page's read: at most RECENT_DAYS rows a statement,
// counted from those days' index rows alone.
export const recentDisclosureDays = Effect.fnUntraced(function* (
  now: DateTime.DateTime
) {
  const today = yield* wibDateAt(now)
  const from = yield* recentFromOn(today)
  return {
    kinds: [],
    statements: [
      {
        sql:
          "SELECT day, COUNT(DISTINCT disclosure_key) AS disclosures " +
          "FROM disclosure_version WHERE day >= ? AND day <= ? " +
          "GROUP BY day ORDER BY day",
        params: [from, today],
      },
      {
        sql:
          "SELECT day, COUNT(stored_at) AS stored " +
          `FROM disclosure_attachment WHERE ${IN_RANGE} GROUP BY day`,
        params: yield* daysRange(from, today),
      },
    ],
    read: ([versions = [], attachments = []]) =>
      Effect.gen(function* () {
        const stored = new Map(
          (yield* decodeAttachments(attachments)).map((row) => [
            row.day,
            row.stored,
          ])
        )
        return (yield* decodeVersions(versions)).map(({ day, disclosures }) =>
          RecentDayCounts.make({
            date: day,
            disclosures,
            stored: stored.get(day) ?? 0,
          })
        )
      }),
  } satisfies PageRead<ReadonlyArray<RecentDayCounts>>
})
