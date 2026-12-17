// @vitest-environment happy-dom
import { createAgent } from "@ui-sdk/react/agent"
import { clientRuntime } from "@workspace/client"
import {
  StockCode,
  type DayState,
  type OrderBook,
  type ViewerDown,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, expect, test } from "vitest"

import { makeBookFiguresStore } from "@/components/market-live/book-figures-store"
import { makeDayStateStore } from "@/components/market-live/day-state-store"
import { OrderBookPanel } from "@/components/market-live/order-book-panel"
import { makeOrderBookStore } from "@/components/market-live/order-book-store"

import { meterIn } from "../../support/meter"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const BBCA = StockCode.make("BBCA")

let root: Root | undefined

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.innerHTML = ""
})

// The ladder around a previous close of 9,000: bids from it down, offers
// from one tick above it up.
const book = (previousClose: number | undefined): OrderBook => ({
  _tag: "OrderBook",
  code: BBCA,
  bids: [
    { price: 9_000, lots: 10, orders: 1 },
    { price: 8_975, lots: 20, orders: 2 },
  ],
  offers: [
    { price: 9_025, lots: 30, orders: 3 },
    { price: 9_050, lots: 40, orders: 4 },
  ],
  bidLots: 30,
  offerLots: 70,
  at: DateTime.makeUnsafe(Date.parse("2026-11-17T02:17:00Z")),
  provenance: "Stockbit",
  ...(previousClose === undefined ? {} : { previousClose }),
})

// The page's Day state and book figures stores, fed a message as the viewer
// socket feeds them.
const makeStores = () => {
  const dayStates = clientRuntime.runSync(makeDayStateStore())
  const bookFigures = clientRuntime.runSync(makeBookFiguresStore())
  const apply = (message: ViewerDown) => {
    dayStates.apply(message)
    bookFigures.apply(message)
  }
  return { dayStates, bookFigures, apply }
}

const render = (shown: OrderBook, stores = makeStores()) => {
  const store = Effect.runSync(makeOrderBookStore(BBCA))
  store.replace(shown)
  const host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  act(() =>
    root!.render(
      <OrderBookPanel
        store={store}
        dayStates={stores.dayStates}
        bookFigures={stores.bookFigures}
      />
    )
  )
  return host
}

// Each price cell's text and colour token, in reading order.
const priceTones = (host: HTMLElement) =>
  [...host.querySelectorAll("tbody td.font-semibold")]
    .filter((cell) => cell.textContent !== "")
    .map((cell) => [
      cell.textContent,
      ["text-warning", "text-up", "text-down", "text-neutral"].find((tone) =>
        cell.classList.contains(tone)
      ),
    ])

// One bridge for the file: it keeps earlier tests' components as off-page.
const agent = createAgent()

test("a price at the previous close shows Amber, above it green and below it red", () => {
  expect(priceTones(render(book(9_000)))).toEqual([
    ["9,000", "text-warning"],
    ["9,025", "text-up"],
    ["8,975", "text-down"],
    ["9,050", "text-up"],
  ])
})

test("with no previous close known, every price is neutral", () => {
  expect(priceTones(render(book(undefined)))).toEqual([
    ["9,000", "text-neutral"],
    ["9,025", "text-neutral"],
    ["8,975", "text-neutral"],
    ["9,050", "text-neutral"],
  ])
})

test("the book names its feed: S for Stockbit's, A (fallback) for Ajaib's", () => {
  const feedLabel = (host: HTMLElement) =>
    host.querySelector("header i")?.parentElement?.textContent
  expect(feedLabel(render(book(9_000)))).toBe("S")
  act(() => root?.unmount())
  const fallback = render({ ...book(9_000), provenance: "Ajaib" })
  expect(feedLabel(fallback)).toBe("A (fallback)")
  expect(fallback.textContent).not.toMatch(/Stockbit|Ajaib/)
})

test("the bid share bar is a meter of the bids' share of the book's lots, 0 to 100, in whole percent", () => {
  // 460 of 1,160 lots.
  const host = render({ ...book(9_000), bidLots: 460, offerLots: 700 })
  expect(meterIn(host, "Bid share")).toEqual({
    slot: "meter",
    range: ["0", "100"],
    now: "40",
    text: "40%",
  })
})

