import { describe, expect, it } from "@effect/vitest"
import {
  StockCode,
  WibDate,
  type RecordedBubbles,
  type RecordedDay,
  type ViewerDown,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { applyBubbles, applyMessage, makeMarketFlow } from "@/lib/bubbles"
import { ihsgChange, marketStrip } from "@/lib/market-strip"

const T0 = Date.parse("2026-11-16T03:00:00Z")

// A code that traded one minute: `value` Rp in `frequency` trades, last at
// `last`.
const traded = (
  code: string,
  value: number,
  frequency: number,
  last: number,
  previousClose?: number
): RecordedBubbles["codes"][number] => ({
  code: StockCode.make(code),
  ...(previousClose === undefined ? {} : { previousClose }),
  day: [value, value / (last * 100), frequency, 0, 0],
  minutes: [[T0, value, value / (last * 100), frequency, 0, 0, last]],
})

describe("the header strip's market figures", () => {
  it.effect(
    "sums the day's value and frequency over every code, and puts each code in Up, Down or Unchanged against its previous close",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        yield* applyBubbles(flow, {
          settledBefore: T0,
          codes: [
            traded("BBCA", 5e9, 120, 9_300, 9_250),
            traded("BBRI", 2e9, 80, 4_100, 4_150),
            traded("TLKM", 1e9, 30, 3_000, 3_000),
            traded("GOTO", 4e8, 900, 70, 68),
            // No previous close known: in the sums, not in the counts.
            traded("NEWS", 1e8, 10, 500),
          ],
        })
        const strip = yield* marketStrip(flow)
        expect(strip.value).toBe(8.5e9)
        expect(strip.frequency).toBe(1_140)
        expect(strip.breadth.up.map((row) => row.code).sort()).toEqual([
          "BBCA",
          "GOTO",
        ])
        expect(strip.breadth.down.map((row) => row.code)).toEqual(["BBRI"])
        expect(strip.breadth.unchanged.map((row) => row.code)).toEqual(["TLKM"])
      })
  )

  it.effect(
    "gives each Breadth row its last, change, change %, value, volume in lots and frequency",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        yield* applyBubbles(flow, {
          settledBefore: T0,
          // 5e9 Rp at 10,000 is 500,000 shares: 5,000 lots.
          codes: [traded("BBCA", 5e9, 120, 10_000, 9_500)],
        })
        const {
          breadth: { up },
        } = yield* marketStrip(flow)
        expect(up).toHaveLength(1)
        const [row] = up
        expect(row).toMatchObject({
          code: "BBCA",
          last: 10_000,
          change: 500,
          value: 5e9,
          volume: 5_000,
          frequency: 120,
        })
        expect(row?.changePercent).toBeCloseTo(5.263, 3)
      })
  )

  it.effect(
    "leaves a code with no trade today, or no previous close, out of every group",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        yield* applyBubbles(flow, {
          settledBefore: T0,
          codes: [
            traded("NEWS", 1e8, 10, 500),
            {
              code: StockCode.make("IDLE"),
              previousClose: 1_000,
              day: [0, 0, 0, 0, 0],
              minutes: [],
            },
          ],
        })
        const { breadth } = yield* marketStrip(flow)
        expect(breadth).toEqual({ up: [], down: [], unchanged: [] })
      })
  )

  it.effect(
    "moves a code to Down once its last price crosses under its previous close",
    () =>
      Effect.gen(function* () {
        const flow = yield* makeMarketFlow()
        yield* applyBubbles(flow, {
          settledBefore: T0,
          codes: [traded("BBCA", 5e9, 120, 9_300, 9_250)],
        })
        expect((yield* marketStrip(flow)).breadth.up).toHaveLength(1)
        yield* applyBubbles(flow, {
          settledBefore: T0 + 60_000,
          codes: [
            {
              ...traded("BBCA", 5e9, 120, 9_300, 9_250),
              day: [6e9, 6e9 / 920_000, 130, 0, 0],
              minutes: [
                [T0, 5e9, 5e9 / 930_000, 120, 0, 0, 9_300],
                [T0 + 60_000, 1e9, 1e9 / 920_000, 10, 0, 0, 9_200],
              ],
            },
          ],
        })
        const { breadth } = yield* marketStrip(flow)
        expect(breadth.up).toEqual([])
        expect(breadth.down.map((row) => row.code)).toEqual(["BBCA"])
      })
  )

  it.effect("is all zeros before the day's first trade", () =>
    Effect.gen(function* () {
      const flow = yield* makeMarketFlow()
      expect(yield* marketStrip(flow)).toEqual({
        value: 0,
        frequency: 0,
        breadth: { up: [], down: [], unchanged: [] },
      })
    })
  )
})

