// @vitest-environment happy-dom
import { createAgent } from "@ui-sdk/react/agent"
import { clientRuntime } from "@workspace/client"
import {
  StockCode,
  type DayState,
  type ViewerDown,
  type WatchedBook,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, expect, test } from "vitest"

import { makeBookReadingsStore } from "@/components/market-live/book-readings-store"
import { makeDayStateStore } from "@/components/market-live/day-state-store"
import { makeWatchedBooksStore } from "@/components/market-live/watched-books-store"
import { WatchlistBooks } from "@/components/market-ocean/watchlist-books"

import { meterIn } from "../../support/meter"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const BBCA = StockCode.make("BBCA")
const TLKM = StockCode.make("TLKM")

let root: Root | undefined

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.innerHTML = ""
})

const delta = (watchedBooks: ReadonlyArray<WatchedBook>): ViewerDown => ({
  _tag: "Delta",
  at: DateTime.makeUnsafe(0),
  tape: [],
  candles: [],
  watchedBooks,
})

// BBCA's best 5 a side around a previous close of 9,000: bids from it down,
// offers from one tick above it up; level n has n orders and 10·n lots.
const BOOK: WatchedBook = {
  code: BBCA,
  bids: [9_000, 8_975, 8_950, 8_925, 8_900].map((price, index) => ({
    price,
    lots: (index + 1) * 10,
    orders: index + 1,
  })),
  offers: [9_025, 9_050, 9_075, 9_100, 9_125].map((price, index) => ({
    price,
    lots: (index + 1) * 10,
    orders: index + 1,
  })),
  previousClose: 9_000,
}

const render = (
  codes: ReadonlyArray<StockCode>,
  handlers: {
    onSelect?: (code: StockCode) => void
    onRemove?: (code: StockCode) => void
    onTogglePin?: (code: StockCode) => void
  } = {},
  pinned: ReadonlyArray<StockCode> = []
) => {
  const stores = {
    dayStates: clientRuntime.runSync(makeDayStateStore()),
    readings: Effect.runSync(makeBookReadingsStore),
    books: Effect.runSync(makeWatchedBooksStore),
  }
  const host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
  act(() =>
    root!.render(
      <WatchlistBooks
        codes={codes}
        pinned={pinned}
        list={{
          _tag: "Ready",
          codes: [
            { code: BBCA, name: "Bank Central Asia Tbk.", kind: "share" },
          ],
        }}
        {...stores}
        onAdd={() => {}}
        onRemove={handlers.onRemove ?? (() => {})}
        onTogglePin={handlers.onTogglePin ?? (() => {})}
        onSelect={handlers.onSelect ?? (() => {})}
      />
    )
  )
  return { host, stores }
}

const shown = (host: HTMLElement, code: string) =>
  host.querySelector<HTMLElement>(`[data-code="${code}"]`)!

// A watched book's ladder rows, each row's cells' text.
const rows = (host: HTMLElement, code: string) =>
  [...shown(host, code).querySelectorAll("tbody tr")].map((row) =>
    [...row.querySelectorAll("td")].map((cell) => cell.textContent)
  )

test("a watched book shows its best 5 levels a side with Freq and lots per order, and follows its book", () => {
  const { host, stores } = render([BBCA])
  act(() => stores.books.apply(delta([BOOK])))
  expect(shown(host, "BBCA").textContent).toContain("Bank Central Asia Tbk.")
  expect(rows(host, "BBCA")).toEqual([
    ["10", "1", "10", "9,000", "9,025", "10", "1", "10"],
    ["10", "2", "20", "8,975", "9,050", "20", "2", "10"],
    ["10", "3", "30", "8,950", "9,075", "30", "3", "10"],
    ["10", "4", "40", "8,925", "9,100", "40", "4", "10"],
    ["10", "5", "50", "8,900", "9,125", "50", "5", "10"],
  ])
  act(() =>
    stores.books.apply(
      delta([
        { ...BOOK, bids: [{ price: 9_000, lots: 77, orders: 9 }], offers: [] },
      ])
    )
  )
  // 77 lots over 9 orders.
  expect(rows(host, "BBCA")[0]).toEqual([
    "9",
    "9",
    "77",
    "9,000",
    "—",
    "—",
    "—",
    "—",
  ])
})

test("a watched book's imbalance bar is a meter from −100 to 100 at its code's reading, none until it has one", () => {
  const { host, stores } = render([BBCA])
  expect(meterIn(shown(host, "BBCA"), "Imbalance")).toEqual({
    slot: "meter",
    range: ["-100", "100"],
    now: "0",
    text: "none",
  })
  act(() =>
    stores.readings.apply({
      ...delta([]),
      bookReadings: [
        {
          code: BBCA,
          at: DateTime.makeUnsafe(0),
          imbalance: 0.666,
          bid: { lots: 500, lotsPerOrder: 10 },
          offer: { lots: 100, lotsPerOrder: 10 },
        },
      ],
    })
  )
  expect(meterIn(shown(host, "BBCA"), "Imbalance")).toMatchObject({
    now: "67",
    text: "+67%",
  })
})

const order = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLElement>("[data-code]")].map(
    (book) => book.dataset["code"]
  )

test("the watched books are in code order, A to Z, whatever order they were added in", () => {
  const { host } = render([TLKM, StockCode.make("ASII"), BBCA])
  expect(order(host)).toEqual(["ASII", "BBCA", "TLKM"])
})

test("pinned codes come first, then the rest, each A to Z, whatever order they were pinned in", () => {
  const ADRO = StockCode.make("ADRO")
  const GOTO = StockCode.make("GOTO")
  const { host } = render(
    [BBCA, TLKM, ADRO, GOTO, StockCode.make("BBRI")],
    {},
    [TLKM, StockCode.make("BBRI")]
  )
  expect(order(host)).toEqual(["BBRI", "TLKM", "ADRO", "BBCA", "GOTO"])
})

