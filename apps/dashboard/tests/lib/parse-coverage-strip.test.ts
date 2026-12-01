import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { dayStrip, monthStrip } from "@/lib/parse-coverage-strip"
import type {
  DailyParseCoverage,
  ParseCoverage,
  ParseCoverageCell,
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

const missing = (date: string): ParseCoverageCell => ({
  date,
  state: "missing",
  deadline: null,
  late: false,
})

const two = (n: number) => String(n).padStart(2, "0")

// A month's row of `cells`, its other days blank.
const month = (name: string, ...cells: ReadonlyArray<ParseCoverageCell>) => ({
  month: name,
  days: Array.from(
    { length: 31 },
    (_, i) => cells.find(({ date }) => date === `${name}-${two(i + 1)}`) ?? null
  ),
})

const weekdaysOf = (name: string, days: number) =>
  Array.from({ length: days }, (_, i) => `${name}-${two(i + 1)}`)
    .filter((day) => new Date(`${day}T00:00:00Z`).getUTCDay() % 6 !== 0)
    .map(held)

describe("a daily kind's strip", () => {
  it.effect("is its last 23 trading days to its newest, oldest first", () =>
    Effect.gen(function* () {
      const strip = yield* dayStrip([
        month("2026-10", ...weekdaysOf("2026-10", 31)),
        month("2026-11", ...weekdaysOf("2026-11", 20)),
      ])
      assert.lengthOf(strip, 23)
      // 15 weekdays of 2 to 20 November, and the 8 before them.
      assert.strictEqual(strip[0]?.date, "2026-10-21")
      assert.strictEqual(strip.at(-1)?.date, "2026-11-20")
    })
  )

  it.effect("counts a missing day, and skips a blank one", () =>
    Effect.gen(function* () {
      const cells = [
        held("2026-08-13"),
        missing("2026-08-14"),
        held("2026-08-18"),
      ]
      assert.deepStrictEqual(
        yield* dayStrip([month("2026-08", ...cells)]),
        cells
      )
    })
  )

  it.effect("is the same whichever way its months are ordered", () =>
    Effect.gen(function* () {
      const months: DailyParseCoverage = [
        month("2026-10", held("2026-10-30")),
        month("2026-11", held("2026-11-02"), held("2026-11-03")),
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

// A year's row of `cells`, its other months blank.
const year = (of: number, ...cells: ReadonlyArray<ParseCoverageCell>) => ({
  year: of,
  months: Array.from(
    { length: 12 },
    (_, i) =>
      cells.find(({ date }) => date.startsWith(`${of}-${two(i + 1)}`)) ?? null
  ),
})

const monthsOf = (of: number, months: ReadonlyArray<number>) =>
  months.map((each) => held(`${of}-${two(each)}-27`))

describe("a monthly kind's strip", () => {
  it.effect("is its last 12 months to its newest, oldest first", () =>
    Effect.gen(function* () {
      const parseCoverage: ParseCoverage = [
        year(2025, ...monthsOf(2025, [8, 9, 10, 11, 12])),
        year(2026, ...monthsOf(2026, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])),
      ]
      const strip = yield* monthStrip(parseCoverage)
      assert.lengthOf(strip, 12)
      assert.strictEqual(strip[0]?.date, "2025-11-27")
      assert.strictEqual(strip.at(-1)?.date, "2026-10-27")
    })
  )

  it.effect("counts a missing month, and skips the blank ones", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* monthStrip([
          year(2025, held("2025-12-31")),
          year(2026, missing("2026-01"), held("2026-02-27")),
        ]),
        [held("2025-12-31"), missing("2026-01"), held("2026-02-27")]
      )
    })
  )

  it.effect("is empty before any month is held", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* monthStrip([]), [])
    })
  )
})
