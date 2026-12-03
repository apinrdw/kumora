import { WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { describe, expect, test } from "vitest"

import { shownDay } from "@/components/market-live/selected-code-day"

const TODAY = WibDate.make("2026-12-03")
const YESTERDAY = WibDate.make("2026-12-02")

const closedOn = (day: WibDate) => ({ day, phase: "closed" as const })

const shown = (...args: Parameters<typeof shownDay>) =>
  Effect.runSync(shownDay(...args))

// The page's sockets follow it, and no e2e can shut the Test stage's market.
describe("the day Market Live Waves and Market Ocean show", () => {
  test("the live day while the market runs", () => {
    expect(shown(undefined, undefined, TODAY)).toMatchObject({
      shown: undefined,
      closed: undefined,
      market: "live",
    })
  })

  test("today's close while the market is shut on the live date", () => {
    expect(shown(undefined, closedOn(TODAY), TODAY)).toMatchObject({
      shown: TODAY,
      closed: closedOn(TODAY),
      market: "close",
    })
  })

  test("an earlier day's close before the open, with no market panes", () => {
    expect(shown(undefined, closedOn(YESTERDAY), TODAY)).toMatchObject({
      shown: YESTERDAY,
      market: "past",
    })
  })

  test("the recorded day the URL names, today's included, without the closed market's answer", () => {
    expect(shown(YESTERDAY, undefined, TODAY)).toMatchObject({
      shown: YESTERDAY,
      closed: undefined,
      market: "past",
    })
    expect(shown(TODAY, closedOn(TODAY), TODAY)).toMatchObject({
      shown: TODAY,
      closed: undefined,
      market: "past",
    })
  })
})

// Market Ocean keys every store and socket by `feed`: a store outliving the
// feed that filled it shows that feed's figures under the next one's.
describe("the feed a shown day's stores are filled from", () => {
  const feed = (...args: Parameters<typeof shownDay>) => shown(...args).feed

  test("changes when the live day shuts into today's close", () => {
    expect(feed(undefined, undefined, TODAY)).not.toBe(
      feed(undefined, closedOn(TODAY), TODAY)
    )
  })

  test("changes when today's close is picked as a recorded day, the date the same", () => {
    expect(feed(undefined, closedOn(TODAY), TODAY)).not.toBe(
      feed(TODAY, closedOn(TODAY), TODAY)
    )
  })

  test("changes when a recorded day goes back to the live day", () => {
    expect(feed(YESTERDAY, undefined, TODAY)).not.toBe(
      feed(undefined, undefined, TODAY)
    )
    expect(feed(YESTERDAY, closedOn(TODAY), TODAY)).not.toBe(
      feed(undefined, undefined, TODAY)
    )
  })

  test("stays while the same day is shown from the same feed", () => {
    expect(feed(YESTERDAY, undefined, TODAY)).toBe(
      feed(YESTERDAY, closedOn(TODAY), TODAY)
    )
    expect(feed(undefined, closedOn(YESTERDAY), TODAY)).toBe(
      feed(YESTERDAY, undefined, TODAY)
    )
  })
})
