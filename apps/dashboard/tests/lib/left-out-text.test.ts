// What insider net buying left out, in words (src/lib/left-out-text.ts).
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { leftOutOfReports, notCounted } from "@/lib/left-out-text"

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