test("an empty book's bid share sits at the middle", () => {
  const host = render({ ...book(9_000), bidLots: 0, offerLots: 0 })
  expect(meterIn(host, "Bid share")?.now).toBe("50")
})

test("an agent finds the Net flow and bid share meters by their names and reads their shares", () => {
  render(book(9_000))
  const components = agent.snapshot().filter((entry) => !entry.offPage)
  for (const entry of components)
    expect(
      entry.label,
      `${entry.component} ${entry.ref} has no name`
    ).toBeTruthy()
  expect(
    components
      .filter((entry) => entry.component === "meter")
      .map((entry) => [entry.label, entry.value])
  ).toEqual([
    ["Net flow", 0],
    ["RVOL", 0],
    ["Bid share", 30],
  ])
})

// The book's day figures, each label with its text and colour token.
const figures = (host: HTMLElement) =>
  [...host.querySelectorAll('dl[aria-label="Day figures"] dt')].map((term) => [
    term.textContent,
    term.nextElementSibling?.textContent,
    ["text-warning", "text-up", "text-down", "text-neutral"].find((tone) =>
      term.nextElementSibling?.classList.contains(tone)
    ),
  ])

test("the book's day figures sit above its levels, with Last, and follow the code's Day state", async () => {
  const stores = makeStores()
  const host = render(book(9_000), stores)
  expect(figures(host).map(([label, text]) => [label, text])).toEqual(
    ["Open", "High", "Low", "Prev", "VWAP", "Val", "Vol", "Freq", "Last"].map(
      (label) => [label, "—"]
    )
  )
  const list = host.querySelector('dl[aria-label="Day figures"]')!
  expect(
    list.compareDocumentPosition(host.querySelector("table")!) &
      Node.DOCUMENT_POSITION_FOLLOWING,
    "the figures come before the levels"
  ).toBeTruthy()

  act(() =>
    stores.dayStates.replace([
      {
        code: BBCA,
        last: 8_975,
        previousClose: 9_000,
        change: { amount: -25, percent: -0.28 },
        open: 9_000,
        high: 9_050,
        low: 8_950,
        volume: 52_000,
        value: 468_000_000,
        frequency: 812,
        asOf: DateTime.makeUnsafe(0),
        provenance: "Stockbit",
      },
    ])
  )
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))
  expect(figures(host)).toEqual([
    ["Open", "9,000", "text-warning"],
    ["High", "9,050", "text-up"],
    ["Low", "8,950", "text-down"],
    ["Prev", "9,000", undefined],
    ["VWAP", "—", undefined],
    ["Val", "468 M", undefined],
    ["Vol", "52 K", undefined],
    ["Freq", "812", undefined],
    ["Last", "8,975", "text-down"],
  ])
})

const BBCA_DAY: DayState = {
  code: BBCA,
  last: 8_975,
  previousClose: 9_000,
  change: { amount: -25, percent: -0.28 },
  open: 9_000,
  high: 9_050,
  low: 8_950,
  volume: 52_000,
  value: 468_000_000,
  frequency: 812,
  asOf: DateTime.makeUnsafe(0),
  provenance: "Stockbit",
}

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))

// The book's Net flow figure and meter.
const netFlow = (host: HTMLElement) => ({
  text: host.querySelector('[aria-label="Net flow value"]')?.textContent,
  meter: meterIn(host, "Net flow"),
})

