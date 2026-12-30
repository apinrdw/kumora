import { describe, expect, it } from "@effect/vitest"
import { BrokerCode } from "@workspace/relay"
import { Effect } from "effect"

import {
  nextSummarySort,
  type SummaryRow,
  sortSummary,
} from "@/lib/broker-inventory"
import { BrokerPair } from "@/lib/inventory-view"

// A summary row with the figures the sort reads; the rest are 0.
const row = (
  broker: string,
  figures: Partial<Omit<SummaryRow, "broker">>
): SummaryRow => ({
  key: BrokerPair.make(`${broker}.D`),
  broker: BrokerCode.make(broker),
  investorType: "D",
  buyLots: 0,
  buyValue: 0,
  avgBuy: undefined,
  sellLots: 0,
  sellValue: 0,
  avgSell: undefined,
  net: 0,
  freq: 0,
  ...figures,
})

// Rows in brokerSummary's order: by net, highest first.
const ROWS = [
  row("AK", { net: 300, buyLots: 500, avgBuy: 9100, freq: 40 }),
  row("YP", { net: 0, buyLots: 200, sellLots: 200, freq: 90 }),
  row("CC", { net: -50, sellLots: 50, avgSell: 8900, freq: 10 }),
  row("BK", { net: -400, buyLots: 100, avgBuy: 9000, sellLots: 500, freq: 60 }),
]

const brokers = (rows: ReadonlyArray<SummaryRow>) =>
  rows.map(({ broker }) => broker)

describe("sortSummary", () => {
  it.effect(
    "sorts with no column picked net buyers largest first, then net sellers most negative first",
    () =>
      Effect.gen(function* () {
        const sorted = yield* sortSummary([...ROWS].reverse(), undefined)
        expect(brokers(sorted)).toEqual(["AK", "BK", "CC", "YP"])
      })
  )

  it.effect("sorts by Net picked strictly highest first", () =>
    Effect.gen(function* () {
      expect(
        brokers(yield* sortSummary(ROWS, { column: "net", dir: "desc" }))
      ).toEqual(["AK", "YP", "CC", "BK"])
    })
  )

  it.effect("sorts by a column either way", () =>
    Effect.gen(function* () {
      expect(
        brokers(yield* sortSummary(ROWS, { column: "freq", dir: "desc" }))
      ).toEqual(["YP", "BK", "AK", "CC"])
      expect(
        brokers(yield* sortSummary(ROWS, { column: "freq", dir: "asc" }))
      ).toEqual(["CC", "AK", "BK", "YP"])
      expect(
        brokers(yield* sortSummary(ROWS, { column: "net", dir: "asc" }))
      ).toEqual(["BK", "CC", "YP", "AK"])
    })
  )

  it.effect("sorts brokers by code", () =>
    Effect.gen(function* () {
      expect(
        brokers(yield* sortSummary(ROWS, { column: "broker", dir: "asc" }))
      ).toEqual(["AK", "BK", "CC", "YP"])
      expect(
        brokers(yield* sortSummary(ROWS, { column: "broker", dir: "desc" }))
      ).toEqual(["YP", "CC", "BK", "AK"])
    })
  )

  it.effect("puts a side never traded last either way", () =>
    Effect.gen(function* () {
      expect(
        brokers(yield* sortSummary(ROWS, { column: "avgBuy", dir: "desc" }))
      ).toEqual(["AK", "BK", "YP", "CC"])
      expect(
        brokers(yield* sortSummary(ROWS, { column: "avgBuy", dir: "asc" }))
      ).toEqual(["BK", "AK", "YP", "CC"])
    })
  )

  it.effect("keeps the summary's order for ties", () =>
    Effect.gen(function* () {
      const tied = [
        row("ZP", { buyLots: 100 }),
        row("AK", { buyLots: 100 }),
        row("MG", { buyLots: 100 }),
      ]
      for (const dir of ["asc", "desc"] as const)
        expect(
          brokers(yield* sortSummary(tied, { column: "buyLots", dir }))
        ).toEqual(["ZP", "AK", "MG"])
    })
  )

  it.effect("leaves the rows it was given alone", () =>
    Effect.gen(function* () {
      const rows = [...ROWS]
      yield* sortSummary(rows, { column: "broker", dir: "asc" })
      expect(rows).toEqual(ROWS)
    })
  )
})

describe("nextSummarySort", () => {
  it.effect(
    "starts Net highest first from the default order, then flips it on the same header",
    () =>
      Effect.gen(function* () {
        const desc = yield* nextSummarySort(undefined, "net")
        expect(desc).toEqual({ column: "net", dir: "desc" })
        const asc = yield* nextSummarySort(desc, "net")
        expect(asc).toEqual({ column: "net", dir: "asc" })
        expect(yield* nextSummarySort(asc, "net")).toEqual(desc)
      })
  )

  it.effect("starts a figure highest first and Broker from A", () =>
    Effect.gen(function* () {
      expect(yield* nextSummarySort(undefined, "sellLots")).toEqual({
        column: "sellLots",
        dir: "desc",
      })
      expect(yield* nextSummarySort(undefined, "broker")).toEqual({
        column: "broker",
        dir: "asc",
      })
    })
  )
})
