// Investor Harbor's Day's holder moves (spec apinrdw/kumora#893, "Start
// page"), after a real archive run stored the trimmed above-5% fixtures (11,
// 12, 24 and 25 Jun, 19 and 20 Nov 2026) and the above-5% parse run derived
// their moves.
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { DateTime, Effect, Layer } from "effect"

import {
  BrokerTotalsDb,
  BrokerTotalsDbError,
  writeBuiltDay,
} from "@/server/broker-totals/db"
import { investorHarborRead } from "@/server/holdings/investor-harbor"
import { above1ParseRuns } from "@/server/shareholding/above-1-parse"

import {
  archiveAndParse,
  runParse,
  type World,
  world,
} from "./above-5-world.ts"
import {
  memoryBrokerTotalsDb,
  type MemoryBrokerTotalsDb,
} from "../broker-totals/memory-broker-totals-db.ts"

const parsed = Effect.gen(function* () {
  const w = world({ withAbove1: true })
  yield* archiveAndParse(w, "cron-2026-11-25")
  yield* runParse(above1ParseRuns)(w, "cron-2026-11-25")
  return w
})

const build = (
  db: MemoryBrokerTotalsDb,
  day: string,
  closes: Readonly<Record<string, number>>
) =>
  writeBuiltDay(
    WibDate.make(day),
    {
      totals: [],
      candles: Object.entries(closes).map(([code, close]) => ({
        code: StockCode.make(code),
        open: close,
        high: close,
        low: close,
        close,
        volume: 1,
        value: close,
        trades: 1,
      })),
      missingTrades: 0,
    },
    1,
    DateTime.makeUnsafe(`${day}T10:00:00Z`)
  ).pipe(Effect.provide(db.layer))

const movesOf = (
  w: World,
  {
    day,
    stock,
    totals = memoryBrokerTotalsDb().layer,
  }: {
    readonly day?: string
    readonly stock?: string
    readonly totals?: Layer.Layer<BrokerTotalsDb>
  } = {}
) =>
  investorHarborRead({
    focus:
      stock === undefined
        ? undefined
        : { kind: "stock", code: StockCode.make(stock) },
    day: day === undefined ? undefined : WibDate.make(day),
  }).pipe(
    Effect.map(({ dayMoves }) => dayMoves),
    Effect.provide(Layer.merge(w.holdings.layer, totals))
  )

