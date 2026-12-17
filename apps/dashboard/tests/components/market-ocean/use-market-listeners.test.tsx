// @vitest-environment happy-dom
import * as Client from "@workspace/client"
import {
  StockCode,
  WibDate,
  type BookReadings,
  type ViewerDown,
  type ViewerUp,
} from "@workspace/relay"
import {
  Cause,
  DateTime,
  Effect,
  Option,
  Queue,
  Stream,
  SubscriptionRef,
} from "effect"
import { act, useState } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, test, vi } from "vitest"

import { makeBookReadingsStore } from "@/components/market-live/book-readings-store"
import { resetConditions } from "@/components/market-live/market-conditions"
import { makeWatchedBooksStore } from "@/components/market-live/watched-books-store"
import type { MarketDay } from "@/components/market-live/selected-code-day"
import { useMarketListeners } from "@/components/market-ocean/market-listeners"
import { PaneFreshness } from "@/components/market-ocean/ocean-panes"
import { OceanSonar } from "@/components/market-ocean/ocean-sonar"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mocks = vi.hoisted(() => ({
  socket: {
    messages: undefined as unknown,
    opened: 0,
    // What the socket runs when it drops and dials again.
    reconnecting: undefined as unknown,
    // What the socket tells the object the page shows.
    select: undefined as unknown,
  },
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
  viewerMessages: (options: { onReconnecting: unknown; select: unknown }) => {
    mocks.socket.opened++
    mocks.socket.reconnecting = options.onReconnecting
    mocks.socket.select = options.select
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
const TLKM = StockCode.make("TLKM")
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
  const held: { bbca: () => BookReadings | undefined } = {
    bbca: () => undefined,
  }
  // The page's own stores, which the watched books read.
  const stores = {
    readings: Effect.runSync(makeBookReadingsStore),
    books: Effect.runSync(makeWatchedBooksStore),
  }
  const watchlistStores = [stores.readings, stores.books]
  // What the page's stores heard.
  const heard: Array<ViewerDown> = []
  const firsts: Array<boolean> = []
  const pageStores = {
    apply: (message: ViewerDown, firstOnSocket: boolean) => {
      heard.push(message)
      firsts.push(firstOnSocket)
    },
    outdated: () => undefined,
  }
  function Harness() {
    const listeners = useMarketListeners({
      market,
      clock: { today: TODAY, clockOffset: 0 },
      selected: BBCA,
      watched: NO_CODES,
      watchlistStores,
      page: pageStores,
    })
    held.bbca = () => listeners.radar.readings.readingsOf(BBCA)
    return null
  }
  const root = createRoot(document.createElement("div"))
  await act<void>(() => root.render(<Harness />))
  return {
    held,
    heard,
    firsts,
    stores,
    drop: () =>
      Effect.runSync(mocks.socket.reconnecting as Effect.Effect<void>),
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

test("on the live day the page's one socket opens with no tape pane, and the page and the Sonar hear it", async () => {
  vi.useFakeTimers({ now: NOW })
  const page = await mount("live")
  expect(mocks.socket.opened).toBe(1)
  page.send(snapshot())
  await settle()
  expect(page.held.bbca()?.imbalance).toBe(0.4)
  expect(page.heard.map((message) => message._tag)).toEqual(["Snapshot"])
  // The page's socket feeds the watched books' stores itself, through the page.
  expect(page.stores.books.bookOf(BBCA)).toBeUndefined()
  await page.unmount()
})

// The live tape starts over only on its socket's first snapshot; a later
// one answers a changed Select (tape-snapshots.ts).
test("on the live day the page hears which snapshot is the first on its socket, again after a drop", async () => {
  vi.useFakeTimers({ now: NOW })
  const page = await mount("live")
  page.send(snapshot())
  await settle()
  page.send(snapshot())
  await settle()
  page.drop()
  page.send(snapshot())
  await settle()
  expect(page.firsts).toEqual([true, false, true])
  await page.unmount()
})

// The live tape's own socket sent a new pick down the open socket; the
// page's does the same, and a sign-in close sends the visitor to sign in.
test("on the live day a newly selected code goes down the page's open socket without reopening it", async () => {
  vi.useFakeTimers({ now: NOW })
  const socket = Effect.runSync(Queue.unbounded<ViewerDown>())
  mocks.socket.messages = Stream.fromQueue(socket)
  const pick: { code: (code: StockCode) => void } = { code: () => undefined }
  function Harness() {
    const [selected, setSelected] = useState(BBCA)
    pick.code = setSelected
    useMarketListeners({
      market: "live",
      clock: { today: TODAY, clockOffset: 0 },
      selected,
      watched: NO_CODES,
      watchlistStores: [],
      page: { apply: () => undefined, outdated: () => undefined },
    })
    return null
  }
  const root = createRoot(document.createElement("div"))
  await act<void>(() => root.render(<Harness />))
  const sent = () =>
    Effect.runSync(
      SubscriptionRef.get(
        mocks.socket.select as SubscriptionRef.SubscriptionRef<ViewerUp>
      )
    )
  expect(sent()).toMatchObject({ _tag: "Select", selected: BBCA })
  act(() => pick.code(TLKM))
  await settle()
  expect(sent()).toMatchObject({ _tag: "Select", selected: TLKM })
  expect(mocks.socket.opened).toBe(1)
  await act<void>(() => root.unmount())
})

test("a 4401 close of the page's live socket sends the visitor to sign in", async () => {
  vi.useFakeTimers({ now: NOW })
  const socket = Effect.runSync(
    Queue.unbounded<ViewerDown, Client.SignInRequired>()
  )
  mocks.socket.messages = Stream.fromQueue(socket)
  const assign = vi
    .spyOn(window.location, "assign")
    .mockImplementation(() => undefined)
  function Harness() {
    useMarketListeners({
      market: "live",
      clock: { today: TODAY, clockOffset: 0 },
      selected: BBCA,
      watched: NO_CODES,
      watchlistStores: [],
      page: { apply: () => undefined, outdated: () => undefined },
    })
    return null
  }
  const root = createRoot(document.createElement("div"))
  await act<void>(() => root.render(<Harness />))
  Queue.failCauseUnsafe(socket, Cause.fail(new Client.SignInRequired()))
  await settle()
  expect(assign).toHaveBeenCalledWith(expect.stringMatching(/^\/sign-in/))
  assign.mockRestore()
  await act<void>(() => root.unmount())
})

// The market panes on `market`'s day as the route wires them: the map's
// freshness pill and the Order Book Sonar with its own, over the page's one
// socket. `fail` closes the one socket with a
// newer protocol, 4426.
const NO_FEED = { here: null, into: () => null }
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
      selected: BBCA,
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
          feed={NO_FEED}
        />
      </>
    )
  }
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  await act<void>(() => root.render(<Harness />))
  const sonar = () => container.querySelector('section[aria-label="Sonar"]')
  return {
    alerted,
    held,
    pill: {
      map: () =>
        container.querySelector('[data-pane="map"]')?.textContent ?? "",
      // The Sonar's pill sits at its top.
      sonar: () => sonar()?.firstElementChild?.textContent ?? "",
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
  expect(panes.pill.sonar(), "the Sonar shows its pill").toMatch(/^LIVE/)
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
  expect(panes.pill.sonar(), "the Sonar shows its pill").toMatch(/^RECORDED/)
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