test("the book's VWAP and Net flow follow its code's book figures from the viewer socket", async () => {
  const stores = makeStores()
  const host = render(book(9_000), stores)
  expect(netFlow(host)).toEqual({
    text: "—",
    meter: { slot: "meter", range: ["0", "100"], now: "0", text: "none" },
  })
  act(() =>
    stores.apply({
      _tag: "Snapshot",
      at: DateTime.makeUnsafe(0),
      selected: BBCA,
      tape: [],
      candles: [],
      footprints: [],
      dayStates: [BBCA_DAY],
      conditions: {
        phase: "session-1",
        relayOnline: true,
        feeds: { Stockbit: "live", Ajaib: "live" },
        gaps: [],
      },
      // 52,000 lots for Rp467.48 M: Rp180 M bought, Rp300 M sold.
      bookFigures: [
        {
          code: BBCA,
          value: 467_480_000,
          volume: 520,
          buyValue: 180_000_000,
          sellValue: 300_000_000,
        },
      ],
    })
  )
  await settle()
  expect(figures(host)[4]).toEqual(["VWAP", "8,990", "text-down"])
  expect(netFlow(host)).toEqual({
    text: "−120 M",
    meter: { slot: "meter", range: ["0", "100"], now: "38", text: "38% buy" },
  })
  act(() =>
    stores.apply({
      _tag: "Delta",
      at: DateTime.makeUnsafe(250),
      tape: [],
      candles: [],
      bookFigures: [
        {
          code: BBCA,
          value: 468_480_000,
          volume: 520,
          buyValue: 1_180_000_000,
          sellValue: 300_000_000,
        },
      ],
    })
  )
  await settle()
  expect(figures(host)[4]).toEqual(["VWAP", "9,009", "text-up"])
  expect(netFlow(host).text).toBe("+880 M")
  // A merge moved BBCA's last regular-board trade to another board.
  act(() =>
    stores.apply({
      _tag: "Delta",
      at: DateTime.makeUnsafe(500),
      tape: [],
      candles: [],
      droppedBookFigures: [BBCA],
    })
  )
  await settle()
  expect(figures(host)[4]).toEqual(["VWAP", "—", undefined])
  expect(netFlow(host)).toEqual({
    text: "—",
    meter: { slot: "meter", range: ["0", "100"], now: "0", text: "none" },
  })
})

// The book's RVOL figure, its colour, and its meter.
const rvol = (host: HTMLElement) => {
  const figure = host.querySelector('[aria-label="RVOL value"]')
  return {
    text: figure?.textContent,
    amber: figure?.classList.contains("text-warning"),
    meter: meterIn(host, "RVOL"),
    warn: host
      .querySelector('[role="meter"][aria-label="RVOL"]')
      ?.hasAttribute("data-warn"),
  }
}

test("the book's RVOL is today's volume over its baseline's, amber from 2x, its meter full at 3x while the text keeps the ratio", async () => {
  const stores = makeStores()
  const host = render(book(9_000), stores)
  expect(rvol(host)).toEqual({
    text: "—",
    amber: false,
    meter: { slot: "meter", range: ["0", "3"], now: "0", text: "none" },
    warn: false,
  })
  const figuresWith = (baselineVolume?: number) => ({
    _tag: "Delta" as const,
    at: DateTime.makeUnsafe(250),
    tape: [],
    candles: [],
    bookFigures: [
      {
        code: BBCA,
        value: 467_480_000,
        volume: 520,
        buyValue: 0,
        sellValue: 0,
        ...(baselineVolume === undefined ? {} : { baselineVolume }),
      },
    ],
  })
  const steps: ReadonlyArray<
    readonly [number | undefined, ReturnType<typeof rvol>]
  > = [
    // No baseline: fewer than 5 earlier days.
    [
      undefined,
      {
        text: "—",
        amber: false,
        meter: { slot: "meter", range: ["0", "3"], now: "0", text: "none" },
        warn: false,
      },
    ],
    [
      400,
      {
        text: "1.3x",
        amber: false,
        meter: { slot: "meter", range: ["0", "3"], now: "1.3", text: "1.3x" },
        warn: false,
      },
    ],
    [
      260,
      {
        text: "2.0x",
        amber: true,
        meter: { slot: "meter", range: ["0", "3"], now: "2", text: "2.0x" },
        warn: true,
      },
    ],
    [
      100,
      {
        text: "5.2x",
        amber: true,
        meter: { slot: "meter", range: ["0", "3"], now: "3", text: "5.2x" },
        warn: true,
      },
    ],
  ]
  for (const [baselineVolume, shown] of steps) {
    act(() => stores.apply(figuresWith(baselineVolume)))
    await settle()
    expect(rvol(host), `baseline ${baselineVolume}`).toEqual(shown)
  }
})

test("trades before the code's first Day state show VWAP, neutral without a previous close, beside dashes for the Day state's figures", async () => {
  const stores = makeStores()
  const host = render(book(9_000), stores)
  act(() =>
    stores.bookFigures.replace([
      {
        code: BBCA,
        value: 467_480_000,
        volume: 520,
        buyValue: 180_000_000,
        sellValue: 300_000_000,
      },
    ])
  )
  await settle()
  expect(figures(host)).toEqual([
    ...["Open", "High", "Low", "Prev"].map((label) => [label, "—", undefined]),
    ["VWAP", "8,990", "text-neutral"],
    ...["Val", "Vol", "Freq", "Last"].map((label) => [label, "—", undefined]),
  ])
  expect(netFlow(host).text).toBe("−120 M")
})

