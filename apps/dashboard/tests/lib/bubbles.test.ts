import { describe, expect, it } from "@effect/vitest"
import {
  BUBBLE_MINUTES,
  StockCode,
  TradeNumber,
  type Candle,
  type RecordedBubbles,
  type RunningTrade,
  type ViewerDown,
} from "@workspace/relay"
import { Config, DateTime, Effect } from "effect"

import {
  applyBubbles,
  applyCandles,
  applyMessage,
  applyTrades,
  bubbleLabel,
  bubbleRadius,
  bubbleScale,
  bubbleTone,
  bubblesOf,
  makeMarketFlow,
  missingFromBackfill,
  sizeFigure,
  windowEnd,
  type LabelLine,
  type MarketFlow,
} from "@/lib/bubbles"
import {
  BUBBLE_WINDOWS,
  SIZE_METRICS,
  type BubbleView,
  type BubbleWindow,
  type SizeMetric,
} from "@/lib/bubble-view"
import { marketStrip } from "@/lib/market-strip"

// 10:00:00 WIB on a trading day.
const T0 = Date.parse("2026-11-16T03:00:00Z")
const MIN = 60_000

const VIEW: BubbleView = {
  size: "value",
  colour: "delta",
  window: "5m",
  top: 100,
}

// A body minute: [minute, value, volume, frequency, buy, sell, close].
const minute = (
  at: number,
  value: number,
  close: number,
  buy = 0,
  sell = 0
): RecordedBubbles["codes"][number]["minutes"][number] => [
  at,
  value,
  value / (close * 100),
  1,
  buy,
  sell,
  close,
]

const body = (
  codes: ReadonlyArray<{
    code: string
    previousClose?: number
    minutes: RecordedBubbles["codes"][number]["minutes"]
  }>,
  settledBefore = T0
): RecordedBubbles => ({
  settledBefore,
  codes: codes.map(({ code, previousClose, minutes }) => {
    const sum = (i: 1 | 2 | 3 | 4 | 5) =>
      minutes.reduce((total, row) => total + row[i], 0)
    return {
      code: StockCode.make(code),
      ...(previousClose === undefined ? {} : { previousClose }),
      day: [sum(1), sum(2), sum(3), sum(4), sum(5)],
      minutes,
    }
  }),
})

describe("minute windows", () => {
  it.effect(
    "5m is the current minute so far and the four before it, stepping at the minute",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        yield* applyBubbles(
          flow,
          body([
            {
              code: "BBCA",
              minutes: [
                minute(T0 - 5 * MIN, 1_000, 100),
                minute(T0 - 4 * MIN, 2_000, 100),
                minute(T0, 4_000, 100),
              ],
            },
          ])
        )
        const at = (end: number) =>
          Effect.map(bubblesOf(flow, VIEW, end), (shown) =>
            shown.map((bubble) => [bubble.code, bubble.value])
          )
        // 10:00:30: 09:56 to 10:00, so 09:55 is out.
        expect(yield* at(T0 + 30_000)).toEqual([["BBCA", 6_000]])
        // 10:03:59: 09:59 to 10:03, the last minute 09:56 left at 10:01.
        expect(yield* at(T0 + 3 * MIN + 59_000)).toEqual([["BBCA", 4_000]])
        // 10:05:00: only 10:01 onwards, so nothing traded in the window.
        expect(yield* at(T0 + 5 * MIN)).toEqual([])
      })
  )
})

const candle = (
  code: string,
  at: number,
  figures: {
    value: number
    close: number
    frequency: number
    buyValue?: number
    sellValue?: number
  }
): Candle => ({
  code: StockCode.make(code),
  minute: DateTime.makeUnsafe(at),
  open: figures.close,
  high: figures.close,
  low: figures.close,
  close: figures.close,
  volume: figures.value / (figures.close * 100),
  value: figures.value,
  buyValue: figures.buyValue ?? 0,
  sellValue: figures.sellValue ?? 0,
  frequency: figures.frequency,
})

let tradeNumber = 1
const trade = (
  code: string,
  at: number,
  figures: {
    price: number
    lots: number
    side?: "buy" | "sell" | "none"
    board?: "RG" | "TN" | "NG"
    number?: number
  }
): RunningTrade => ({
  tradeNumber: TradeNumber.make(String(figures.number ?? tradeNumber++)),
  time: DateTime.makeUnsafe(at),
  code: StockCode.make(code),
  price: figures.price,
  lots: figures.lots,
  side: figures.side ?? "buy",
  board: figures.board ?? "RG",
  feeds: ["Ajaib"],
})

// A delta the Worker sent `at`, carrying `candles`.
const delta = (at: number, candles: ReadonlyArray<Candle>): ViewerDown => ({
  _tag: "Delta",
  at: DateTime.makeUnsafe(at),
  tape: [],
  candles,
})

const snapshot = (at: number): ViewerDown => ({
  _tag: "Snapshot",
  at: DateTime.makeUnsafe(at),
  selected: StockCode.make("IHSG"),
  tape: [],
  candles: [],
  footprints: [],
  conditions: {
    phase: "session-1",
    relayOnline: true,
    feeds: { Stockbit: "live", Ajaib: "live" },
    gaps: [],
  },
})

const valuesAt = (flow: MarketFlow, view: BubbleView, end: number) =>
  Effect.map(bubblesOf(flow, view, end), (shown) =>
    shown.map((bubble) => [bubble.code, bubble.value])
  )

