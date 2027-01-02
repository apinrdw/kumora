// The Day closes around a corporate action's ex-date (spec
// apinrdw/kumora#1113): what the parse checks an action against, and what an
// admin's factor for a held one is computed from.
// Decision: a corporate action applies only when the exchange's previous
// close agrees (apps/dashboard/docs/adr/0192-a-corporate-action-applies-only-when-the-exchange-s-previous-close-agrees.md)
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { tradingDayBefore } from "@/lib/trading-days"

import { decodeRows, jsonChunks } from "../d1.ts"
import { DayCloseDb } from "../day-close/db.ts"

const ExDateCloses = Schema.Struct({
  code: StockCode,
  exDate: WibDate,
  // The code's last Day close before the ex-date.
  cumDay: Schema.NullOr(WibDate),
  cumClose: Schema.NullOr(Schema.Number),
  // The code's first Day close on or after the ex-date, and the exchange's
  // previous close on it: a code that didn't trade on its ex-date carries
  // that previous close to its next trade.
  tradedOn: Schema.NullOr(WibDate),
  previousClose: Schema.NullOr(Schema.Number),
  exSealed: Schema.Number,
})
type ExDateCloses = typeof ExDateCloses.Type

// Per action, its closes, in one statement a chunk.
const CLOSES = `SELECT a.value->>0 AS code, a.value->>1 AS exDate,
  (SELECT day FROM day_close
    WHERE code = a.value->>0 AND day < a.value->>1
    ORDER BY day DESC LIMIT 1) AS cumDay,
  (SELECT last FROM day_close
    WHERE code = a.value->>0 AND day < a.value->>1
    ORDER BY day DESC LIMIT 1) AS cumClose,
  (SELECT day FROM day_close
    WHERE code = a.value->>0 AND day >= a.value->>1
    ORDER BY day LIMIT 1) AS tradedOn,
  (SELECT previous_close FROM day_close
    WHERE code = a.value->>0 AND day >= a.value->>1
    ORDER BY day LIMIT 1) AS previousClose,
  EXISTS (SELECT 1 FROM sealed_days WHERE day = a.value->>1) AS exSealed
FROM json_each(?) AS a`

const SealedDay = Schema.Struct({ day: WibDate })

// Whether every trading day from `from` up to `until`, `until` left out, is
// sealed. Past the baked schedule nobody can tell, so no.
const sealedThrough = Effect.fnUntraced(function* (
  sealed: ReadonlySet<WibDate>,
  from: WibDate,
  until: WibDate
) {
  let day = yield* tradingDayBefore(until)
  while (day !== undefined && day >= from) {
    if (!sealed.has(day)) return false
    day = yield* tradingDayBefore(day)
  }
  return day !== undefined
})

// Decision: a corporate action applies only when the exchange's previous
// close agrees (apps/dashboard/docs/adr/0192-a-corporate-action-applies-only-when-the-exchange-s-previous-close-agrees.md)
//
// The code may have traded on a day that isn't sealed, so a close from the
// far side of one is no close around the ex-date (apinrdw/kumora#1500).
const withoutGaps = Effect.fnUntraced(function* (
  row: ExDateCloses,
  sealed: ReadonlySet<WibDate>
) {
  const { cumDay, tradedOn, exDate } = row
  const cum = cumDay !== null && (yield* sealedThrough(sealed, cumDay, exDate))
  const ex =
    tradedOn !== null &&
    (tradedOn === exDate || (yield* sealedThrough(sealed, exDate, tradedOn)))
  return {
    ...row,
    cumClose: cum ? row.cumClose : null,
    previousClose: ex ? row.previousClose : null,
  }
})

interface ExDate {
  readonly code: StockCode
  readonly exDate: WibDate
}

// The newest sealed day, and each action's closes, a close null when an
// unsealed trading day lies between it and the ex-date.
export const readCloses = Effect.fnUntraced(function* (
  actions: ReadonlyArray<ExDate>
) {
  const chunks = yield* jsonChunks(
    actions.map((action) => [action.code, action.exDate])
  )
  const { rows } = yield* (yield* DayCloseDb).batch([
    { sql: "SELECT day FROM sealed_days ORDER BY day", params: [] },
    ...chunks.map((chunk) => ({ sql: CLOSES, params: [chunk] })),
  ])
  const days = (yield* decodeRows(SealedDay)(rows[0] ?? [])).map(
    ({ day }) => day
  )
  const sealed = new Set(days)
  const closes = new Map<string, ExDateCloses>()
  for (const chunk of rows.slice(1))
    for (const row of yield* decodeRows(ExDateCloses)(chunk))
      closes.set(`${row.code} ${row.exDate}`, yield* withoutGaps(row, sealed))
  return {
    newestSealed: days.at(-1) ?? null,
    of: (action: ExDate) => closes.get(`${action.code} ${action.exDate}`),
  }
})
