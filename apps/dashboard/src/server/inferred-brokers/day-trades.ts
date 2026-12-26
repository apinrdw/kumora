// A built day's trades of the stocks filed on it, each with its broker codes,
// read once however many ownership changes name the day: a page of chunks at a
// time from the day's object while it is hot, a tape segment at a time from R2
// once it moved. A hot day's hold its walk-filled trades; a cold day's lack
// those of a day the relay recorded, which the move leaves behind, and
// domain/inferred-broker.ts allows for them by the day's broker totals.
import type { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { WorkerEnv } from "@workspace/server"
import { Context, Effect, Layer, Schema } from "effect"

import type { CodedTrade } from "@/domain/inferred-broker"

import {
  type CodedTradeRow,
  type CodedTradesPage,
  codedTradesPath,
} from "../market-live/coded-trades.ts"
import { coldCodedTrades } from "../market-live/cold-tape.ts"
import { stripDays } from "../market-live/day-calls.ts"

// A day's trades couldn't be read.
class DayTradesUnread extends Schema.TaggedError<DayTradesUnread>()(
  "DayTradesUnread",
  { message: Schema.String }
) {}

// A trade's numbers in `figures`: time, price and lots; -1 for no time.
const FIGURES = 3
// Its names' indexes in `names`: board, buyer and seller.
const NAMES = 3
// The trades a stock's first block holds, and the most any does.
const FIRST_ROOM = 256
const MOST_ROOM = 65_536

// Some of a stock's trades, `figures` and `names` its columns.
interface Block {
  count: number
  readonly figures: Float64Array
  readonly names: Uint16Array
}

// Holds the trades of a day's filed stocks as columns of numbers, 30 bytes a
// trade, and hands each back whole as it is read. As an object a trade takes
// over 100 bytes, past the Worker's memory on a busy day when every stock is
// filed. A stock's columns are blocks, each half the size of all before it
// up to MOST_ROOM, so none is copied to grow, which would hold a busy
// stock's day twice.
export const makeDayTrades = Effect.sync(() => {
  const stocks = new Map<StockCode, Array<Block>>()
  const names: Array<string> = []
  const indexes = new Map<string, number>()
  const indexOf = (name: string) => {
    const known = indexes.get(name)
    if (known !== undefined) return known
    indexes.set(name, names.length)
    return names.push(name) - 1
  }
  const blockOf = (code: StockCode) => {
    const blocks = stocks.get(code) ?? []
    if (blocks.length === 0) stocks.set(code, blocks)
    const last = blocks.at(-1)
    if (last !== undefined && last.count * NAMES < last.names.length)
      return last
    const held = blocks.reduce((sum, { count }) => sum + count, 0)
    const room = Math.min(MOST_ROOM, Math.max(FIRST_ROOM, held >> 1))
    const block = {
      count: 0,
      figures: new Float64Array(room * FIGURES),
      names: new Uint16Array(room * NAMES),
    }
    blocks.push(block)
    return block
  }
  const add = ([time, code, price, lots, ...named]: CodedTradeRow) => {
    const block = blockOf(code)
    block.figures.set([time ?? -1, price, lots], block.count * FIGURES)
    block.names.set(named.map(indexOf), block.count * NAMES)
    block.count++
  }
  const of = (code: StockCode): Iterable<CodedTrade> => ({
    *[Symbol.iterator]() {
      for (const block of stocks.get(code) ?? [])
        for (let index = 0; index < block.count; index++) {
          const figure = (at: number) => block.figures[index * FIGURES + at]!
          const name = (at: number) => names[block.names[index * NAMES + at]!]!
          const time = figure(0)
          yield {
            time: time < 0 ? undefined : time,
            price: figure(1),
            lots: figure(2),
            board: name(0) as CodedTrade["board"],
            buyer: name(1) as BrokerCode,
            seller: name(2) as BrokerCode,
          }
        }
    },
  })
  return { add, of }
})
type DayTrades = Pick<Effect.Success<typeof makeDayTrades>, "of">

const eachHotTrade = Effect.fnUntraced(function* (
  day: WibDate,
  codes: ReadonlySet<StockCode>,
  take: (trade: CodedTradeRow) => void
) {
  const object = (yield* WorkerEnv).TRADING_DAY.getByName(day)
  let after = -1
  for (;;) {
    const path = yield* codedTradesPath(codes, after)
    const response = yield* Effect.tryPromise((): Promise<Response> =>
      object.fetch(new URL(path, "https://trading-day.invalid"))
    )
    if (!response.ok)
      return yield* new DayTradesUnread({
        message: `The trading day answered ${response.status}`,
      })
    // Read without a decode: the object built it from its own rows, and a
    // page can hold 64,000.
    const page = yield* Effect.tryPromise(
      () => response.json() as Promise<CodedTradesPage>
    )
    page.trades.forEach(take)
    if (page.last === null) return
    after = page.last
  }
})

// Reads a built day's trades of some stocks. A day that moves to R2 while its
// object is read fails, and the next try finds it cold.
export class DayTradesSource extends Context.Service<
  DayTradesSource,
  {
    readonly read: (
      day: WibDate,
      codes: ReadonlySet<StockCode>
    ) => Effect.Effect<DayTrades, unknown>
  }
>()("dashboard/inferred-brokers/DayTradesSource") {}

export const recordedDayTrades = Layer.effect(
  DayTradesSource,
  Effect.gen(function* () {
    const env = yield* WorkerEnv
    return DayTradesSource.of({
      read: (day, codes) =>
        Effect.gen(function* () {
          const trades = yield* makeDayTrades
          const days = yield* stripDays
          if (!days.some((row) => row.day === day && row.cold))
            yield* eachHotTrade(day, codes, trades.add)
          else if (
            !(yield* coldCodedTrades(env.DAYS_BUCKET, day, codes, trades.add))
          )
            return yield* new DayTradesUnread({
              message: "R2 holds no tape of the day",
            })
          return trades
        }).pipe(Effect.provideService(WorkerEnv, env)),
    })
  })
)
