// What insider net buying left out, in words (src/lib/left-out-text.ts).
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { leftOutOfReports, notCounted } from "@/lib/left-out-text"

describe("shares moved as collateral", () => {
  it.effect("are named so in the table's line and the row's tag", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* leftOutOfReports("collateral"),
        "with a collateral move"
      )
      assert.strictEqual(
        (yield* notCounted(
          { reasons: ["collateral"], counted: 0, replacedOn: undefined },
          1
        ))?.reasons,
        "Collateral move"
      )
    })
  )
})

describe("a buy or sell of no shares", () => {
  // A form can state 0, which isn't stating none.
  it.effect("is said to have zero or unstated shares", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* leftOutOfReports("unstated"),
        "with zero or unstated shares"
      )
      assert.strictEqual(
        (yield* notCounted(
          { reasons: ["unstated"], counted: 0, replacedOn: undefined },
          1
        ))?.reasons,
        "Zero or unstated shares"
      )
    })
  )
})
