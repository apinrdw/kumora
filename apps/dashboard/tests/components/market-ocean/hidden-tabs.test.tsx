// @vitest-environment happy-dom
// Market Ocean's Sonar and Breadth while another tab covers them, on the
// page as the route mounts it, over a faked viewer socket: they rest, the
// page's own listeners don't, and a tab shown again is current at once.
import {
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router"
import type * as Client from "@workspace/client"
import {
  StockCode,
  WibDate,
  type BookEvent,
  type ViewerDown,
} from "@workspace/relay"
import { DateTime, Effect, Option, Queue, Stream } from "effect"
import { act, useState, type ReactNode } from "react"
import { createRoot, hydrateRoot, type Root } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import type * as SelectedCodeDay from "@/components/market-live/selected-code-day"
import { MarketOceanDay } from "@/components/market-ocean/ocean-day"
import type { MarketOceanSearch } from "@/lib/market-ocean-search"
import type * as Radar from "@/lib/order-book-radar"

import { makeLocks } from "../web-locks"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
// As every supported browser has it: without it ui-sdk portals its closed
// popups, which a server render can't.
Object.assign(HTMLElement.prototype, { showPopover: () => undefined })

const mocks = vi.hoisted(() => ({
  messages: undefined as unknown,
  // How often a Sonar row drew its cells.
  rows: 0,
  // How often the Special Monitoring Board's list was asked for.
  boards: 0,
  board: [] as ReadonlyArray<string>,
  // The messages the book alerts were told of.
  alerted: 0,
}))

vi.mock("@workspace/client", async (importOriginal) => ({
  ...(await importOriginal<typeof Client>()),
  fetchBubbles: () =>
    Effect.succeed(
      Option.some({
        settledBefore: 0,
        codes: ["BBCA", "TLKM"].map((code) => ({
          code,
          previousClose: 1_000,
          day: [0, 0, 0, 0, 0],
          minutes: [],
        })),
      })
    ),
  fetchSpecialBoard: Effect.sync(() => {
    mocks.boards++
    return { fetchedAt: null, codes: mocks.board }
  }),
  viewerMessages: () =>
    Stream.map(mocks.messages as Stream.Stream<ViewerDown>, (message) => ({
      message,
    })),
}))
vi.mock("@/lib/order-book-radar", async (importOriginal) => {
  const radar = await importOriginal<typeof Radar>()
  return {
    ...radar,
    rankedFigure: (...args: Parameters<typeof radar.rankedFigure>) => {
      mocks.rows++
      return radar.rankedFigure(...args)
    },
  }
})
// The panes beside the Market tabs, and the map, have their own tests.
vi.mock(
  "@/components/market-live/selected-code-day",
  async (importOriginal) => ({
    ...(await importOriginal<typeof SelectedCodeDay>()),
    SelectedCodeBook: () => null,
    SelectedCodeChart: () => null,
    SelectedCodeReadout: () => null,
  })
)
vi.mock("@/components/market-ocean/ocean-map", () => ({
  OceanMap: () => <p>The map</p>,
}))
vi.mock("@/components/market-live/stock-code-palette", () => ({
  StockCodePalette: () => null,
}))
// Counted alone: their own tests tell what they do with a message.
vi.mock("@/components/book-alerts/use-book-alerts", () => ({
  useBookAlerts: () => () => {
    mocks.alerted++
  },
}))

const TODAY = WibDate.make("2026-12-03")
const NOW = Date.parse("2026-12-03T10:00:30+07:00")
const BBCA = StockCode.make("BBCA")
const TLKM = StockCode.make("TLKM")

const now = () => DateTime.makeUnsafe(Date.now())

let socket: Queue.Queue<ViewerDown>
let root: Root | undefined

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  // Every other read of the page stays loading.
  vi.stubGlobal("fetch", () => new Promise(() => undefined))
  vi.stubGlobal("matchMedia", matchMedia)
  // The alert sounds' lock, which happy-dom has none of.
  Object.defineProperty(navigator, "locks", {
    value: Effect.runSync(makeLocks),
    configurable: true,
  })
  socket = Effect.runSync(Queue.unbounded<ViewerDown>())
  mocks.messages = Stream.fromQueue(socket)
  mocks.boards = 0
  mocks.board = []
})

afterEach(async () => {
  await act<void>(() => root?.unmount())
  root = undefined
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.innerHTML = ""
})

const eaten = (code: StockCode, price: number): BookEvent => ({
  kind: "eaten",
  code,
  at: now(),
  side: "offer",
  price,
  lots: 500,
  orders: 3,
  share: 0.9,
})

