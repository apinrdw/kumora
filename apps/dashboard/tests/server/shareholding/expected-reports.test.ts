// Which reports IDX should have published, which of them the archive lacks,
// and each one's deadline (GLOSSARY.md, "Expected report").
import { assert, describe, it } from "@effect/vitest"
import { WibDate } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import type { ParseCoverageMonth } from "@/server/holdings/parse-coverage"
import {
  absentReports,
  DAILY_REPORTS,
  expectedByDay,
  expectedByMonth,
  type LateJudgment,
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
      // 2024 has none; of 2025, 1 January is a holiday and 4 and 5 a weekend.
      assert.deepStrictEqual(
        yield* absentDates(DAILY_REPORTS, ["2024-12-16", "2025-01-06"]),
        ["2025-01-02", "2025-01-03"]
      )
      assert.deepStrictEqual(
        yield* absentDates(DAILY_REPORTS, ["2028-01-03", "2028-01-31"]),
        []
      )
    })
  )

  it.effect("have no deadline before IDX's xlsx reports start", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        (yield* absentReports(DAILY_REPORTS, ["2026-05-25", "2026-06-03"])).map(
          ({ date, deadline }) => [date, deadline !== null]
        ),
        [
          ["2026-05-26", false],
          ["2026-05-29", true],
          ["2026-06-02", true],
        ]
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

const held = (
  dates: ReadonlyArray<string>
): ReadonlyArray<ParseCoverageMonth> =>
  dates.map((date) => ({
    date,
    state: "parsed",
    newestSha256: "a".repeat(64),
    parsed: null,
    staleCauses: [],
    failure: null,
  }))

// Judged on `today`, by the newest run that read IDX's list, started at
// `listReadAt` WIB.
const judged = (today: string, listReadAt: string): LateJudgment => ({
  today: WibDate.make(today),
  listReadAt: DateTime.makeUnsafe(`${listReadAt}+07:00`).epochMilliseconds,
})

// Each missing cell, as its date and whether it is late.
const dayCells = (
  dates: ReadonlyArray<string>,
  judgment: LateJudgment | null
) =>
  Effect.map(expectedByDay(held(dates), judgment), ({ parseCoverage }) =>
    parseCoverage.flatMap(({ days }) =>
      days.flatMap((day) =>
        day?.state === "missing"
          ? [`${day.date}${day.late ? " late" : ""}`]
          : []
      )
    )
  )
const monthCells = (
  dates: ReadonlyArray<string>,
  judgment: LateJudgment | null
) =>
  Effect.map(expectedByMonth(held(dates), judgment), ({ parseCoverage }) =>
    parseCoverage.flatMap(({ months }) =>
      months.flatMap((month) =>
        month?.state === "missing"
          ? [`${month.date}${month.late ? " late" : ""}`]
          : []
      )
    )
  )

describe("a daily kind's late reports", () => {
  // Tuesday 10 November is missing, and due on Thursday.
  const HELD = ["2026-11-09", "2026-11-11"]

  it.effect("are late from the first list read at their deadline", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* dayCells(HELD, judged("2026-11-12", "2026-11-12T19:59:59.999")),
        ["2026-11-10"]
      )
      assert.deepStrictEqual(
        yield* dayCells(HELD, judged("2026-11-12", "2026-11-12T20:00:00")),
        ["2026-11-10 late"]
      )
    })
  )

  it.effect("are not late while no run has read the list", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* dayCells(HELD, {
          today: WibDate.make("2026-12-01"),
          listReadAt: undefined,
        }),
        ["2026-11-10"]
      )
    })
  )

  it.effect("are never late where no schedule runs", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* dayCells(HELD, null), ["2026-11-10"])
    })
  )

  it.effect("show past the newest held one once late, and not before", () =>
    Effect.gen(function* () {
      // Friday's is due on Tuesday 17 November, and Thursday's on Monday.
      assert.deepStrictEqual(
        yield* dayCells(HELD, judged("2026-11-17", "2026-11-17T13:00:00")),
        ["2026-11-10 late", "2026-11-12 late"]
      )
      assert.deepStrictEqual(
        yield* dayCells(HELD, judged("2026-11-17", "2026-11-17T20:00:01")),
        ["2026-11-10 late", "2026-11-12 late", "2026-11-13 late"]
      )
    })
  )

  it.effect("are never a weekend or a holiday", () =>
    Effect.gen(function* () {
      // 22 and 23 August are a weekend and 25 August a holiday.
      assert.deepStrictEqual(
        yield* dayCells(
          ["2026-08-20"],
          judged("2026-08-28", "2026-08-28T20:00:00")
        ),
        ["2026-08-21 late", "2026-08-24 late", "2026-08-26 late"]
      )
    })
  )

  it.effect("are late however old the missing report", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* dayCells(
          ["2026-06-08", "2026-06-10", "2026-11-30"],
          judged("2026-12-01", "2026-12-01T13:00:00")
        ).pipe(Effect.map(([first]) => first)),
        "2026-06-09 late"
      )
    })
  )

  it.effect("pass over the year end", () =>
    Effect.gen(function* () {
      // 30 December's deadline is 6 January: 31 December, 1 January and
      // 5 January are holidays.
      const late = (listReadAt: string) =>
        dayCells(["2026-12-29"], judged("2027-01-06", listReadAt))
      assert.deepStrictEqual(yield* late("2027-01-06T13:00:00"), [])
      assert.deepStrictEqual(yield* late("2027-01-06T20:00:00"), [
        "2026-12-30 late",
      ])
    })
  )

  it.effect("judge no day of a year with no trading calendar", () =>
    Effect.gen(function* () {
      // 2028 has none, so 30 December 2027's deadline is unknown.
      const { parseCoverage, nextDeadline } = yield* expectedByDay(
        held(["2027-12-29"]),
        judged("2028-03-01", "2028-03-01T13:00:00")
      )
      assert.deepStrictEqual(
        parseCoverage.flatMap(({ days }) =>
          days.flatMap((day) => (day?.state === "missing" ? [day.date] : []))
        ),
        []
      )
      assert.isNull(nextDeadline)
    })
  )

  it.effect("are none when nothing is held", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* expectedByDay([], judged("2026-12-01", "2026-12-01T13:00:00")),
        { parseCoverage: [], nextDeadline: null }
      )
    })
  )
})

