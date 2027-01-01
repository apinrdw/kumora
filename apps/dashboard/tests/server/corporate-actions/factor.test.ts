// The two adjustment factors an admin can apply to a held corporate action
// (spec apinrdw/kumora#1113, "Factor rules"), from worked examples of IDX's
// own previous closes.
import { assert, describe, it } from "@effect/vitest"
import { Effect, Option } from "effect"

import { closeFactor, termsFactor } from "@/server/corporate-actions/factor"

// The parse seam (parse.test.ts) checks the factor from the terms for a
// split, a reverse split and a rights issue in and out of the money.
describe("the factor from Stockbit's terms", () => {
  it.effect("is none for a rights issue with no cum close", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* termsFactor(
          {
            kind: "rights_issue",
            oldShares: 9,
            newShares: 1,
            exercisePrice: 100,
          },
          Option.none()
        ),
        Option.none()
      )
    })
  )
})

// IDX's own previous close, for these and the four others of 2026, is in
// parse.test.ts.
describe("the factor of bonus shares", () => {
  it.effect("is the old shares over the old and new together", () =>
    Effect.gen(function* () {
      for (const [oldShares, newShares, factor] of [
        [1, 1, 1 / 2],
        [100, 30, 100 / 130],
      ] as const)
        assert.deepStrictEqual(
          yield* termsFactor(
            { kind: "bonus", oldShares, newShares, exercisePrice: null },
            Option.none()
          ),
          Option.some(factor)
        )
    })
  )
})

describe("the close-derived factor", () => {
  // RMKE 1:5, ex 2026-07-17: IDX's previous close was 496 for 2,480.
  it.effect("is the previous close on the ex-date over the cum close", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* closeFactor(Option.some(496), Option.some(2_480)),
        Option.some(0.2)
      )
    })
  )

  it.effect("is none without either close", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* closeFactor(Option.none(), Option.some(2_480)),
        Option.none()
      )
      assert.deepStrictEqual(
        yield* closeFactor(Option.some(496), Option.none()),
        Option.none()
      )
    })
  )
})