test("an index's Order book shows VWAP and Net flow as dashes", async () => {
  const IHSG = StockCode.make("IHSG")
  const stores = makeStores()
  const store = Effect.runSync(makeOrderBookStore(IHSG))
  store.replace({ _tag: "IndexHasNoBook", code: IHSG })
  const host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
  act(() =>
    root!.render(
      <OrderBookPanel
        store={store}
        dayStates={stores.dayStates}
        bookFigures={stores.bookFigures}
      />
    )
  )
  const { previousClose: _close, change: _change, ...day } = BBCA_DAY
  act(() =>
    stores.dayStates.replace([
      { ...day, code: IHSG, last: 7_243.18, open: 7_200.5 },
    ])
  )
  await settle()
  expect(figures(host)[0]?.[1]).toBe("7,200.50")
  expect(figures(host)[4]).toEqual(["VWAP", "—", undefined])
  expect(netFlow(host).text).toBe("—")
  expect(netFlow(host).meter?.text).toBe("none")
})

// The ladder with its levels opening an Order queue, `picked` highlighted.
const renderOpening = (picked?: { side?: "bid" | "offer"; price: number }) => {
  const opened: Array<{ side: "bid" | "offer"; price: number }> = []
  const stores = makeStores()
  const store = Effect.runSync(makeOrderBookStore(BBCA))
  store.replace(book(9_000))
  const host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
  act(() =>
    root!.render(
      <OrderBookPanel
        store={store}
        dayStates={stores.dayStates}
        bookFigures={stores.bookFigures}
        onLevel={(level) => opened.push(level)}
        picked={picked}
      />
    )
  )
  return { host, opened }
}

const ladderButton = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>("tbody button")].find(
    (each) => each.getAttribute("aria-label") === name
  )

test("a level's price and lot are buttons named for the Order queue they open", () => {
  const { host, opened } = renderOpening()
  expect(
    [...host.querySelectorAll("tbody button")].map((each) =>
      each.getAttribute("aria-label")
    )
  ).toEqual([
    "Order queue, lots at bid 9,000",
    "Order queue at bid 9,000",
    "Order queue at offer 9,025",
    "Order queue, lots at offer 9,025",
    "Order queue, lots at bid 8,975",
    "Order queue at bid 8,975",
    "Order queue at offer 9,050",
    "Order queue, lots at offer 9,050",
  ])
  act(() => ladderButton(host, "Order queue at bid 8,975")!.click())
  act(() => ladderButton(host, "Order queue, lots at offer 9,050")!.click())
  expect(opened).toEqual([
    { side: "bid", price: 8_975 },
    { side: "offer", price: 9_050 },
  ])
  // The price keeps its tone, the lot its figure.
  expect(priceTones(host)[0]).toEqual(["9,000", "text-warning"])
  expect(
    ladderButton(host, "Order queue, lots at bid 9,000")?.textContent
  ).toBe("10")
})

test("the level whose Order queue is open is highlighted", () => {
  const { host } = renderOpening({ side: "offer", price: 9_050 })
  const pressed = [...host.querySelectorAll('tbody [aria-pressed="true"]')]
  expect(pressed.map((each) => each.getAttribute("aria-label"))).toEqual([
    "Order queue at offer 9,050",
    "Order queue, lots at offer 9,050",
  ])
  expect(
    ladderButton(host, "Order queue at bid 8,975")?.getAttribute("aria-pressed")
  ).toBe("false")
})

test("an Order queue at a price edited to another level highlights it on its side", () => {
  const { host } = renderOpening({ price: 9_025 })
  const pressed = [...host.querySelectorAll('tbody [aria-pressed="true"]')]
  expect(pressed.map((each) => each.getAttribute("aria-label"))).toEqual([
    "Order queue at offer 9,025",
    "Order queue, lots at offer 9,025",
  ])
})

test("without a way to open one, the ladder has no buttons", () => {
  const host = render(book(9_000))
  expect(host.querySelectorAll("tbody button")).toHaveLength(0)
})