test("a watched book's pin is pressed and Teal when pinned, and toggles its code without selecting it", () => {
  const selected: Array<StockCode> = []
  const toggled: Array<StockCode> = []
  const { host } = render(
    [BBCA, TLKM],
    {
      onSelect: (code) => selected.push(code),
      onTogglePin: (code) => toggled.push(code),
    },
    [TLKM]
  )
  const pin = (code: string) =>
    shown(host, code).querySelector<HTMLButtonElement>(
      `button[aria-label="Pin ${code}"]`
    )!
  expect(pin("TLKM").getAttribute("aria-pressed")).toBe("true")
  expect(pin("BBCA").getAttribute("aria-pressed")).toBe("false")
  expect(shown(host, "TLKM").classList).toContain("border-primary/55")
  expect(shown(host, "BBCA").classList).not.toContain("border-primary/55")
  act(() => pin("BBCA").click())
  act(() => pin("TLKM").click())
  expect(toggled).toEqual([BBCA, TLKM])
  expect(selected).toEqual([])
})

test("a code with no book yet shows its watched book with '—' levels, not zeros", () => {
  const { host } = render([TLKM])
  expect(rows(host, "TLKM")).toEqual(
    Array.from({ length: 5 }, () => Array.from({ length: 8 }, () => "—"))
  )
})

test("a watched book's prices are coloured against the previous close, Amber at it", () => {
  const { host, stores } = render([BBCA])
  act(() => stores.books.apply(delta([BOOK])))
  const tones = [...shown(host, "BBCA").querySelectorAll("tbody tr")]
    .at(0)!
    .querySelectorAll("td.font-semibold")
  expect(
    [...tones].map((cell) =>
      ["text-warning", "text-up", "text-down", "text-neutral"].find((tone) =>
        cell.classList.contains(tone)
      )
    )
  ).toEqual(["text-warning", "text-up"])
  const below = shown(host, "BBCA").querySelectorAll("tbody tr")[1]!
  expect(below.querySelector("td.font-semibold")!.classList).toContain(
    "text-down"
  )
})

test("a watched book's code selects it, and its × removes it without selecting", () => {
  const selected: Array<StockCode> = []
  const removed: Array<StockCode> = []
  const { host } = render([BBCA, TLKM], {
    onSelect: (code) => selected.push(code),
    onRemove: (code) => removed.push(code),
  })
  act(() =>
    shown(host, "TLKM")
      .querySelector<HTMLButtonElement>("header button")!
      .click()
  )
  expect(selected).toEqual([TLKM])
  act(() =>
    shown(host, "BBCA")
      .querySelector<HTMLButtonElement>('button[aria-label="Remove BBCA"]')!
      .click()
  )
  expect(removed).toEqual([BBCA])
  expect(selected).toEqual([TLKM])
})

// A watched book's day figures, each label with its text.
const figures = (host: HTMLElement, code: string) => {
  const list = shown(host, code).querySelector('dl[aria-label="Day figures"]')
  return [...(list?.querySelectorAll("dt") ?? [])].map((term) => [
    term.textContent,
    term.nextElementSibling?.textContent,
  ])
}

test("a code with no Day state yet shows its day figures as dashes, Last staying in the header", () => {
  const { host } = render([TLKM])
  expect(figures(host, "TLKM")).toEqual([
    ["Open", "—"],
    ["High", "—"],
    ["Low", "—"],
    ["Prev", "—"],
    ["Val", "—"],
    ["Vol", "—"],
    ["Freq", "—"],
  ])
})

// BBCA's day so far around a previous close of 9,000.
const BBCA_DAY: DayState = {
  code: BBCA,
  last: 9_050,
  previousClose: 9_000,
  change: { amount: 50, percent: 0.56 },
  open: 9_000,
  high: 9_125,
  low: 8_950,
  volume: 1_234_567,
  value: 11_172_830_000,
  frequency: 4_321,
  asOf: DateTime.makeUnsafe(0),
  provenance: "Stockbit",
}

// The day state store applies a frame's changes at most once a frame.
const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))

test("a watched book's day figures follow its Day state", async () => {
  const { host, stores } = render([BBCA])
  act(() => stores.dayStates.replace([BBCA_DAY]))
  await settle()
  expect(figures(host, "BBCA")).toEqual([
    ["Open", "9,000"],
    ["High", "9,125"],
    ["Low", "8,950"],
    ["Prev", "9,000"],
    ["Val", "11.17 B"],
    ["Vol", "1.23 M"],
    ["Freq", "4.32 K"],
  ])
  act(() =>
    stores.dayStates.replace([
      { ...BBCA_DAY, last: 9_200, high: 9_200, volume: 1_300_000 },
    ])
  )
  await settle()
  expect(figures(host, "BBCA")[1]).toEqual(["High", "9,200"])
  expect(figures(host, "BBCA")[5]).toEqual(["Vol", "1.3 M"])
})

test("an agent finds every control on a watched book by name, the day figures adding none it can't name", async () => {
  const agent = createAgent()
  const { host, stores } = render([BBCA])
  act(() => stores.dayStates.replace([BBCA_DAY]))
  await settle()
  expect(figures(host, "BBCA")).toHaveLength(7)
  const components = agent
    .snapshot()
    .filter((entry) => !entry.offPage && entry.component !== "more")
  for (const entry of components)
    expect(
      entry.label,
      `${entry.component} ${entry.ref} has no name`
    ).toBeTruthy()
  const labels = components.map((entry) => entry.label)
  for (const label of ["Pin BBCA", "Remove BBCA"])
    expect(labels, `${label} is missing from the snapshot`).toContain(label)
})
