import { describe, expect, it } from "@effect/vitest"
import { BrokerCode, type InvestorType, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import {
  brokerSummary,
  type Line,
  lineOf,
  plottedLines,
  plottedValues,
  plotRow,
  runningNets,
  summaryColumns,
  brokersToDate,
  avgLines,
  exDateMarks,
  pinSummary,
  removeLine,
  statusFigures,
  type SummaryRow,
  summaryFooter,
  summaryRead,
  topBrokers,
} from "@/lib/broker-inventory"
import {
  BrokerPair,
  customFrom,
  rangeStart,
  type Lens,
} from "@/lib/inventory-view"
import type { BrokerInventoryRead } from "@/server/broker-totals/inventory"

type Row = readonly [
  day: number,
  broker: string,
  investorType: InvestorType,
  buyLots: number,
  sellLots: number,
  price?: number,
  buyFreq?: number,
  sellFreq?: number,
]

// A read over `days`, each built unless named in `gaps`. A row's lots are
// at its price, 1,000 a share unless it names one, so a lot's value is
// 100 times the price. Its trades bought and sold in are 0 unless it names
// them.
const read = (
  days: ReadonlyArray<string>,
  gaps: ReadonlyArray<string>,
  rows: ReadonlyArray<Row>
): BrokerInventoryRead => {
  // A read holds only its own days' rows.
  rows = rows.filter(([day]) => day < days.length)
  const brokers = [...new Set(rows.map(([, broker]) => broker))].sort()
  return {
    from: WibDate.make(days[0] ?? "2026-11-02"),
    to: WibDate.make(days.at(-1) ?? "2026-11-02"),
    earliest: WibDate.make(days[0] ?? "2026-11-02"),
    pending: undefined,
    days: days.map((day) => WibDate.make(day)),
    built: days.map((day) => !gaps.includes(day)),
    missingTrades: days.map(() => 0),
    candles: {
      day: [],
      open: [],
      high: [],
      low: [],
      close: [],
      volume: [],
      value: [],
      trades: [],
    },
    brokers: brokers.map((broker) => BrokerCode.make(broker)),
    totals: {
      day: rows.map(([day]) => day),
      broker: rows.map(([, broker]) => brokers.indexOf(broker)),
      investorType: rows.map(([, , type]) => type),
      buyLots: rows.map(([, , , buy]) => buy),
      buyValue: rows.map(([, , , buy, , price = 1000]) => buy * price * 100),
      sellLots: rows.map(([, , , , sell]) => sell),
      sellValue: rows.map(([, , , , sell, price = 1000]) => sell * price * 100),
      buyFreq: rows.map(([, , , , , , buyFreq = 0]) => buyFreq),
      sellFreq: rows.map(([, , , , , , , sellFreq = 0]) => sellFreq),
    },
    averageFactor: days.map(() => 1),
    exDates: [],
  }
}

const LOTS = { measure: "lots", investor: "all" } as const
const VALUE = { measure: "value", investor: "all" } as const
const FOREIGN = { measure: "lots", investor: "foreign" } as const
const DOMESTIC = { measure: "lots", investor: "domestic" } as const
const YP = BrokerCode.make("YP")
const PD = BrokerCode.make("PD")

// A line, by its key: `YP.D` for a pair, `YP` for a broker alone.
const lineAt = (key: string): Line =>
  Effect.runSync(
    lineOf(key.includes(".") ? BrokerPair.make(key) : BrokerCode.make(key))
  )
const lines = (...keys: ReadonlyArray<string>) => keys.map(lineAt)

// Mon 2 Nov to Fri 6 Nov 2026. Wednesday is a gap; on Thursday the stock
// didn't trade.
const WEEK = [
  "2026-11-02",
  "2026-11-03",
  "2026-11-04",
  "2026-11-05",
  "2026-11-06",
]

describe("broker inventory", () => {
  it.effect(
    "carries each pair's running net across a gap and a day it didn't trade, a broker's foreign and domestic sides apart",
    () =>
      Effect.gen(function* () {
        const week = read(
          WEEK,
          ["2026-11-04"],
          [
            [0, "YP", "D", 100, 40],
            [0, "PD", "F", 40, 100],
            [1, "YP", "F", 30, 0],
            [1, "PD", "D", 0, 30],
            [4, "YP", "D", 10, 20],
            [4, "PD", "D", 20, 10],
          ]
        )
        const nets = yield* brokersToDate(
          week,
          LOTS,
          lines("YP.D", "YP.F", "PD.D", "PD.F")
        )
        const net = (key: string) => nets.get(lineAt(key).key)?.net
        expect(net("YP.D")).toStrictEqual([60, 60, 60, 60, 50])
        expect(net("YP.F")).toStrictEqual([0, 30, 30, 30, 30])
        expect(net("PD.D")).toStrictEqual([0, -30, -30, -30, -20])
        expect(net("PD.F")).toStrictEqual([-60, -60, -60, -60, -60])
        expect(nets.get(lineAt("YP.D").key)).toMatchObject({
          key: "YP.D",
          broker: "YP",
          investorType: "D",
        })
      })
  )

  it.effect(
    "tells a gap from a day the stock didn't trade only by the day being built",
    () =>
      Effect.gen(function* () {
        const rows: ReadonlyArray<Row> = [[0, "YP", "D", 10, 0]]
        const gap = read(WEEK.slice(0, 2), ["2026-11-03"], rows)
        const flat = read(WEEK.slice(0, 2), [], rows)
        expect(gap.built).toStrictEqual([true, false])
        expect(flat.built).toStrictEqual([true, true])
        const yp = lineAt("YP.D")
        expect(
          (yield* brokersToDate(gap, LOTS, [yp])).get(yp.key)?.net
        ).toStrictEqual([10, 10])
        expect(
          (yield* brokersToDate(flat, LOTS, [yp])).get(yp.key)?.net
        ).toStrictEqual([10, 10])
      })
  )

  it.effect("plots nothing for a broker the range never saw", () =>
    Effect.gen(function* () {
      const nets = yield* brokersToDate(read(WEEK, [], []), LOTS, lines("YP"))
      expect(nets.get(YP)?.net).toStrictEqual([0, 0, 0, 0, 0])
    })
  )

  it.effect(
    "ranks the top 5 net buyers and sellers, and re-ranks them for another range",
    () =>
      Effect.gen(function* () {
        // Seven buyers early in the week, then the first two sell it back.
        const rows: Array<Row> = [
          [0, "AA", "D", 70, 0],
          [0, "BB", "D", 60, 0],
          [0, "CC", "D", 50, 0],
          [0, "DD", "F", 40, 0],
          [0, "EE", "D", 30, 0],
          [0, "FF", "D", 20, 0],
          [0, "GG", "D", 0, 270],
          [1, "HH", "D", 0, 10],
          [1, "II", "F", 0, 5],
          [1, "JJ", "D", 0, 3],
          [1, "KK", "D", 0, 2],
          [1, "LL", "D", 0, 1],
          [1, "MM", "D", 21, 0],
          [3, "AA", "D", 0, 100],
          [3, "BB", "D", 0, 100],
          [3, "GG", "D", 200, 0],
        ]
        const top = (week: BrokerInventoryRead) =>
          Effect.flatMap(brokerSummary(week, LOTS), topBrokers)
        expect(yield* top(read(WEEK.slice(0, 2), [], rows))).toStrictEqual({
          buy: ["AA.D", "BB.D", "CC.D", "DD.F", "EE.D"],
          sell: ["GG.D", "HH.D", "II.F", "JJ.D", "KK.D"],
        })
        // Days 0 to 3: Thursday's index is 3 in the longer range.
        expect(yield* top(read(WEEK.slice(0, 4), [], rows))).toStrictEqual({
          buy: ["CC.D", "DD.F", "EE.D", "MM.D", "FF.D"],
          sell: ["GG.D", "BB.D", "AA.D", "HH.D", "II.F"],
        })
      })
  )

  it.effect("plots a side short of five with the brokers it has", () =>
    Effect.gen(function* () {
      const week = read(
        WEEK,
        [],
        [
          [0, "YP", "D", 10, 0],
          [0, "PD", "D", 0, 10],
          [0, "CC", "D", 5, 5],
        ]
      )
      expect(
        yield* Effect.flatMap(brokerSummary(week, LOTS), topBrokers)
      ).toStrictEqual({ buy: ["YP.D"], sell: ["PD.D"] })
    })
  )
})

describe("the plotted lines", () => {
  // AA buys for both investor types; ZZ sells for domestic ones; YP buys
  // for domestic ones, PD for foreign ones.
  const week = read(
    WEEK,
    [],
    [
      [0, "AA", "F", 50, 0],
      [0, "AA", "D", 40, 0],
      [0, "YP", "D", 10, 0],
      [0, "PD", "F", 5, 0],
      [0, "ZZ", "D", 0, 105],
    ]
  )
  const plotted = (chips: Parameters<typeof plottedLines>[0], lens: Lens) =>
    Effect.flatMap(brokerSummary(week, lens), (summary) =>
      plottedLines(chips, summary, lens)
    )

  it.effect(
    "plots each chip's lines in chip order, a line once, by its first chip",
    () =>
      Effect.gen(function* () {
        expect(
          (yield* plotted(["sell", PD, "buy", YP], LOTS)).map(
            ({ line, chip, rank }) => [line.key, chip, rank]
          )
        ).toStrictEqual([
          ["ZZ.D", "sell", 0],
          ["PD.F", "PD", 0],
          ["AA.F", "buy", 0],
          ["AA.D", "buy", 1],
          ["YP.D", "buy", 2],
        ])
        expect(
          (yield* plotted([YP, "buy"], LOTS)).map(({ line }) => line.key)
        ).toStrictEqual(["YP.D", "AA.F", "AA.D", "PD.F"])
      })
  )

  it.effect(
    "plots a bare broker code as a line per investor type it traded, and a pair's chip as that pair alone",
    () =>
      Effect.gen(function* () {
        const AA = BrokerCode.make("AA")
        expect(
          (yield* plotted([AA], LOTS)).map(({ line, rank }) => [line, rank])
        ).toStrictEqual([
          [{ key: "AA.F", broker: "AA", investorType: "F" }, 0],
          [{ key: "AA.D", broker: "AA", investorType: "D" }, 1],
        ])
        expect(
          (yield* plotted([BrokerPair.make("AA.D")], LOTS)).map(
            ({ line }) => line.key
          )
        ).toStrictEqual(["AA.D"])
        // Under a filter the code has the one type the filter keeps.
        expect(
          (yield* plotted([AA], FOREIGN)).map(({ line }) => line.key)
        ).toStrictEqual(["AA.F"])
      })
  )

  it.effect(
    "plots a broker the lens saw no side of flat and untagged, and no line for a pair the filter leaves out",
    () =>
      Effect.gen(function* () {
        expect(
          (yield* plotted([BrokerCode.make("CC"), PD], DOMESTIC)).map(
            ({ line }) => line
          )
        ).toStrictEqual([
          { key: "CC", broker: "CC", investorType: undefined },
          { key: "PD", broker: "PD", investorType: undefined },
        ])
        expect(
          yield* plotted([BrokerPair.make("AA.D")], FOREIGN)
        ).toStrictEqual([])
        // Under All a pair it never traded is that pair's flat line.
        expect(
          (yield* plotted([BrokerPair.make("YP.F")], LOTS)).map(
            ({ line }) => line.key
          )
        ).toStrictEqual(["YP.F"])
      })
  )

  it.effect("plots nothing with no chips", () =>
    Effect.gen(function* () {
      expect(yield* plotted([], LOTS)).toStrictEqual([])
    })
  )
})

describe("an unplotted summary row's click", () => {
  const AA = BrokerCode.make("AA")

  it.effect("adds its pair under All and its code under a filter", () =>
    Effect.gen(function* () {
      expect(yield* plotRow(["buy"], lineAt("AA.D"), LOTS)).toStrictEqual([
        "buy",
        "AA.D",
      ])
      expect(yield* plotRow([], lineAt("AA.F"), FOREIGN)).toStrictEqual([AA])
    })
  )
})

describe("a plotted row's Remove", () => {
  const week = read(
    WEEK,
    [],
    [
      [0, "AA", "F", 50, 0],
      [0, "AA", "D", 40, 0],
      [0, "YP", "D", 10, 0],
    ]
  )
  const AA = BrokerCode.make("AA")
  const remove = (
    chips: Parameters<typeof removeLine>[0],
    key: string,
    lens: Lens = LOTS
  ) =>
    Effect.flatMap(brokerSummary(week, lens), (summary) =>
      removeLine(chips, lineAt(key), lens, summary)
    )

  it.effect(
    "drops a pair's chip, and a broker code's chip for its one line",
    () =>
      Effect.gen(function* () {
        expect(
          yield* remove(["sell", BrokerPair.make("YP.D")], "YP.D")
        ).toStrictEqual({ chips: ["sell"], hide: false })
        expect(yield* remove([AA], "AA.F", FOREIGN)).toStrictEqual({
          chips: [],
          hide: false,
        })
        // A broker the lens saw no side of is its chip's flat line.
        expect(yield* remove([BrokerCode.make("CC")], "CC")).toStrictEqual({
          chips: [],
          hide: false,
        })
      })
  )

  it.effect(
    "under All, takes one type's line off a bare code's chip and keeps the other's",
    () =>
      Effect.gen(function* () {
        expect(yield* remove([AA, "sell"], "AA.F")).toStrictEqual({
          chips: ["AA.D", "sell"],
          hide: false,
        })
      })
  )

  it.effect(
    "hides a line a Top 5 chip plots, its chips kept, even when a single chip named it too",
    () =>
      Effect.gen(function* () {
        expect(yield* remove(["buy"], "YP.D")).toStrictEqual({
          chips: ["buy"],
          hide: true,
        })
        expect(
          yield* remove(["buy", BrokerPair.make("YP.D")], "YP.D")
        ).toStrictEqual({ chips: ["buy"], hide: true })
      })
  )
})

describe("the Broker summary's pinned rows", () => {
  const week = read(
    WEEK,
    [],
    [
      [0, "AA", "F", 50, 0],
      [0, "YP", "D", 10, 0],
      [0, "ZZ", "D", 0, 30],
      [1, "PD", "F", 20, 0],
    ]
  )

  it.effect(
    "pins each plotted line on top in plotted order, with its row or none, and sorts the others below",
    () =>
      Effect.gen(function* () {
        // Over Monday alone, PD didn't trade, and CC never did.
        const monday = yield* brokerSummary(week, LOTS, [0, 0])
        const range = yield* brokerSummary(week, LOTS)
        const table = yield* pinSummary(
          { rows: monday, range },
          lines("ZZ.D", "PD.F", "CC"),
          { column: "broker", dir: "asc" },
          "all"
        )
        expect(
          table.pinned.map(({ line, row }) => [line.key, row?.net])
        ).toStrictEqual([
          ["ZZ.D", -30],
          ["PD.F", undefined],
          ["CC", undefined],
        ])
        expect(table.rest.map(({ line }) => line.key)).toStrictEqual([
          "AA.F",
          "YP.D",
        ])
        // The sort orders only the rows below.
        const byNet = yield* pinSummary(
          { rows: monday, range: monday },
          lines("ZZ.D"),
          { column: "net", dir: "asc" },
          "all"
        )
        expect(byNet.pinned.map(({ line }) => line.key)).toStrictEqual(["ZZ.D"])
        expect(byNet.rest.map(({ line }) => line.key)).toStrictEqual([
          "YP.D",
          "AA.F",
        ])
      })
  )
})

describe("what the Broker summary reads", () => {
  const week = read(
    WEEK,
    [],
    [
      [0, "AA", "F", 50, 0],
      [1, "YP", "D", 0, 10],
      [1, "AA", "F", 0, 20],
    ]
  )

  it.effect("reads the marked day, else the range", () =>
    Effect.gen(function* () {
      const rows = yield* brokerSummary(week, LOTS)
      const range = { rows, footer: yield* summaryFooter(week, rows) }
      expect(yield* summaryRead(week, LOTS, range, { marked: undefined })).toBe(
        range
      )
      const tuesday = yield* summaryRead(week, LOTS, range, { marked: 1 })
      expect(tuesday.rows.map(({ key, net }) => [key, net])).toStrictEqual([
        ["YP.D", -10],
        ["AA.F", -20],
      ])
      expect(tuesday.footer.brokers).toBe(2)
    })
  )

  it.effect("reads the drag selection's days while no day is marked", () =>
    Effect.gen(function* () {
      const rows = yield* brokerSummary(week, LOTS)
      const range = { rows, footer: yield* summaryFooter(week, rows) }
      // Monday and Tuesday: AA bought 50 and sold 20, YP sold 10.
      const span = yield* summaryRead(week, LOTS, range, {
        marked: undefined,
        selection: [0, 1],
      })
      expect(span.rows.map(({ key, net }) => [key, net])).toStrictEqual([
        ["AA.F", 30],
        ["YP.D", -10],
      ])
      expect(span.footer.lots).toBe(40)
      // Tuesday alone holds nothing of Monday's.
      const tuesday = yield* summaryRead(week, LOTS, range, {
        marked: undefined,
        selection: [1, 1],
      })
      expect(tuesday.rows.map(({ key, net }) => [key, net])).toStrictEqual([
        ["YP.D", -10],
        ["AA.F", -20],
      ])
      // A marked day wins over the selection: Monday, inside it.
      const monday = yield* summaryRead(week, LOTS, range, {
        marked: 0,
        selection: [0, 1],
      })
      expect(monday.rows.map(({ key, net }) => [key, net])).toStrictEqual([
        ["AA.F", 50],
      ])
    })
  )
})

describe("the Broker summary's columns", () => {
  it.effect(
    "shows Broker, Inventory, Net, Avg buy, Avg sell and Freq when narrow; Running net when wide with a day marked, and Buy and Sell by the Measure before their averages when wide",
    () =>
      Effect.gen(function* () {
        expect(
          yield* summaryColumns("lots", { wide: false, marked: true })
        ).toStrictEqual([
          "broker",
          "inventory",
          "net",
          "avgBuy",
          "avgSell",
          "freq",
        ])
        expect(
          yield* summaryColumns("lots", { wide: true, marked: false })
        ).toStrictEqual([
          "broker",
          "inventory",
          "net",
          "buyLots",
          "avgBuy",
          "sellLots",
          "avgSell",
          "freq",
        ])
        expect(
          yield* summaryColumns("value", { wide: true, marked: true })
        ).toStrictEqual([
          "broker",
          "inventory",
          "net",
          "runningNet",
          "buyValue",
          "avgBuy",
          "sellValue",
          "avgSell",
          "freq",
        ])
      })
  )

  const week = read(
    WEEK,
    ["2026-11-04"],
    [
      [0, "YP", "D", 10, 0],
      [0, "AA", "F", 0, 40],
      [1, "YP", "D", 0, 25],
      [1, "PD", "F", 5, 0],
      [4, "AA", "F", 100, 0],
    ]
  )

  it.effect(
    "gives each pair its running net from the range's start through the marked day, as the old legend did",
    () =>
      Effect.gen(function* () {
        const through = yield* runningNets(week, LOTS, 3)
        expect(Object.fromEntries(through)).toStrictEqual({
          "AA.F": -40,
          "YP.D": -15,
          "PD.F": 5,
        })
        // In value, 1,000 a share: 100,000 a lot.
        const value = yield* runningNets(week, VALUE, 0)
        expect(Object.fromEntries(value)).toStrictEqual({
          "YP.D": 1_000_000,
          "AA.F": -4_000_000,
        })
      })
  )

  it.effect(
    "sorts the unpinned rows by their running net, a row with none last either way",
    () =>
      Effect.gen(function* () {
        // Friday's rows: only AA traded.
        const friday = yield* brokerSummary(week, LOTS, [4, 4])
        const rows = [...friday, ...(yield* brokerSummary(week, LOTS, [1, 1]))]
        const running = yield* runningNets(week, LOTS, 4)
        const keys = (dir: "asc" | "desc") =>
          pinSummary(
            { rows, range: rows },
            [],
            { column: "runningNet", dir },
            "all",
            running
          ).pipe(Effect.map(({ rest }) => rest.map(({ line }) => line.key)))
        // AA +60, PD +5, YP −15.
        expect(yield* keys("desc")).toStrictEqual(["AA.F", "PD.F", "YP.D"])
        expect(yield* keys("asc")).toStrictEqual(["YP.D", "PD.F", "AA.F"])
        // A row with no running net (none given) goes last either way.
        const partial = new Map([...running].filter(([key]) => key !== "PD.F"))
        const { rest } = yield* pinSummary(
          { rows, range: rows },
          [],
          { column: "runningNet", dir: "asc" },
          "all",
          partial
        )
        expect(rest.map(({ line }) => line.key)).toStrictEqual([
          "YP.D",
          "AA.F",
          "PD.F",
        ])
      })
  )
})

describe("the broker summary", () => {
  it.effect("weights each broker's average prices by lots", () =>
    Effect.gen(function* () {
      const week = read(
        WEEK,
        [],
        [
          [0, "YP", "D", 100, 0, 1000],
          [1, "YP", "D", 300, 40, 2000],
          [2, "YP", "F", 0, 10, 4500],
        ]
      )
      const [yp, foreign] = yield* brokerSummary(week, LOTS)
      // (100 × 1,000 + 300 × 2,000) / 400; its foreign sides apart.
      expect(yp).toMatchObject({
        key: "YP.D",
        broker: "YP",
        investorType: "D",
        buyLots: 400,
        avgBuy: 1750,
        sellLots: 40,
        avgSell: 2000,
      })
      expect(foreign).toMatchObject({
        key: "YP.F",
        investorType: "F",
        buyLots: 0,
        avgBuy: undefined,
        sellLots: 10,
        avgSell: 4500,
      })
    })
  )

  it.effect(
    "nets value as well as lots, and ranks the top 5 by the one shown",
    () =>
      Effect.gen(function* () {
        // YP sells more lots than it buys, but buys dearer: a net seller of
        // lots and a net buyer of value. PD is the other way round.
        const week = read(
          WEEK,
          [],
          [
            [0, "YP", "D", 10, 0, 2000],
            [1, "YP", "D", 0, 30, 500],
            [0, "PD", "D", 0, 10, 2000],
            [1, "PD", "D", 30, 0, 500],
          ]
        )
        const lots = yield* brokerSummary(week, LOTS)
        const value = yield* brokerSummary(week, VALUE)
        expect(lots.map(({ key, net }) => [key, net])).toStrictEqual([
          ["PD.D", 20],
          ["YP.D", -20],
        ])
        expect(value.map(({ key, net }) => [key, net])).toStrictEqual([
          ["YP.D", 500_000],
          ["PD.D", -500_000],
        ])
        expect(yield* topBrokers(value)).toStrictEqual({
          buy: ["YP.D"],
          sell: ["PD.D"],
        })
        const yp = lineAt("YP.D")
        expect(
          (yield* brokersToDate(week, VALUE, [yp]))
            .get(yp.key)
            ?.net?.slice(0, 2)
        ).toStrictEqual([2_000_000, 500_000])
      })
  )

  it.effect(
    "counts a net buyer's buy trades, a net seller's sell trades and a net 0 broker's buy trades, under each filter and either measure",
    () =>
      Effect.gen(function* () {
        // YP buys for foreign investors and sells more for domestic ones; PD
        // the reverse. CC nets 0 for each type. AK sells more lots than it
        // buys but for less value.
        const week = read(
          WEEK,
          [],
          [
            [0, "YP", "F", 50, 0, 1000, 5, 0],
            [0, "YP", "D", 0, 80, 1000, 0, 9],
            [0, "PD", "F", 0, 40, 1000, 0, 4],
            [0, "PD", "D", 70, 0, 1000, 7, 0],
            [0, "CC", "F", 10, 10, 1000, 2, 3],
            [0, "CC", "D", 20, 20, 1000, 6, 1],
            [0, "AK", "D", 10, 0, 2000, 1, 0],
            [1, "AK", "D", 0, 30, 500, 0, 4],
          ]
        )
        const freqs = (lens: Lens) =>
          Effect.map(brokerSummary(week, lens), (rows) =>
            Object.fromEntries(rows.map(({ key, freq }) => [key, freq]))
          )
        // Under All each type's sides lean on their own.
        const all = {
          "YP.F": 5,
          "YP.D": 9,
          "PD.F": 4,
          "PD.D": 7,
          "CC.F": 2,
          "CC.D": 6,
          "AK.D": 4,
        }
        expect(yield* freqs(LOTS)).toStrictEqual(all)
        expect(yield* freqs(VALUE)).toStrictEqual(all)
        expect(yield* freqs(FOREIGN)).toStrictEqual({
          "YP.F": 5,
          "PD.F": 4,
          "CC.F": 2,
        })
        expect(
          yield* freqs({ measure: "value", investor: "domestic" })
        ).toStrictEqual({ "YP.D": 9, "PD.D": 7, "CC.D": 6, "AK.D": 4 })
      })
  )

  it.effect(
    "keeps only foreign or domestic sides in every figure under the filter",
    () =>
      Effect.gen(function* () {
        // YP's investors: foreign buyers, domestic sellers. PD's: the
        // reverse. CC trades only for domestic investors.
        const week = read(
          WEEK,
          [],
          [
            [0, "YP", "F", 50, 0, 1000],
            [0, "YP", "D", 0, 80, 1200],
            [0, "PD", "F", 0, 40, 1100],
            [0, "PD", "D", 70, 0, 900],
            [1, "CC", "D", 10, 0],
          ]
        )
        const foreign = FOREIGN
        const domestic = DOMESTIC
        expect(yield* brokerSummary(week, foreign)).toMatchObject([
          { broker: "YP", buyLots: 50, avgBuy: 1000, sellLots: 0, net: 50 },
          { broker: "PD", buyLots: 0, sellLots: 40, avgSell: 1100, net: -40 },
        ])
        expect(yield* brokerSummary(week, domestic)).toMatchObject([
          { broker: "PD", buyLots: 70, avgBuy: 900, net: 70 },
          { broker: "CC", buyLots: 10, net: 10 },
          { broker: "YP", sellLots: 80, avgSell: 1200, net: -80 },
        ])
        // Under All, YP's foreign buying and domestic selling stay apart.
        expect(
          yield* Effect.flatMap(brokerSummary(week, LOTS), topBrokers)
        ).toStrictEqual({
          buy: ["PD.D", "YP.F", "CC.D"],
          sell: ["YP.D", "PD.F"],
        })
        expect(
          yield* Effect.flatMap(brokerSummary(week, foreign), topBrokers)
        ).toStrictEqual({ buy: ["YP.F"], sell: ["PD.F"] })
        const pd = lineAt("PD.F")
        expect(
          (yield* brokersToDate(week, foreign, [lineAt("YP.F"), pd])).get(
            pd.key
          )?.net?.[0]
        ).toBe(-40)
        // A filter's type has no line of the other type's.
        const other = lineAt("PD.D")
        expect(
          (yield* brokersToDate(week, foreign, [other])).get(other.key)?.net
        ).toStrictEqual([0, 0, 0, 0, 0])
      })
  )

  it.effect(
    "under All, gives a broker that traded both investor types a row per type, each with its own figures and tag",
    () =>
      Effect.gen(function* () {
        const week = read(
          WEEK,
          [],
          [
            [0, "YP", "F", 50, 10],
            [0, "YP", "D", 0, 30],
            [0, "PD", "D", 5, 30],
          ]
        )
        const tags = (rows: ReadonlyArray<SummaryRow>) =>
          rows.map(({ key, broker, investorType, buyLots, sellLots, net }) => ({
            key,
            broker,
            investorType,
            buyLots,
            sellLots,
            net,
          }))
        expect(tags(yield* brokerSummary(week, LOTS))).toStrictEqual([
          {
            key: "YP.F",
            broker: "YP",
            investorType: "F",
            buyLots: 50,
            sellLots: 10,
            net: 40,
          },
          {
            key: "PD.D",
            broker: "PD",
            investorType: "D",
            buyLots: 5,
            sellLots: 30,
            net: -25,
          },
          {
            key: "YP.D",
            broker: "YP",
            investorType: "D",
            buyLots: 0,
            sellLots: 30,
            net: -30,
          },
        ])
        // A filter keeps one type, so one row a broker.
        expect(tags(yield* brokerSummary(week, FOREIGN))).toStrictEqual([
          {
            key: "YP.F",
            broker: "YP",
            investorType: "F",
            buyLots: 50,
            sellLots: 10,
            net: 40,
          },
        ])
      })
  )

  it.effect(
    "footers the broker count, the lots traded, the trades counted and missing, and the gap days skipped",
    () =>
      Effect.gen(function* () {
        const rows = read(
          WEEK,
          ["2026-11-03", "2026-11-05"],
          [
            [0, "YP", "F", 50, 0],
            [0, "PD", "D", 0, 50],
            [2, "YP", "D", 20, 0],
            [2, "CC", "F", 0, 20],
          ]
        )
        // Monday's 50 lots in 30 trades, Wednesday's 20 in 12, and 3
        // trades missing on Monday and 1 on Wednesday.
        const week = {
          ...rows,
          missingTrades: [3, 0, 1, 0, 0],
          candles: {
            day: [0, 2],
            open: [1000, 1000],
            high: [1000, 1000],
            low: [1000, 1000],
            close: [1000, 1000],
            volume: [50, 20],
            value: [5_000_000, 2_000_000],
            trades: [30, 12],
          },
        }
        expect(
          yield* summaryFooter(week, yield* brokerSummary(week, LOTS))
        ).toStrictEqual({
          brokers: 3,
          lots: 70,
          trades: 42,
          missingTrades: 4,
          gapDays: 2,
        })
        // YP's two rows are one broker. Every lot has a buy side and a sell
        // side, whichever row each is in; foreign sides here are
        // half of each trade, so they traded half its lots. The trades
        // counted are the range's, whatever the filter.
        expect(
          yield* summaryFooter(week, yield* brokerSummary(week, FOREIGN))
        ).toStrictEqual({
          brokers: 2,
          lots: 35,
          trades: 42,
          missingTrades: 4,
          gapDays: 2,
        })
      })
  )

  it.effect("sums only a marked day's rows, and footers that day alone", () =>
    Effect.gen(function* () {
      const rows = read(
        WEEK,
        ["2026-11-03"],
        [
          [0, "YP", "D", 50, 0, 1000, 7, 0],
          [0, "PD", "D", 0, 50],
          [2, "YP", "D", 0, 20, 2000, 0, 4],
          [2, "CC", "F", 20, 0],
        ]
      )
      const week = {
        ...rows,
        missingTrades: [3, 0, 1, 0, 0],
        candles: {
          day: [0, 2],
          open: [1000, 1000],
          high: [1000, 1000],
          low: [1000, 1000],
          close: [1000, 1000],
          volume: [50, 20],
          value: [5_000_000, 4_000_000],
          trades: [30, 12],
        },
      }
      const wednesday = yield* brokerSummary(week, LOTS, [2, 2])
      expect(wednesday).toStrictEqual([
        {
          key: "CC.F",
          broker: "CC",
          investorType: "F",
          buyLots: 20,
          buyValue: 2_000_000,
          avgBuy: 1000,
          sellLots: 0,
          sellValue: 0,
          avgSell: undefined,
          net: 20,
          freq: 0,
        },
        {
          key: "YP.D",
          broker: "YP",
          investorType: "D",
          buyLots: 0,
          buyValue: 0,
          avgBuy: undefined,
          sellLots: 20,
          sellValue: 4_000_000,
          avgSell: 2000,
          net: -20,
          freq: 4,
        },
      ])
      expect(yield* summaryFooter(week, wednesday, [2, 2])).toStrictEqual({
        brokers: 2,
        lots: 20,
        trades: 12,
        missingTrades: 1,
        gapDays: 0,
      })
      // The gap day traded nothing and skips itself.
      expect(
        yield* summaryFooter(
          week,
          yield* brokerSummary(week, LOTS, [1, 1]),
          [1, 1]
        )
      ).toStrictEqual({
        brokers: 0,
        lots: 0,
        trades: 0,
        missingTrades: 0,
        gapDays: 1,
      })
    })
  )

  it.effect("has no average for a side the broker never traded", () =>
    Effect.gen(function* () {
      const [yp] = yield* brokerSummary(
        read(WEEK, [], [[0, "YP", "D", 10, 0]]),
        LOTS
      )
      expect(yp?.avgBuy).toBe(1000)
      expect(yp?.avgSell).toBeUndefined()
    })
  )
})

describe("the broker inventory range", () => {
  it.effect("starts each preset back from the newest built day", () =>
    Effect.gen(function* () {
      const to = WibDate.make("2026-11-13")
      const starts = {
        "2W": "2026-10-31",
        "1M": "2026-10-14",
        "3M": "2026-08-14",
        "6M": "2026-05-14",
        YTD: "2026-01-01",
        "1Y": "2025-11-14",
      } as const
      for (const [preset, start] of Object.entries(starts))
        expect(yield* rangeStart(preset as keyof typeof starts, to)).toBe(start)
    })
  )

  it.effect("ends a month back at the shorter month's last day", () =>
    Effect.gen(function* () {
      expect(yield* rangeStart("1M", WibDate.make("2026-03-31"))).toBe(
        "2026-03-01"
      )
    })
  )

  it.effect("moves a Custom From up to 2 years before its To", () =>
    Effect.gen(function* () {
      const to = WibDate.make("2026-11-13")
      expect(yield* customFrom(WibDate.make("2020-01-01"), to)).toBe(
        "2024-11-14"
      )
      expect(yield* customFrom(WibDate.make("2024-11-14"), to)).toBe(
        "2024-11-14"
      )
      expect(yield* customFrom(WibDate.make("2026-01-05"), to)).toBe(
        "2026-01-05"
      )
    })
  )
})

describe("the status line and the Avg lines", () => {
  // YP buys Monday and Tuesday at rising prices and sells some Friday; PD
  // is its other side, in other trades bought and sold. Wednesday is a gap, with no
  // candle.
  const week = {
    ...read(
      WEEK,
      ["2026-11-04"],
      [
        [0, "YP", "D", 100, 0, 1000, 10, 0],
        [0, "PD", "D", 0, 100, 1000, 0, 8],
        [1, "YP", "D", 100, 0, 1100, 12, 0],
        [1, "PD", "D", 0, 100, 1100, 0, 9],
        [4, "YP", "D", 0, 50, 1200, 0, 3],
        [4, "PD", "D", 50, 0, 1200, 4, 0],
      ]
    ),
    candles: {
      day: [0, 1, 3, 4],
      open: [990, 1000, 1100, 1150],
      high: [1010, 1110, 1150, 1210],
      low: [980, 990, 1090, 1140],
      close: [1000, 1100, 1150, 1200],
      volume: [100, 100, 0, 50],
      value: [0, 0, 0, 0],
      trades: [0, 0, 0, 0],
    },
  } satisfies BrokerInventoryRead

  describe("the status line", () => {
    it.effect(
      "shows a marked day's candle, its change from the previous close and its volume",
      () =>
        Effect.gen(function* () {
          // Tuesday closed at 1,100, up 10% on Monday's 1,000, on 100 lots.
          expect(yield* statusFigures(week, { marked: 1 })).toStrictEqual({
            kind: "day",
            day: "2026-11-03",
            candle: { open: 1000, high: 1110, low: 990, close: 1100 },
            change: 10,
            volume: 100,
          })
          // Friday's change is from Thursday's close, the gap between none.
          expect(yield* statusFigures(week, { marked: 4 })).toMatchObject({
            change: (50 / 1150) * 100,
            volume: 50,
          })
        })
    )

    it.effect(
      "shows no change for the range's first candle and no candle for a gap",
      () =>
        Effect.gen(function* () {
          expect(yield* statusFigures(week, { marked: 0 })).toMatchObject({
            candle: { close: 1000 },
            change: undefined,
            volume: 100,
          })
          expect(yield* statusFigures(week, { marked: 2 })).toStrictEqual({
            kind: "day",
            day: "2026-11-04",
            candle: undefined,
            change: undefined,
            volume: undefined,
          })
        })
    )

    it.effect(
      "shows the range's first and last days, day count and change with nothing marked",
      () =>
        Effect.gen(function* () {
          const status = yield* statusFigures(week, { marked: undefined })
          // Monday opened at 990, Friday closed at 1,200.
          expect(status).toMatchObject({
            kind: "range",
            from: "2026-11-02",
            to: "2026-11-06",
            days: 5,
          })
          expect(status.kind === "range" && status.change).toBeCloseTo(21.21, 2)
        })
    )

    it.effect(
      "shows the drag selection's first open, highest high, lowest low, last close and total volume",
      () =>
        Effect.gen(function* () {
          // Tuesday to Friday, over the gap: Tuesday opened at 1,000,
          // Friday's 1,210 is the high, Tuesday's 990 the low, Friday closed
          // at 1,200, and 100 + 0 + 50 lots traded.
          expect(
            yield* statusFigures(week, { marked: undefined, selection: [1, 4] })
          ).toMatchObject({
            kind: "selection",
            candle: { open: 1000, high: 1210, low: 990, close: 1200 },
            volume: 150,
          })
          // One day's span is that day's candle.
          expect(
            yield* statusFigures(week, { marked: undefined, selection: [3, 3] })
          ).toMatchObject({
            candle: { open: 1100, high: 1150, low: 1090, close: 1150 },
            volume: 0,
          })
        })
    )

    it.effect(
      "shows the drag selection's first and last days, day count and change while no day is marked",
      () =>
        Effect.gen(function* () {
          // Tuesday opened at 1,000, Thursday closed at 1,150.
          expect(
            yield* statusFigures(week, { marked: undefined, selection: [1, 3] })
          ).toMatchObject({
            kind: "selection",
            from: "2026-11-03",
            to: "2026-11-05",
            days: 3,
            change: 15,
          })
          // A selection with no candle has no change, span or volume.
          expect(
            yield* statusFigures(week, { marked: undefined, selection: [2, 2] })
          ).toMatchObject({
            kind: "selection",
            days: 1,
            change: undefined,
            candle: undefined,
            volume: undefined,
          })
          // A marked day wins over the selection.
          expect(
            (yield* statusFigures(week, { marked: 4, selection: [1, 3] })).kind
          ).toBe("day")
        })
    )
  })

  describe("the Avg lines", () => {
    it.effect("draw each line's Avg buy and Avg sell over the selection", () =>
      Effect.gen(function* () {
        const toDate = yield* brokersToDate(week, LOTS, lines("PD.D", "YP.D"))
        // Tuesday to Friday.
        expect(yield* avgLines(week, toDate, [1, 4])).toStrictEqual([
          {
            key: "PD.D",
            side: "buy",
            price: 1200,
            label: "PD [D] avg buy 1,200",
            compact: "PD [D] B 1,200",
          },
          {
            key: "PD.D",
            side: "sell",
            price: 1100,
            label: "PD [D] avg sell 1,100",
            compact: "PD [D] S 1,100",
          },
          {
            key: "YP.D",
            side: "buy",
            price: 1100,
            label: "YP [D] avg buy 1,100",
            compact: "YP [D] B 1,100",
          },
          {
            key: "YP.D",
            side: "sell",
            price: 1200,
            label: "YP [D] avg sell 1,200",
            compact: "YP [D] S 1,200",
          },
        ])
      })
    )

    it.effect("draw them over the whole Range with nothing selected", () =>
      Effect.gen(function* () {
        const toDate = yield* brokersToDate(week, LOTS, lines("YP.D"))
        expect(yield* avgLines(week, toDate, undefined)).toStrictEqual([
          {
            key: "YP.D",
            side: "buy",
            price: 1050,
            label: "YP [D] avg buy 1,050",
            compact: "YP [D] B 1,050",
          },
          {
            key: "YP.D",
            side: "sell",
            price: 1200,
            label: "YP [D] avg sell 1,200",
            compact: "YP [D] S 1,200",
          },
        ])
      })
    )

    it.effect("draw no line for a side the period never traded", () =>
      Effect.gen(function* () {
        const toDate = yield* brokersToDate(week, LOTS, lines("YP.D"))
        // Monday and Tuesday YP only bought; Wednesday is a gap.
        expect(
          (yield* avgLines(week, toDate, [0, 1])).map(({ side }) => side)
        ).toStrictEqual(["buy"])
        expect(yield* avgLines(week, toDate, [2, 2])).toStrictEqual([])
      })
    )
  })
})

describe("a plotted line's values under the Scale", () => {
  it.effect("Shared plots the raw nets, on the one net axis", () =>
    Effect.gen(function* () {
      expect(yield* plottedValues([-5, 0, 420_581], "shared")).toEqual([
        -5, 0, 420_581,
      ])
    })
  )

  it.effect(
    "Own range stretches a line from its own lowest net to its highest, whatever its size",
    () =>
      Effect.gen(function* () {
        // A small broker's course spans the height as a large one's does.
        expect(yield* plottedValues([-20, -10, 0, 20], "own")).toEqual([
          0, 0.25, 0.5, 1,
        ])
        expect(
          yield* plottedValues([100_000, 300_000, 500_000], "own")
        ).toEqual([0, 0.5, 1])
        // A wrong rule, the share of the largest net, would leave this line
        // flat near the top.
        expect(yield* plottedValues([400, 410, 420], "own")).toEqual([
          0, 0.5, 1,
        ])
      })
  )

  it.effect("Own range holds a flat line at the middle of the height", () =>
    Effect.gen(function* () {
      expect(yield* plottedValues([7, 7, 7], "own")).toEqual([0.5, 0.5, 0.5])
      expect(yield* plottedValues([], "own")).toEqual([])
    })
  )
})

describe("the averages across a rights issue's ex-date", () => {
  // YP buys 100 lots Monday at 1,000 and 100 Tuesday at 975, the ex-date of
  // a rights issue whose factor is 0.975: Monday's value counts at 0.975
  // in the averages alone.
  const rights = {
    ...read(
      ["2026-11-02", "2026-11-03"],
      [],
      [
        [0, "YP", "D", 100, 0, 1000],
        [1, "YP", "D", 100, 0, 975],
      ]
    ),
    averageFactor: [0.975, 1],
  } satisfies BrokerInventoryRead

  it.effect("puts Avg buy on today's basis and keeps value raw", () =>
    Effect.gen(function* () {
      const [lots] = yield* brokerSummary(rights, LOTS)
      expect(lots).toMatchObject({ buyLots: 200, avgBuy: 975, net: 200 })
      const [value] = yield* brokerSummary(rights, VALUE)
      expect(value).toMatchObject({ buyValue: 19_750_000, net: 19_750_000 })
      const [monday] = yield* brokerSummary(rights, LOTS, [0, 0])
      expect(monday?.avgBuy).toBe(975)
    })
  )

  it.effect("draws the Avg lines at the adjusted averages", () =>
    Effect.gen(function* () {
      const toDate = yield* brokersToDate(rights, VALUE, lines("YP.D"))
      expect(
        (yield* avgLines(rights, toDate, undefined)).map(({ price }) => price)
      ).toStrictEqual([975])
      expect(toDate.get(BrokerPair.make("YP.D"))?.net).toStrictEqual([
        10_000_000, 19_750_000,
      ])
    })
  )
})

describe("the ex-date markers", () => {
  it.effect("tags each ex-date on its axis day with its kind and ratio", () =>
    Effect.gen(function* () {
      const marked = {
        ...read(WEEK, [], []),
        exDates: [
          {
            day: WibDate.make("2026-11-02"),
            kind: "split",
            oldShares: 1,
            newShares: 5,
            state: "adjusted",
          },
          {
            day: WibDate.make("2026-11-03"),
            kind: "reverse_split",
            oldShares: 3,
            newShares: 2,
            state: "held",
          },
          {
            day: WibDate.make("2026-11-05"),
            kind: "rights_issue",
            oldShares: 9,
            newShares: 1,
            state: "unadjusted",
          },
          {
            day: WibDate.make("2026-11-06"),
            kind: "rights_issue",
            oldShares: 655,
            newShares: 104,
            state: "adjusted",
          },
        ],
      } satisfies BrokerInventoryRead
      expect(yield* exDateMarks(marked.days, marked.exDates)).toStrictEqual([
        { day: 0, tag: "SS 1:5" },
        { day: 1, tag: "RS 3:2 · held" },
        { day: 3, tag: "HMETD 9:1 · not adjusted" },
        { day: 4, tag: "HMETD 655:104" },
      ])
    })
  )
})
