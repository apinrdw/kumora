// The person a register report's row names: a holder, or one the map knows in
// the stock reporting it alone. The one rule of it, for a stock's owners, the
// stocks that report a focus, a focus within a stock and the search.
//
// Decision: a one-word ultimate beneficial owner is matched within its stock
// (apps/dashboard/docs/adr/0161-a-one-word-ultimate-beneficial-owner-is-matched-within-its-stock.md)
import type { StockCode } from "@workspace/relay"
import { Effect, Schema } from "effect"

import type { HolderKey } from "@/domain/holdings"

import type { HolderIn } from "./investor-harbor-drawn-as.ts"
import { leftLines } from "./investor-harbor-off-list.ts"
import { DRAWABLE_HOLDING } from "./investor-harbor-schema.ts"

// Whether the SQL `key` is matched across stocks: not `isOneWord`
// (@/domain/holdings), as SQL can't call it.
export const severalWords = (key: string) => `instr(${key}, ' ') > 0`

const SEVERAL_WORDS = severalWords("holder_key")

// Whether a listing is under a key of one_word in its stock. Both are read once
// into an index: a join of the key alone pairs each stock it is reported in
// with every listing of it.
const OF_ONE_WORD = `holder_key IN (SELECT holder_key FROM one_word)
      AND (stock_code, holder_key) IN (
        SELECT stock_code, holder_key FROM one_word
      )
      AND ${DRAWABLE_HOLDING}`

// The CTE `person`: the rows of the CTE `rows`, each a stock and a key its
// report names, with whether the key is the stock's alone, `within`: one word,
// and none of the stock's holders, on the day or the month or as a name that
// left its list. A repeat block's key is a holder's, whichever it folds into
// (`HolderIn`). After `PERIODS`.
//
// A stored line has no key, so a leaving is found by the names the key is
// listed under in the stock, and each step reads rows once over: no pair of a
// row with each row of another. SQLite writes a CTE out again at each mention,
// and refuses a statement with too many, so Investor Harbor's IN_VIEW, in every
// statement of a focus, takes none of this.
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
export const personsOf = (rows: string) => `
  one_word AS MATERIALIZED (
    SELECT DISTINCT stock_code, holder_key FROM ${rows}
    WHERE NOT (${SEVERAL_WORDS})
  ),
  listed AS MATERIALIZED (
    SELECT stock_code, holder_key, '5%' AS band, holder_name AS name,
      data_date = (SELECT day FROM asof) AS now
    FROM above_5_holder INDEXED BY above_5_holder_by_holder
    WHERE ${OF_ONE_WORD}
    UNION
    SELECT stock_code, holder_key, '1%' AS band, investor_name AS name,
      data_date = (SELECT month FROM band_month) AS now
    FROM above_1_holding INDEXED BY above_1_holding_by_holder
    WHERE ${OF_ONE_WORD}
  ),
  ${leftLines({
    where: "stock_code IN (SELECT stock_code FROM one_word)",
    by: "stock",
  })},
  holder_once AS MATERIALIZED (
    SELECT stock_code, holder_key FROM listed
    WHERE now = 1 OR (stock_code, band, name) IN (
      SELECT stock_code, band, name FROM left_lines
    )
  ),
  person AS MATERIALIZED (
    SELECT *, NOT (${SEVERAL_WORDS}) AND (stock_code, holder_key) NOT IN (
        SELECT stock_code, holder_key FROM holder_once
      ) AS within
    FROM ${rows}
  )`

// What `personIn` reads of a row.
export const PersonFields = { within: Schema.Literals([0, 1]) }

// The key the map knows a row's person by, and the one stock it is of when it
// is none across stocks.
export interface Person {
  readonly holder: HolderKey
  readonly of: StockCode | undefined
}

export const personIn = (holderIn: HolderIn) =>
  Effect.fnUntraced(function* (row: {
    readonly stock_code: StockCode
    readonly holder_key: HolderKey
    readonly within: 0 | 1
  }) {
    return {
      holder:
        (yield* holderIn(row.stock_code, row.holder_key)) ?? row.holder_key,
      of: row.within === 1 ? row.stock_code : undefined,
    } satisfies Person as Person
  })