describe("the 30s window", () => {
  it.effect("rolls by the second over the tape's regular-board trades", () =>
    Effect.gen(function* () {
      const flow = yield* makeMarketFlow()
      yield* applyTrades(flow, [
        trade("BBCA", T0 + 1_500, { price: 100, lots: 1 }),
        trade("BBCA", T0 + 20_000, { price: 100, lots: 2 }),
        // Not the regular board: left out.
        trade("BBCA", T0 + 20_000, { price: 100, lots: 50, board: "NG" }),
      ])
      const view = { ...VIEW, window: "30s" } as const
      expect(yield* valuesAt(flow, view, T0 + 30_999)).toEqual([
        ["BBCA", 30_000],
      ])
      // At 10:00:31 the trade at 10:00:01 has left.
      expect(yield* valuesAt(flow, view, T0 + 31_000)).toEqual([
        ["BBCA", 20_000],
      ])
      expect(yield* valuesAt(flow, view, T0 + 50_000)).toEqual([])
    })
  )

  it.effect("counts a trade once when a snapshot's tape repeats it", () =>
    Effect.gen(function* () {
      const flow = yield* makeMarketFlow()
      const once = trade("BBCA", T0, { price: 100, lots: 1 })
      yield* applyTrades(flow, [once])
      yield* applyTrades(flow, [once])
      expect(
        yield* valuesAt(flow, { ...VIEW, window: "30s" }, T0 + 1_000)
      ).toEqual([["BBCA", 10_000]])
    })
  )

  it.effect(
    "takes a repeated trade's corrected side and second in place of its first copy",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        // Ajaib's copy first, then Stockbit's: the other side, a moment later.
        yield* applyTrades(flow, [
          trade("BBCA", T0 + 999, { price: 100, lots: 1, number: 7 }),
        ])
        yield* applyTrades(flow, [
          trade("BBCA", T0 + 1_000, {
            price: 100,
            lots: 1,
            side: "sell",
            number: 7,
          }),
        ])
        // 10:00:01 to 10:00:30: the corrected second only.
        const [bubble] = yield* bubblesOf(
          flow,
          { ...VIEW, window: "30s" },
          T0 + 30_999
        )
        expect(bubble).toMatchObject({
          value: 10_000,
          frequency: 1,
          buyValue: 0,
          sellValue: 10_000,
        })
      })
  )

  it.effect(
    "moves a repeated trade whose copy corrects only its stock code",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        yield* applyTrades(flow, [
          trade("BBCA", T0 + 1_000, { price: 100, lots: 1, number: 7 }),
        ])
        yield* applyTrades(flow, [
          trade("BBRI", T0 + 1_000, { price: 100, lots: 1, number: 7 }),
        ])
        expect(
          yield* valuesAt(flow, { ...VIEW, window: "30s" }, T0 + 30_999)
        ).toEqual([["BBRI", 10_000]])
      })
  )

  it.effect(
    "closes a second a corrected trade left at the trade still in it",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        yield* applyTrades(flow, [
          trade("BBCA", T0 + 100, { price: 100, lots: 1, number: 7 }),
          trade("BBCA", T0 + 900, { price: 105, lots: 1, number: 8 }),
        ])
        yield* applyTrades(flow, [
          trade("BBCA", T0 + 1_000, { price: 105, lots: 1, number: 8 }),
        ])
        // 10:00:01 to 10:00:30, against 10:00:00's close: trade 7's 100.
        const [bubble] = yield* bubblesOf(
          flow,
          { ...VIEW, window: "30s" },
          T0 + 30_999
        )
        expect(bubble?.change).toBeCloseTo(5)
      })
  )

  it.effect(
    "drops a counted trade whose later copy is off the regular board, and counts it again once back on",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        const view = { ...VIEW, window: "30s" } as const
        yield* applyTrades(flow, [
          trade("BBCA", T0 + 1_000, { price: 100, lots: 1, number: 7 }),
          trade("BBCA", T0 + 2_000, { price: 100, lots: 2, number: 8 }),
        ])
        // Stockbit names trade 8 a cash-board trade.
        yield* applyTrades(flow, [
          trade("BBCA", T0 + 2_000, {
            price: 100,
            lots: 2,
            number: 8,
            board: "TN",
          }),
        ])
        expect(yield* valuesAt(flow, view, T0 + 5_000)).toEqual([
          ["BBCA", 10_000],
        ])
        yield* applyTrades(flow, [
          trade("BBCA", T0 + 2_000, { price: 100, lots: 2, number: 8 }),
        ])
        expect(yield* valuesAt(flow, view, T0 + 5_000)).toEqual([
          ["BBCA", 30_000],
        ])
      })
  )

  it.effect("changes against the price 30 s before", () =>
    Effect.gen(function* () {
      const flow = yield* makeMarketFlow()
      yield* applyTrades(flow, [
        trade("BBCA", T0, { price: 100, lots: 1 }),
        trade("BBCA", T0 + 40_000, { price: 103, lots: 1 }),
      ])
      const [bubble] = yield* bubblesOf(
        flow,
        { ...VIEW, window: "30s" },
        T0 + 41_000
      )
      expect(bubble?.change).toBeCloseTo(3)
    })
  )
})

describe("the day window", () => {
  it.effect(
    "is the backfill's totals plus each delta minute over the backfill's copy",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        yield* applyBubbles(
          flow,
          body([
            {
              code: "BBCA",
              previousClose: 100,
              minutes: [minute(T0 - MIN, 1_000, 100), minute(T0, 2_000, 101)],
            },
          ])
        )
        // The body's 10:00 is missing its last trades; 10:01 is new.
        yield* applyCandles(flow, [
          candle("BBCA", T0, { value: 2_500, close: 101, frequency: 2 }),
          candle("BBCA", T0 + MIN, { value: 700, close: 102, frequency: 1 }),
        ])
        const [bubble] = yield* bubblesOf(
          flow,
          { ...VIEW, window: "D" },
          T0 + MIN
        )
        expect(bubble?.value).toBe(4_200)
        expect(bubble?.change).toBeCloseTo(2)
      })
  )

  it.effect(
    "counts nothing twice when a reconnect's backfill comes after the deltas",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        // Deltas first, as on a socket that opened before the GET answered.
        yield* applyCandles(flow, [
          candle("BBCA", T0, { value: 2_000, close: 100, frequency: 2 }),
          candle("BBCA", T0 + MIN, { value: 500, close: 100, frequency: 1 }),
        ])
        // The backfill built before 10:01 and before 10:00's last trade.
        const older = body([
          {
            code: "BBCA",
            minutes: [minute(T0 - MIN, 1_000, 100), minute(T0, 1_200, 100)],
          },
        ])
        yield* applyBubbles(flow, older)
        // The same one again, as a second reconnect may answer.
        yield* applyBubbles(flow, older)
        const at = T0 + MIN
        expect(yield* valuesAt(flow, { ...VIEW, window: "D" }, at)).toEqual([
          ["BBCA", 3_500],
        ])
        expect(yield* valuesAt(flow, VIEW, at)).toEqual([["BBCA", 3_500]])
      })
  )

  it.effect(
    "closes at a late trade's minute older than the kept ones when the code keeps none newer",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        yield* applyBubbles(
          flow,
          body([
            {
              code: "BBCA",
              previousClose: 100,
              minutes: [minute(T0, 10_000, 100)],
            },
          ])
        )
        // An hour and more on, another code's trade lets 10:00 and 10:01
        // go; a late BBCA trade then lands in 10:01 at 120.
        const later = T0 + (BUBBLE_MINUTES + 1) * MIN
        yield* applyCandles(flow, [
          candle("TLKM", later, { value: 10_000, close: 100, frequency: 1 }),
          candle("BBCA", T0 + MIN, { value: 12_000, close: 120, frequency: 1 }),
        ])
        const [bubble] = (yield* bubblesOf(
          flow,
          { ...VIEW, window: "D", top: "all" },
          later
        )).filter((shown) => shown.code === "BBCA")
        expect(bubble?.last).toBe(120)
        expect(bubble?.dayChange).toBeCloseTo(20)
        const { breadth } = yield* marketStrip(flow)
        expect(breadth.up.map((row) => row.code)).toEqual(["BBCA"])
        expect(breadth.down).toEqual([])
      })
  )

  it.effect(
    "goes back to the minute before a late trade older than the kept ones once a correction empties its minute",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        const opening = {
          code: "BBCA",
          previousClose: 100,
          minutes: [minute(T0, 10_000, 100)],
        }
        yield* applyBubbles(flow, body([opening]))
        const later = T0 + (BUBBLE_MINUTES + 1) * MIN
        yield* applyMessage(
          flow,
          delta(T0 + 1, [
            candle("TLKM", later, { value: 10_000, close: 100, frequency: 1 }),
            candle("BBCA", T0 + MIN, {
              value: 12_000,
              close: 120,
              frequency: 1,
            }),
          ])
        )
        // The late trade moves off the regular board: its minute empties.
        yield* applyMessage(flow, {
          ...delta(T0 + 2, []),
          footprints: [
            {
              code: StockCode.make("BBCA"),
              minute: DateTime.makeUnsafe(T0 + MIN),
              cells: [],
            },
          ],
        })
        const shownLast = Effect.map(
          bubblesOf(flow, { ...VIEW, window: "D", top: "all" }, later),
          (shown) => shown.find((bubble) => bubble.code === "BBCA")
        )
        expect((yield* shownLast)?.last).toBeUndefined()
        expect(yield* missingFromBackfill(flow)).toBe(true)
        yield* applyBubbles(
          flow,
          body(
            [
              opening,
              {
                code: "TLKM",
                previousClose: 100,
                minutes: [minute(later, 10_000, 100)],
              },
            ],
            T0 + 3
          )
        )
        const settled = yield* shownLast
        expect(settled?.value).toBe(10_000)
        expect(settled?.last).toBe(100)
        expect(settled?.dayChange).toBe(0)
        expect(yield* missingFromBackfill(flow)).toBe(false)
      })
  )

  it.effect("has no change, and colours grey, with no previous close", () =>
    Effect.gen(function* () {
      const flow = yield* makeMarketFlow()
      yield* applyBubbles(
        flow,
        body([{ code: "BBCA", minutes: [minute(T0, 1_000, 100)] }])
      )
      const view = { ...VIEW, window: "D", colour: "change" } as const
      const [bubble] = yield* bubblesOf(flow, view, T0)
      expect(bubble?.change).toBeUndefined()
      expect(yield* bubbleTone(bubble!, view)).toBeUndefined()
    })
  )
})

