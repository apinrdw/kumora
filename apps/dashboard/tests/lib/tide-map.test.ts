// The tide map's tiles, the strip's scale, and the shares a move counts
// toward a tide.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { tideShares } from "@/domain/holdings"
import { stripScale, tideMap } from "@/lib/tide-map"

const area = ({ width, height }: { width: number; height: number }) =>
  width * height

describe("tideMap", () => {
  it.effect("fills the box, each tile's area its share of the sizes", () =>
    Effect.gen(function* () {
      const tiles = yield* tideMap([60, -30, 10], (size) => size, 400, 200)
      assert.deepStrictEqual(
        tiles.map(({ item }) => item),
        [60, -30, 10]
      )
      const total = tiles.reduce((sum, tile) => sum + area(tile), 0)
      assert.closeTo(total, 400 * 200, 1e-6)
      for (const tile of tiles) {
        assert.closeTo(area(tile) / total, Math.abs(tile.item) / 100, 1e-9)
        assert.isAtLeast(tile.x, 0)
        assert.isAtLeast(tile.y, 0)
        assert.isAtMost(tile.x + tile.width, 400 + 1e-9)
        assert.isAtMost(tile.y + tile.height, 200 + 1e-9)
      }
      assert.isTrue(tiles.every(({ capped }) => !capped))
    })
  )

  // TPIA on 1 Dec 2026: +Rp11.8 T against MSIN's −Rp107 B next.
  it.effect("caps a size over twice the next one's, and marks it", () =>
    Effect.gen(function* () {
      const tiles = yield* tideMap([11_809, -107, 46], (size) => size, 300, 300)
      const [tpia, msin] = tiles
      assert.isTrue(tpia?.capped)
      assert.isFalse(msin?.capped)
      if (tpia && msin) assert.closeTo(area(tpia) / area(msin), 2, 1e-9)
      else assert.fail("two tiles")
    })
  )

  it.effect("leaves out items of no size, and draws nothing in no room", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        (yield* tideMap([0, 5], (size) => size, 100, 100)).map(
          ({ item }) => item
        ),
        [5]
      )
      assert.deepStrictEqual(yield* tideMap([5], (size) => size, 0, 100), [])
      assert.deepStrictEqual(yield* tideMap([], (size) => size, 100, 100), [])
    })
  )
})

describe("stripScale", () => {
  it.effect(
    "reaches full height at two and a half times the 80th percentile",
    () =>
      Effect.gen(function* () {
        const values = [...Array.from({ length: 9 }, (_, at) => at + 1), 1_000]
        // The 80th percentile is 9; a 1,000 block deal runs past 22.5.
        assert.strictEqual(yield* stripScale(values), 22.5)
      })
  )

  it.effect("is the largest value when that is lower, and 1 with none", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* stripScale([-4, 2, 3]), 4)
      assert.strictEqual(yield* stripScale([]), 1)
    })
  )
})

describe("tideShares", () => {
  it.effect("counts an Up's or a Down's change, and a Transfer's none", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* tideShares("daily", "up", 20_000, { before: 657, now: 658 }),
        20_000
      )
      assert.strictEqual(
        yield* tideShares("daily", "down", -500, { before: 685, now: 684 }),
        -500
      )
      assert.strictEqual(
        yield* tideShares("daily", "transfer", 0, { before: 922, now: 922 }),
        0
      )
    })
  )

  // AADI in Nov 2026: Adaro Strategic Investments left the ≥1% list from
  // 41.10%; only its stake above 1% surely crossed.
  it.effect("counts a crossing's stake above the threshold only", () =>
    Effect.gen(function* () {
      assert.closeTo(
        yield* tideShares("monthly", "off list", -3_200_142_830, {
          before: 4110,
        }),
        -3_200_142_830 * (1 - 100 / 4110),
        1e-3
      )
      assert.closeTo(
        yield* tideShares("daily", "new", 1_000, { now: 1000 }),
        500,
        1e-9
      )
      assert.strictEqual(
        yield* tideShares("daily", "new", 1_000, { before: 600 }),
        0
      )
    })
  )
})
