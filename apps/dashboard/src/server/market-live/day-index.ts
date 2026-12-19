// The index of recorded days (spec apinrdw/kumora#138, "Seal and the index
// Durable Object"): one row per sealed day, written by that day's object at
// its seal, served as the day strip by one GET. day-index-object.ts adapts it
// to the single index Durable Object. Time is read only through Effect's
// Clock.
import {
  encodeRecordedDay,
  sealInstant,
  wibDateAt,
  type RecordedDay,
  type WibDate,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"

import type { Sql } from "./day-store.ts"

// The next 17:01 WIB after `now`, a minute past a seal, once the seal has
// written its day's row (and its Day close). The strip is cached in the
// browser until then; a retried row can land later and shows on the next
// day's load.
export const nextSealSettled = Effect.fnUntraced(function* (now: DateTime.Utc) {
  const today = DateTime.add(yield* sealInstant(yield* wibDateAt(now)), {
    minutes: 1,
  })
  return DateTime.isLessThan(now, today)
    ? today
    : DateTime.add(today, { days: 1 })
})

export const makeDayIndex = (sql: Sql) =>
  Effect.sync(() => {
    sql.exec(
      "CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, row TEXT NOT NULL) WITHOUT ROWID"
    )
    // Decision: cold days live in a table of their own, not a field of the seal row
    // (apps/dashboard/docs/adr/0075-cold-days-live-in-a-table-of-their-own.md)
    sql.exec(
      "CREATE TABLE IF NOT EXISTS cold_days (day TEXT PRIMARY KEY) WITHOUT ROWID"
    )

    // A day's row, as its seal wrote it; a retried seal replaces it.
    const record = Effect.fnUntraced(function* (day: RecordedDay) {
      const encoded = yield* encodeRecordedDay(day)
      sql.exec("INSERT OR REPLACE INTO days VALUES (?, ?)", day.day, encoded)
    })

    // A day whose move to R2 wrote its manifest (cold-days.ts); marking it
    // again changes nothing.
    const markCold = (day: WibDate) =>
      Effect.sync(() => {
        sql.exec("INSERT OR IGNORE INTO cold_days VALUES (?)", day)
      })

    // Every sealed day, newest first, a cold one carrying `cold`, the strip
    // field `RecordedDay` names in packages/relay/src/recorded-day.ts.
    const strip = Effect.gen(function* () {
      const rows = sql.exec(
        "SELECT CASE WHEN cold_days.day IS NULL THEN days.row ELSE json_set(days.row, '$.cold', json('true')) END AS row FROM days LEFT JOIN cold_days USING (day) ORDER BY days.day DESC"
      )
      const now = yield* DateTime.now
      const expires = yield* nextSealSettled(now)
      const body = `{"days":[${rows.map((row) => String(row.row)).join(",")}]}`
      return new Response(body, {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": `private, max-age=${Math.ceil((DateTime.toEpochMillis(expires) - DateTime.toEpochMillis(now)) / 1000)}`,
        },
      })
    })

    return { record, markCold, strip }
  })