describe("Buy/Sell delta % and price change %", () => {
  it.effect("delta is buy less sell over their sum, and 0 with neither", () =>
    Effect.gen(function* () {
      const flow = yield* makeMarketFlow()
      yield* applyCandles(flow, [
        candle("BBCA", T0, {
          value: 1_000,
          close: 100,
          frequency: 3,
          buyValue: 600,
          sellValue: 200,
        }),
        candle("BBRI", T0, { value: 500, close: 100, frequency: 1 }),
      ])
      const shown = yield* bubblesOf(flow, VIEW, T0)
      expect(shown.map((bubble) => [bubble.code, bubble.buySellDelta])).toEqual(
        [
          ["BBCA", 50],
          ["BBRI", 0],
        ]
      )
      expect(yield* bubbleTone(shown[0]!, VIEW)).toBeCloseTo(0.5)
    })
  )

  it.effect(
    "change compares the last price with the close of the minute before the window",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        yield* applyBubbles(
          flow,
          body([
            {
              code: "BBCA",
              previousClose: 50,
              minutes: [
                minute(T0 - 5 * MIN, 1_000, 200),
                minute(T0 - 2 * MIN, 1_000, 210),
                minute(T0, 1_000, 205),
              ],
            },
          ])
        )
        const view = { ...VIEW, colour: "change" } as const
        const at = (window: BubbleWindow) =>
          Effect.map(
            bubblesOf(flow, { ...view, window }, T0 + 10_000),
            ([bubble]) => bubble?.change
          )
        // 5m starts at 09:56: the minute before is 09:55's 200.
        expect(yield* at("5m")).toBeCloseTo(2.5)
        // 1m starts at 10:00: the last close before is 09:58's 210.
        expect(yield* at("1m")).toBeCloseTo(-2.381, 2)
        // 15m starts before every minute held: the previous close.
        expect(yield* at("15m")).toBeCloseTo(310)
      })
  )

  it.effect(
    "change of a thin code compares with its last close before the minutes kept",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        // BBCA last traded 100 minutes ago, past the 61 minutes kept.
        yield* applyBubbles(
          flow,
          body([
            {
              code: "BBCA",
              previousClose: 50,
              minutes: [
                minute(T0 - 100 * MIN, 1_000, 200),
                minute(T0, 1_000, 210),
              ],
            },
          ])
        )
        const view = { ...VIEW, colour: "change" } as const
        const at = (window: BubbleWindow) =>
          Effect.map(
            bubblesOf(flow, { ...view, window }, T0 + 10_000),
            ([bubble]) => bubble?.change
          )
        expect(yield* at("1m")).toBeCloseTo(5)
        expect(yield* at("1h")).toBeCloseTo(5)
        // A later candle moves the market on; the close before still holds.
        yield* applyCandles(flow, [
          candle("BBCA", T0 + 70 * MIN, { value: 1, close: 220, frequency: 1 }),
        ])
        const [bubble] = yield* bubblesOf(
          flow,
          { ...view, window: "1m" },
          T0 + 70 * MIN
        )
        expect(bubble?.change).toBeCloseTo(4.762, 2)
      })
  )

  it.effect("change colours over its window's range, clamped", () =>
    Effect.gen(function* () {
      const bubble = {
        code: StockCode.make("BBCA"),
        value: 1,
        volume: 1,
        frequency: 1,
        buyValue: 0,
        sellValue: 0,
        buySellDelta: 0,
        change: 1.5,
        dayChange: undefined,
        last: 1,
        size: 1,
      }
      const tone = (window: BubbleWindow, change: number) =>
        bubbleTone({ ...bubble, change }, { ...VIEW, colour: "change", window })
      expect(yield* tone("30s", 0.3)).toBeCloseTo(0.5)
      expect(yield* tone("1m", -0.5)).toBeCloseTo(-0.5)
      expect(yield* tone("5m", 1)).toBeCloseTo(0.5)
      expect(yield* tone("15m", 1.5)).toBeCloseTo(0.5)
      expect(yield* tone("30m", 2)).toBeCloseTo(0.5)
      expect(yield* tone("1h", 2.5)).toBeCloseTo(0.5)
      expect(yield* tone("D", 4)).toBeCloseTo(0.5)
      expect(yield* tone("5m", -9)).toBe(-1)
    })
  )
})

describe("the universe and Top N", () => {
  it.effect(
    "shows only codes that traded in the window, the top N by the size metric",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        const codes = Array.from({ length: 120 }, (_, i) =>
          candle(`C${String(i).padStart(3, "0")}`, T0, {
            value: 1_000 + i,
            close: 100,
            // Frequency runs the other way from value.
            frequency: 200 - i,
          })
        )
        // Traded before the window only.
        codes.push(
          candle("OLD", T0 - 10 * MIN, { value: 1e9, close: 100, frequency: 1 })
        )
        yield* applyCandles(flow, codes)
        const byValue = yield* bubblesOf(flow, VIEW, T0)
        expect(byValue).toHaveLength(100)
        expect(byValue[0]?.code).toBe("C119")
        expect(byValue.at(-1)?.code).toBe("C020")
        const byFreq = yield* bubblesOf(
          flow,
          { ...VIEW, size: "freq", top: 50 },
          T0
        )
        expect(byFreq).toHaveLength(50)
        expect(byFreq[0]?.code).toBe("C000")
        const all = yield* bubblesOf(flow, { ...VIEW, top: "all" }, T0)
        expect(all).toHaveLength(120)
        expect(all.some((bubble) => bubble.code === "OLD")).toBe(false)
      })
  )

  it.effect("leaves indices out", () =>
    Effect.gen(function* () {
      const flow = yield* makeMarketFlow()
      yield* applyCandles(flow, [
        candle("IHSG", T0, { value: 1e12, close: 7000, frequency: 9 }),
      ])
      expect(yield* bubblesOf(flow, VIEW, T0)).toEqual([])
    })
  )
})

