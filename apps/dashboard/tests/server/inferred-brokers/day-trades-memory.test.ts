// Spec apinrdw/kumora#1177, "The run", ticket #1179: at the largest day the
// store accepts (1.5M trades, the status comment in broker-codes.ts), with
// every stock filed, a match step holds its trades as columns of numbers, and
// of a match no more trades than a page lists.
import { setFlagsFromString } from "node:v8"
import { runInNewContext } from "node:vm"

import { assert, describe, it } from "@effect/vitest"
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect, Layer } from "effect"

import { type BrokerMatch, matchBroker } from "@/domain/inferred-broker"
import { HoldingsDb } from "@/server/holdings/db"
import { makeDayTrades } from "@/server/inferred-brokers/day-trades"
import { matchesOf } from "@/server/inferred-brokers/store"

setFlagsFromString("--expose-gc")
const gc = runInNewContext("gc") as () => void

// The heap, and the columns outside it.
const memory = () => {
  gc()
  const { heapUsed, arrayBuffers } = process.memoryUsage()
  return heapUsed + arrayBuffers
}

const TRADES = 1_500_000
const STOCKS = 900
const BROKERS = 90

const CODES = Array.from({ length: STOCKS }, (_, n) =>
  StockCode.make(`S${String(n).padStart(3, "0")}`)
)
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
const NAMES = Array.from({ length: BROKERS }, (_, n) =>
  BrokerCode.make(`${LETTERS[Math.floor(n / 26)]}${LETTERS[n % 26]}`)
)
const stock = (n: number) => CODES[n % STOCKS]!
const broker = (n: number) => NAMES[n % BROKERS]!

describe("a match step at the largest accepted day", () => {
  it.effect(
    "holds a day of every stock's trades in under 64 MiB",
    () =>
      Effect.gen(function* () {
        const before = memory()
        const day = yield* makeDayTrades
        yield* Effect.sync(() => {
          for (let n = 0; n < TRADES; n++) {
            const round = Math.floor(n / STOCKS)
            day.add([
              n,
              stock(n),
              1_000 + (round % 50),
              1 + (round % 9),
              "RG",
              broker(round),
              broker(round + 1),
            ])
          }
        })
        assert.isBelow(memory() - before, 64 * 1024 * 1024)

        // Every stock hands its trades back whole.
        let lots = 0
        for (let n = 0; n < STOCKS; n++) {
          const match = yield* matchBroker(
            {
              side: "buy",
              transactions: [{ shares: 100_000_000, price: 1_000 }],
            },
            { trades: day.of(stock(n)), totals: [] }
          )
          assert.strictEqual(match.outcome, "none")
          for (const trade of day.of(stock(n))) lots += trade.lots
        }
        let added = 0
        for (let n = 0; n < TRADES; n++)
          added += 1 + (Math.floor(n / STOCKS) % 9)
        assert.strictEqual(lots, added)
        assert.isBelow(memory() - before, 64 * 1024 * 1024)
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "holds a day of one stock and broker, matched for several holders, in under 64 MiB",
    () =>
      Effect.gen(function* () {
        const before = memory()
        const day = yield* makeDayTrades
        yield* Effect.sync(() => {
          for (let n = 0; n < TRADES; n++)
            day.add([n, stock(0), 1_000, 1, "RG", broker(0), broker(1)])
        })
        const matches: Array<BrokerMatch> = []
        for (const lots of [100, 1_000, TRADES])
          matches.push(
            yield* matchBroker(
              {
                side: "buy",
                transactions: [{ shares: lots * 100, price: 1_000 }],
              },
              {
                trades: day.of(stock(0)),
                totals: [
                  {
                    broker: broker(0),
                    buyLots: TRADES,
                    buyValue: TRADES * 100 * 1_000,
                    sellLots: 0,
                    sellValue: 0,
                  },
                ],
              }
            )
          )
        assert.isBelow(memory() - before, 64 * 1024 * 1024)
        assert.deepStrictEqual(
          matches.map((match) =>
            match.outcome === "named" ? `${match.fit} ${match.lots}` : ""
          ),
          [`price ${TRADES}`, `price ${TRADES}`, `exact ${TRADES}`]
        )
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "stores its matches as it goes, holding under 8 MiB of them however many",
    () =>
      Effect.gen(function* () {
        const trade = {
          time: 1_765_764_000_000,
          price: 1_000,
          lots: 1,
          board: "RG",
          buyer: broker(0),
          seller: broker(1),
        } as const
        const match = yield* matchBroker(
          { side: "buy", transactions: [{ shares: 100_000, price: 1_000 }] },
          { trades: Array.from({ length: 5_000 }, () => trade), totals: [] }
        )
        assert.strictEqual(match.outcome, "named")
        const holders = 300
        const stored = new Set<unknown>()
        const holdings = Layer.succeed(HoldingsDb)({
          batch: (statements) =>
            Effect.sync(() => {
              for (const { sql, params } of statements)
                if (sql.startsWith("INSERT INTO inferred_broker_match"))
                  for (const [, holder] of JSON.parse(String(params.at(-1))))
                    stored.add(holder)
              return statements.map(() => [])
            }),
        })
        yield* Effect.gen(function* () {
          const matches = yield* matchesOf(
            WibDate.make("2026-12-15"),
            "2026-12-16T00:00:00.000Z"
          )
          const before = memory()
          for (let holder = 1; holder <= holders; holder++)
            yield* matches.add(
              {
                disclosure: "20261219100000-change",
                holderNumber: holder,
                side: "buy",
                code: stock(0),
                parsedAt: "2026-12-20T14:00:00.000Z",
                transactions: [],
              },
              match
            )
          assert.isBelow(memory() - before, 8 * 1024 * 1024)
          yield* matches.store
        }).pipe(Effect.provide(holdings))
        assert.strictEqual(stored.size, holders)
      }),
    { timeout: 30_000 }
  )
})