// A code's readings, `bid` lots against 100, its last trade at `last`, and
// both codes' day worth enough for the scanner.
const market = (
  bids: Readonly<Record<string, number>>,
  last: number,
  events: ReadonlyArray<BookEvent> = []
) => ({
  at: now(),
  tape: [],
  bookReadings: Object.entries(bids).map(([code, bid]) => ({
    code: StockCode.make(code),
    at: now(),
    imbalance: (bid - 100) / (bid + 100),
    bid: { lots: bid, lotsPerOrder: bid / 2 },
    offer: { lots: 100, lotsPerOrder: 50 },
  })),
  scannerFigures: Object.keys(bids).map((code) => ({
    code: StockCode.make(code),
    last,
    previousClose: 1_000,
    previousValue: undefined,
    value: 2e9,
  })),
  bookEvents: events,
})

const snapshot = (bids: Readonly<Record<string, number>>): ViewerDown => ({
  ...market(bids, 1_000),
  _tag: "Snapshot",
  selected: BBCA,
  candles: [],
  footprints: [],
  conditions: {
    phase: "session-1",
    relayOnline: true,
    feeds: { Stockbit: "live", Ajaib: "live" },
    gaps: [],
  },
})

const delta = (
  bids: Readonly<Record<string, number>>,
  last: number,
  events: ReadonlyArray<BookEvent> = []
): ViewerDown => ({
  ...market(bids, last, events),
  _tag: "Delta",
  candles: [BBCA, TLKM].map((code) => ({
    code,
    minute: DateTime.makeUnsafe(Math.floor(Date.now() / 60_000) * 60_000),
    open: last,
    high: last,
    low: last,
    close: last,
    volume: 10,
    value: last * 1_000,
    buyValue: 0,
    sellValue: 0,
    frequency: 1,
  })),
})

const hear = async (message: ViewerDown) => {
  Queue.offerUnsafe(socket, message)
  // Past the frame a store tells its readers in.
  await act(() => vi.advanceTimersByTimeAsync(20))
}

const seconds = async (count: number) => {
  for (let second = 0; second < count; second++)
    await act(() => vi.advanceTimersByTimeAsync(1_000))
}

// The page, its tabs kept as the URL keeps them.
function Page({ initial }: { initial: Partial<MarketOceanSearch> }) {
  const [router] = useState(() =>
    createRouter({ routeTree: createRootRoute() })
  )
  const [search, setSearch] = useState<MarketOceanSearch>({
    code: BBCA,
    ...initial,
  })
  return (
    <RouterContextProvider router={router}>
      <MarketOceanDay
        route={{
          search,
          navigate: ({ search: next }) => {
            setSearch(next)
            return Promise.resolve()
          },
        }}
        selected={BBCA}
        day={undefined}
        clock={{ today: TODAY, clockOffset: 0 }}
        market="live"
        days={undefined}
        sealedDays={[]}
        closed={undefined}
      />
    </RouterContextProvider>
  )
}

// The window's width: happy-dom's own media queries don't tell of one that
// stops matching.
let windowWidth = 0
const widthChanged = new Set<() => void>()
const setWidth = (width: number) =>
  act(() => {
    windowWidth = width
    for (const changed of widthChanged) changed()
  })
const matchMedia = (query: string) => ({
  get matches() {
    const [, side, rem] = /\(width (<|>=) (\d+)rem\)/.exec(query) ?? []
    const edge = Number(rem) * 16
    return side === "<" ? windowWidth < edge : windowWidth >= edge
  },
  addEventListener: (_: string, changed: () => void) =>
    widthChanged.add(changed),
  removeEventListener: (_: string, changed: () => void) =>
    widthChanged.delete(changed),
})

const mount = async (initial: Partial<MarketOceanSearch>, width = 1_920) => {
  setWidth(width)
  const container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  await act<void>(() => root!.render(<Page initial={initial} />))
}

const area = (name: string) =>
  document.querySelector<HTMLElement>(`[data-area="${name}"]`)!
const pick = (name: string) =>
  act(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '[aria-label="Market"] [role="tab"]'
      ),
    ]
      .find((tab) => tab.textContent === name)!
      .click()
  )
// The Bid-heavy half's codes, each with its imbalance.
const bidHeavy = () =>
  [
    ...area("sonar").querySelectorAll(
      '[aria-label="Bid-heavy codes"] > li[data-code]'
    ),
  ].map(
    (row) =>
      `${row.getAttribute("data-code")} ${row.querySelector('[aria-label="Imbalance"]')?.textContent}`
  )
