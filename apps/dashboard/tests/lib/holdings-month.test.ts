import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"

import { Month } from "@/domain/holdings"
import { atOrBefore, holdingsMonth, holdingsMonths } from "@/lib/holdings-month"

const MONTHS = ["2025-11", "2026-01", "2026-02", "2026-03"].map((month) =>
  Month.make(month)
)

describe("the Holdings months", () => {
  const none = { ID: 0, CP: 0, MF: 0, IB: 0, IS: 0, SC: 0, PF: 0, FD: 0, OT: 0 }
  const holding = { periodEnd: "2026-02-27", local: none, foreign: none }

  it.effect(
    "are every month any of the four monthly reports has the stock in, oldest first",
    () =>
      Effect.gen(function* () {
        expect(
          yield* holdingsMonths({
            months: [
              { dataDate: "2026-03-31", held: true },
              { dataDate: "2026-04-30", held: false },
              { dataDate: "2025-11-28", held: true },
            ],
            holderSize: [
              { dataDate: "2026-01-30", split: true, holding: undefined },
            ],
            series: [
              { month: Month.make("2026-02"), holdings: holding },
              { month: Month.make("2026-05"), holdings: undefined },
            ],
            majorHolders: [
              { dataDate: "2026-03-31", holders: [] },
              { dataDate: "2026-06-30", holders: [] },
            ],
          })
        ).toEqual(["2025-11", "2026-02", "2026-03"])
      })
  )
})

describe("the Holdings month", () => {
  it.effect("is the newest month without one in the URL", () =>
    Effect.gen(function* () {
      expect(yield* holdingsMonth(MONTHS, undefined)).toBe("2026-03")
      expect(yield* holdingsMonth([], undefined)).toBeUndefined()
    })
  )

  it.effect(
    "is the URL's month, else the newest before it, else the first",
    () =>
      Effect.gen(function* () {
        const at = (month: string) => holdingsMonth(MONTHS, Month.make(month))
        expect(yield* at("2026-02")).toBe("2026-02")
        expect(yield* at("2025-12")).toBe("2025-11")
        expect(yield* at("2027-01")).toBe("2026-03")
        expect(yield* at("2024-01")).toBe("2025-11")
      })
  )
})

describe("a panel's month at or before the Holdings month", () => {
  const reports = [
    { dataDate: "2026-01-30" },
    { dataDate: "2026-03-31" },
    { dataDate: "2026-05-29" },
  ]
  const of = ({ dataDate }: { dataDate: string }) => dataDate
  const at = (month: string | undefined) =>
    atOrBefore(reports, of, month === undefined ? undefined : Month.make(month))

  it.effect("is the newest report at or before it, by month", () =>
    Effect.gen(function* () {
      expect((yield* at("2026-03"))?.dataDate).toBe("2026-03-31")
      expect((yield* at("2026-04"))?.dataDate).toBe("2026-03-31")
      expect(yield* at("2025-12")).toBeUndefined()
      expect((yield* at(undefined))?.dataDate).toBe("2026-05-29")
    })
  )
})
