import { describe, expect, it } from "@effect/vitest"
import { BrokerCode, StockCode, WibDate, type Sector } from "@workspace/relay"
import { Effect } from "effect"

import {
  breadthOf,
  dayInWords,
  dayRangeOf,
  foreignFlowOf,
  foreignLeadersOf,
  gainersAndLosersOf,
  ihsgOf,
  mostActiveOf,
  sectorsOf,
  topBrokersOf,
  type BrokerDayTotal,
  type CodeTotal,
  type DayClose,
  type ForeignFlow,
} from "@/lib/market-summary"

// A Monday; the trading day before is Friday 2026-11-06.
const DAY = WibDate.make("2026-11-09")
const FRIDAY = WibDate.make("2026-11-06")

// A code's Day close at `last`, against `previousClose` when given.
const close = (
  code: string,
  last: number,
  previousClose: number | undefined,
  frequency = 10
): DayClose => ({
  code: StockCode.make(code),
  last,
  ...(previousClose === undefined ? {} : { previousClose }),
  open: last,
  high: last,
  low: last,
  value: last * 100 * frequency,
  volume: frequency,
  frequency,
  regularValue: last * 100 * frequency,
})

describe("Market Summary's Breadth", () => {
  it.effect(
    "counts codes Up, Down and Unchanged against the exchange's previous close",
    () =>
      Effect.gen(function* () {
        const breadth = yield* breadthOf([
          close("BBCA", 8_100, 8_000),
          close("BBRI", 4_100, 4_000),
          close("TLKM", 2_900, 3_000),
          close("ASII", 5_000, 5_000),
          close("UNVR", 2_000, 2_000),
          close("GOTO", 60, 50),
        ])
        expect(breadth).toEqual({ up: 3, down: 1, unchanged: 2 })
      })
  )

  it.effect("leaves out a code with no trade or no previous close", () =>
    Effect.gen(function* () {
      const breadth = yield* breadthOf([
        close("BBCA", 8_100, 8_000),
        // No previous close: a new listing, or a day no frame carried one.
        close("NEWS", 200, undefined),
        // Listed with a frame but no trade.
        close("SLPT", 50, 40, 0),
      ])
      expect(breadth).toEqual({ up: 1, down: 0, unchanged: 0 })
    })
  )
})

describe("Market Summary's IHSG", () => {
  it.effect(
    "changes from the trading day before's close when that day kept one",
    () =>
      Effect.gen(function* () {
        expect(
          yield* ihsgOf(DAY, 7_150, { day: FRIDAY, ihsgClose: 7_000 })
        ).toEqual({ close: 7_150, change: 150, changePercent: 150 / 70 })
      })
  )

  it.effect(
    "has no change when the day before kept no close, or isn't the trading day before",
    () =>
      Effect.gen(function* () {
        expect(yield* ihsgOf(DAY, 7_150, undefined)).toEqual({
          close: 7_150,
        })
        expect(
          yield* ihsgOf(DAY, 7_150, { day: FRIDAY, ihsgClose: undefined })
        ).toEqual({ close: 7_150 })
        // A trading day between them kept no Day close.
        expect(
          yield* ihsgOf(DAY, 7_150, {
            day: WibDate.make("2026-11-05"),
            ihsgClose: 7_000,
          })
        ).toEqual({ close: 7_150 })
      })
  )

  it.effect("is absent when the day kept no IHSG close", () =>
    Effect.gen(function* () {
      expect(
        yield* ihsgOf(DAY, undefined, { day: FRIDAY, ihsgClose: 7_000 })
      ).toBeUndefined()
    })
  )
})

// A code's Day close at `last` against `previousClose`, with its day value.
const traded = (
  code: string,
  last: number,
  previousClose: number | undefined,
  value: number
): DayClose => ({
  ...close(code, last, previousClose, value === 0 ? 0 : 10),
  value,
  regularValue: value,
})

const SECTORS = {
  BBCA: "Financials",
  BBRI: "Financials",
  ADRO: "Energy",
  MEDC: "Energy",
  KLBF: "Healthcare",
} as const

const sectorOf = (code: StockCode) =>
  (SECTORS as Record<string, Sector | undefined>)[code]

