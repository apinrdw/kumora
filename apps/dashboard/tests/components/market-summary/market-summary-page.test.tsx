// @vitest-environment happy-dom
import type * as Client from "@workspace/client"
import {
  IHSG,
  WibDate,
  type Candle,
  type RecordedCandles,
  type RelayGap,
} from "@workspace/relay"
import { DateTime, Effect, Option } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, describe, expect, test, vi } from "vitest"

import { MarketSummaryPage } from "@/components/market-summary/market-summary-page"
import type { MarketSummary } from "@/lib/market-summary"

import { answered } from "../recorded-answer"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mocks = vi.hoisted(() => ({
  gaps: undefined as unknown as Effect.Effect<ReadonlyArray<RelayGap>, unknown>,
  candles: undefined as unknown as Effect.Effect<
    Option.Option<RecordedCandles>,
    unknown
  >,
}))

// The day's recorded GETs, answered here.
vi.mock("@workspace/client", async (importOriginal) => ({
  ...(await importOriginal<typeof Client>()),
  fetchRecordedGaps: () => Effect.suspend(() => mocks.gaps),
  fetchRecordedCandles: () => Effect.suspend(() => mocks.candles),
}))

const DAY = WibDate.make("2026-11-09")

// An instant of DAY at a WIB clock time.
const at = (time: string) => DateTime.makeUnsafe(`${DAY}T${time}:00+07:00`)

const candleAt = (time: string): Candle => ({
  code: IHSG,
  minute: at(time),
  open: 7_000,
  high: 7_012.5,
  low: 6_990,
  close: 7_000,
  volume: 0,
  value: 0,
  buyValue: 0,
  sellValue: 0,
  frequency: 0,
})

const unavailable = { state: "unavailable" } as const

const SUMMARY: MarketSummary = {
  _tag: "Day",
  day: DAY,
  totalValue: 10_470e9,
  todayPending: false,
  refreshIn: 60_000,
  parts: {
    ihsg: { state: "ready", value: { close: 7_000 } },
    breadth: unavailable,
    gainersAndLosers: unavailable,
    mostActive: unavailable,
    sectors: unavailable,
    foreignFlow: unavailable,
    topBrokers: unavailable,
  },
}

let unmount = () => {}

afterEach(() => unmount())

const mount = async () => {
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  // The line chart, once its candles land, suspends for its file.
  await act(async () => root.render(<MarketSummaryPage summary={SUMMARY} />))
  unmount = () => {
    act(() => root.unmount())
    container.remove()
  }
  return container
}

describe("Market Summary's recorded GETs", () => {
  test("a failed IHSG candles GET still shows the partial-day banner", async () => {
    mocks.gaps = Effect.succeed([{ from: at("10:05"), to: at("10:20") }])
    mocks.candles = Effect.fail("recorded day not served")
    const page = await mount()
    await vi.waitFor(() =>
      expect(page.querySelector("output")?.textContent).toContain(
        "The relay missed 10:05–10:20 WIB."
      )
    )
  })

  test("a day whose only relay gap is under a minute shows no banner", async () => {
    mocks.gaps = Effect.succeed([
      {
        from: DateTime.makeUnsafe(`${DAY}T11:26:05+07:00`),
        to: DateTime.makeUnsafe(`${DAY}T11:26:45+07:00`),
      },
    ])
    mocks.candles = Effect.succeed(
      Option.some({ code: IHSG, candles: [candleAt("09:00")] })
    )
    const page = await mount()
    await vi.waitFor(() =>
      expect(page.querySelector("figcaption")?.textContent).toContain(
        "1 one-minute close"
      )
    )
    await act(() => new Promise((settle) => setTimeout(settle, 20)))
    expect(page.querySelector("output")).toBeNull()
  })

  test("the banner names only the gaps that make the day partial", async () => {
    mocks.gaps = Effect.succeed([
      {
        from: DateTime.makeUnsafe(`${DAY}T09:30:10+07:00`),
        to: DateTime.makeUnsafe(`${DAY}T09:30:40+07:00`),
      },
      { from: at("10:05"), to: at("10:20") },
    ])
    mocks.candles = Effect.fail("recorded day not served")
    const page = await mount()
    await vi.waitFor(() =>
      expect(page.querySelector("output")?.textContent).toContain(
        "The relay missed 10:05–10:20 WIB. The figures miss what traded during that gap."
      )
    )
  })

  test("a day that recorded no IHSG candles says so in the line's place, with no high or low", async () => {
    mocks.gaps = Effect.succeed([])
    mocks.candles = Effect.succeed(Option.none())
    const page = await mount()
    await vi.waitFor(() =>
      expect(page.textContent).toContain("No 1-minute line for this day")
    )
    expect(page.textContent).not.toContain("High")
  })

  test("a failed IHSG candles GET says there is no line", async () => {
    mocks.gaps = Effect.succeed([])
    mocks.candles = Effect.fail("recorded day not served")
    const page = await mount()
    await vi.waitFor(() =>
      expect(page.textContent).toContain("No 1-minute line for this day")
    )
  })

  test("an IHSG candles GET answered 500 says there is no line, and its candles show after 15 s", async () => {
    mocks.gaps = Effect.succeed([])
    mocks.candles = answered(500)
    vi.useFakeTimers()
    try {
      const page = await mount()
      const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
      await pass(20)
      expect(page.textContent).toContain("No 1-minute line for this day")
      mocks.candles = Effect.succeed(
        Option.some({ code: IHSG, candles: [candleAt("09:00")] })
      )
      await pass(15_000)
      expect(page.textContent).toContain("High 7,012.50 · Low 6,990")
    } finally {
      vi.useRealTimers()
    }
  })

  test("IHSG's candles give its high and low", async () => {
    mocks.gaps = Effect.succeed([])
    mocks.candles = Effect.succeed(
      Option.some({ code: IHSG, candles: [candleAt("09:00")] })
    )
    const page = await mount()
    await vi.waitFor(() =>
      expect(page.textContent).toContain("High 7,012.50 · Low 6,990")
    )
  })

  test("a failed gaps GET still draws IHSG's line", async () => {
    mocks.gaps = Effect.fail("recorded day not served")
    mocks.candles = Effect.succeed(
      Option.some({
        code: IHSG,
        candles: [candleAt("09:00"), candleAt("09:01")],
      })
    )
    const page = await mount()
    await vi.waitFor(() =>
      expect(page.querySelector("figcaption")?.textContent).toContain(
        "2 one-minute closes"
      )
    )
  })
})
