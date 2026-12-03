// @vitest-environment happy-dom
import * as Client from "@workspace/client"
import {
  StockCode,
  WibDate,
  type BookReadings,
  type ViewerDown,
} from "@workspace/relay"
import { Cause, DateTime, Effect, Option, Queue, Stream } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, test, vi } from "vitest"

import { makeBookReadingsStore } from "@/components/market-live/book-readings-store"
import { LiveTape } from "@/components/market-live/live-tape"
import { resetConditions } from "@/components/market-live/market-conditions"
import { makeWatchedBooksStore } from "@/components/market-live/watched-books-store"
import type { MarketDay } from "@/components/market-live/selected-code-day"
import { useMarketListeners } from "@/components/market-ocean/market-listeners"
import { PaneFreshness } from "@/components/market-ocean/ocean-panes"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mocks = vi.hoisted(() => ({
  socket: { messages: undefined as unknown, opened: 0 },
}))

vi.mock("@workspace/client", async (importOriginal) => ({
  ...(await importOriginal<typeof Client>()),
  fetchBubbles: () => Effect.succeed(Option.none()),
  viewerMessages: () => {
    mocks.socket.opened++
    return mocks.socket.messages
  },
}))

afterEach(() => {
  vi.useRealTimers()
  mocks.socket.opened = 0
})

const TODAY = WibDate.make("2026-12-03")
const NOW = Date.parse("2026-12-03T17:30:00+07:00")
const BBCA = StockCode.make("BBCA")
const NO_CODES: ReadonlyArray<StockCode> = []

// A snapshot with BBCA's readings, bid-heavy.
const snapshot = (): ViewerDown => ({
  _tag: "Snapshot",
  at: DateTime.makeUnsafe(Date.now()),
  selected: StockCode.make("IHSG"),
  tape: [],
  candles: [],
  footprints: [],
  conditions: {
    phase: "closed",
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
  watchedBooks: [
    {
      code: BBCA,
      bids: [{ price: 9000, lots: 120, orders: 7 }],
      offers: [{ price: 9025, lots: 80, orders: 4 }],
      previousClose: 9000,
    },
  ],
})

// The listeners on `market`'s day, the Sonar's readings of BBCA, and `send`
// down a listening socket if one opens.
const mount = async (market: MarketDay) => {
  const socket = Effect.runSync(Queue.unbounded<ViewerDown>())
  mocks.socket.messages = Stream.fromQueue(socket)
  const held: {
    bbca: () => BookReadings | undefined
    hear: (message: ViewerDown) => void
  } = { bbca: () => undefined, hear: () => undefined }
  // The page's own stores, which the watched books read.
  const stores = {
    readings: Effect.runSync(makeBookReadingsStore),
    books: Effect.runSync(makeWatchedBooksStore),
  }
  const watchlistStores = [stores.readings, stores.books]
  function Harness() {
    const listeners = useMarketListeners({
      market,
      clock: { today: TODAY, clockOffset: 0 },
      watched: NO_CODES,
      watchlistStores,
      page: { apply: () => undefined, outdated: () => undefined },
    })
    held.bbca = () => listeners.radar.readings.readingsOf(BBCA)
    held.hear = listeners.tape.apply
    return null
  }
  const root = createRoot(document.createElement("div"))
  await act<void>(() => root.render(<Harness />))
  return {
    held,
    stores,
    send: (message: ViewerDown) => Queue.offerUnsafe(socket, message),
    unmount: () => act<void>(() => root.unmount()),
  }
}

const settle = () => act(() => vi.advanceTimersByTimeAsync(20))

// No e2e can shut the Test stage's market, so today's close is checked here.
test("at today's close the Sonar ranks from the market panes' own listening socket", async () => {
  vi.useFakeTimers({ now: NOW })
  const page = await mount("close")
  expect(mocks.socket.opened).toBe(1)
  page.send(snapshot())
  await settle()
  expect(page.held.bbca()?.imbalance).toBe(0.4)
  await page.unmount()
})

test("at today's close the watched books fill from the listening socket", async () => {
  vi.useFakeTimers({ now: NOW })
  const page = await mount("close")
  page.send(snapshot())
  await settle()
  expect(page.stores.books.bookOf(BBCA)?.bids[0]?.lots).toBe(120)
  expect(page.stores.readings.readingsOf(BBCA)?.imbalance).toBe(0.4)
  await page.unmount()
})

test("on the live day the Sonar hears the page's socket and opens none", async () => {
  vi.useFakeTimers({ now: NOW })
  const page = await mount("live")
  act(() => page.held.hear(snapshot()))
  expect(page.held.bbca()?.imbalance).toBe(0.4)
  expect(mocks.socket.opened).toBe(0)
  // The page's socket feeds the watched books' stores itself, through the page.
  expect(page.stores.books.bookOf(BBCA)).toBeUndefined()
  await page.unmount()
})

// The live day's panes over the page's socket, the live tape's, as the route
// wires them: the map's and the Sonar's freshness pills, and whether the
// reload alert was asked for.
test("a 4426 close of the page's socket after a snapshot stops the map's and the Sonar's pills reading Live", async () => {
  vi.useFakeTimers({ now: NOW })
  const socket = Effect.runSync(
    Queue.unbounded<ViewerDown, Client.NewVersion>()
  )
  mocks.socket.messages = Stream.fromQueue(socket)
  const alerted = { reload: false }
  function Harness() {
    const listeners = useMarketListeners({
      market: "live",
      clock: { today: TODAY, clockOffset: 0 },
      watched: NO_CODES,
      watchlistStores: [],
      page: {
        apply: () => undefined,
        outdated: () => {
          alerted.reload = true
        },
      },
    })
    return (
      <>
        <LiveTape
          selected={BBCA}
          onSelect={() => undefined}
          onMessage={listeners.tape.apply}
          onNewVersion={listeners.tape.outdated}
        />
        <p data-pane="map">
          <PaneFreshness market="live" status={listeners.bubbles.status} />
        </p>
        <p data-pane="sonar">
          <PaneFreshness market="live" status={listeners.radar.status} />
        </p>
      </>
    )
  }
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  await act<void>(() => root.render(<Harness />))
  const pill = (pane: string) =>
    container.querySelector(`[data-pane="${pane}"]`)?.textContent ?? ""
  Queue.offerUnsafe(socket, snapshot())
  await settle()
  expect(pill("map")).toMatch(/^LIVE/)
  expect(pill("sonar")).toMatch(/^LIVE/)
  Queue.failCauseUnsafe(socket, Cause.fail(new Client.NewVersion()))
  await settle()
  expect(alerted.reload).toBe(true)
  expect(pill("map")).toMatch(/^STALE/)
  expect(pill("sonar")).toMatch(/^STALE/)
  await act<void>(() => root.unmount())
  container.remove()
  act(() => Effect.runSync(resetConditions))
})
