// Spec apinrdw/kumora#1177, "The run", ticket #1179: at the largest day the
// store accepts (1.5M trades, the status comment in broker-codes.ts), with
// every stock filed, a match step holds its trades as columns of numbers and
// never one as an object past its own stock's match.
import { setFlagsFromString } from "node:v8"
import { runInNewContext } from "node:vm"

import { assert, describe, it } from "@effect/vitest"
import { BrokerCode, StockCode } from "@workspace/relay"
import { Effect } from "effect"

import { matchBroker } from "@/domain/inferred-broker"
import { makeDayTrades } from "@/server/inferred-brokers/day-trades"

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
})