describe("out-of-session window ends", () => {
  it.effect(
    "end now in a session, at the day's last trade outside one, and none before the first trade",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        expect(yield* windowEnd(flow, "session-1", T0)).toBeUndefined()
        yield* applyCandles(flow, [
          candle("BBCA", T0, { value: 1, close: 1, frequency: 1 }),
        ])
        // A candle alone tells only the minute.
        expect(yield* windowEnd(flow, "break", T0 + 2 * MIN)).toEqual({
          end: T0,
          closed: true,
        })
        yield* applyTrades(flow, [
          trade("BBCA", T0 + 58_000, { price: 1, lots: 1 }),
        ])
        for (const phase of ["session-1", "session-2"] as const)
          expect(yield* windowEnd(flow, phase, T0 + 2 * MIN)).toEqual({
            end: T0 + 2 * MIN,
            closed: false,
          })
        for (const phase of [
          "break",
          "pre-closing",
          "post-trading",
          "closed",
        ] as const)
          expect(yield* windowEnd(flow, phase, T0 + 2 * MIN)).toEqual({
            end: T0 + 58_000,
            closed: true,
          })
      })
  )

  it.effect(
    "move back to the trade before when the tape corrects the last one off the board or earlier",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        const before = { price: 100, lots: 1, number: 7 }
        const last = { price: 100, lots: 1, number: 8 }
        yield* applyTrades(flow, [
          trade("BBCA", T0 + MIN - 1_000, before),
          trade("BBCA", T0 + MIN, last),
        ])
        yield* applyTrades(flow, [
          trade("BBCA", T0 + MIN, { ...last, board: "NG" }),
        ])
        expect(yield* windowEnd(flow, "break", T0 + 2 * MIN)).toEqual({
          end: T0 + MIN - 1_000,
          closed: true,
        })
        yield* applyTrades(flow, [
          trade("BBCA", T0 + MIN - 30_000, { ...before }),
        ])
        expect(yield* windowEnd(flow, "break", T0 + 2 * MIN)).toEqual({
          end: T0 + MIN - 30_000,
          closed: true,
        })
      })
  )

  it.effect(
    "move back to the minute before when a delta empties the last minute",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        yield* applyCandles(flow, [
          candle("BBCA", T0, { value: 10_000, close: 100, frequency: 1 }),
          candle("BBCA", T0 + MIN, { value: 10_000, close: 100, frequency: 1 }),
        ])
        yield* applyMessage(flow, {
          ...delta(T0 + 2 * MIN, []),
          footprints: [
            {
              code: StockCode.make("BBCA"),
              minute: DateTime.makeUnsafe(T0 + MIN),
              cells: [],
            },
          ],
        })
        const ended = yield* windowEnd(flow, "break", T0 + 3 * MIN)
        expect(ended).toEqual({ end: T0, closed: true })
        expect(
          yield* valuesAt(flow, { ...VIEW, window: "1m" }, ended!.end)
        ).toEqual([["BBCA", 10_000]])
      })
  )

  it.effect(
    "move back to the trade before when a reconnect's backfill drops the minute a missed correction emptied",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        const before = { price: 100, lots: 1, number: 7 }
        const last = { price: 100, lots: 1, number: 8 }
        yield* applyMessage(flow, {
          ...delta(T0 + MIN + 1_000, [
            candle("BBCA", T0, { value: 10_000, close: 100, frequency: 1 }),
            candle("BBCA", T0 + MIN, {
              value: 10_000,
              close: 100,
              frequency: 1,
            }),
          ]),
          tape: [
            trade("BBCA", T0 + 59_000, before),
            trade("BBCA", T0 + MIN, last),
          ],
        })
        // The socket dropped and missed the delta that moved 10:01's trade
        // off the board; the snapshot's tape carries that copy.
        yield* applyMessage(flow, {
          ...snapshot(T0 + MIN + 5_000),
          tape: [
            trade("BBCA", T0 + 59_000, before),
            trade("BBCA", T0 + MIN, { ...last, board: "NG" }),
          ],
        })
        yield* applyBubbles(
          flow,
          body(
            [
              {
                code: "BBCA",
                previousClose: 100,
                minutes: [minute(T0, 10_000, 100)],
              },
            ],
            T0 + MIN + 6_000
          )
        )
        const ended = yield* windowEnd(flow, "break", T0 + 3 * MIN)
        expect(ended).toEqual({ end: T0 + 59_000, closed: true })
        expect(
          yield* valuesAt(flow, { ...VIEW, window: "1m" }, ended!.end)
        ).toEqual([["BBCA", 10_000]])
      })
  )
})

