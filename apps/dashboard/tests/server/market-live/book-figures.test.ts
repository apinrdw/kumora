// The books' figures through the trading-day object (spec apinrdw/kumora#974,
// "Figures"): trades go in through the ingest socket, time moves only by
// TestClock, and every page holds, for each code it selected or watches, the
// sums of that code's candles as it holds them, open trades included, so its
// VWAP is the footprint chart's.
import { assert, describe, it } from "@effect/vitest"
import {
  StockCode,
  decodeViewerDown,
  type BookFigures,
  type Candle,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { TestClock } from "effect/testing"

import { ajaibTrade, stockbitTrade, tradingDay } from "./day-harness"
import { doubleField, messageField, stringField, varintField } from "./protobuf"
import { memorySql } from "./sql"

const UNTR = StockCode.make("UNTR")
const BBCA = StockCode.make("BBCA")
const IHSG = StockCode.make("IHSG")

const at = (time: string) =>
  TestClock.setTime(Date.parse(`2026-11-09T${time}+07:00`))

type Day = Effect.Success<ReturnType<typeof tradingDay>>
type Page = Effect.Success<ReturnType<Day["viewer"]>>

// What a page holds from every message it was sent: each code's book figures
// and candles, as the page replaces its copies.
const held = Effect.fnUntraced(function* (socket: Page) {
  let figures = new Map<StockCode, BookFigures>()
  const candles = new Map<string, Candle>()
  for (const text of socket.sent) {
    const message = yield* decodeViewerDown(text)
    if (message._tag === "Snapshot") figures = new Map()
    for (const each of message.bookFigures ?? []) figures.set(each.code, each)
    if (message._tag === "Delta")
      for (const code of message.droppedBookFigures ?? []) figures.delete(code)
    for (const candle of message.candles)
      candles.set(
        `${candle.code} ${DateTime.toEpochMillis(candle.minute)}`,
        candle
      )
  }
  return { figures, candles: [...candles.values()] }
})

// The sums of `code`'s candles.
const sumsOf = (candles: ReadonlyArray<Candle>, code: StockCode) => {
  const sums = { value: 0, volume: 0, buyValue: 0, sellValue: 0 }
  for (const candle of candles) {
    if (candle.code !== code) continue
    sums.value += candle.value
    sums.volume += candle.volume
    sums.buyValue += candle.buyValue
    sums.sellValue += candle.sellValue
  }
  return sums
}

const figuresOf = (figures: BookFigures | undefined) =>
  figures === undefined
    ? undefined
    : {
        value: figures.value,
        volume: figures.volume,
        buyValue: figures.buyValue,
        sellValue: figures.sellValue,
      }

// IHSG's `liveprice` frame as of `time`.
const indexPrice = (time: string, last: number, shares: number) =>
  Uint8Array.from(
    messageField(9, [
      ...stringField(1, "IHSG"),
      ...doubleField(2, last),
      ...doubleField(3, shares),
      ...doubleField(7, 10),
      ...stringField(11, `2026-11-09T${time}+07:00`),
      ...doubleField(14, last * shares),
      ...varintField(18, 1),
    ])
  )

describe("the books' figures", () => {
  it.effect(
    "on every page equal the sums of the candles the selecting page holds, after each delta",
    () =>
      Effect.gen(function* () {
        yield* at("08:58:30.000")
        const day = yield* tradingDay()
        // A selects UNTR; B watches it beside BBCA.
        const a = yield* day.viewer("UNTR")
        const b = yield* day.viewer("BBCA", undefined, ["UNTR"])
        const steps: ReadonlyArray<
          readonly [string, string, Effect.Effect<void, unknown>]
        > = [
          [
            "08:59:00.000",
            "the opening auction's match, with no side",
            day.trades([
              stockbitTrade({
                number: 1,
                time: "08:58:00",
                price: 1000,
                lots: 10,
              }),
            ]),
          ],
          [
            "09:00:01.000",
            "a buy and a sell",
            day.trades([
              stockbitTrade({
                number: 2,
                time: "09:00:01",
                price: 1005,
                lots: 3,
                side: "buy",
              }),
              stockbitTrade({
                number: 3,
                time: "09:00:01",
                price: 995,
                lots: 2,
                side: "sell",
              }),
            ]),
          ],
          [
            "09:00:02.000",
            "a negotiated trade, which no candle counts",
            day.trades([
              stockbitTrade({
                number: 4,
                time: "09:00:02",
                price: 900,
                lots: 500,
                board: "NG",
              }),
            ]),
          ],
          [
            "09:00:03.000",
            "a trade Stockbit sent without a side",
            day.trades([
              stockbitTrade({
                number: 5,
                time: "09:00:03",
                price: 1010,
                lots: 4,
              }),
            ]),
          ],
          [
            "09:00:04.000",
            "Ajaib's copy of it, a buy, inside its merge window",
            day.ajaibTrades([
              ajaibTrade({
                number: 5,
                time: "09:00:03",
                price: 1010,
                lots: 4,
                side: "buy",
              }),
            ]),
          ],
          ["09:00:20.000", "every trade settled", Effect.void],
          [
            "09:01:00.000",
            "a sell in the next minute",
            day.trades([
              stockbitTrade({
                number: 6,
                time: "09:01:00",
                price: 1000,
                lots: 1,
                side: "sell",
              }),
            ]),
          ],
        ]
        const wrong: Array<string> = []
        for (const [time, step, run] of steps) {
          yield* at(time)
          yield* run
          yield* TestClock.adjust("300 millis")
          const want = sumsOf((yield* held(a)).candles, UNTR)
          for (const [name, page] of [
            ["A", a],
            ["B", b],
          ] as const) {
            const got = figuresOf((yield* held(page)).figures.get(UNTR))
            if (JSON.stringify(got) !== JSON.stringify(want))
              wrong.push(
                `after ${step}, ${name} holds ${JSON.stringify(got)}, not ${JSON.stringify(want)}`
              )
          }
        }
        assert.deepStrictEqual(wrong, [], "every page held the candles' sums")
        assert.deepStrictEqual(
          figuresOf((yield* held(b)).figures.get(UNTR)),
          {
            // 10×1000 + 3×1005 + 2×995 + 4×1010 + 1×1000 lots, in rupiah.
            value: 2_004_500,
            volume: 20,
            buyValue: 705_500,
            sellValue: 299_000,
          },
          "the auction match and the negotiated trade add no side"
        )
        assert.isFalse(
          (yield* held(b)).figures.has(BBCA),
          "a code with no trade has none"
        )
      })
  )

  it.effect(
    "a fresh snapshot carries the same figures, after a restart too",
    () =>
      Effect.gen(function* () {
        yield* at("09:00:00.000")
        const sql = memorySql()
        const day = yield* tradingDay(sql)
        yield* day.trades([
          stockbitTrade({
            number: 1,
            time: "09:00:00",
            price: 1000,
            lots: 2,
            side: "buy",
          }),
        ])
        // Past the merge window and the minute's flush.
        yield* at("09:01:10.000")
        yield* TestClock.adjust("300 millis")
        yield* day.trades([
          stockbitTrade({
            number: 2,
            time: "09:01:10",
            price: 1010,
            lots: 1,
            side: "sell",
          }),
        ])
        const page = yield* day.viewer("BBCA", undefined, ["UNTR"])
        const want = {
          value: 301_000,
          volume: 3,
          buyValue: 200_000,
          sellValue: 101_000,
        }
        assert.deepStrictEqual(
          figuresOf((yield* held(page)).figures.get(UNTR)),
          want,
          "the open trade counts"
        )
        yield* at("09:02:20.000")
        yield* TestClock.adjust("300 millis")
        const restarted = yield* tradingDay(sql)
        const after = yield* restarted.viewer("UNTR")
        assert.deepStrictEqual(
          figuresOf((yield* held(after)).figures.get(UNTR)),
          want,
          "a restarted object reads them from the stored candles"
        )
      })
  )

  it.effect.each(["NG", "TN"] as const)(
    "a page drops them when a merge moves the code's last regular-board trade to %s",
    (board) =>
      Effect.gen(function* () {
        yield* at("09:00:00.000")
        const day = yield* tradingDay()
        // A selects UNTR; B watches it beside BBCA.
        const a = yield* day.viewer("UNTR")
        const b = yield* day.viewer("BBCA", undefined, ["UNTR"])
        // Ajaib's copy comes first, on the regular board.
        yield* day.ajaibTrades([
          ajaibTrade({
            number: 1,
            time: "09:00:00",
            price: 1000,
            lots: 2,
            side: "buy",
          }),
        ])
        yield* TestClock.adjust("5300 millis")
        for (const page of [a, b])
          assert.isTrue(
            (yield* held(page)).figures.has(UNTR),
            "the regular-board trade gives figures"
          )
        // Stockbit's copy, inside the merge window, puts it on another board.
        yield* at("09:00:07.000")
        yield* day.trades([
          stockbitTrade({
            number: 1,
            time: "09:00:00",
            price: 1000,
            lots: 2,
            side: "buy",
            board,
          }),
        ])
        yield* TestClock.adjust("300 millis")
        const fresh = yield* day.viewer("UNTR")
        for (const [name, page] of [
          ["A", a],
          ["B", b],
          ["a fresh page", fresh],
        ] as const)
          assert.isFalse(
            (yield* held(page)).figures.has(UNTR),
            `${name} holds no figures`
          )
      })
  )

  it.effect("an index has none", () =>
    Effect.gen(function* () {
      yield* at("09:00:00.000")
      const day = yield* tradingDay()
      const page = yield* day.viewer("IHSG", undefined, ["UNTR"])
      yield* day.frames([indexPrice("09:00:00", 7000, 1_000_000)])
      yield* at("09:00:30.000")
      yield* day.frames([indexPrice("09:00:30", 7010, 2_000_000)])
      yield* TestClock.adjust("300 millis")
      const { figures, candles } = yield* held(page)
      assert.isAbove(
        candles.filter((candle) => candle.code === IHSG).length,
        0,
        "IHSG has candles"
      )
      assert.isFalse(figures.has(IHSG))
    })
  )
})
