import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { dayStrip, monthStrip } from "@/lib/coverage-strip"
import type {
  DailyParseCoverage,
  ParseCoverage,
  ParseCoverageMonth,
} from "@/server/holdings/parse-coverage"

const held = (date: string): ParseCoverageMonth => ({
  date,
  state: "parsed",
  newestSha256: "0".repeat(64),
  parsed: null,
  staleCauses: [],
  failure: null,
})

const dayOf = (month: string, day: number) =>
  `${month}-${String(day).padStart(2, "0")}`

// A month's row holding `days` of it, as parseCoverageByDay lays them out.
const month = (name: string, days: ReadonlyArray<number>) => ({
  month: name,
  days: Array.from({ length: Math.max(0, ...days) }, (_, i) =>
    days.includes(i + 1) ? held(dayOf(name, i + 1)) : null
  ),
})

const weekdaysOf = (name: string, days: number) =>
  Array.from({ length: days }, (_, i) => i + 1).filter(
    (day) => new Date(`${dayOf(name, day)}T00:00:00Z`).getUTCDay() % 6 !== 0
  )

describe("a daily kind's strip", () => {
  it.effect("is its last 23 trading days to its newest, oldest first", () =>
    Effect.gen(function* () {
      const strip = yield* dayStrip([
        month("2026-10", weekdaysOf("2026-10", 31)),
        month("2026-11", weekdaysOf("2026-11", 20)),
      ])
      assert.lengthOf(strip, 23)
      // 15 weekdays of 2 to 20 November, and the 8 before them.
      assert.strictEqual(strip[0]?.date, "2026-10-21")
      assert.strictEqual(strip.at(-1)?.date, "2026-11-20")
      assert.isTrue(strip.every(({ cell }) => cell !== null))
    })
  )

  it.effect(
    "leaves a trading day it holds nothing of empty, and skips a weekend and a holiday",
    () =>
      Effect.gen(function* () {
        // 17 Aug 2026 is a holiday, and 15 and 16 a weekend.
        const strip = yield* dayStrip([month("2026-08", [13, 19])])
        assert.deepStrictEqual(
          strip.map(({ date, cell }) => [date, cell !== null]),
          [
            ["2026-08-13", true],
            ["2026-08-14", false],
            ["2026-08-18", false],
            ["2026-08-19", true],
          ]
        )
      })
  )

  it.effect("shows only the days held of a year with no calendar", () =>
    Effect.gen(function* () {
      const strip = yield* dayStrip([month("2025-12", [29, 31])])
      assert.deepStrictEqual(
        strip.map(({ date }) => date),
        ["2025-12-29", "2025-12-31"]
      )
    })
  )

  it.effect("is the same whichever way its months are ordered", () =>
    Effect.gen(function* () {
      const months: DailyParseCoverage = [
        month("2026-10", [30]),
        month("2026-11", [2, 3]),
      ]
      assert.deepStrictEqual(
        yield* dayStrip([...months].reverse()),
        yield* dayStrip(months)
      )
    })
  )

  it.effect("is empty before any day is held", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* dayStrip([]), [])
    })
  )
})

// A year's row holding a report at the end of each of `months` (1-based).
const year = (of: number, months: ReadonlyArray<number>) => ({
  year: of,
  months: Array.from({ length: 12 }, (_, i) =>
    months.includes(i + 1) ? held(`${dayOf(String(of), i + 1)}-27`) : null
  ),
})

describe("a monthly kind's strip", () => {
  it.effect("is its last 12 months to its newest, oldest first", () =>
    Effect.gen(function* () {
      const coverage: ParseCoverage = [
        year(2025, [8, 9, 10, 11, 12]),
        year(2026, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
      ]
      const strip = yield* monthStrip(coverage)
      assert.lengthOf(strip, 12)
      assert.strictEqual(strip[0]?.date, "2025-11")
      assert.strictEqual(strip.at(-1)?.date, "2026-10")
    })
  )

  it.effect("leaves a month it holds nothing of empty, from its first on", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        (yield* monthStrip([year(2025, [12]), year(2026, [2])])).map(
          ({ date, cell }) => [date, cell !== null]
        ),
        [
          ["2025-12", true],
          ["2026-01", false],
          ["2026-02", true],
        ]
      )
    })
  )

  it.effect("is empty before any month is held", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* monthStrip([]), [])
    })
  )
})
