import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"

import { atOrBefore, holdingsMonth } from "@/lib/holdings-month"

const MONTHS = ["2025-11", "2026-01", "2026-02", "2026-03"]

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
        expect(yield* holdingsMonth(MONTHS, "2026-02")).toBe("2026-02")
        expect(yield* holdingsMonth(MONTHS, "2025-12")).toBe("2025-11")
        expect(yield* holdingsMonth(MONTHS, "2027-01")).toBe("2026-03")
        expect(yield* holdingsMonth(MONTHS, "2024-01")).toBe("2025-11")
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

  it.effect("is the newest report at or before it, by month", () =>
    Effect.gen(function* () {
      expect((yield* atOrBefore(reports, of, "2026-03"))?.dataDate).toBe(
        "2026-03-31"
      )
      expect((yield* atOrBefore(reports, of, "2026-04"))?.dataDate).toBe(
        "2026-03-31"
      )
      expect(yield* atOrBefore(reports, of, "2025-12")).toBeUndefined()
      expect((yield* atOrBefore(reports, of, undefined))?.dataDate).toBe(
        "2026-05-29"
      )
    })
  )
})
