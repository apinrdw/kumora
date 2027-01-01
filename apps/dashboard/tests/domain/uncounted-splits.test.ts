// Which split a page names beside a value whose shares a KSEI list still
// counts from before it.
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import {
  listedPrices,
  type ShareSplit,
  uncountedSplits,
} from "@/domain/share-splits"

const day = (date: string) => WibDate.make(date)

const PKPK = StockCode.make("PKPK")
const split = (exDate: string, factor: number | null = 0.2) =>
  ({ code: PKPK, exDate: day(exDate), paidOn: null, factor }) as ShareSplit

// The split named of PKPK on the list dated `list` at a close of `on`.
const named = Effect.fnUntraced(function* (
  on: string,
  list: string,
  splits: ReadonlyArray<ShareSplit>,
  closes: ReadonlyMap<StockCode, number> = new Map([[PKPK, 1_000]])
) {
  const prices = yield* listedPrices(closes, day(on), day(list), splits)
  const dates = yield* uncountedSplits(prices, day(on), day(list), splits)
  assert.isAtMost(dates.size, 1)
  const exDate: string | undefined = dates.get(PKPK)
  return exDate
})

describe("the split a list doesn't count yet", () => {
  it.effect("is named from its ex-date until a list has the new shares", () =>
    Effect.gen(function* () {
      const splits = [split("2026-12-18")]
      for (const [on, expected] of [
        ["2026-12-17", undefined],
        ["2026-12-18", "2026-12-18"],
        ["2026-12-21", "2026-12-18"],
        ["2026-12-22", undefined],
      ] as const)
        assert.strictEqual(yield* named(on, on, splits), expected, on)
      // A month's list stands for weeks.
      assert.strictEqual(
        yield* named("2027-01-12", "2026-11-30", splits),
        "2026-12-18"
      )
    })
  )

  it.effect("is the earliest of several, in any order", () =>
    Effect.gen(function* () {
      const splits = [split("2026-12-18"), split("2026-12-07")]
      for (const each of [splits, [...splits].reverse()])
        assert.strictEqual(
          yield* named("2026-12-18", "2026-11-30", each),
          "2026-12-07"
        )
      // This list counts the first one's.
      assert.strictEqual(
        yield* named("2026-12-18", "2026-12-18", splits),
        "2026-12-18"
      )
    })
  )

  it.effect(
    "is none for a stock with no value: no close, or a held split",
    () =>
      Effect.gen(function* () {
        const on = "2026-12-18"
        assert.isUndefined(yield* named(on, on, [split(on)], new Map()))
        assert.isUndefined(
          yield* named(on, "2026-11-30", [split(on, null), split("2026-12-07")])
        )
      })
  )
})