describe("Market Summary's Sector change", () => {
  it.effect(
    "weights each sector's codes' change by their day value, with its total value and Breadth",
    () =>
      Effect.gen(function* () {
        const sectors = yield* sectorsOf(
          [
            // +1.25% on Rp3 B and -2.5% on Rp1 B: +0.3125%.
            traded("BBCA", 8_100, 8_000, 3e9),
            traded("BBRI", 3_900, 4_000, 1e9),
            // +5% and unchanged, on equal value: +2.5%.
            traded("ADRO", 2_100, 2_000, 5e8),
            traded("MEDC", 1_000, 1_000, 5e8),
          ],
          sectorOf
        )
        expect(sectors).toEqual([
          {
            sector: "Energy",
            change: 2.5,
            value: 1e9,
            breadth: { up: 1, down: 0, unchanged: 1 },
          },
          {
            sector: "Financials",
            change: 0.3125,
            value: 4e9,
            breadth: { up: 1, down: 1, unchanged: 0 },
          },
        ])
      })
  )

  it.effect(
    "puts codes with no sector under Unclassified, last whatever its change",
    () =>
      Effect.gen(function* () {
        const sectors = yield* sectorsOf(
          [
            traded("GOTO", 55, 50, 2e9),
            traded("BBRI", 3_900, 4_000, 1e9),
            traded("NEWS", 200, 160, 1e9),
          ],
          sectorOf
        )
        expect(sectors).toEqual([
          {
            sector: "Financials",
            change: -2.5,
            value: 1e9,
            breadth: { up: 0, down: 1, unchanged: 0 },
          },
          {
            sector: "Unclassified",
            // +10% on Rp2 B and +25% on Rp1 B.
            change: 15,
            value: 3e9,
            breadth: { up: 2, down: 0, unchanged: 0 },
          },
        ])
      })
  )

  it.effect(
    "leaves a code with no previous close out of the change and Breadth but in the value, and a sector with no change after the rest",
    () =>
      Effect.gen(function* () {
        const sectors = yield* sectorsOf(
          [
            // A new listing: no previous close.
            traded("KLBF", 1_500, undefined, 2e9),
            traded("BBCA", 8_100, 8_000, 1e9),
            traded("BBRI", 4_400, undefined, 3e9),
            // Listed, no trade: no value, so no weight.
            traded("ADRO", 2_000, 2_000, 0),
          ],
          sectorOf
        )
        expect(sectors).toEqual([
          {
            sector: "Financials",
            change: 1.25,
            value: 4e9,
            breadth: { up: 1, down: 0, unchanged: 0 },
          },
          {
            sector: "Energy",
            value: 0,
            breadth: { up: 0, down: 0, unchanged: 0 },
          },
          {
            sector: "Healthcare",
            value: 2e9,
            breadth: { up: 0, down: 0, unchanged: 0 },
          },
        ])
      })
  )
})

// A code's Day close moving from `previousClose` to `last`, with
// `regularValue` rupiah on the regular board and twice that over all boards.
const moved = (
  code: string,
  previousClose: number,
  last: number,
  regularValue = 2e9
): DayClose => ({
  ...close(code, last, previousClose),
  value: regularValue * 2,
  regularValue,
})

const codes = (rows: ReadonlyArray<{ readonly code: string }>) =>
  rows.map(({ code }) => code)

// `rows` names from `first` down: U52, U51, …
const countdown = (letter: string, first: number, rows: number) =>
  Array.from(
    { length: rows },
    (_, i) => `${letter}${String(first - i).padStart(2, "0")}`
  )