describe("radii and labels", () => {
  const radiusOf = (...args: Parameters<typeof bubbleRadius>) =>
    Effect.runSync(bubbleRadius(...args))

  it.effect(
    "sizes by the root of the metric to fill about 34 % of the canvas, with a floor",
    () =>
      Effect.gen(function* () {
        const sizes = [400, ...Array.from({ length: 100 }, () => 100)]
        // A desktop's map, where none of them floors.
        const scale = yield* bubbleScale(sizes, 1600, 900, "value")
        const area = sizes.reduce(
          (total, size) => total + Math.PI * radiusOf(scale, size) ** 2,
          0
        )
        expect(area / (1600 * 900)).toBeCloseTo(0.34)
        expect(radiusOf(scale, 400)).toBeCloseTo(2 * radiusOf(scale, 100))
        // At Value's 42.4 px three-line floor the hundred would floor and
        // take more than half the fill, so the floor drops to where they
        // don't, but not past the widest code's 23.2 px.
        expect(scale.minRadius).toBeLessThan(42.4)
        expect(scale.minRadius).toBeGreaterThan(23.2)
        expect(
          (yield* bubbleScale(
            Array.from({ length: 301 }, () => 1),
            1000,
            1000,
            "value"
          )).minRadius
        ).toBe(4)
      })
  )

  it.effect(
    "takes the floored bubbles' area from the larger ones, which shrink",
    () =>
      Effect.gen(function* () {
        // Twenty mid-size codes beside 80 small ones, all of which floor.
        const sizes = [
          ...Array.from({ length: 20 }, () => 10_000),
          ...Array.from({ length: 80 }, () => 1),
        ]
        const scale = yield* bubbleScale(sizes, 1000, 500, "value")
        expect(radiusOf(scale, 1)).toBe(scale.minRadius)
        const mid = radiusOf(scale, 10_000)
        expect(mid).toBeLessThan(scale.maxRadius)
        const unfloored = Math.sqrt((0.34 * 1000 * 500) / (Math.PI * 200_080))
        expect(mid).toBeLessThan(unfloored * 100)
        // The canvas's FILL holds the floored bubbles and the larger ones.
        const area =
          20 * Math.PI * mid ** 2 + 80 * Math.PI * scale.minRadius ** 2
        expect(area / (1000 * 500)).toBeCloseTo(0.34)
      })
  )

  it.effect("keeps the largest bubble within the canvas's height", () =>
    Effect.gen(function* () {
      // One code far larger than the rest, on Market Live Waves' short panel.
      const sizes = [1_000_000, 1, 1]
      const scale = yield* bubbleScale(sizes, 1300, 278, "value")
      expect(2 * radiusOf(scale, 1_000_000)).toBeLessThanOrEqual(278)
    })
  )

  it.effect(
    "caps a bubble's radius at a fifteenth of the canvas's mean side",
    () =>
      Effect.gen(function* () {
        // A phone's map: BBRI and BMRI far larger than the rest, drawn no
        // larger than INET.
        const sizes = [
          1_350,
          1_340,
          394,
          ...Array.from({ length: 97 }, (_, i) => 5 + i),
        ]
        const scale = yield* bubbleScale(sizes, 963, 1690, "value")
        const cap = Math.sqrt(963 * 1690) / 15
        expect(radiusOf(scale, 1_350)).toBeCloseTo(cap)
        expect(radiusOf(scale, 1_340)).toBeCloseTo(cap)
        for (const size of sizes)
          expect(radiusOf(scale, size)).toBeLessThanOrEqual(cap + 1e-9)
      })
  )

  it.effect(
    "scales the whole map down when more than a tenth would reach the cap",
    () =>
      Effect.gen(function* () {
        // A few codes, each of which would fill past the cap.
        const scale = yield* bubbleScale([100, 60, 30, 10], 1600, 1200, "value")
        const cap = Math.sqrt(1600 * 1200) / 15
        expect(radiusOf(scale, 100)).toBeCloseTo(cap)
        expect(radiusOf(scale, 100) / radiusOf(scale, 60)).toBeCloseTo(
          Math.sqrt(100 / 60)
        )
      })
  )

  it.effect("never caps below 60 px, room for a logo and all three lines", () =>
    Effect.gen(function* () {
      // A 2560 px desktop's map pane: a fifteenth of it is about 30 px.
      const scale = yield* bubbleScale([400, 256, 50], 542, 369, "value")
      expect(radiusOf(scale, 400)).toBeCloseTo(60)
      expect(radiusOf(scale, 400) / radiusOf(scale, 256)).toBeCloseTo(20 / 16)
    })
  )

  it.effect("scales every bubble to nothing on a canvas with no room", () =>
    Effect.gen(function* () {
      // A hidden tab's canvas, under the label band.
      expect((yield* bubbleScale([400, 100], 0, -32, "value")).k).toBe(0)
      expect((yield* bubbleScale([400, 100], 390, 0, "value")).k).toBe(0)
    })
  )

  // Each line's width at a 1 px font: four capitals in the map's bold, a
  // metric such as +12.34 % and a size figure such as Rp60.82 M.
  const FOUR_CAPITALS = 2.6
  const WIDTHS = { code: FOUR_CAPITALS, metric: 3.6, figure: 4.9 }
  const written = (radius: number, hasLogo = false, widths = WIDTHS) =>
    Effect.map(bubbleLabel(radius, widths, { hasLogo }), ({ lines, logo }) => ({
      lines: lines.map(({ line }) => line),
      sizes: lines.map(({ size }) => size),
      logo: logo !== undefined,
    }))

  it.effect("writes a four-capital code and nothing else at 18 px", () =>
    Effect.gen(function* () {
      expect(yield* written(18)).toEqual({
        lines: ["code"],
        sizes: [11],
        logo: false,
      })
    })
  )

  it.effect("writes the code and its metric in a bubble of about 30 px", () =>
    Effect.gen(function* () {
      expect(yield* written(30)).toEqual({
        lines: ["code", "metric"],
        sizes: [11, 11],
        logo: false,
      })
    })
  )

  it.effect(
    "gives up the size figure first, then the metric, then the code",
    () =>
      Effect.gen(function* () {
        const shown = []
        for (let radius = 80; radius >= 0; radius -= 0.5)
          shown.push((yield* written(radius)).lines.join(" "))
        expect([...new Set(shown)]).toEqual([
          "code metric figure",
          "code metric",
          "code",
          "",
        ])
      })
  )

  it.effect("writes no line under 11 px at any radius", () =>
    Effect.gen(function* () {
      for (let radius = 0; radius <= 200; radius += 0.25)
        for (const hasLogo of [false, true])
          for (const size of (yield* written(radius, hasLogo)).sizes)
            expect(size).toBeGreaterThanOrEqual(11)
    })
  )

  it.effect("writes nothing in a bubble whose code is too wide at 11 px", () =>
    Effect.gen(function* () {
      // Six wide capitals, like ANDA-W, at 18 px: once shrunk to 7 px.
      expect(yield* written(18, false, { ...WIDTHS, code: 4.6 })).toEqual({
        lines: [],
        sizes: [],
        logo: false,
      })
    })
  )

  // The widest four-capital code's width at a 1 px font in the map's 800
  // Manrope: past WOWS's 3.34 and WMUU's 3.31, measured in Chromium. A copy
  // of WIDEST_CODE in apps/dashboard/src/lib/bubbles.ts.
  const WIDEST_CODE = 3.5

  // The widest labels each Size metric writes, at a 1 px font in the map's
  // Manrope, measured in Chromium with a 0, Manrope's widest digit, in every
  // digit's place: the widest four-capital code, a metric of "▲ 00.00%" and
  // "Rp000.00 M", "000.00 M lots" and "000.00 K trades". A copy of
  // WORST_LABELS in apps/dashboard/src/lib/bubbles.ts.
  const WORST: Record<SizeMetric, Readonly<Record<LabelLine, number>>> = {
    value: { code: WIDEST_CODE, metric: 5.03, figure: 5.8 },
    volume: { code: WIDEST_CODE, metric: 5.03, figure: 6.57 },
    freq: { code: WIDEST_CODE, metric: 5.03, figure: 7.64 },
  }
  const THREE_LINES = ["code", "metric", "figure"]
  // A Top 100 as the market trades it: each code's size its rank's share of
  // the leader's, so the tenth is a tenth of the first.
  const TOP_100 = Array.from({ length: 100 }, (_, i) => 10_000 / (1 + i))
  // A desktop's map with room for that Top 100's three lines: a 5120 px
  // screen's map pane, widened.
  const DESKTOP = [3200, 1600] as const
  // A phone's screen in device pixels: more room than a real Map pane, which
  // sizing measures in CSS pixels, but too little for a Top 100's three lines.
  const CROWDED = [963, 1690] as const

  it.effect(
    "writes all three lines of the worst-case labels in a desktop's smallest bubble",
    () =>
      Effect.gen(function* () {
        for (const metric of SIZE_METRICS) {
          const { minRadius } = yield* bubbleScale(TOP_100, ...DESKTOP, metric)
          expect({
            metric,
            lines: (yield* written(minRadius, false, WORST[metric])).lines,
          }).toEqual({ metric, lines: THREE_LINES })
          // And no larger than the three lines need.
          expect(
            (yield* written(minRadius - 0.5, false, WORST[metric])).lines
          ).not.toEqual(THREE_LINES)
        }
      })
  )

  it.effect(
    "starts Volume's and Frequency's floor above Value's, for their wider figures",
    () =>
      Effect.gen(function* () {
        const floor = (metric: SizeMetric) =>
          Effect.map(
            bubbleScale(TOP_100, ...DESKTOP, metric),
            ({ minRadius }) => minRadius
          )
        // About 42 px for Value, as the spec's estimate put it.
        expect(yield* floor("value")).toBeCloseTo(42.4, 1)
        expect(yield* floor("volume")).toBeGreaterThan(yield* floor("value"))
        expect(yield* floor("freq")).toBeGreaterThan(yield* floor("value"))
      })
  )

  it.effect(
    "lowers a crowded canvas's floor until its floored bubbles take at most half the fill",
    () =>
      Effect.gen(function* () {
        const [width, height] = CROWDED
        for (const metric of SIZE_METRICS) {
          const scale = yield* bubbleScale(TOP_100, width, height, metric)
          const radii = TOP_100.map((size) => radiusOf(scale, size))
          const floored = radii.filter((radius) => radius === scale.minRadius)
          expect(
            (floored.length * Math.PI * scale.minRadius ** 2) /
              (0.34 * width * height)
          ).toBeLessThanOrEqual(0.5)
          // Short of the three lines, but past the widest code.
          expect(scale.minRadius).toBeLessThan(42.4)
          expect(
            (yield* written(scale.minRadius, false, WORST[metric])).lines[0]
          ).toBe("code")
          // The larger codes still differ in size.
          expect(new Set(radii.slice(0, 20)).size).toBeGreaterThanOrEqual(10)
          for (const [i, radius] of radii.entries())
            if (i > 0) expect(radius).toBeLessThanOrEqual(radii[i - 1]!)
        }
      })
  )

  it.effect(
    "holds a real Map pane's Top 100 at the code radius, past half the fill",
    () =>
      Effect.gen(function* () {
        // A 2560 × 1440 desktop's Map pane and a phone's, in CSS pixels.
        for (const [width, height] of [
          [430, 990],
          [340, 545],
        ] as const) {
          const scale = yield* bubbleScale(TOP_100, width, height, "value")
          // The widest four-capital code's radius: about 23.2 px.
          expect(scale.minRadius).toBeCloseTo(23.19, 2)
          const radii = TOP_100.map((size) => radiusOf(scale, size))
          expect(Math.min(...radii)).toBe(scale.minRadius)
          // The owner's call: the code radius holds even when its floored
          // bubbles then take more than half the fill.
          const floored = radii.filter((radius) => radius === scale.minRadius)
          expect(
            (floored.length * Math.PI * scale.minRadius ** 2) /
              (0.34 * width * height)
          ).toBeGreaterThan(0.5)
        }
      })
  )

  it.effect(
    "never lowers the floor past where the widest four-capital code fits",
    () =>
      Effect.gen(function* () {
        const widest = { ...WIDTHS, code: WIDEST_CODE }
        // The floor of old, 18 px, wrote nothing for it.
        expect((yield* written(18, false, widest)).lines).toEqual([])
        // 300 codes on a crowded canvas: no floor leaves half its fill.
        const sizes = Array.from({ length: 300 }, (_, i) => 1 + i)
        for (const metric of SIZE_METRICS) {
          const { minRadius } = yield* bubbleScale(sizes, ...CROWDED, metric)
          expect(yield* written(minRadius, false, widest)).toMatchObject({
            lines: ["code"],
            sizes: [11],
          })
          // Where the code only just fits.
          expect(
            (yield* written(minRadius - 0.5, false, widest)).lines
          ).toEqual([])
        }
      })
  )

  it.effect("keeps a 4 px floor with more than 300 bubbles", () =>
    Effect.gen(function* () {
      const sizes = Array.from({ length: 301 }, (_, i) => 1 + i)
      for (const metric of SIZE_METRICS) {
        expect((yield* bubbleScale(sizes, ...DESKTOP, metric)).minRadius).toBe(
          4
        )
        expect((yield* bubbleScale(sizes, ...CROWDED, metric)).minRadius).toBe(
          4
        )
      }
    })
  )

  it.effect("shrinks a long code to its bubble's width, not below 11 px", () =>
    Effect.gen(function* () {
      // A third of 50 px is 18 px, but seven wide capitals fit at about 15 px.
      const { lines, sizes } = yield* written(50, false, {
        ...WIDTHS,
        code: 5.5,
      })
      expect(lines[0]).toBe("code")
      expect(sizes[0]).toBeGreaterThan(15)
      expect(sizes[0]).toBeLessThan(16)
    })
  )

  it.effect("writes a long code shrunk to exactly its bubble's width", () =>
    Effect.gen(function* () {
      // Seven wide capitals in 36 px fit alone at about 11.1 px, where the
      // code's width and the circle's meet.
      const { lines, sizes } = yield* written(36, false, {
        ...WIDTHS,
        code: 5.5,
      })
      expect(lines).toEqual(["code"])
      expect(sizes[0]).toBeGreaterThan(11)
      expect(sizes[0]).toBeLessThan(11.2)
    })
  )

  it.effect(
    "writes the code whenever it fits alone at 11 px, and never when it overflows",
    () =>
      Effect.gen(function* () {
        // How far an 11 px code overflows 0.86 of the circle's width at the
        // edge of its 1.1 line box; it fits at zero or less.
        const overflow = (radius: number, code: number) =>
          code * 11 -
          2 * 0.86 * Math.sqrt(Math.max(0, radius ** 2 - (11 * 0.55) ** 2))
        const unwritten = []
        for (let code = 1; code <= 9; code += 0.25)
          for (let radius = 0; radius <= 200; radius += 0.125) {
            const over = overflow(radius, code)
            const { lines } = yield* written(radius, false, { ...WIDTHS, code })
            if (over <= 0 && lines[0] !== "code")
              unwritten.push({ radius, code })
            // A hundredth of a pixel is past any rounding.
            if (over > 0.01) expect(lines).toEqual([])
          }
        expect({ unwritten: unwritten.length, first: unwritten[0] }).toEqual({
          unwritten: 0,
          first: undefined,
        })
      })
  )

  it.effect(
    "draws the logo only when the code, metric and figure all fit",
    () =>
      Effect.gen(function* () {
        // At 40 px the three lines fit, but not with a logo above them.
        expect(yield* written(40, true)).toMatchObject({
          lines: ["code", "metric", "figure"],
          logo: false,
        })
        expect((yield* written(80, true)).logo).toBe(true)
        expect((yield* written(80, false)).logo).toBe(false)
        // A bubble that gives up its figure gives up its logo too.
        for (let radius = 0; radius <= 200; radius += 0.5) {
          const label = yield* written(radius, true)
          if (label.logo) expect(label.lines).toHaveLength(3)
        }
      })
  )

  it.effect("stacks the logo and lines apart, inside the bubble", () =>
    Effect.gen(function* () {
      for (let radius = 10; radius <= 200; radius += 0.5) {
        const { lines, logo } = yield* bubbleLabel(radius, WIDTHS, {
          hasLogo: true,
        })
        // Each line's em box, and the logo's square, top to bottom.
        const boxes = lines.map(({ y, size }) => [y - size / 2, y + size / 2])
        if (logo !== undefined) boxes.unshift([logo.y, logo.y + logo.size])
        for (const [i, [top, bottom]] of boxes.entries()) {
          expect(top).toBeGreaterThanOrEqual(-radius)
          expect(bottom).toBeLessThanOrEqual(radius)
          if (i > 0) expect(top).toBeGreaterThanOrEqual(boxes[i - 1]![1]!)
        }
      }
    })
  )

  it.effect("keeps the code's 30 px cap and the lines' 0.58 and 0.5", () =>
    Effect.gen(function* () {
      expect((yield* written(50)).sizes[0]).toBe(18)
      expect((yield* written(120)).sizes).toEqual([30, 17.4, 15])
      expect((yield* written(300, true)).sizes).toEqual([30, 17.4, 15])
    })
  )

  it.effect("writes rupiah as M, B or T and lots and trades as K or M", () =>
    Effect.gen(function* () {
      expect(yield* sizeFigure("value", 2_345_000)).toBe("Rp2.35 M")
      expect(yield* sizeFigure("value", 1_234_567_890)).toBe("Rp1.23 B")
      expect(yield* sizeFigure("value", 3_210_000_000_000)).toBe("Rp3.21 T")
      expect(yield* sizeFigure("volume", 12_500)).toBe("12.50 K lots")
      expect(yield* sizeFigure("volume", 640)).toBe("640 lots")
      expect(yield* sizeFigure("freq", 2_100_000)).toBe("2.10 M trades")
    })
  )
})