const day = (date: string, close?: number): RecordedDay => ({
  day: WibDate.make(date),
  ...(close === undefined
    ? {}
    : { ihsg: { close, change: 0, changePercent: 0 } }),
  trades: 1,
  gap: false,
})

// A viewer message the Worker sent `at`, carrying `baselineVolumes` when
// given.
const viewerSnapshot = (
  at: number,
  baselineVolumes?: Record<string, number>
): ViewerDown => ({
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
  ...(baselineVolumes === undefined ? {} : { baselineVolumes }),
})
const viewerDelta = (
  at: number,
  baselineVolumes?: Record<string, number>
): ViewerDown => ({
  _tag: "Delta",
  at: DateTime.makeUnsafe(at),
  tape: [],
  candles: [],
  ...(baselineVolumes === undefined ? {} : { baselineVolumes }),
})

describe("a Breadth row's Relative volume", () => {
  // BBCA traded 5,000 lots, TLKM about 3,333.
  const twoCodes = Effect.gen(function* () {
    const flow = yield* makeMarketFlow()
    yield* applyBubbles(flow, {
      settledBefore: T0,
      codes: [
        traded("BBCA", 5e9, 120, 10_000, 9_500),
        traded("TLKM", 1e9, 30, 3_000, 3_100),
      ],
    })
    return flow
  })
  const rvolOf = (flow: Parameters<typeof marketStrip>[0], code: string) =>
    Effect.map(marketStrip(flow), ({ breadth }) =>
      [...breadth.up, ...breadth.down].find((row) => row.code === code)
    ).pipe(Effect.map((row) => row?.rvol))

  it.effect(
    "is the code's volume over the baseline volume the snapshot sent, and none for a code it left out",
    () =>
      Effect.gen(function* () {
        const flow = yield* twoCodes
        yield* applyMessage(flow, viewerSnapshot(T0, { BBCA: 2_000 }))
        expect(yield* rvolOf(flow, "BBCA")).toBe(2.5)
        expect(yield* rvolOf(flow, "TLKM")).toBeUndefined()
      })
  )

  it.effect(
    "follows a delta's baseline volumes, and keeps them through a delta without any",
    () =>
      Effect.gen(function* () {
        const flow = yield* twoCodes
        yield* applyMessage(flow, viewerSnapshot(T0, { BBCA: 2_000 }))
        yield* applyMessage(flow, viewerDelta(T0 + 1_000, { BBCA: 4_000 }))
        expect(yield* rvolOf(flow, "BBCA")).toBe(1.25)
        yield* applyMessage(flow, viewerDelta(T0 + 2_000))
        expect(yield* rvolOf(flow, "BBCA")).toBe(1.25)
      })
  )

  it.effect("is none for every code after a snapshot with none", () =>
    Effect.gen(function* () {
      const flow = yield* twoCodes
      yield* applyMessage(flow, viewerSnapshot(T0, { BBCA: 2_000 }))
      yield* applyMessage(flow, viewerSnapshot(T0 + 1_000))
      expect(yield* rvolOf(flow, "BBCA")).toBeUndefined()
    })
  )
})

describe("IHSG's change", () => {
  const today = WibDate.make("2026-11-16")

  it.effect("is against the last sealed day's IHSG close", () =>
    Effect.gen(function* () {
      const days = [day("2026-11-13", 7_000), day("2026-11-12", 7_500)]
      expect(yield* ihsgChange(7_070, days, today)).toBeCloseTo(1)
    })
  )

  it.effect(
    "skips a sealed day that recorded no IHSG close, and never compares with today",
    () =>
      Effect.gen(function* () {
        const days = [
          day("2026-11-16", 9_999),
          day("2026-11-13"),
          day("2026-11-12", 7_000),
        ]
        expect(yield* ihsgChange(6_930, days, today)).toBeCloseTo(-1)
      })
  )

  it.effect("is unknown with no sealed day to compare with", () =>
    Effect.gen(function* () {
      expect(yield* ihsgChange(7_000, [], today)).toBeUndefined()
    })
  )
})
