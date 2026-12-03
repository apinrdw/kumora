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
import { OceanSonar } from "@/components/market-ocean/ocean-sonar"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mocks = vi.hoisted(() => ({
  socket: { messages: undefined as unknown, opened: 0 },
}))

vi.mock("@workspace/client", async (importOriginal) => ({
  ...(await importOriginal<typeof Client>()),
  fetchBubbles: () => Effect.succeed(Option.none()),
  // No Special Monitoring Board; read when the factory runs, before the
  // file's imports are bound.
  fetchSpecialBoard: (await import("effect")).Effect.succeed({
    fetchedAt: null,
    codes: [],
  }),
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

// The market panes on `market`'s day as the route wires them: the map's
// freshness pill, the Order Book Sonar with its own, and on the live day the
// live tape, whose socket is the page's. `fail` closes the one socket with a
// newer protocol, 4426.
const mountPanes = async (market: "live" | "close") => {
  const socket = Effect.runSync(
    Queue.unbounded<ViewerDown, Client.NewVersion>()
  )
  mocks.socket.messages = Stream.fromQueue(socket)
  const alerted = { reload: false }
  const held = { mapStatus: () => "" }
  function Harness() {
    const listeners = useMarketListeners({
      market,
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
    held.mapStatus = () => listeners.bubbles.status
    return (
      <>
        {market === "live" && (
          <LiveTape
            selected={BBCA}
            onSelect={() => undefined}
            onMessage={listeners.tape.apply}
            onNewVersion={listeners.tape.outdated}
          />
        )}
        <p data-pane="map">
          <PaneFreshness market={market} status={listeners.bubbles.status} />
        </p>
        <OceanSonar
          radar={listeners.radar}
          watchlist={NO_CODES}
          selected={BBCA}
          onSelect={() => undefined}
          onEvent={() => undefined}
          freshness={
            <PaneFreshness market={market} status={listeners.radar.status} />
          }
        />
      </>
    )
  }
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  await act<void>(() => root.render(<Harness />))
  const sonar = () =>
    container.querySelector('section[aria-label="Order Book Sonar"]')
  return {
    alerted,
    held,
    pill: {
      map: () =>
        container.querySelector('[data-pane="map"]')?.textContent ?? "",
      // The Sonar's pill sits in its heading, after its name.
      sonar: () =>
        (sonar()?.querySelector("h2")?.textContent ?? "").replace(
          "Order Book Sonar",
          ""
        ),
    },
    sonarFeed: () => sonar()?.getAttribute("data-feed"),
    send: (message: ViewerDown) => Queue.offerUnsafe(socket, message),
    fail: () =>
      Queue.failCauseUnsafe(socket, Cause.fail(new Client.NewVersion())),
    unmount: async () => {
      await act<void>(() => root.unmount())
      container.remove()
      act(() => Effect.runSync(resetConditions))
    },
  }
}

test("a 4426 close of the page's socket after a snapshot stops the map's and the Sonar's pills reading Live", async () => {
  vi.useFakeTimers({ now: NOW })
  const panes = await mountPanes("live")
  panes.send(snapshot())
  await settle()
  expect(panes.pill.map()).toMatch(/^LIVE/)
  expect(panes.pill.sonar(), "the Sonar's heading shows its pill").toMatch(
    /^LIVE/
  )
  panes.fail()
  await settle()
  expect(panes.alerted.reload).toBe(true)
  expect(panes.pill.map()).toMatch(/^STALE/)
  expect(panes.pill.sonar()).toMatch(/^STALE/)
  await panes.unmount()
})

// At today's close the pills read Recorded whatever the feed, so the
// listeners' own status shows that the listening socket outdated them.
test("a 4426 close of today's close listening socket outdates the map's and the Sonar's listeners and asks for the reload", async () => {
  vi.useFakeTimers({ now: NOW })
  const panes = await mountPanes("close")
  expect(mocks.socket.opened).toBe(1)
  panes.send(snapshot())
  await settle()
  expect(panes.sonarFeed()).toBe("live")
  expect(panes.pill.sonar(), "the Sonar's heading shows its pill").toMatch(
    /^RECORDED/
  )
  panes.fail()
  await settle()
  expect(panes.alerted.reload).toBe(true)
  expect(panes.held.mapStatus(), "the map's listener is outdated").toBe(
    "new-version"
  )
  expect(panes.sonarFeed(), "the Sonar's listener is outdated").toBe(
    "new-version"
  )
  await panes.unmount()
})