describe("an end at a let-go minute", () => {
  it.effect(
    "stays at the minute the flow let go when a correction empties the only newer one, through a backfill",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        const later = T0 + 2 * 60 * MIN
        const second = { price: 110, lots: 1, number: 2 }
        yield* applyMessage(flow, {
          ...delta(T0 + 1_000, [
            candle("BBCA", T0, { value: 10_000, close: 100, frequency: 1 }),
          ]),
          tape: [trade("BBCA", T0, { price: 100, lots: 1, number: 1 })],
        })
        yield* applyMessage(flow, {
          ...delta(later + 1_000, [
            candle("BBCA", later, { value: 11_000, close: 110, frequency: 1 }),
          ]),
          tape: [trade("BBCA", later, second)],
        })
        // A correction moves two hours later's trade off the regular board.
        yield* applyMessage(flow, {
          ...delta(later + 2_000, []),
          tape: [trade("BBCA", later, { ...second, board: "NG" })],
          footprints: [
            {
              code: StockCode.make("BBCA"),
              minute: DateTime.makeUnsafe(later),
              cells: [],
            },
          ],
        })
        const ended = { end: T0, closed: true }
        expect(yield* windowEnd(flow, "break", later + MIN)).toEqual(ended)
        yield* applyBubbles(
          flow,
          body(
            [
              {
                code: "BBCA",
                previousClose: 100,
                minutes: [minute(T0, 10_000, 100)],
              },
            ],
            later + 3_000
          )
        )
        expect(yield* windowEnd(flow, "break", later + MIN)).toEqual(ended)
      })
  )
})

