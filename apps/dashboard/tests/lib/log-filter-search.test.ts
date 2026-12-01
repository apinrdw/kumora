import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { DayLogFilter } from "@/lib/day-log"
import {
  logFilterOf,
  logFilterSearch,
  parseLogFilterSearch,
} from "@/lib/log-filter-search"
import { RunLogFilter } from "@/lib/disclosure-run-log"

describe("a log's filter in its page's search", () => {
  it.effect("is its filter, and All without one", () =>
    Effect.gen(function* () {
      for (const filter of ["archive", "parse", "not-complete"] as const) {
        const search = yield* parseLogFilterSearch(DayLogFilter, {
          runs: filter,
        })
        assert.deepStrictEqual(search, { runs: filter })
        assert.deepStrictEqual(yield* logFilterSearch(filter), search)
        assert.strictEqual(yield* logFilterOf(search), filter)
      }
      assert.strictEqual(yield* logFilterOf({}), "all")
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
        assert.deepStrictEqual(yield* parseLogFilterSearch(DayLogFilter, raw), {
          runs: undefined,
        })
    })
  )

  it.effect("keeps only the filters its log has", () =>
    Effect.gen(function* () {
      const search = yield* parseLogFilterSearch(RunLogFilter, {
        runs: "not-complete",
      })
      assert.deepStrictEqual(search, { runs: "not-complete" })
      assert.strictEqual(yield* logFilterOf(search), "not-complete")
      for (const runs of ["archive", "parse", "all"])
        assert.deepStrictEqual(
          yield* parseLogFilterSearch(RunLogFilter, { runs }),
          {
            runs: undefined,
          }
        )
    })
  )
})
