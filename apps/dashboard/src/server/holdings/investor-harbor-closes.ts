// Investor Harbor's closes (spec apinrdw/kumora#790, "Rupiah values"): what
// each stock in view closed at on the day the map is drawn as of, by the
// broker totals' candles.
import { StockCode } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { BrokerTotalsDb } from "../broker-totals/db.ts"
import type { Statement } from "../d1.ts"
import {
  type Budgeted,
  DAY_ROWS,
  drawable,
  type InvestorHarborRead,
  storedRows,
} from "./investor-harbor-schema.ts"

const CloseRow = Schema.Struct({ stock_code: StockCode, close: Schema.Number })

// The candles of `days`, at most `count` of them, through candles_by_day, and
// only of built days: a day without its built-days row reads as a gap,
// whatever candles it holds. A day's candles are a thousand or so; no parse
// caps them, so `LIMIT` does, and what it cuts is the oldest day's.
//
// Decision: a stake is valued at the as-of day's close, and no other
// (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
const closesSql = (days: string, count: number) =>
  ({
    sql: `SELECT day, code AS stock_code, close FROM candles
  WHERE day IN (${days}) AND ${drawable({ code: "code" })}
  ORDER BY day DESC, code
  LIMIT ${count * DAY_ROWS}`,
    rows: count * DAY_ROWS,
  }) satisfies Budgeted

// The built days read beside the map. A day's above-5% list normally comes
// the next trading day and is parsed that evening. Just before, two days are
// built after the map's, so its day is the third newest. When a list comes
// later, the map's day is older and read alone.
const NEWEST_DAYS = 3

const NEWEST_SQL = closesSql(
  `SELECT day FROM built_days ORDER BY day DESC LIMIT ${NEWEST_DAYS}`,
  NEWEST_DAYS
)
const DAY_SQL = closesSql("SELECT day FROM built_days WHERE day = ?1", 1)

type CloseRows = ReadonlyArray<Record<string, unknown>>

const closeRows = Effect.fnUntraced(function* (statement: Statement) {
  const {
    rows: [rows = []],
  } = yield* (yield* BrokerTotalsDb).batch([statement])
  return rows
})

// The closes are in another database than the holdings: a failed read of
// them is logged and leaves the map without values.
const orNone = <A, E, R>(closes: Effect.Effect<ReadonlyArray<A>, E, R>) =>
  Effect.catchCause(closes, (cause) =>
    Effect.logError("Investor Harbor's closes not read", cause).pipe(
      Effect.as(undefined)
    )
  )

// The candles of the newest built days, read beside the map, whose day isn't
// known yet; undefined when their read fails.
export const newestCloses = orNone(closeRows({ ...NEWEST_SQL, params: [] }))

// The closes of `read`'s stocks on its day, from `newest`, or read alone when
// the day is older than every one there: a custodian focus's too, whose
// selected holder's details value its holding as a stock's or holder's map
// does. A day `newest` skips, or newer than all of it, isn't built.
export const closesInView = Effect.fnUntraced(function* (
  {
    day,
    focus,
    links,
    hops,
  }: Pick<InvestorHarborRead, "day" | "focus" | "links" | "hops">,
  newest: CloseRows | undefined
): Effect.fn.Return<InvestorHarborRead["closes"], never, BrokerTotalsDb> {
  if (day === undefined || focus === undefined || newest === undefined)
    return []
  const inView = new Set<unknown>([...links, ...hops].map(({ code }) => code))
  if (inView.size === 0) return []
  const closes = yield* Effect.gen(function* () {
    const rows = newest.every((row) => String(row.day) > day)
      ? yield* closeRows({ ...DAY_SQL, params: [day] })
      : newest
    // Before the decode: most rows are of another day or stock.
    return yield* storedRows(CloseRow)(
      rows.filter((row) => row.day === day && inView.has(row.stock_code))
    )
  }).pipe(orNone, Effect.annotateLogs({ day }))
  return (closes ?? []).map(({ stock_code, close }) => ({
    code: stock_code,
    close,
  }))
})