// The Breadth list's codes, each with its last price.
const breadth = () =>
  [...area("breadth").querySelectorAll("tbody tr")].map((row) =>
    [...row.querySelectorAll("td")]
      .slice(0, 2)
      .map((cell) => cell.textContent)
      .join(" ")
  )
const feedIn = (name: string) =>
  [
    ...area(name).querySelectorAll('[aria-label="Events, newest first"] > li'),
  ].map((row) => row.textContent?.match(/[A-Z]{4}Eaten[\d,]+/)?.[0])

test("ten busy seconds with the Map tab shown draw no Sonar row and no Breadth row, while the strip and the alerts go on", async () => {
  await mount({})
  await hear(snapshot({ BBCA: 900, TLKM: 300 }))
  await hear(delta({ BBCA: 900, TLKM: 300 }, 1_010))
  await seconds(1)
  mocks.rows = 0
  mocks.alerted = 0
  const changed: Array<MutationRecord> = []
  const watch = new MutationObserver((records) => changed.push(...records))
  for (const name of ["sonar", "breadth"])
    watch.observe(area(name), {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    })
  const values = new Set<string | null | undefined>()
  for (let second = 1; second <= 10; second++) {
    await hear(delta({ BBCA: 900 + second, TLKM: 300 }, 1_010 + second * 5))
    await seconds(1)
    values.add(document.querySelector('[aria-label="Value"]')?.textContent)
  }
  expect(mocks.rows, "Sonar rows drawn").toBe(0)
  expect(changed.length, "changes in the hidden panels").toBe(0)
  expect(values.size, "the strip's values shown").toBeGreaterThan(5)
  expect(mocks.alerted, "messages the alerts heard").toBe(10)
  watch.disconnect()
})

test("the Sonar shown again has the newest order and readings at once, wherever the pointer was", async () => {
  await mount({ market: "sonar" })
  await hear(snapshot({ BBCA: 900, TLKM: 300 }))
  await seconds(6)
  expect(bidHeavy()).toEqual(["BBCA +80%", "TLKM +50%"])
  // The pointer holds the order as the tab changes by key.
  act(() => {
    area("sonar")
      .querySelector('[aria-label="Bid-heavy"]')!
      .dispatchEvent(new PointerEvent("pointerover", { bubbles: true }))
  })
  pick("Map")
  await hear(delta({ TLKM: 1_900 }, 1_010))
  await seconds(1)
  expect(bidHeavy(), "while the Map covers it").toEqual([
    "BBCA +80%",
    "TLKM +50%",
  ])
  pick("Sonar")
  expect(bidHeavy()).toEqual(["TLKM +90%", "BBCA +80%"])
  // And it goes on.
  await hear(delta({ TLKM: 400 }, 1_010))
  expect(bidHeavy()).toEqual(["TLKM +60%", "BBCA +80%"])
})

test("Breadth shown again lists the newest figures at once", async () => {
  await mount({ market: "breadth" })
  await hear(snapshot({ BBCA: 900 }))
  await hear(delta({}, 1_010))
  await seconds(1)
  expect(breadth()).toEqual(["BBCA 1,010", "TLKM 1,010"])
  pick("Map")
  await hear(delta({}, 1_020))
  await seconds(1)
  pick("Breadth")
  expect(breadth()).toEqual(["BBCA 1,020", "TLKM 1,020"])
  await hear(delta({}, 1_030))
  await seconds(1)
  expect(breadth()).toEqual(["BBCA 1,030", "TLKM 1,030"])
})

test("the Events tab goes on while the Sonar's own tab is hidden, a newly ranked code's events too", async () => {
  await mount({ market: "events" })
  await hear(snapshot({ BBCA: 900 }))
  await seconds(1)
  await hear(delta({ BBCA: 900 }, 1_000, [eaten(BBCA, 1_000)]))
  expect(feedIn("events")).toEqual(["BBCAEaten1,000"])
  await seconds(1)
  await hear(delta({ TLKM: 300 }, 1_000, [eaten(TLKM, 1_005)]))
  await seconds(6)
  expect(feedIn("events")).toEqual(["TLKMEaten1,005", "BBCAEaten1,000"])
  // Rested behind the map, it is whole when shown again.
  pick("Map")
  await seconds(1)
  await hear(delta({ BBCA: 900 }, 1_000, [eaten(BBCA, 1_010)]))
  pick("Events")
  expect(feedIn("events")).toEqual([
    "BBCAEaten1,010",
    "TLKMEaten1,005",
    "BBCAEaten1,000",
  ])
})

