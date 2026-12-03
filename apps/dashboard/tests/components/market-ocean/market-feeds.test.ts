import { WibDate } from "@workspace/relay"
import { describe, expect, test } from "vitest"

import { marketDayOf } from "@/components/market-ocean/market-feeds"

const TODAY = WibDate.make("2026-12-03")
const YESTERDAY = WibDate.make("2026-12-02")

// The page's sockets follow it, and no e2e can shut the Test stage's market.
describe("the day Market Ocean's map shows", () => {
  test("the live day while the market runs", () => {
    expect(marketDayOf(undefined, undefined, TODAY)).toBe("live")
  })

  test("today's close while the market is shut on the live date", () => {
    expect(marketDayOf(undefined, TODAY, TODAY)).toBe("close")
  })

  test("none at an earlier day's close, as before the open", () => {
    expect(marketDayOf(undefined, YESTERDAY, TODAY)).toBe("past")
  })

  test("none on a recorded day the URL names, today's included", () => {
    expect(marketDayOf(YESTERDAY, undefined, TODAY)).toBe("past")
    expect(marketDayOf(TODAY, TODAY, TODAY)).toBe("past")
  })
})
