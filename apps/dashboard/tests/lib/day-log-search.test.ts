import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { DayLogFilter } from "@/lib/day-log"
import {
  dayLogFilterOf,
  dayLogSearch,
  parseDayLogSearch,
} from "@/lib/day-log-search"
import { RunLogFilter } from "@/lib/disclosure-run-log"

describe("the day log's search", () => {
  it.effect("is its filter, and All without one", () =>
    Effect.gen(function* () {
      for (const filter of ["archive", "parse", "not-complete"] as const) {
        const search = yield* parseDayLogSearch(DayLogFilter, { runs: filter })
        assert.deepStrictEqual(search, { runs: filter })
        assert.deepStrictEqual(yield* dayLogSearch(filter), search)
        assert.strictEqual(yield* dayLogFilterOf(search), filter)
      }
      assert.strictEqual(yield* dayLogFilterOf({}), "all")
    })
  )

  it.effect("drops what it doesn't know, and All, which a URL leaves out", () =>
    Effect.gen(function* () {
      for (const raw of [
        {},
        { runs: "all" },
        { runs: "failed" },
        { runs: 1 },
        { runs: ["parse"] },
        { other: "x" },
      ])
        assert.deepStrictEqual(yield* parseDayLogSearch(DayLogFilter, raw), {
          runs: undefined,
        })
    })
  )

  it.effect("keeps only the filters its log has", () =>
    Effect.gen(function* () {
      const search = yield* parseDayLogSearch(RunLogFilter, {
        runs: "not-complete",
      })
      assert.deepStrictEqual(search, { runs: "not-complete" })
      assert.strictEqual(yield* dayLogFilterOf(search), "not-complete")
      for (const runs of ["archive", "parse", "all"])
        assert.deepStrictEqual(
          yield* parseDayLogSearch(RunLogFilter, { runs }),
          {
            runs: undefined,
          }
        )
    })
  )
})
