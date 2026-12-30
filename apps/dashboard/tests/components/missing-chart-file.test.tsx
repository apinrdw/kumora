// @vitest-environment happy-dom
import { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { act, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import type * as ChartFile from "@/lib/chart-file"

import { mountAt } from "../support/render-at"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

// Each chart's file as a browser finds it once a Release removed it: its import
// rejects in Chromium's words. A mocked file can't, since Vitest rewords what
// its factory throws, so the real loader gets an import that does.
vi.mock("@/lib/chart-file", async (importOriginal) => {
  const { loadChartFile } = await importOriginal<typeof ChartFile>()
  return {
    loadChartFile: () =>
      loadChartFile(() =>
        Promise.reject(
          new TypeError(
            "Failed to fetch dynamically imported module: https://kumora.test/assets/chart.js"
          )
        )
      ),
  }
})

const BBCA = StockCode.make("BBCA")
const DAY = WibDate.make("2026-11-10")
const none = () => undefined

// Each loads its modules afresh, as a page does.
const liveChart = async () => {
  const { LiveChart } = await import("@/components/market-live/live-chart")
  const { makeCandleStore } =
    await import("@/components/market-live/candle-store")
  const { makeChartPair } = await import("@/components/market-live/chart-pair")
  const { makeDayStateStore } =
    await import("@/components/market-live/day-state-store")
  const store = Effect.runSync(makeCandleStore(BBCA))
  const pair = Effect.runSync(makeChartPair())
  // Imported with the store: each fresh page has its own FrameScheduler.
  const { clientRuntime } = await import("@workspace/client")
  const dayStates = clientRuntime.runSync(makeDayStateStore())
  // Without sweeps it draws no footprint chart.
  return () => (
    <LiveChart store={store} pair={pair} gaps={[]} dayStates={dayStates} />
  )
}

const footprintChart = async () => {
  const { FootprintChart } =
    await import("@/components/market-live/footprint-chart")
  const { makeCandleStore } =
    await import("@/components/market-live/candle-store")
  const { makeChartPair } = await import("@/components/market-live/chart-pair")
  const store = Effect.runSync(makeCandleStore(BBCA))
  const pair = Effect.runSync(makeChartPair())
  return () => <FootprintChart store={store} pair={pair} gaps={[]} />
}

const brokerInventoryChart = async () => {
  const { BrokerInventoryChart } =
    await import("@/components/stocks/broker-inventory-chart")
  return () => (
    <BrokerInventoryChart
      code={BBCA}
      days={[DAY]}
      range={[DAY, DAY]}
      built={[true]}
      candles={{
        day: [],
        open: [],
        high: [],
        low: [],
        close: [],
        volume: [],
        value: [],
        trades: [],
      }}
      lines={[]}
      netAxis={{ measure: "lots", scale: "own" }}
      marked={undefined}
      pinned={false}
      selection={undefined}
      onHover={none}
      onPin={none}
      onSelect={none}
      avgLines={[]}
      exDates={[]}
      focus={undefined}
      onFocus={none}
    />
  )
}

const reload = vi.fn<() => void>()

beforeEach(() => {
  sessionStorage.clear()
  vi.spyOn(window.location, "reload").mockImplementation(reload)
  // React and the router report the error a page ends on.
  vi.spyOn(console, "error").mockImplementation(none)
  vi.spyOn(console, "warn").mockImplementation(none)
})

afterEach(() => {
  reload.mockReset()
  vi.restoreAllMocks()
})

// Opens a new page on the chart, and answers what it shows.
const openPage = async (chart: () => Promise<() => ReactNode>) => {
  vi.resetModules()
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  await mountAt(root, "/", await chart())
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))
  const text = container.textContent
  await act<void>(() => root.unmount())
  container.remove()
  return text
}

test.each([
  ["live chart", liveChart],
  ["footprint chart", footprintChart],
  ["Broker inventory chart", brokerInventoryChart],
])(
  "the %s reloads the page once when a Release removed its file, and not again for the same file",
  async (_name, chart) => {
    // Nor does the error show while the page waits to reload.
    expect(await openPage(chart)).not.toContain("Something went wrong!")
    expect(reload).toHaveBeenCalledTimes(1)

    // The reloaded page, its file still missing.
    expect(await openPage(chart)).toContain("Something went wrong!")
    expect(reload).toHaveBeenCalledTimes(1)
  }
)