describe("Market Summary's Top gainers and Top losers", () => {
  it.effect(
    "holds the 50 codes that rose most and the 50 that fell most, by change %",
    () =>
      Effect.gen(function* () {
        // 52 risers, 1% to 52%, and 52 fallers, -1% to -52%.
        const closes = Array.from({ length: 52 }, (_, i) => [
          moved(`U${String(i + 1).padStart(2, "0")}`, 1_000, 1_010 + i * 10),
          moved(`D${String(i + 1).padStart(2, "0")}`, 1_000, 990 - i * 10),
        ]).flat()
        const { gainers, losers } = yield* gainersAndLosersOf(closes)
        expect(codes(gainers)).toEqual(countdown("U", 52, 50))
        expect(codes(losers)).toEqual(countdown("D", 52, 50))
        expect(gainers[0]).toMatchObject({ last: 1_520, changePercent: 52 })
        expect(losers[0]).toMatchObject({ last: 480, changePercent: -52 })
      })
  )

  it.effect("breaks a tie by code, A to Z", () =>
    Effect.gen(function* () {
      const { gainers, losers } = yield* gainersAndLosersOf([
        moved("TLKM", 1_000, 1_050),
        moved("ASII", 2_000, 2_100),
        moved("BBRI", 4_000, 4_200),
        moved("UNVR", 1_000, 950),
        moved("GOTO", 100, 95),
      ])
      expect(codes(gainers)).toEqual(["ASII", "BBRI", "TLKM"])
      expect(codes(losers)).toEqual(["GOTO", "UNVR"])
    })
  )

  it.effect(
    "counts only codes with at least Rp1 B on the regular board, whatever traded elsewhere",
    () =>
      Effect.gen(function* () {
        const { gainers, losers } = yield* gainersAndLosersOf([
          moved("BBCA", 8_000, 8_100, 1e9),
          // Rp2 B over all boards, a rupiah under the floor on the regular one.
          moved("PUMP", 50, 100, 1e9 - 1),
          moved("BBRI", 4_000, 3_900, 1e9),
          moved("DUMP", 100, 50, 1e9 - 1),
        ])
        expect(codes(gainers)).toEqual(["BBCA"])
        expect(codes(losers)).toEqual(["BBRI"])
      })
  )

  it.effect("leaves out an unchanged code and one with no previous close", () =>
    Effect.gen(function* () {
      const { gainers, losers } = yield* gainersAndLosersOf([
        moved("ASII", 5_000, 5_000),
        { ...close("NEWS", 200, undefined), regularValue: 2e9 },
      ])
      expect(gainers).toEqual([])
      expect(losers).toEqual([])
    })
  )
})

// A code's Day close with these all-board figures.
const active = (
  code: string,
  value: number,
  volume: number,
  frequency: number
): DayClose => ({ ...close(code, 1_000, 1_000), value, volume, frequency })

describe("Market Summary's Most active", () => {
  // Each code leads a different ranking; none is under any floor.
  const closes = [
    active("BBCA", 900e9, 1_000_000, 40_000),
    active("GOTO", 300e9, 90_000_000, 120_000),
    active("BUMI", 200e9, 50_000_000, 150_000),
    active("TLKM", 400e9, 2_000_000, 60_000),
    active("ASII", 400e9, 3_000_000, 60_000),
    // Under Rp1 B: Most active has no floor.
    active("TINY", 5e8, 100, 10),
  ]

  it.effect(
    "ranks by value, by volume in lots and by frequency, ties by code A to Z",
    () =>
      Effect.gen(function* () {
        const { value, volume, frequency } = yield* mostActiveOf(closes)
        expect(codes(value)).toEqual([
          "BBCA",
          "ASII",
          "TLKM",
          "GOTO",
          "BUMI",
          "TINY",
        ])
        expect(codes(volume)).toEqual([
          "GOTO",
          "BUMI",
          "ASII",
          "TLKM",
          "BBCA",
          "TINY",
        ])
        expect(codes(frequency)).toEqual([
          "BUMI",
          "GOTO",
          "ASII",
          "TLKM",
          "BBCA",
          "TINY",
        ])
      })
  )

  it.effect("holds 50 codes, and none that didn't trade", () =>
    Effect.gen(function* () {
      const many = Array.from({ length: 52 }, (_, i) =>
        active(
          `C${String(i + 1).padStart(2, "0")}`,
          (i + 1) * 1e9,
          i + 1,
          i + 1
        )
      )
      const { value, volume, frequency } = yield* mostActiveOf([
        ...many,
        active("SLPT", 0, 0, 0),
      ])
      for (const ranked of [value, volume, frequency])
        expect(codes(ranked)).toEqual(countdown("C", 52, 50))
      expect((yield* mostActiveOf([active("SLPT", 0, 0, 0)])).value).toEqual([])
    })
  )
})

// One code's day with one investor type, in rupiah.
const flow = (
  code: string,
  investorType: "D" | "F",
  buyValue: number,
  sellValue: number
): CodeTotal => ({
  code: StockCode.make(code),
  investorType,
  buyValue,
  sellValue,
})

