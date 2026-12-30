// Market Summary's read waits for two database trips: the Day close, then
// the sector map beside the day's broker totals (apinrdw/kumora#1296).
import { assert, describe, it } from "@effect/vitest"
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { WorkerEnv } from "@workspace/server"
import { DateTime, Deferred, Effect, Fiber, Layer } from "effect"

import { BrokerTotalsDb, writeBuiltDay } from "@/server/broker-totals/db"
import { DayCloseDb, writeDayClose } from "@/server/day-close/db"
import { HoldingsDb } from "@/server/holdings/db"
import { marketSummaryRead } from "@/server/market-summary/market-summary"

import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import { memoryDayCloseDb } from "../day-close/memory-day-close-db.ts"
import { memoryHoldingsDb } from "../holdings/memory-holdings-db.ts"

const MONDAY = WibDate.make("2026-11-09")
const BBCA = StockCode.make("BBCA")

const wib = (time: string) => DateTime.makeUnsafe(`${MONDAY}T${time}+07:00`)

// The three databases, and Monday's object, which says the day is
// unbuildable.
const databases = () =>
  Layer.mergeAll(
    memoryDayCloseDb().layer,
    memoryHoldingsDb().layer,
    memoryBrokerTotalsDb().layer,
    Layer.succeed(WorkerEnv)({
      TRADING_DAY: {
        getByName: () => ({
          fetch: () =>
            Effect.runPromise(
              Effect.succeed(Response.json({ unbuildable: true }))
            ),
        }),
      },
    } as unknown as WorkerEnv["Service"])
  )

const sealMonday = writeDayClose({
  day: MONDAY,
  ihsgClose: 7_070,
  closes: [
    {
      code: BBCA,
      last: 8_100,
      previousClose: 8_000,
      open: 8_000,
      high: 8_100,
      low: 8_000,
      value: 2e9,
      volume: 1_000,
      frequency: 50,
      regularValue: 2e9,
    },
  ],
})

const buildMonday = writeBuiltDay(
  MONDAY,
  {
    totals: [
      {
        code: BBCA,
        broker: BrokerCode.make("AK"),
        investorType: "F",
        buyLots: 10,
        buyValue: 5e9,
        sellLots: 4,
        sellValue: 2e9,
        buyFreq: 1,
        sellFreq: 1,
      },
    ],
    candles: [],
    missingTrades: 0,
  },
  1,
  wib("17:05:00")
)

// The page's read at `time` WIB, each batch it sends held open until the read
// can go no further without an answer. `waits` lists the batches of each such
// wait.
const heldRead = Effect.fnUntraced(function* (time: string) {
  const waits: Array<Array<string>> = []
  let open: Array<{ name: string; answered: Deferred.Deferred<void> }> = []
  const hold = <A, E>(name: string, answer: Effect.Effect<A, E>) =>
    Effect.gen(function* () {
      const answered = yield* Deferred.make<void>()
      open.push({ name, answered })
      yield* Deferred.await(answered)
      return yield* answer
    })
  const dayClose = yield* DayCloseDb
  const holdings = yield* HoldingsDb
  const totals = yield* BrokerTotalsDb
  const reading = yield* marketSummaryRead(wib(time)).pipe(
    Effect.provideService(DayCloseDb, {
      batch: (statements) => hold("Day close", dayClose.batch(statements)),
    }),
    Effect.provideService(HoldingsDb, {
      batch: (statements) => hold("sector map", holdings.batch(statements)),
    }),
    Effect.provideService(BrokerTotalsDb, {
      batch: (statements) => hold("broker totals", totals.batch(statements)),
    }),
    Effect.forkChild
  )
  for (;;) {
    for (let turn = 0; turn < 50; turn++) yield* Effect.yieldNow
    if (open.length === 0) break
    const wait = open
    open = []
    waits.push(wait.map(({ name }) => name).sort())
    for (const { answered } of wait)
      yield* Deferred.succeed(answered, undefined)
  }
  return { waits, summary: yield* Fiber.join(reading) }
})

const TWO_WAITS = [["Day close"], ["broker totals", "sector map"]]

describe("Market Summary's database trips", () => {
  it.effect("sends three batches in two waits on a built day", () =>
    Effect.gen(function* () {
      yield* sealMonday
      yield* buildMonday
      const { waits, summary } = yield* heldRead("17:30:00")
      assert.deepStrictEqual(waits, TWO_WAITS)
      assert(summary._tag === "Day")
      assert.strictEqual(summary.parts.foreignFlow.state, "ready")
      assert.strictEqual(summary.parts.topBrokers.state, "ready")
    }).pipe(Effect.provide(databases()))
  )

  for (const [name, time, state] of [
    ["a day still building", "17:30:00", "building"],
    ["a gap day", "18:00:00", "unavailable"],
  ] as const)
    it.effect(`sends no more on ${name}`, () =>
      Effect.gen(function* () {
        yield* sealMonday
        const { waits, summary } = yield* heldRead(time)
        assert.deepStrictEqual(waits, TWO_WAITS)
        assert(summary._tag === "Day")
        assert.deepStrictEqual(summary.parts.foreignFlow, { state })
        assert.deepStrictEqual(summary.parts.topBrokers, { state })
      }).pipe(Effect.provide(databases()))
    )

  it.effect("asks for the Day close alone before the first seal", () =>
    Effect.gen(function* () {
      const { waits, summary } = yield* heldRead("10:00:00")
      assert.deepStrictEqual(waits, [["Day close"]])
      assert.strictEqual(summary._tag, "NoDayClose")
    }).pipe(Effect.provide(databases()))
  )
})
