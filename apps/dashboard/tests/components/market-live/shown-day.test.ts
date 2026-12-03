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

// Market Ocean keys every store and socket by `mount`: a store outliving the
// day mode that filled it shows that mode's figures under the next one's.
describe("the mount a shown day's stores are filled under", () => {
  const mount = (...args: Parameters<typeof shownDay>) => shown(...args).mount

  test("changes when the live day shuts into today's close", () => {
    expect(mount(undefined, undefined, TODAY)).not.toBe(
      mount(undefined, closedOn(TODAY), TODAY)
    )
  })

  test("changes when today's close is picked as a recorded day, the date the same", () => {
    expect(mount(undefined, closedOn(TODAY), TODAY)).not.toBe(
      mount(TODAY, closedOn(TODAY), TODAY)
    )
  })

  test("changes when a recorded day goes back to the live day", () => {
    expect(mount(YESTERDAY, undefined, TODAY)).not.toBe(
      mount(undefined, undefined, TODAY)
    )
    expect(mount(YESTERDAY, closedOn(TODAY), TODAY)).not.toBe(
      mount(undefined, undefined, TODAY)
    )
  })

  test("stays while the same day is shown in the same day mode", () => {
    expect(mount(YESTERDAY, undefined, TODAY)).toBe(
      mount(YESTERDAY, closedOn(TODAY), TODAY)
    )
    expect(mount(undefined, closedOn(YESTERDAY), TODAY)).toBe(
      mount(YESTERDAY, undefined, TODAY)
    )
  })
})
