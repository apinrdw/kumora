// @vitest-environment happy-dom
import type * as Client from "@workspace/client"
import { StockCode, type ViewerDown } from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, test, vi } from "vitest"

import { makeBookReadingsStore } from "@/components/market-live/book-readings-store"
import { useRadarListener } from "@/components/order-book-radar/use-radar-feed"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const opened = vi.hoisted(() => ({ count: 0 }))

vi.mock("@workspace/client", async (importOriginal) => ({
  ...(await importOriginal<typeof Client>()),
  viewerMessages: () => {
    opened.count++
    throw new Error("a listener opens no socket")
  },
}))

afterEach(() => {
  vi.useRealTimers()
})

const NOW = Date.parse("2026-11-18T09:30:00+07:00")
const BBCA = StockCode.make("BBCA")

// Sent 2 s ahead of the browser's clock.
const snapshot: ViewerDown = {
  _tag: "Snapshot",
  at: DateTime.makeUnsafe(NOW + 2_000),
  selected: StockCode.make("IHSG"),
  tape: [],
  candles: [],
  footprints: [],
  conditions: {
    phase: "session-1",
    relayOnline: true,
    feeds: { Stockbit: "live", Ajaib: "live" },
    gaps: [],
  },
  bookReadings: [
    {
      code: BBCA,
      at: DateTime.makeUnsafe(NOW),
      imbalance: 0.4,
      bid: { lots: 700, lotsPerOrder: 10 },
      offer: { lots: 300, lotsPerOrder: 10 },
    },
  ],
  scannerFigures: [
    {
      code: BBCA,
      last: 7_500,
      previousClose: 7_450,
      previousValue: 2e12,
      value: 1e12,
    },
  ],
  bookEvents: [
    {
      kind: "eaten",
      code: BBCA,
      at: DateTime.makeUnsafe(NOW - 1_000),
      side: "offer",
      price: 7_500,
      lots: 500,
      orders: 3,
      share: 0.9,
    },
  ],
}

test("the Sonar's listener feeds readings, figures, events and the market clock from whatever socket hands it messages", async () => {
  vi.useFakeTimers({ now: NOW })
  const readings = Effect.runSync(makeBookReadingsStore)
  const held: { listener?: ReturnType<typeof useRadarListener> } = {}
  function Harness() {
    held.listener = useRadarListener(readings)
    return null
  }
  const root = createRoot(document.createElement("div"))
  await act<void>(() => root.render(<Harness />))
  expect(held.listener!.status).toBe("connecting")

  act(() => held.listener!.hear(snapshot))
  const { figures, events, status, clockOffset } = held.listener!
  expect(status).toBe("live")
  expect(readings.readingsOf(BBCA)?.imbalance).toBe(0.4)
  expect(figures.all().get(BBCA)?.last).toBe(7_500)
  expect(events.byCode(NOW).get(BBCA)?.inFiveMinutes).toBe(1)
  expect(clockOffset.current).toBe(2_000)

  act(() => held.listener!.outdated())
  expect(held.listener!.status).toBe("new-version")
  expect(opened.count).toBe(0)
  await act<void>(() => root.unmount())
})