describe("Investor Harbor's Day's holder moves", () => {
  it.effect(
    "lists every above-5% holder move of the newest day across stocks, each against its day before",
    () =>
      Effect.gen(function* () {
        const moves = yield* movesOf(yield* parsed)
        // Investor Tides' 20 Nov: 4 holders across 3 stocks. With no close,
        // by the change in %, then by stock and name.
        assert.deepStrictEqual(
          moves.map((move) => [
            move.code,
            move.name,
            move.move,
            move.shareChange,
            move.percentageChange,
            move.stakeNow,
            move.origin,
            move.valueChange,
          ]),
          [
            [
              "NSSS",
              "PT SAMUEL SEKURITAS INDONESIA",
              "down",
              -219_424_600,
              -92,
              4402,
              "local",
              undefined,
            ],
            [
              "TRUE",
              "PT PERINTIS TRINITI PROPERTI TBK",
              "down",
              -58_765_800,
              -77,
              695,
              "local",
              undefined,
            ],
            [
              "ENRG",
              "CGS INTERNATIONAL SEKURITAS INDONESIA",
              "down",
              -500,
              0,
              685,
              "local",
              undefined,
            ],
            [
              "ENRG",
              "MAYBANK SEKURITAS INDONESIA",
              "up",
              20_000,
              0,
              657,
              "local",
              undefined,
            ],
          ]
        )
        assert.strictEqual(moves[1]?.issuerName, "TRINITI DINAMIK Tbk, PT")
      })
  )

  it.effect(
    "orders them by the absolute value of the change at the day's closes, those without a close last",
    () =>
      Effect.gen(function* () {
        const w = yield* parsed
        const totals = memoryBrokerTotalsDb()
        // ENRG untraded that day; 19 Nov's closes are another day's.
        yield* build(totals, "2026-11-19", { ENRG: 1_000 })
        yield* build(totals, "2026-11-20", { NSSS: 10, TRUE: 150 })
        const moves = yield* movesOf(w, { totals: totals.layer })
        assert.deepStrictEqual(
          moves.map(({ code, name, valueChange }) => [code, name, valueChange]),
          [
            // −58,765,800 × 150 outweighs −219,424,600 × 10.
            ["TRUE", "PT PERINTIS TRINITI PROPERTI TBK", -8_814_870_000],
            ["NSSS", "PT SAMUEL SEKURITAS INDONESIA", -2_194_246_000],
            ["ENRG", "CGS INTERNATIONAL SEKURITAS INDONESIA", undefined],
            ["ENRG", "MAYBANK SEKURITAS INDONESIA", undefined],
          ]
        )

        // A gain and a loss rank alike by their size.
        yield* build(totals, "2026-11-20", {
          ENRG: 400,
          NSSS: 10,
          TRUE: 150,
        })
        assert.deepStrictEqual(
          (yield* movesOf(w, { totals: totals.layer })).map(
            ({ code, valueChange }): [string, number | undefined] => [
              code,
              valueChange,
            ]
          ),
          [
            ["TRUE", -8_814_870_000],
            ["NSSS", -2_194_246_000],
            ["ENRG", 8_000_000],
            ["ENRG", -200_000],
          ]
        )
      })
  )

  it.effect(
    "flags a New holder's crossing up into 5% and an Off-list holder's down out of 5%, as of a picked day",
    () =>
      Effect.gen(function* () {
        const moves = yield* movesOf(yield* parsed, { day: "2026-11-19" })
        assert.lengthOf(moves, 13)
        assert.deepStrictEqual(
          moves
            .filter(({ crossing }) => crossing !== undefined)
            .map((move) => [
              move.code,
              move.name,
              move.move,
              move.crossing,
              move.stakeBefore,
              move.stakeNow,
              move.origin,
            ]),
          [
            [
              "ENRG",
              "CGS INTERNATIONAL SECURITIES HONG KONG LIMITED",
              "new",
              "up into 5%",
              undefined,
              728,
              "foreign",
            ],
            [
              "NSSS",
              "PT SAMUEL SEKURITAS INDONESIA",
              "new",
              "up into 5%",
              undefined,
              4494,
              "local",
            ],
            // Its origin from the day before's blocks, the last it was
            // listed.
            [
              "NSSS",
              "PT SAMUEL TUMBUH BERSAMA",
              "off list",
              "down out of 5%",
              3430,
              undefined,
              "local",
            ],
            [
              "TRUE",
              "PT PERINTIS TRINITI PROPERTI TBK",
              "new",
              "up into 5%",
              undefined,
              772,
              "local",
            ],
          ]
        )
        // Up, Down and Transfer never cross.
        assert.isTrue(
          moves.every(
            ({ move, crossing }) =>
              (crossing === undefined) === !["new", "off list"].includes(move)
          )
        )
      })
  )

  it.effect("leaves out the ≥1% holders' moves, whose report is monthly", () =>
    Effect.gen(function* () {
      const w = yield* parsed
      w.holdings.database.exec(`INSERT INTO above_1_move VALUES ('2026-11-20',
        'AADI', 'MONTH HOLDER#1', 'ADARO ANDALAN INDONESIA Tbk, PT',
        'MONTH HOLDER', '[]', NULL, 'up', '[]', 100, 200, 300, 100, '[]',
        NULL)`)
      const moves = yield* movesOf(w)
      assert.lengthOf(moves, 4)
      assert.notInclude(
        moves.map(({ code }): string => code),
        "AADI"
      )
    })
  )

  it.effect("are none with a focus, and none on a refused day", () =>
    Effect.gen(function* () {
      const w = yield* parsed
      assert.deepStrictEqual(yield* movesOf(w, { stock: "NSSS" }), [])
      assert.deepStrictEqual(yield* movesOf(w, { day: "2026-06-13" }), [])
    })
  )

  it.effect("are listed unvalued when the closes aren't read", () =>
    Effect.gen(function* () {
      const moves = yield* movesOf(yield* parsed, {
        totals: Layer.succeed(
          BrokerTotalsDb,
          BrokerTotalsDb.of({
            batch: () =>
              Effect.fail(new BrokerTotalsDbError({ cause: "D1 is down" })),
          })
        ),
      })
      assert.lengthOf(moves, 4)
      assert.isTrue(moves.every(({ valueChange }) => valueChange === undefined))
    })
  )
})
