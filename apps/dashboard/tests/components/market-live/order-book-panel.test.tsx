// @vitest-environment happy-dom
import { createAgent } from "@ui-sdk/react/agent"
import { clientRuntime } from "@workspace/client"
import { StockCode, type OrderBook } from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, expect, test } from "vitest"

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

const render = (
  shown: OrderBook,
  dayStates = clientRuntime.runSync(makeDayStateStore())
) => {
  const store = Effect.runSync(makeOrderBookStore(BBCA))
  store.replace(shown)
  const host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  act(() =>
    root!.render(<OrderBookPanel store={store} dayStates={dayStates} />)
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

test("an agent finds the bid share meter by its name and reads its share", () => {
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
  ).toEqual([["Bid share", 30]])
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
  const dayStates = clientRuntime.runSync(makeDayStateStore())
  const host = render(book(9_000), dayStates)
  expect(figures(host).map(([label, text]) => [label, text])).toEqual(
    ["Open", "High", "Low", "Prev", "Val", "Vol", "Freq", "Last"].map(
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
    dayStates.replace([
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
    ["Val", "468 M", undefined],
    ["Vol", "52 K", undefined],
    ["Freq", "812", undefined],
    ["Last", "8,975", "text-down"],
  ])
})
