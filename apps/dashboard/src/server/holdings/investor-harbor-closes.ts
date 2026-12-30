// Investor Harbor's closes (spec apinrdw/kumora#790, "Rupiah values"): what
// each stock in view closed at on the day the map is drawn as of, by the
// broker totals' candles, and the splits its lists may not count yet.
import { StockCode, type WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import type { ShareSplit } from "@/domain/share-splits"

import { BrokerTotalsDb } from "../broker-totals/db.ts"
import { readSplits } from "../corporate-actions/store.ts"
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

// The closes and the splits are each in another database than the holdings:
// a failed read of either is logged, and the map is drawn without values.
const orNone = <A, E, R>(
  what: "closes" | "splits",
  read: Effect.Effect<ReadonlyArray<A>, E, R>
) =>
  Effect.catchCause(read, (cause) =>
    Effect.logError(`Investor Harbor's ${what} not read`, cause).pipe(
      Effect.as(undefined)
    )
  )

// The candles of the newest built days, read beside the map, whose day isn't
// known yet; undefined when their read fails.
export const newestCloses = orNone(
  "closes",
  closeRows({ ...NEWEST_SQL, params: [] })
)

// Every stock's splits, read beside the map as the closes are; undefined when
// their read fails.
export const newestSplits = orNone("splits", readSplits)

// The closes of `inView`'s stocks on `day`, from `newest`, or read alone when
// the day is older than every one there; undefined when that read fails. A day
// `newest` skips, or newer than all of it, isn't built.
const closesInView = (
  day: WibDate,
  inView: ReadonlySet<unknown>,
  newest: CloseRows
) =>
  Effect.gen(function* () {
    const rows = newest.every((row) => String(row.day) > day)
      ? yield* closeRows({ ...DAY_SQL, params: [day] })
      : newest
    // Before the decode: most rows are of another day or stock.
    const closes = yield* storedRows(CloseRow)(
      rows.filter((row) => row.day === day && inView.has(row.stock_code))
    )
    return closes.map(({ stock_code, close }) => ({ code: stock_code, close }))
  }).pipe((read) => orNone("closes", read), Effect.annotateLogs({ day }))

const NOT_READ = { closes: "not read", splits: [] } as const

// What values `read`'s stakes: its stocks' closes, and the splits of those
// that have one. Neither without the other: a close alone would value old
// shares at a new price. A custodian focus has them too, whose selected
// holder's details value its holding as a stock's or holder's map does.
export const pricedInView = Effect.fnUntraced(function* (
  {
    day,
    focus,
    links,
    hops,
  }: Pick<InvestorHarborRead, "day" | "focus" | "links" | "hops">,
  newest: CloseRows | undefined,
  splits: ReadonlyArray<ShareSplit> | undefined
): Effect.fn.Return<
  Pick<InvestorHarborRead, "closes" | "splits">,
  never,
  BrokerTotalsDb
> {
  const inView = new Set<unknown>([...links, ...hops].map(({ code }) => code))
  if (day === undefined || focus === undefined || inView.size === 0)
    return { closes: [], splits: [] }
  if (newest === undefined || splits === undefined) return NOT_READ
  const closes = yield* closesInView(day, inView, newest)
  if (closes === undefined) return NOT_READ
  const priced = new Set(closes.map(({ code }) => code))
  return { closes, splits: splits.filter(({ code }) => priced.has(code)) }
})
