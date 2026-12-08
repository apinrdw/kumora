import { describe, expect, it } from "@effect/vitest"
import { BrokerCode } from "@workspace/relay"
import { Effect } from "effect"

import { BrokerPair, netSides, type SummaryRow } from "@/lib/broker-inventory"

// A summary row with only its broker and net set.
const row = (broker: string, net: number): SummaryRow => ({
  key: BrokerPair.make(`${broker}.D`),
  broker: BrokerCode.make(broker),
  investorType: "D",
  buyLots: 0,
  buyValue: 0,
  avgBuy: undefined,
  sellLots: 0,
  sellValue: 0,
  avgSell: undefined,
  net,
  freq: 0,
})

const codes = (rows: ReadonlyArray<SummaryRow>) =>
  rows.map(({ broker }) => broker)

describe("Net buyers and Net sellers", () => {
  it.effect(
    "puts a net above 0 with the buyers, largest first, and 0 or below with the sellers, most negative first",
    () =>
      Effect.gen(function* () {
        const { buyers, sellers } = yield* netSides([
          row("PD", -40),
          row("YP", 120),
          row("ZZ", 0),
          row("CC", 5),
          row("BK", -300),
          row("AK", 60),
        ])
        expect(codes(buyers)).toStrictEqual(["YP", "AK", "CC"])
        expect(codes(sellers)).toStrictEqual(["BK", "PD", "ZZ"])
      })
  )

  it.effect("keeps equal nets in code order on both sides", () =>
    Effect.gen(function* () {
      const { buyers, sellers } = yield* netSides([
        row("ZP", 10),
        row("AK", 10),
        row("YU", 0),
        row("BB", 0),
        row("XL", -10),
        row("CS", -10),
      ])
      expect(codes(buyers)).toStrictEqual(["AK", "ZP"])
      expect(codes(sellers)).toStrictEqual(["CS", "XL", "BB", "YU"])
    })
  )

  it.effect(
    "puts each investor type of a broker on its own side, as its own row",
    () =>
      Effect.gen(function* () {
        const { buyers, sellers } = yield* netSides([
          { ...row("AK", 40), key: BrokerPair.make("AK.F"), investorType: "F" },
          row("YP", 10),
          row("AK", -25),
        ])
        expect(buyers.map(({ key }) => key)).toStrictEqual(["AK.F", "YP.D"])
        expect(sellers.map(({ key }) => key)).toStrictEqual(["AK.D"])
      })
  )

  it.effect("leaves a side empty when no broker is on it", () =>
    Effect.gen(function* () {
      const { buyers, sellers } = yield* netSides([row("YP", 10)])
      expect(codes(buyers)).toStrictEqual(["YP"])
      expect(sellers).toStrictEqual([])
    })
  )
})
