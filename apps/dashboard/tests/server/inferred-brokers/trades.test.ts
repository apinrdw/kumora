// The running trades behind an inferred broker (spec apinrdw/kumora#1177,
// ticket #1181), from the answers real inferred broker runs store: what each
// fit lists and counts, and that nothing is read of an answer that is no
// longer current.
import { assert, describe, it } from "@effect/vitest"
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect, Layer } from "effect"

import { DisclosureKey } from "@/server/disclosures/key"
import { brokerTrades, TRADES_LISTED } from "@/server/inferred-brokers/trades"

import { type Trade, world } from "./world.ts"

const YP = BrokerCode.make("YP")
const CUAN = StockCode.make("CUAN")
const [TUE, THU] = ["2026-12-15", "2026-12-17"] as const

const bought = (broker: string, price: number, lots: number): Trade => [
  "CUAN",
  broker,
  "ZP",
  price,
  lots,
]

// What the first holder's side of `day` in the change A opens, each trade as
// `<WIB time> <price> <lots>`.
const opened = (
  stage: ReturnType<typeof world>,
  {
    day = TUE,
    side = "buy",
    number = 1,
    code = CUAN,
  }: {
    day?: string
    side?: "buy" | "sell"
    number?: number
    code?: StockCode
  } = {}
) =>
  brokerTrades(code, {
    disclosure: DisclosureKey.make("20261219100000-A"),
    number,
    side,
    day: WibDate.make(day),
  }).pipe(
    Effect.provide(
      Layer.mergeAll(stage.holdings.layer, stage.brokerTotals.layer)
    ),
    Effect.map(
      (read) =>
        read && {
          ...read,
          trades: read.trades.map(
            ({ time, price, lots }) =>
              `${time === undefined ? "—" : new Date(time + 7 * 3_600_000).toISOString().slice(11, 19)} ${price} ${lots}`
          ),
        }
    )
  )

describe("the trades behind an inferred broker", () => {
  it.effect(
    "are the broker's at the filed prices, in time order, with the lots filed on the side and those it traded",
    () =>
      Effect.gen(function* () {
        const stage = world()
        yield* stage.build(TUE, [
          bought("YP", 500, 8),
          bought("CC", 500, 3),
          bought("YP", 505, 6),
          bought("YP", 510, 90),
          bought("YP", 500, 4),
          ["CUAN", "ZP", "YP", 500, 7],
        ])
        yield* stage.file("A", "CUAN", [
          [
            ["buy", 600, 500, TUE],
            ["buy", 400, 500, TUE],
            ["buy", 500, 505, TUE],
            ["sell", 700_000, 500, TUE],
          ],
        ])
        yield* stage.run
        assert.deepStrictEqual(yield* opened(stage), {
          broker: YP,
          fit: "price",
          matchedDay: WibDate.make(TUE),
          filedLots: 15,
          brokerLots: 18,
          keptLots: 18,
          count: 3,
          trades: ["09:00:00 500 8", "09:00:02 505 6", "09:00:04 500 4"],
        })
        // None is named for the sells.
        assert.isUndefined(yield* opened(stage, { side: "sell" }))
      })
  )

  it.effect(
    "are the broker's whole side of the earlier day a settlement day was matched on",
    () =>
      Effect.gen(function* () {
        const stage = world()
        // An averaged price it never traded at.
        yield* stage.build(TUE, [bought("YP", 495, 5), bought("YP", 505, 5)])
        yield* stage.build(THU, [bought("PD", 500, 2)])
        yield* stage.file("A", "CUAN", [[["buy", 1_000, 500, THU]]])
        yield* stage.run
        assert.deepStrictEqual(yield* opened(stage, { day: THU }), {
          broker: YP,
          fit: "exact",
          matchedDay: WibDate.make(TUE),
          filedLots: 10,
          brokerLots: 10,
          keptLots: 10,
          count: 2,
          trades: ["09:00:00 495 5", "09:00:01 505 5"],
        })
      })
  )

  it.effect(
    "tell the broker's lots from those of the trades kept, where the day's tape lacks some",
    () =>
      Effect.gen(function* () {
        const stage = world()
        const kept = [bought("YP", 500, 7)]
        yield* stage.build(TUE, kept)
        const tape = stage.objects.get(TUE)!
        yield* stage.build(TUE, [...kept, bought("YP", 500, 3)])
        stage.objects.set(TUE, tape)
        yield* stage.file("A", "CUAN", [[["buy", 1_000, 500, TUE]]])
        yield* stage.run
        const read = yield* opened(stage)
        assert.deepInclude(read, {
          fit: "exact",
          filedLots: 10,
          brokerLots: 10,
          keptLots: 7,
          count: 1,
        })
      })
  )

  it.effect(
    "are none for another holder, side, day or stock, and none once the answer isn't current",
    () =>
      Effect.gen(function* () {
        const stage = world()
        yield* stage.build(TUE, [bought("YP", 500, 10)])
        yield* stage.file("A", "CUAN", [[["buy", 1_000, 500, TUE]]])
        yield* stage.run
        assert.isDefined(yield* opened(stage))
        for (const other of [
          { number: 2 },
          { side: "sell" },
          { day: THU },
          { code: StockCode.make("BBCA") },
        ] as const)
          assert.isUndefined(yield* opened(stage, other))
        yield* stage.build(
          TUE,
          [bought("YP", 500, 10)],
          "2026-12-22T08:00:00.000Z"
        )
        assert.isUndefined(yield* opened(stage))
      })
  )

  it.effect("list the first of a very long list, and count them all", () =>
    Effect.gen(function* () {
      const stage = world()
      const many = TRADES_LISTED + 5
      yield* stage.build(TUE, [bought("YP", 500, many)])
      yield* stage.file("A", "CUAN", [[["buy", many * 100, 500, TUE]]])
      yield* stage.run
      stage.holdings.database.exec(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${many})
        INSERT OR REPLACE INTO inferred_broker_trade
        SELECT disclosure_key, holder_number, kind, day, i, NULL, 500, 1
        FROM inferred_broker_match, n`
      )
      const read = yield* opened(stage)
      assert.strictEqual(read?.trades.length, TRADES_LISTED)
      assert.strictEqual(read?.trades[0], "— 500 1")
      assert.deepInclude(read, {
        count: many,
        brokerLots: many,
        keptLots: many,
      })
    })
  )
})