describe("Market Summary's Foreign flow", () => {
  it.effect(
    "sums the foreign rows into buy, sell, net and the Foreign share, and nets each code",
    () =>
      Effect.gen(function* () {
        const flowed = yield* foreignFlowOf(
          [
            flow("BBCA", "F", 900, 400),
            flow("BBCA", "D", 1_000, 3_080),
            flow("TLKM", "F", 100, 300),
            // Domestic only: no foreign net.
            flow("ASII", "D", 70, 50),
            // Foreign, bought and sold alike: in neither list.
            flow("GOTO", "F", 50, 50),
          ],
          new Set(["BBCA", "ASII", "GOTO"].map((code) => StockCode.make(code)))
        )
        expect(flowed).toStrictEqual({
          buy: 1_050,
          sell: 750,
          net: 300,
          // 1,800 of the 6,000 bought plus sold.
          share: 0.3,
          netBuys: [{ code: "BBCA", net: 500 }],
          netSells: [{ code: "TLKM", net: -200 }],
          // TLKM is in none of the page's other lists.
          nets: { BBCA: 500, GOTO: 0 },
        })
      })
  )

  it.effect("has no Foreign share on a day nothing traded", () =>
    Effect.gen(function* () {
      expect(yield* foreignFlowOf([], new Set())).not.toHaveProperty("share")
    })
  )

  it.effect(
    "lists the 50 largest net buys and net sells, ties by code A to Z",
    () =>
      Effect.gen(function* () {
        // B01..B52 net-buy 1..52; S01..S52 net-sell 1..52; BX ties B52 and
        // AX ties S52.
        const nets = Array.from({ length: 52 }, (_, at) => at + 1)
        const pad = (n: number) => String(n).padStart(2, "0")
        const flowed = yield* foreignFlowOf(
          [
            ...nets.map((n) => flow(`B${pad(n)}`, "F", n, 0)),
            ...nets.map((n) => flow(`S${pad(n)}`, "F", 0, n)),
            flow("BX", "F", 52, 0),
            flow("AX", "F", 0, 52),
          ],
          new Set()
        )
        expect(flowed.netBuys.map(({ code }) => code)).toStrictEqual([
          "B52",
          "BX",
          ...countdown("B", 51, 48),
        ])
        expect(flowed.netSells.map(({ code }) => code)).toStrictEqual([
          "AX",
          ...countdown("S", 52, 49),
        ])
      })
  )
})

// A market whose foreign net is `net`, with these codes' nets.
const foreign = (net: number, nets: Record<string, number>): ForeignFlow => {
  const rows = Object.entries(nets).map(([code, each]) => ({
    code: StockCode.make(code),
    net: each,
  }))
  return {
    buy: 1e12 + net,
    sell: 1e12,
    net,
    netBuys: rows.filter((row) => row.net > 0),
    netSells: rows.filter((row) => row.net < 0),
    nets: {},
  }
}

describe("Market Summary's codes behind the foreign net", () => {
  it.effect.each<[string, ForeignFlow, ReadonlyArray<string>]>([
    ["one code over half", foreign(-100, { BBCA: -51, BBRI: -40 }), ["BBCA"]],
    [
      "exactly half needs one more",
      foreign(-100, { BBCA: -50, BBRI: -1, ASII: -1 }),
      ["BBCA", "BBRI"],
    ],
    [
      "three at most",
      foreign(100, { BBCA: 20, BBRI: 20, ASII: 11 }),
      ["BBCA", "BBRI", "ASII"],
    ],
    [
      "none when three make half or less",
      foreign(100, { BBCA: 20, BBRI: 20, ASII: 10, TLKM: 10 }),
      [],
    ],
    [
      "only the market's own side",
      foreign(-10, { BBCA: 500, BBRI: -400 }),
      ["BBRI"],
    ],
    ["none for a balanced market", foreign(0, {}), []],
  ])("%s", ([, flowed, leaders]) =>
    Effect.gen(function* () {
      expect(yield* foreignLeadersOf(flowed)).toEqual(leaders)
    })
  )
})

const readyPart = <A>(value: A) => ({ state: "ready", value }) as const

