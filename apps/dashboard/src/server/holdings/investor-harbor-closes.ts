// Investor Harbor's closes (spec apinrdw/kumora#790, "Rupiah values"): what
// each stock in view closed at on the day the map is drawn as of, by the
// broker totals' candles.
import { StockCode, type WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { BrokerTotalsDb } from "../broker-totals/db.ts"
import {
  type Budgeted,
  DAY_ROWS,
  drawable,
  type InvestorHarborRead,
  storedRows,
} from "./investor-harbor-schema.ts"

const CloseRow = Schema.Struct({ stock_code: StockCode, close: Schema.Number })

// One day's candles, through candles_by_day, and only of a built day: a day
// without its built-days row reads as a gap, whatever candles it holds. A
// day's candles are a thousand or so; no parse caps them, so `LIMIT` does.
//
// Decision: a stake is valued at the as-of day's close, and no other
// (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
const CLOSES_SQL = {
  sql: `SELECT code AS stock_code, close FROM candles
  WHERE day = (SELECT day FROM built_days WHERE day = ?1)
    AND ${drawable({ code: "code" })}
  ORDER BY code
  LIMIT ${DAY_ROWS}`,
  rows: DAY_ROWS,
} satisfies Budgeted

const closesOf = Effect.fnUntraced(function* (day: WibDate) {
  const {
    rows: [closes = []],
  } = yield* (yield* BrokerTotalsDb).batch([{ ...CLOSES_SQL, params: [day] }])
  return (yield* storedRows(CloseRow)(closes)).map(({ stock_code, close }) => ({
    code: stock_code,
    close,
  }))
})

// The day's closes. They are in another database than the holdings: a
// failed read of them leaves the map, or the Day's holder moves, without
// values.
export const closesOn = (day: WibDate) =>
  closesOf(day).pipe(
    Effect.catchCause((cause) =>
      Effect.logError("Investor Harbor's closes not read", cause).pipe(
        Effect.annotateLogs({ day }),
        Effect.as([])
      )
    )
  )

// The closes of `read`'s stocks: a custodian focus's too, whose selected
// holder's details value its holding as a stock's or holder's map does.
export const closesInView = Effect.fnUntraced(function* ({
  day,
  focus,
  links,
  hops,
}: Pick<
  InvestorHarborRead,
  "day" | "focus" | "links" | "hops"
>): Effect.fn.Return<InvestorHarborRead["closes"], never, BrokerTotalsDb> {
  if (day === undefined || focus === undefined) return []
  const inView = new Set([...links, ...hops].map(({ code }) => code))
  if (inView.size === 0) return []
  return (yield* closesOn(day)).filter(({ code }) => inView.has(code))
})
