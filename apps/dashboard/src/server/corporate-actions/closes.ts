// The Day closes around a corporate action's ex-date (spec
// apinrdw/kumora#1113): what the parse checks an action against, and what an
// admin's factor for a held one is computed from.
// Decision: a corporate action applies only when the exchange's previous
// close agrees (apps/dashboard/docs/adr/0192-a-corporate-action-applies-only-when-the-exchange-s-previous-close-agrees.md)
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { decodeRows, jsonChunks } from "../d1.ts"
import { DayCloseDb } from "../day-close/db.ts"

const ExDateCloses = Schema.Struct({
  code: StockCode,
  exDate: WibDate,
  // The code's last close before the ex-date.
  cumClose: Schema.NullOr(Schema.Number),
  // The code's first Day close on or after the ex-date, and the exchange's
  // previous close on it: a code that didn't trade on its ex-date carries
  // that previous close to its next trade.
  tradedOn: Schema.NullOr(WibDate),
  previousClose: Schema.NullOr(Schema.Number),
  exSealed: Schema.Number,
})
export type ExDateCloses = typeof ExDateCloses.Type

// Per action, its closes, in one statement a chunk.
const CLOSES = `SELECT a.value->>0 AS code, a.value->>1 AS exDate,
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

const NewestSealed = Schema.Struct({ day: Schema.NullOr(WibDate) })

interface ExDate {
  readonly code: StockCode
  readonly exDate: WibDate
}

// The newest sealed day, and each action's closes: none for one whose code
// has no Day close at all.
export const readCloses = Effect.fnUntraced(function* (
  actions: ReadonlyArray<ExDate>
) {
  const chunks = yield* jsonChunks(
    actions.map((action) => [action.code, action.exDate])
  )
  const { rows } = yield* (yield* DayCloseDb).batch([
    { sql: "SELECT max(day) AS day FROM sealed_days", params: [] },
    ...chunks.map((chunk) => ({ sql: CLOSES, params: [chunk] })),
  ])
  const [newest] = yield* decodeRows(NewestSealed)(rows[0] ?? [])
  const closes = new Map<string, ExDateCloses>()
  for (const chunk of rows.slice(1))
    for (const row of yield* decodeRows(ExDateCloses)(chunk))
      closes.set(`${row.code} ${row.exDate}`, row)
  return {
    newestSealed: newest?.day ?? null,
    of: (action: ExDate) => closes.get(`${action.code} ${action.exDate}`),
  }
})
