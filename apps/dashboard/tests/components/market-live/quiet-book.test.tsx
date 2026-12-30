// @vitest-environment happy-dom
// The live order book column with an Order queue open, over the page's real
// stores: what a second without news draws, and what still moves.
import type * as Client from "@workspace/client"
import { clientRuntime } from "@workspace/client"
import {
  OrderQueueCursor,
  StockCode,
  WibDate,
  type BookEvent,
  type OrderBook,
  type OrderQueueAnswer,
  type QueueOrder,
} from "@workspace/relay"
import { DateTime, Effect, Option } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { makeBookEventStore } from "@/components/market-live/book-event-store"
import { makeBookFiguresStore } from "@/components/market-live/book-figures-store"
import type * as BookMetersModule from "@/components/market-live/book-meters"
import { makeDayStateStore } from "@/components/market-live/day-state-store"
import { makeHeatmapStore } from "@/components/market-live/heatmap-store"
import { makeOrderBookStore } from "@/components/market-live/order-book-store"
import {
  makeReplayCursor,
  type ReplayCursor,
} from "@/components/market-live/replay-cursor"
import {
  SelectedCodeBook,
  type SelectedCodeDay,
} from "@/components/market-live/selected-code-day"
import type * as Columns from "@/components/order-queue/order-queue-columns"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
// What happy-dom lacks of a popup's browser APIs.
HTMLElement.prototype.showPopover = function () {}
HTMLElement.prototype.hidePopover = function () {}
Element.prototype.getAnimations = () => []
Element.prototype.scrollIntoView = function () {}
Element.prototype.checkVisibility = () => true

// How often an Order queue row and the order book panel were drawn, and the
// orders Stockbit answers with.
const mocks = vi.hoisted(() => ({
  rows: 0,
  books: 0,
  orders: [] as Array<QueueOrder>,
}))

vi.mock("@workspace/client", async (importOriginal) => ({
  ...(await importOriginal<typeof Client>()),
  fetchOrderQueue: (
    _day: WibDate,
    { code, price, at }: { code: StockCode; price: number; at?: DateTime.Utc }
  ) =>
    Effect.sync(() =>
      Option.some<OrderQueueAnswer>({
        // A recorded day's snapshot, fetched at T0, when asked `at` a time.
        _tag: at === undefined ? "Fetched" : "Recorded",
        code,
        price,
        fetchedAt: DateTime.makeUnsafe(at === undefined ? Date.now() : T0),
        marketOpen: true,
        orders: mocks.orders,
      })
    ),
}))
vi.mock(
  "@/components/order-queue/order-queue-columns",
  async (importOriginal) => {
    const actual = await importOriginal<typeof Columns>()
    return {
      ...actual,
      // The first column's cell, drawn once a row.
      QUEUE_COLUMNS: actual.QUEUE_COLUMNS.map((column, index) =>
        index > 0
          ? column
          : {
              ...column,
              cell: (...args: Parameters<typeof column.cell>) => {
                mocks.rows++
                return column.cell(...args)
              },
            }
      ),
    }
  }
)
// Drawn whenever the order book panel is.
vi.mock("@/components/market-live/book-meters", async (importOriginal) => ({
  ...(await importOriginal<typeof BookMetersModule>()),
  BookMeters: () => {
    mocks.books++
    return null
  },
}))

const DAY = WibDate.make("2026-11-17")
const FOLK = StockCode.make("FOLK")
// 09:17:00 WIB.
const T0 = Date.parse("2026-11-17T02:17:00Z")

const order = (queue: number, open: number): QueueOrder => ({
  orderNumber: OrderQueueCursor.make(`2026111700000${queue}`),
  orderId: `${100 + queue}`,
  queue,
  time: DateTime.makeUnsafe(T0 - 60_000),
  side: "buy",
  price: 100,
  status: "open",
  open,
  lot: open,
  board: "RG",
})

const bookOf = (
  bids: ReadonlyArray<number>,
  offers: ReadonlyArray<number>
): OrderBook => {
  const levels = (prices: ReadonlyArray<number>) =>
    prices.map((price) => ({ price, lots: 10, orders: 1 }))
  return {
    _tag: "OrderBook",
    code: FOLK,
    bids: levels(bids),
    offers: levels(offers),
    bidLots: 10,
    offerLots: 10,
    at: DateTime.makeUnsafe(T0),
    provenance: "Stockbit",
  }
}

const appeared: BookEvent = {
  kind: "appeared",
  code: FOLK,
  at: DateTime.makeUnsafe(T0),
  side: "bid",
  price: 100,
  lots: 50_000,
  orders: 1,
  ticks: 6,
}

let root: Root | undefined
beforeEach(() => {
  vi.useFakeTimers({ now: T0 })
  mocks.orders = [order(1, 40), order(2, 10)]
})
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.innerHTML = ""
  vi.useRealTimers()
})

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

// One second at a time: React draws once for all that one `act` holds.
const seconds = async (count: number) => {
  for (let each = 0; each < count; each++) await pass(1_000)
}