describe("a monthly kind's late reports", () => {
  it.effect("are late from the first list read at their deadline", () =>
    Effect.gen(function* () {
      const late = (listReadAt: string) =>
        monthCells(["2026-09-30"], judged("2026-11-08", listReadAt))
      assert.deepStrictEqual(yield* late("2026-11-07T13:00:00"), [])
      assert.deepStrictEqual(yield* late("2026-11-07T20:00:00"), [
        "2026-10 late",
      ])
    })
  )

  it.effect("need no trading calendar, and pass over the year end", () =>
    Effect.gen(function* () {
      const late = (listReadAt: string) =>
        monthCells(
          ["2025-10-31", "2026-01-30"],
          judged("2026-01-31", listReadAt)
        )
      assert.deepStrictEqual(yield* late("2026-01-07T13:00:00"), [
        "2025-11 late",
        "2025-12",
      ])
      assert.deepStrictEqual(yield* late("2026-01-07T20:00:00"), [
        "2025-11 late",
        "2025-12 late",
      ])
    })
  )
})

describe("a kind's next deadline", () => {
  const daily = (dates: ReadonlyArray<string>, judgment: LateJudgment | null) =>
    Effect.map(
      expectedByDay(held(dates), judgment),
      (expected) => expected.nextDeadline
    )

  it.effect("is the first report's after the newest held one", () =>
    Effect.gen(function* () {
      // Friday's after Thursday 12 November, whatever is missing before.
      assert.strictEqual(
        yield* daily(
          ["2026-11-09", "2026-11-12"],
          judged("2026-11-12", "2026-11-12T20:00:00")
        ),
        "2026-11-17T13:00:00.000Z"
      )
      // Monday's after Friday.
      assert.strictEqual(
        yield* daily(
          ["2026-11-13"],
          judged("2026-11-13", "2026-11-13T20:00:00")
        ),
        "2026-11-18T13:00:00.000Z"
      )
    })
  )

  it.effect("passes over the late ones, and no other", () =>
    Effect.gen(function* () {
      const next = (listReadAt: string) =>
        daily(["2026-11-11"], judged("2026-11-17", listReadAt))
      // Friday's is past its deadline, unproved.
      assert.strictEqual(
        yield* next("2026-11-16T20:00:00"),
        "2026-11-17T13:00:00.000Z"
      )
      assert.strictEqual(
        yield* next("2026-11-17T20:00:00"),
        "2026-11-18T13:00:00.000Z"
      )
    })
  )

  it.effect("is the month after's 7th when monthly", () =>
    Effect.gen(function* () {
      const { nextDeadline } = yield* expectedByMonth(
        held(["2026-10-30"]),
        judged("2026-12-01", "2026-12-01T13:00:00")
      )
      assert.strictEqual(nextDeadline, "2026-12-07T13:00:00.000Z")
    })
  )

  it.effect("is none where no schedule runs", () =>
    Effect.gen(function* () {
      assert.isNull(yield* daily(["2026-11-13"], null))
    })
  )
})