describe("Market Summary's day in words", () => {
  const breadth = readyPart({ up: 312, down: 241, unchanged: 187 })
  const building = { state: "building" } as const

  it.effect.each<[string, Parameters<typeof dayInWords>[1], string]>([
    [
      "the move, then the money with the codes behind it",
      {
        ihsg: readyPart({ close: 7_214, change: 60, changePercent: 0.84 }),
        breadth,
        foreignFlow: readyPart(
          foreign(-412e9, { BBCA: -182e9, BBRI: -96e9, BMRI: -61e9 })
        ),
      },
      "IHSG rose 0.84% on Rp10,470 B traded, with 312 codes up and 241 down. Foreign investors net sold Rp412 B, led by BBCA and BBRI.",
    ],
    [
      "a fall, and a net spread over many codes",
      {
        ihsg: readyPart({ close: 7_000, change: -84, changePercent: -1.19 }),
        breadth: readyPart({ up: 1, down: 500, unchanged: 0 }),
        foreignFlow: readyPart(foreign(90e9, { BBCA: 10e9 })),
      },
      "IHSG fell 1.19% on Rp10,470 B traded, with 1 code up and 500 down. Foreign investors net bought Rp90 B.",
    ],
    [
      "only the move while broker totals build",
      {
        ihsg: readyPart({ close: 7_214, change: 0.1, changePercent: 0.001 }),
        breadth,
        foreignFlow: building,
      },
      "IHSG closed flat on Rp10,470 B traded, with 312 codes up and 241 down.",
    ],
    [
      "the close when the day before kept none",
      { ihsg: readyPart({ close: 7_214.52 }), breadth, foreignFlow: building },
      "IHSG closed at 7,214.52 on Rp10,470 B traded, with 312 codes up and 241 down.",
    ],
    [
      "the value alone without IHSG, and a balanced foreign net",
      {
        ihsg: { state: "unavailable" },
        breadth,
        foreignFlow: readyPart(foreign(0, {})),
      },
      "Rp10,470 B traded, with 312 codes up and 241 down. Foreign investors bought as much as they sold.",
    ],
  ])("says %s", ([, parts, words]) =>
    Effect.gen(function* () {
      expect(yield* dayInWords(10_470e9, parts)).toBe(words)
    })
  )
})

describe("Market Summary's IHSG range", () => {
  it.effect("is the highest high and the lowest low of the candles", () =>
    Effect.gen(function* () {
      expect(
        yield* dayRangeOf([
          { high: 7_010, low: 6_990 },
          { high: 7_100, low: 7_000 },
          { high: 7_050, low: 6_980 },
        ])
      ).toEqual({ high: 7_100, low: 6_980 })
      expect(yield* dayRangeOf([])).toBeUndefined()
    })
  )
})

// One broker's day across every code, with one investor type, in rupiah.
const brokered = (
  broker: string,
  investorType: "D" | "F",
  buyValue: number,
  sellValue: number
): BrokerDayTotal => ({
  broker: BrokerCode.make(broker),
  investorType,
  buyValue,
  sellValue,
})

describe("Market Summary's Top brokers", () => {
  it.effect(
    "splits each broker's buy, sell and net into domestic and foreign parts",
    () =>
      Effect.gen(function* () {
        const top = yield* topBrokersOf([
          brokered("AK", "D", 300, 100),
          brokered("AK", "F", 900, 1_400),
          // Domestic only: its foreign parts are zero.
          brokered("YP", "D", 50, 20),
        ])
        expect(top).toStrictEqual([
          {
            broker: "AK",
            buy: { domestic: 300, foreign: 900 },
            sell: { domestic: 100, foreign: 1_400 },
            net: { domestic: 200, foreign: -500 },
          },
          {
            broker: "YP",
            buy: { domestic: 50, foreign: 0 },
            sell: { domestic: 20, foreign: 0 },
            net: { domestic: 30, foreign: 0 },
          },
        ])
      })
  )

  it.effect(
    "ranks brokers by bought plus sold, ties by code A to Z, 50 at most",
    () =>
      Effect.gen(function* () {
        // 52 brokers, AA to BZ, trade 1..52 each side; CC ties BZ over D and
        // F together; ZZ sells the most of all and buys nothing.
        const names = ["A", "B"].flatMap((first) =>
          Array.from(
            { length: 26 },
            (_, i) => first + String.fromCharCode(65 + i)
          )
        )
        const top = yield* topBrokersOf([
          ...names.map((name, at) => brokered(name, "D", at + 1, at + 1)),
          brokered("CC", "D", 52, 0),
          brokered("CC", "F", 0, 52),
          brokered("ZZ", "F", 0, 200),
        ])
        expect(top.map(({ broker }) => broker)).toStrictEqual([
          "ZZ",
          "BZ",
          "CC",
          ...names.slice(4, -1).reverse(),
        ])
      })
  )
})
