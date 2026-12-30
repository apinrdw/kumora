// @vitest-environment happy-dom
import * as Client from "@workspace/client"
import type { Answered } from "@workspace/client"
import {
  StockCode,
  ViewerProtocolVersion,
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
    // What a snapshot the socket hands on answers, when a test says.
    answered: new Map<unknown, unknown>(),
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
  viewerMessages: (options: { select: unknown }) => {
    mocks.socket.opened++
    mocks.socket.select = options.select
    return Stream.map(
      mocks.socket.messages as Stream.Stream<ViewerDown>,
      (message) => ({ message, answered: mocks.socket.answered.get(message) })
    )
  },
}))

afterEach(() => {
  vi.useRealTimers()
  mocks.socket.opened = 0
  mocks.socket.answered.clear()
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
  const answers: Array<Answered | undefined> = []
  const pageStores = {
    apply: (message: ViewerDown, answered: Answered | undefined) => {
      heard.push(message)
      answers.push(answered)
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
    answers,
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

test("on the live day the page's one socket opens, and the page and the Sonar hear it", async () => {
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

// Watchlist sweeps loads a code's day again only on a snapshot answering a
// Select that names the code.
test("on the live day the page hears what each snapshot answers", async () => {
  vi.useFakeTimers({ now: NOW })
  const page = await mount("live")
  const answered: Answered = {
    first: true,
    select: {
      _tag: "Select",
      protocolVersion: ViewerProtocolVersion,
      selected: BBCA,
      watchlist: [BBCA, TLKM],
    },
  }
  const answering = snapshot()
  mocks.socket.answered.set(answering, answered)
  page.send(answering)
  await settle()
  page.send(snapshot())
  await settle()
  expect(page.answers).toEqual([answered, undefined])
  await page.unmount()
})

// A new pick goes down the page's open socket, and a sign-in close sends the visitor to sign in.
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

test("on the live day a new day reopens the page's socket for a fresh snapshot", async () => {
  vi.useFakeTimers({ now: NOW })
  mocks.socket.messages = Stream.never
  function Harness({ today }: { today: WibDate }) {
    useMarketListeners({
      market: "live",
      clock: { today, clockOffset: 0 },
      selected: BBCA,
      watched: NO_CODES,
      watchlistStores: [],
      page: { apply: () => undefined, outdated: () => undefined },
    })
    return null
  }
  const root = createRoot(document.createElement("div"))
  await act<void>(() => root.render(<Harness today={TODAY} />))
  await settle()
  expect(mocks.socket.opened).toBe(1)
  await act<void>(() =>
    root.render(<Harness today={WibDate.make("2026-12-04")} />)
  )
  await settle()
  expect(mocks.socket.opened).toBe(2)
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
