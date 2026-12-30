// How often one message to the pages works out the market conditions
// (apinrdw/kumora#1293): once, for all its codes, so every code's figures and
// the conditions sent beside them are of one moment.
import { assert, describe, it } from "@effect/vitest"
import { decodeViewerDown } from "@workspace/relay"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { vi } from "vitest"

import { stockbitBook, stockbitTrade, tradingDay } from "./day-harness"

const reads = vi.hoisted(() => ({ count: 0 }))

vi.mock(import("@/server/market-live/feed-health"), (importOriginal) =>
  importOriginal().then((original) => ({
    ...original,
    makeFeedHealth: (options) =>
      Effect.map(original.makeFeedHealth(options), (health) => ({
        ...health,
        conditionsAt: (now) =>
          Effect.suspend(() => {
            reads.count++
            return health.conditionsAt(now)
          }),
      })),
  }))
)

// The nth stock code: AAAA, AAAB and on.
const codeOf = (index: number) =>
  `AA${String.fromCharCode(65 + Math.floor(index / 26), 65 + (index % 26))}`

// How often a snapshot, then a delta, read the conditions on a day whose
// scanner holds `codes` codes.
const readsWith = Effect.fnUntraced(function* (codes: number) {
  yield* TestClock.setTime(Date.parse("2026-11-09T09:10:00+07:00"))
  const day = yield* tradingDay()
  yield* day.frames(
    Array.from({ length: codes }, (_, index) => codeOf(index)).flatMap(
      (code) => [
        stockbitBook({
          code,
          side: "BID",
          time: "09:10:00",
          levels: [[1000, 10, 1000]],
        }),
        stockbitBook({
          code,
          side: "OFFER",
          time: "09:10:00",
          levels: [[1005, 10, 1000]],
        }),
      ]
    )
  )
  yield* TestClock.adjust("300 millis")

  reads.count = 0
  const page = yield* day.viewer("IHSG")
  const snapshot = reads.count
  const first = yield* decodeViewerDown(page.sent.at(-1)!)
  assert.strictEqual(first.scannerFigures?.length, codes)
  yield* TestClock.adjust("300 millis")

  const sent = page.sent.length
  yield* day.trades([
    stockbitTrade({
      number: 1,
      time: "09:10:00",
      code: codeOf(0),
      price: 1005,
      lots: 1,
      side: "buy",
    }),
  ])
  reads.count = 0
  yield* TestClock.adjust("250 millis")
  const delta = reads.count
  assert.strictEqual(page.sent.length, sent + 1, "one delta went out")
  yield* day.evicted
  return { snapshot, delta }
})

describe("the market conditions", () => {
  it.effect("are read once for a message, with 2 codes and with 200", () =>
    Effect.gen(function* () {
      const once = { snapshot: 1, delta: 1 }
      assert.deepStrictEqual(
        [yield* readsWith(2), yield* readsWith(200)],
        [once, once]
      )
    })
  )
})