describe("recompute time", () => {
  // The spec's 2 ms holds on a quiet dev machine run alone (about 1.4 ms).
  // Beside other suites it reads 2.0 to 2.8 ms there, and 4.75 ms on CI's
  // two shared cores (PR #436), so a full run holds a looser bound that still
  // fails a gross regression. A change to the recompute runs the spec's bound
  // by hand, from apps/dashboard:
  //   BUBBLES_BUDGET_MS=2 vp exec vitest run --project unit \
  //     tests/lib/bubbles.test.ts -t "900 codes" --silent=false
  // which also prints the timing on its "Recompute" line.
  const budgetMs = Config.Number("BUBBLES_BUDGET_MS").pipe(
    Config.withDefault(8)
  )
  it.live(
    "stays under its budget for 900 codes",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        // A busy hour: 900 codes, each with 60 minutes and a trade in each
        // of the last 30 seconds' tape.
        yield* applyBubbles(
          flow,
          body(
            Array.from({ length: 900 }, (_, i) => ({
              code: `B${String(i).padStart(3, "0")}`,
              previousClose: 100,
              minutes: Array.from({ length: 60 }, (_row, m) =>
                minute(
                  T0 - (59 - m) * MIN,
                  1e6 + i * m,
                  100 + (m % 7),
                  4e5,
                  3e5
                )
              ),
            }))
          )
        )
        yield* applyTrades(
          flow,
          Array.from({ length: 900 * 30 }, (_, i) =>
            trade(
              `B${String(i % 900).padStart(3, "0")}`,
              T0 + (i % 30) * 1000,
              {
                price: 100,
                lots: 1 + (i % 5),
                number: 1_000_000 + i,
              }
            )
          )
        )
        const times: Array<number> = []
        for (const window of BUBBLE_WINDOWS)
          for (let run = 0; run < 20; run++) {
            const started = performance.now()
            // Out of session, so the end is the day's last trade, found
            // afresh as each second's recompute finds it.
            const ends = yield* windowEnd(flow, "break", T0 + 2 * MIN)
            const shown = yield* bubblesOf(
              flow,
              { ...VIEW, window, top: "all" },
              ends!.end + 999
            )
            for (const bubble of shown) yield* bubbleTone(bubble, VIEW)
            times.push(performance.now() - started)
            expect(shown).toHaveLength(900)
          }
        times.sort((a, b) => a - b)
        const median = times[Math.floor(times.length / 2)]!
        yield* Effect.logInfo(
          `Recompute, 900 codes: median ${median.toFixed(2)} ms, worst ${times.at(-1)!.toFixed(2)} ms`
        )
        expect(median).toBeLessThan(yield* budgetMs)
      }),
    10_000
  )
})

describe("day totals a backfill recounts", () => {
  it.effect("wait for one when a candle older than the kept hour changes", () =>
    Effect.gen(function* () {
      const flow = yield* makeMarketFlow()
      const minutes = [minute(T0 - 2 * 60 * MIN, 1_000, 100)]
      for (let m = 60; m >= 0; m--) minutes.push(minute(T0 - m * MIN, 1, 100))
      yield* applyBubbles(
        flow,
        body([{ code: "BBCA", previousClose: 100, minutes }])
      )
      expect(yield* missingFromBackfill(flow)).toBe(false)
      // A relay backfill page brings a trade two hours back.
      yield* applyCandles(flow, [
        candle("BBCA", T0 - 2 * 60 * MIN, {
          value: 2_000,
          close: 100,
          frequency: 2,
        }),
      ])
      expect(yield* missingFromBackfill(flow)).toBe(true)
      yield* applyBubbles(
        flow,
        body([{ code: "BBCA", previousClose: 100, minutes }], T0 + MIN)
      )
      expect(yield* missingFromBackfill(flow)).toBe(false)
    })
  )

  it.effect(
    "keep waiting through a backfill settled before the delta that changed one",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        const minutes = [minute(T0 - 2 * 60 * MIN, 1_000, 100)]
        for (let m = 60; m >= 0; m--) minutes.push(minute(T0 - m * MIN, 1, 100))
        yield* applyBubbles(
          flow,
          body([{ code: "BBCA", previousClose: 100, minutes }])
        )
        yield* applyMessage(
          flow,
          delta(T0 + MIN + 3_000, [
            candle("BBCA", T0 - 2 * 60 * MIN, {
              value: 2_000,
              close: 100,
              frequency: 2,
            }),
          ])
        )
        // Built at 10:01:05, while the late trade was in its merge window.
        yield* applyBubbles(
          flow,
          body([{ code: "BBCA", previousClose: 100, minutes }], T0 + MIN)
        )
        expect(yield* missingFromBackfill(flow)).toBe(true)
        yield* applyBubbles(
          flow,
          body([{ code: "BBCA", previousClose: 100, minutes }], T0 + 2 * MIN)
        )
        expect(yield* missingFromBackfill(flow)).toBe(false)
      })
  )
})

