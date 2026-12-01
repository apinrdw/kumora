// Which reports IDX should have published, which of them the archive lacks,
// and each one's deadline (GLOSSARY.md, "Expected report").
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import {
  absentReports,
  DAILY_REPORTS,
  MONTHLY_REPORTS,
} from "@/server/shareholding/expected-reports"
import { nextScheduledRun } from "@/server/shareholding/schedule"

const absentDates = (
  ...args: Parameters<typeof absentReports>
): Effect.Effect<ReadonlyArray<string>> =>
  Effect.map(absentReports(...args), (absent) => absent.map(({ date }) => date))

describe("a daily kind's absent reports", () => {
  it.effect("are the trading days it lacks between its first and newest", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* absentDates(DAILY_REPORTS, [
          "2026-11-09",
          "2026-11-12",
          "2026-11-13",
        ]),
        ["2026-11-10", "2026-11-11"]
      )
    })
  )

  it.effect("are never a weekend", () =>
    Effect.gen(function* () {
      // 14 and 15 November 2026 are a weekend.
      assert.deepStrictEqual(
        yield* absentDates(DAILY_REPORTS, ["2026-11-13", "2026-11-16"]),
        []
      )
    })
  )

  it.effect("are never a market holiday", () =>
    Effect.gen(function* () {
      // 25 August 2026, a Tuesday, is a holiday.
      assert.deepStrictEqual(
        yield* absentDates(DAILY_REPORTS, ["2026-08-24", "2026-08-26"]),
        []
      )
    })
  )

  it.effect("are the same whichever way the held dates are ordered", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* absentDates(DAILY_REPORTS, ["2026-11-12", "2026-11-10"]),
        ["2026-11-11"]
      )
    })
  )

  it.effect("judge no day of a year with no trading calendar", () =>
    Effect.gen(function* () {
      // 2025 has none; of 2026, 1 January is a holiday and 3 and 4 a weekend.
      assert.deepStrictEqual(
        yield* absentDates(DAILY_REPORTS, ["2025-12-15", "2026-01-05"]),
        ["2026-01-02"]
      )
      assert.deepStrictEqual(
        yield* absentDates(DAILY_REPORTS, ["2028-01-03", "2028-01-31"]),
        []
      )
    })
  )

  it.effect("run on past the newest held date when asked to", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* absentDates(DAILY_REPORTS, ["2026-11-13"], "2026-11-17"),
        ["2026-11-16", "2026-11-17"]
      )
    })
  )

  it.effect("run through the newest held date when asked for less", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* absentDates(
          DAILY_REPORTS,
          ["2026-11-10", "2026-11-12"],
          "2026-11-10"
        ),
        ["2026-11-11"]
      )
    })
  )

  it.effect("are none when nothing is held", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* absentDates(DAILY_REPORTS, [], "2026-11-17"),
        []
      )
    })
  )
})

describe("a monthly kind's absent reports", () => {
  it.effect("are the calendar months it lacks, whichever date each bears", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* absentDates(MONTHLY_REPORTS, [
          "2026-02-27",
          "2026-04-30",
          "2026-05-01",
          "2026-08-31",
        ]),
        ["2026-03", "2026-06", "2026-07"]
      )
    })
  )

  it.effect("need no trading calendar, in 2025 as in any year", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* absentDates(MONTHLY_REPORTS, ["2025-11-28", "2026-01-30"]),
        ["2025-12"]
      )
      assert.deepStrictEqual(
        yield* absentDates(MONTHLY_REPORTS, ["2025-10-31", "2025-12-31"]),
        ["2025-11"]
      )
      assert.deepStrictEqual(
        yield* absentDates(MONTHLY_REPORTS, [
          "2025-11-28",
          "2025-12-31",
          "2026-01-30",
        ]),
        []
      )
    })
  )

  it.effect("run on past the newest held month when asked to", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* absentDates(MONTHLY_REPORTS, ["2026-09-30"], "2026-11-17"),
        ["2026-10", "2026-11"]
      )
    })
  )
})

describe("a report's deadline", () => {
  it.effect("is the second trading day's evening archive run when daily", () =>
    Effect.gen(function* () {
      // Monday's is Wednesday's; Thursday's and Friday's pass the weekend.
      assert.strictEqual(
        yield* DAILY_REPORTS.deadline("2026-11-09"),
        "2026-11-11T13:00:00.000Z"
      )
      assert.strictEqual(
        yield* DAILY_REPORTS.deadline("2026-11-12"),
        "2026-11-16T13:00:00.000Z"
      )
      assert.strictEqual(
        yield* DAILY_REPORTS.deadline("2026-11-13"),
        "2026-11-17T13:00:00.000Z"
      )
    })
  )

  it.effect("passes over holidays and the year end when daily", () =>
    Effect.gen(function* () {
      // 25 August 2026 is a holiday, as are 31 December and 1 January, and
      // 5 January 2027 is too.
      assert.strictEqual(
        yield* DAILY_REPORTS.deadline("2026-08-24"),
        "2026-08-27T13:00:00.000Z"
      )
      assert.strictEqual(
        yield* DAILY_REPORTS.deadline("2026-12-30"),
        "2027-01-06T13:00:00.000Z"
      )
    })
  )

  it.effect("is unknown when it falls in a year with no calendar", () =>
    Effect.gen(function* () {
      assert.isNull(yield* DAILY_REPORTS.deadline("2027-12-30"))
    })
  )

  it.effect("is the next month's 7th's evening archive run when monthly", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* MONTHLY_REPORTS.deadline("2026-10"),
        "2026-11-07T13:00:00.000Z"
      )
      assert.strictEqual(
        yield* MONTHLY_REPORTS.deadline("2025-12"),
        "2026-01-07T13:00:00.000Z"
      )
    })
  )

  it.effect("is when the schedule starts an archive run", () =>
    Effect.gen(function* () {
      const deadline = "2026-11-07T13:00:00.000Z"
      const next = yield* nextScheduledRun(new Date("2026-11-07T12:59:00.000Z"))
      assert.strictEqual(next.toISOString(), deadline)
      assert.strictEqual(yield* MONTHLY_REPORTS.deadline("2026-10"), deadline)
    })
  )
})
