import { describe, expect, it } from "@effect/vitest"
import { BrokerCode } from "@workspace/relay"
import { Effect } from "effect"

import { type Line, pinSummary, type SummaryRow } from "@/lib/broker-inventory"
import {
  BrokerPair,
  type Segment,
  type SummarySort,
} from "@/lib/inventory-view"

// A summary row with only its pair and net set.
const row = (key: string, net: number): SummaryRow => ({
  key: BrokerPair.make(key),
  broker: BrokerCode.make(key.slice(0, 2)),
  investorType: key.endsWith("F") ? "F" : "D",
  buyLots: 0,
  buyValue: 0,
  avgBuy: undefined,
  sellLots: 0,
  sellValue: 0,
  avgSell: undefined,
  net,
  freq: 0,
})

const lineAt = (key: string): Line => {
  const { broker, investorType } = row(key, 0)
  return { key: BrokerPair.make(key), broker, investorType }
}

// No column picked: the default order.
const BY_DEFAULT: SummarySort | undefined = undefined

// The unpinned rows' keys under `segment`, each with its net read, or
// undefined for a broker that didn't trade there.
const restOf = (
  read: ReadonlyArray<SummaryRow>,
  range: ReadonlyArray<SummaryRow>,
  segment: Segment,
  lines: ReadonlyArray<Line> = [],
  sort: SummarySort | undefined = BY_DEFAULT
) =>
  Effect.map(pinSummary({ rows: read, range }, lines, sort, segment), (table) =>
    table.rest.map((each) => [each.line.key, each.row?.net])
  )

describe("Net buyers and Net sellers", () => {
  const range = [
    row("YP.D", 120),
    row("AK.D", 60),
    row("CC.D", 5),
    row("ZZ.D", 0),
    row("PD.D", -40),
    row("BK.D", -300),
  ]

  it.effect(
    "puts a net above 0 with the buyers and a broker that traded at 0 or below with the sellers, each biggest first",
    () =>
      Effect.gen(function* () {
        expect(yield* restOf(range, range, "buyers")).toStrictEqual([
          ["YP.D", 120],
          ["AK.D", 60],
          ["CC.D", 5],
        ])
        expect(yield* restOf(range, range, "sellers")).toStrictEqual([
          ["BK.D", -300],
          ["PD.D", -40],
          ["ZZ.D", 0],
        ])
      })
  )

  it.effect(
    "orders All by default net buyers largest first, then net sellers most negative first",
    () =>
      Effect.gen(function* () {
        expect(yield* restOf(range, range, "all")).toStrictEqual([
          ["YP.D", 120],
          ["AK.D", 60],
          ["CC.D", 5],
          ["BK.D", -300],
          ["PD.D", -40],
          ["ZZ.D", 0],
        ])
      })
  )

  it.effect(
    "splits by the net read: a broker that didn't trade there is in neither segment, and last under All with no figures",
    () =>
      Effect.gen(function* () {
        // On the marked day YP sold and BK bought; the rest didn't trade.
        const day = [row("BK.D", 15), row("ZZ.D", 0), row("YP.D", -8)]
        expect(yield* restOf(day, range, "buyers")).toStrictEqual([
          ["BK.D", 15],
        ])
        expect(yield* restOf(day, range, "sellers")).toStrictEqual([
          ["YP.D", -8],
          ["ZZ.D", 0],
        ])
        expect(yield* restOf(day, range, "all")).toStrictEqual([
          ["BK.D", 15],
          ["YP.D", -8],
          ["ZZ.D", 0],
          ["AK.D", undefined],
          ["CC.D", undefined],
          ["PD.D", undefined],
        ])
        const { counts } = yield* pinSummary(
          { rows: day, range },
          [],
          BY_DEFAULT,
          "all"
        )
        expect(counts).toStrictEqual({ buyers: 1, sellers: 2, all: 6 })
      })
  )

  it.effect(
    "keeps the plotted rows pinned under every segment and counts them in theirs",
    () =>
      Effect.gen(function* () {
        for (const segment of ["buyers", "sellers", "all"] as const) {
          const table = yield* pinSummary(
            { rows: range, range },
            [lineAt("BK.D"), lineAt("YP.D")],
            BY_DEFAULT,
            segment
          )
          expect(table.pinned.map(({ line }) => line.key)).toStrictEqual([
            "BK.D",
            "YP.D",
          ])
          expect(table.rest.map(({ line }) => line.key)).not.toContain("BK.D")
          expect(table.counts).toStrictEqual({ buyers: 3, sellers: 3, all: 6 })
        }
      })
  )

  it.effect(
    "keeps equal nets in code order, and a broker that didn't trade last under any sort",
    () =>
      Effect.gen(function* () {
        const even = [
          row("AK.D", 10),
          row("ZP.D", 10),
          row("BB.D", 0),
          row("YU.D", 0),
          row("CS.D", -10),
          row("XL.D", -10),
        ]
        expect(
          (yield* restOf(even, even, "all")).map(([key]) => key)
        ).toStrictEqual(["AK.D", "ZP.D", "CS.D", "XL.D", "BB.D", "YU.D"])
        const day = [row("PD.D", -40), row("CC.D", 5)]
        expect(
          yield* restOf(day, range, "all", [], { column: "net", dir: "asc" })
        ).toStrictEqual([
          ["PD.D", -40],
          ["CC.D", 5],
          ["YP.D", undefined],
          ["AK.D", undefined],
          ["ZZ.D", undefined],
          ["BK.D", undefined],
        ])
      })
  )

  it.effect(
    "puts each investor type of a broker in its own segment, as its own row",
    () =>
      Effect.gen(function* () {
        const pairs = [row("AK.F", 40), row("YP.D", 10), row("AK.D", -25)]
        expect(
          (yield* restOf(pairs, pairs, "buyers")).map(([key]) => key)
        ).toStrictEqual(["AK.F", "YP.D"])
        expect(
          (yield* restOf(pairs, pairs, "sellers")).map(([key]) => key)
        ).toStrictEqual(["AK.D"])
      })
  )
})