const button = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (each) =>
      each.getAttribute("aria-label") === name || each.textContent === name
  )!

const press = async (name: string) => {
  await act(async () => button(name).click())
  await pass(50)
}

// The live book, or a recorded day's at `cursor`, its bid at 100 clicked and
// that level's Order queue shown.
const opened = async (cursor?: ReplayCursor) => {
  const book = Effect.runSync(makeOrderBookStore(FOLK))
  const bookEvents = Effect.runSync(makeBookEventStore(FOLK))
  book.replace(bookOf([100, 99], [101, 102]))
  bookEvents.load({ code: FOLK, recorded: true, events: [appeared] })
  const view = {
    stores: {
      book,
      bookEvents,
      dayStates: clientRuntime.runSync(makeDayStateStore()),
      bookFigures: clientRuntime.runSync(makeBookFiguresStore()),
      heatmap: Effect.runSync(makeHeatmapStore(FOLK, DAY)),
    },
    cursor,
    gaps: [],
    today: DAY,
    codes: { _tag: "Loading" },
    selected: FOLK,
  } as unknown as SelectedCodeDay
  root = createRoot(document.body.appendChild(document.createElement("div")))
  act(() => root!.render(<SelectedCodeBook view={view} />))
  await press("Order queue at bid 100")
  return { book, bookEvents }
}

// The open lots of the queue's rows.
const openLots = () =>
  [...document.querySelectorAll("tbody [data-bar]")].map(
    (bar) => bar.parentElement!.textContent
  )

// The queue's header level, by its text and tone.
const level = () => {
  const badge = document.querySelector<HTMLElement>("[data-level]")!
  return [
    badge.textContent,
    ["text-up", "text-down"].find((tone) => badge.classList.contains(tone)),
  ]
}

const marks = () =>
  [...document.querySelectorAll("td abbr")].map((mark) => mark.textContent)

test("ten quiet seconds draw no Order queue row and no order book", async () => {
  await opened()
  expect(openLots()).toEqual(["40", "10"])
  mocks.rows = 0
  mocks.books = 0
  await seconds(10)
  expect(mocks.rows, "Order queue rows drawn").toBe(0)
  expect(mocks.books, "order books drawn").toBe(0)
})

test("new books draw no Order queue row, and a refreshed queue shows its new orders", async () => {
  const { book } = await opened()
  mocks.rows = 0
  act(() => book.replace(bookOf([99, 98], [100, 101])))
  await pass(1_000)
  expect(mocks.rows).toBe(0)
  mocks.orders = [order(2, 7)]
  await press("Refresh")
  expect(openLots()).toEqual(["7"])
})

test("an edited price's side follows the live book", async () => {
  const { book } = await opened()
  const input = [...document.querySelectorAll("input")].find(
    (each) => each.labels?.[0]?.textContent === "Price"
  )!
  await act(async () => {
    input.value = "101"
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
    )
  })
  await pass(50)
  expect(level()).toEqual(["Offer 101", "text-down"])
  mocks.rows = 0
  act(() => book.replace(bookOf([101, 100], [102, 103])))
  await pass(1_000)
  expect(level()).toEqual(["Bid 101", "text-up"])
  act(() => book.replace(bookOf([90], [91])))
  await pass(1_000)
  expect(level()).toEqual(["101", undefined])
  expect(mocks.rows, "Order queue rows drawn").toBe(0)
})

test("a level's mark comes with its event and goes 2 minutes after it", async () => {
  const { bookEvents } = await opened()
  expect(marks()).toEqual(["W+"])
  await pass(60_000)
  act(() =>
    bookEvents.apply({
      _tag: "Delta",
      at: DateTime.makeUnsafe(Date.now()),
      tape: [],
      candles: [],
      bookEvents: [
        {
          ...appeared,
          at: DateTime.makeUnsafe(Date.now()),
          side: "offer",
          price: 101,
        },
      ],
    })
  )
  expect(marks()).toEqual(["W+", "W+"])
  await pass(58_000)
  expect(marks()).toEqual(["W+", "W+"])
  await pass(2_000)
  expect(marks()).toEqual(["W+"])
  await pass(61_000)
  expect(marks()).toEqual([])
})

test("a recorded queue's age and the ladder's marks follow the cursor", async () => {
  const cursor = Effect.runSync(
    makeReplayCursor({
      date: DAY,
      start: T0 - 600_000,
      close: T0 + 3_600_000,
      bands: [],
    })
  )
  const seek = (minutes: number) =>
    act(() => cursor.seek(T0 + minutes * 60_000))
  const age = () =>
    document.body.textContent.match(/fetched [\d:]+, (.*) before/)?.[1]
  cursor.seek(T0 + 60_000)
  await opened(cursor)
  expect([age(), marks()]).toEqual(["1 min", ["W+"]])
  seek(5)
  expect([age(), marks()]).toEqual(["5 min", []])
  seek(0.5)
  expect([age(), marks()]).toEqual(["under 1 min", ["W+"]])
})