describe("a last price while a recount waits", () => {
  it.effect(
    "is none, not an older minute's from a body settled short of the late trades",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        const minutes = [
          minute(T0, 10_000, 104),
          minute(T0 + 2 * MIN, 10_000, 101),
        ]
        yield* applyBubbles(
          flow,
          body([{ code: "BBCA", previousClose: 100, minutes }])
        )
        // Another code's trade two hours on lets 10:00 to 10:02 go.
        const later = T0 + 2 * 60 * MIN
        yield* applyMessage(
          flow,
          delta(later, [
            candle("TLKM", later, { value: 1_000, close: 10, frequency: 1 }),
          ])
        )
        // A late trade lands in 10:03, then a correction empties it.
        yield* applyMessage(
          flow,
          delta(later + 1_000, [
            candle("BBCA", T0 + 3 * MIN, {
              value: 10_200,
              close: 102,
              frequency: 1,
            }),
          ])
        )
        yield* applyMessage(flow, {
          ...delta(later + 2_000, []),
          footprints: [
            {
              code: StockCode.make("BBCA"),
              minute: DateTime.makeUnsafe(T0 + 3 * MIN),
              cells: [],
            },
          ],
        })
        const last = Effect.map(
          bubblesOf(flow, { ...VIEW, window: "D", top: "all" }, later),
          (shown) => shown.find((bubble) => bubble.code === "BBCA")?.last
        )
        // Built before 10:02's trade settled, as one built in its merge
        // window is.
        yield* applyBubbles(
          flow,
          body(
            [{ code: "BBCA", previousClose: 100, minutes: [minutes[0]!] }],
            T0 + MIN
          )
        )
        expect(yield* last).toBeUndefined()
        yield* applyBubbles(
          flow,
          body([{ code: "BBCA", previousClose: 100, minutes }], later + 3_000)
        )
        expect(yield* last).toBe(101)
      })
  )
})

describe("a late trade in a kept minute the market then lets go", () => {
  it.effect(
    "waits for a backfill settled past it when one settled before it comes",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        yield* applyBubbles(
          flow,
          body([
            {
              code: "BBCA",
              previousClose: 100,
              minutes: [minute(T0, 10_000, 100)],
            },
          ])
        )
        // A late trade lands in 10:00, then, within its merge window,
        // session 2's first trade moves the market two hours on.
        const late = candle("BBCA", T0, {
          value: 20_000,
          close: 100,
          frequency: 2,
        })
        yield* applyMessage(flow, delta(T0 + MIN + 1_000, [late]))
        const later = T0 + 2 * 60 * MIN
        yield* applyMessage(
          flow,
          delta(T0 + MIN + 2_000, [
            candle("BBCA", later, { value: 1_000, close: 10, frequency: 1 }),
          ])
        )
        // Built while the late trade was still in its merge window.
        yield* applyBubbles(
          flow,
          body(
            [
              {
                code: "BBCA",
                previousClose: 100,
                minutes: [minute(T0, 10_000, 100)],
              },
            ],
            T0 + MIN
          )
        )
        expect(yield* missingFromBackfill(flow)).toBe(true)
        yield* applyBubbles(
          flow,
          body(
            [
              {
                code: "BBCA",
                previousClose: 100,
                minutes: [
                  [T0, 20_000, 2, 2, 0, 0, 100],
                  minute(later, 1_000, 10),
                ],
              },
            ],
            T0 + MIN + 10_000
          )
        )
        expect(yield* missingFromBackfill(flow)).toBe(false)
        expect(
          yield* valuesAt(flow, { ...VIEW, window: "D", top: "all" }, later)
        ).toEqual([["BBCA", 21_000]])
      })
  )
})

describe("a backfill after a snapshot", () => {
  it.effect(
    "leaves an earlier socket's minutes until one settled past the snapshot takes them back",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        yield* applyMessage(
          flow,
          delta(T0 + 1_000, [
            candle("BBCA", T0, { value: 2_000, close: 100, frequency: 2 }),
          ])
        )
        yield* applyMessage(flow, snapshot(T0 + 3_000))
        const D = { ...VIEW, window: "D" } as const
        // Settled before the trades the deltas carried.
        yield* applyBubbles(flow, body([], T0 + 500))
        expect(yield* valuesAt(flow, D, T0 + MIN)).toEqual([["BBCA", 2_000]])
        expect(yield* missingFromBackfill(flow)).toBe(true)
        // Settled past the snapshot: a correction the old socket missed
        // took one trade out.
        yield* applyBubbles(
          flow,
          body(
            [
              {
                code: "BBCA",
                previousClose: 100,
                minutes: [minute(T0, 1_000, 100)],
              },
            ],
            T0 + 5_000
          )
        )
        expect(yield* valuesAt(flow, D, T0 + MIN)).toEqual([["BBCA", 1_000]])
        expect(yield* missingFromBackfill(flow)).toBe(false)
      })
  )

  it.effect("leaves out a copy older than one the flow took", () =>
    Effect.gen(function* () {
      const flow = yield* makeMarketFlow()
      yield* applyBubbles(
        flow,
        body([{ code: "BBCA", minutes: [minute(T0, 1_000, 100)] }], T0 + MIN)
      )
      // The browser's copy, from the build before.
      yield* applyBubbles(
        flow,
        body([{ code: "BBCA", minutes: [minute(T0, 500, 100)] }], T0)
      )
      expect(yield* valuesAt(flow, { ...VIEW, window: "D" }, T0 + MIN)).toEqual(
        [["BBCA", 1_000]]
      )
    })
  )
})

describe("codes the backfill hasn't carried", () => {
  it.effect(
    "are the codes first seen in a delta or the tape, until a backfill carries them",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        yield* applyBubbles(
          flow,
          body([
            {
              code: "BBCA",
              previousClose: 100,
              minutes: [minute(T0, 1_000, 100)],
            },
          ])
        )
        expect(yield* missingFromBackfill(flow)).toBe(false)
        // BBRI first trades after the backfill loaded: no previous close yet.
        yield* applyCandles(flow, [
          candle("BBRI", T0 + MIN, { value: 500, close: 100, frequency: 1 }),
        ])
        expect(yield* missingFromBackfill(flow)).toBe(true)
        yield* applyBubbles(
          flow,
          body([
            {
              code: "BBCA",
              previousClose: 100,
              minutes: [minute(T0, 1_000, 100)],
            },
            {
              code: "BBRI",
              previousClose: 98,
              minutes: [minute(T0 + MIN, 500, 100)],
            },
          ])
        )
        expect(yield* missingFromBackfill(flow)).toBe(false)
        const [bubble] = yield* bubblesOf(
          flow,
          { ...VIEW, window: "D", top: "all" },
          T0 + MIN
        ).pipe(Effect.map((shown) => shown.filter((b) => b.code === "BBRI")))
        expect(bubble?.dayChange).toBeCloseTo(2.041, 2)
      })
  )

  it.effect(
    "keep the flow waiting while a carried code has no previous close, until one carries it",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        // No `liveprice` frame had come for BBRI when the body was built.
        yield* applyBubbles(
          flow,
          body([{ code: "BBRI", minutes: [minute(T0, 500, 100)] }])
        )
        expect(yield* missingFromBackfill(flow)).toBe(true)
        yield* applyBubbles(
          flow,
          body([
            {
              code: "BBRI",
              previousClose: 98,
              minutes: [minute(T0, 500, 100)],
            },
          ])
        )
        expect(yield* missingFromBackfill(flow)).toBe(false)
      })
  )
})