test("from 2560 px the feed is under the Sonar once it shows, and moves to the Events tab from there", async () => {
  await mount({}, 5_120)
  await hear(snapshot({ BBCA: 900 }))
  await hear(delta({ BBCA: 900 }, 1_000, [eaten(BBCA, 1_000)]))
  await seconds(1)
  pick("Sonar")
  expect(feedIn("sonar")).toEqual(["BBCAEaten1,000"])
  pick("Map")
  await hear(delta({ BBCA: 900 }, 1_000, [eaten(BBCA, 1_005)]))
  // Narrower while the map shows, then its tab picked there.
  setWidth(1_920)
  pick("Events")
  expect(feedIn("events")).toEqual(["BBCAEaten1,005", "BBCAEaten1,000"])
  expect(feedIn("sonar")).toEqual([])
})

test("a Sonar first shown leaves out the Special Monitoring Board's codes at once, and asks for them once a visit", async () => {
  mocks.board = ["TLKM"]
  await mount({})
  await hear(snapshot({ BBCA: 900, TLKM: 300 }))
  await seconds(1)
  pick("Sonar")
  expect(bidHeavy()).toEqual(["BBCA +80%"])
  const { boards } = mocks
  pick("Map")
  pick("Sonar")
  expect(mocks.boards).toBe(boards)
})

// Their list of items comes from effects, which a rest cleans up.
test("a pane's own controls answer the arrow keys after a rest", async () => {
  await mount({ market: "breadth" })
  await hear(snapshot({ BBCA: 900 }))
  await seconds(1)
  // The key moves from the picked one of `role` in `within`.
  const arrow = (within: string, role: string, picked: string) =>
    act(() => {
      const from = document.querySelector<HTMLElement>(
        `${within} [role="${role}"][${picked}="true"]`
      )!
      from.focus()
      from.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowRight",
          bubbles: true,
          cancelable: true,
        })
      )
    })
  pick("Sonar")
  arrow('[aria-label="Codes"]', "radio", "aria-checked")
  expect(bidHeavy(), "the empty watchlist's codes").toEqual([])
  pick("Breadth")
  arrow('[aria-label="Breadth groups"]', "tab", "aria-selected")
  const selected = () =>
    document.querySelector(
      '[aria-label="Breadth groups"] [aria-selected="true"]'
    )?.textContent
  expect(selected()).toMatch(/^Down/)
  pick("Map")
  pick("Breadth")
  arrow('[aria-label="Breadth groups"]', "tab", "aria-selected")
  expect(selected()).toMatch(/^Unchanged/)
  pick("Sonar")
  arrow('[aria-label="Codes"]', "radio", "aria-checked")
  expect(bidHeavy(), "every code's again").toEqual(["BBCA +80%"])
})

// The server has no document.
const onServer = (page: ReactNode) => {
  const { document: held } = globalThis
  vi.stubGlobal("document", undefined)
  const html = renderToString(page)
  vi.stubGlobal("document", held)
  return html
}

test("the server renders a covered tab's panel empty and the shown one whole, and the page takes both over", async () => {
  const contents: Record<string, ReadonlyArray<string>> = {}
  for (const tab of ["map", "sonar", "events", "breadth"] as const) {
    for (const width of [390, 1_920, 5_120]) {
      setWidth(width)
      const container = document.body.appendChild(document.createElement("div"))
      container.innerHTML = onServer(<Page initial={{ market: tab }} />)
      contents[tab] = ["map", "sonar", "events", "breadth"].filter(
        (name) => area(name).textContent !== ""
      )
      const recovered: Array<unknown> = []
      await act<void>(() => {
        root = hydrateRoot(container, <Page initial={{ market: tab }} />, {
          onRecoverableError: (error) => recovered.push(error),
        })
      })
      expect(recovered, `${tab} at ${width} px`).toEqual([])
      // Its controls work.
      pick("Sonar")
      expect(area("sonar").querySelector('[role="toolbar"]')).not.toBeNull()
      expect(
        document.querySelectorAll('section[aria-label="Events"]'),
        `${tab} at ${width} px`
      ).toHaveLength(1)
      await act<void>(() => root?.unmount())
      container.remove()
    }
  }
  expect(contents).toEqual({
    map: ["map", "events"],
    sonar: ["map", "sonar", "events"],
    events: ["map", "sonar", "events"],
    breadth: ["map", "events", "breadth"],
  })
})
