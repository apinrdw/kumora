// @vitest-environment happy-dom
import { createAgent } from "@ui-sdk/react/agent"
import { clientRuntime } from "@workspace/client"
import {
  StockCode,
  type BookFigures,
  type DayState,
  type IndicativePrice,
  type MarketConditions,
  type MarketPhase,
  type ViewerDown,
  type WatchedBook,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, expect, test } from "vitest"

import { makeBookReadingsStore } from "@/components/market-live/book-readings-store"
import { makeBookFiguresStore } from "@/components/market-live/book-figures-store"
import { makeDayStateStore } from "@/components/market-live/day-state-store"
import {
  applyConditions,
  resetConditions,
} from "@/components/market-live/market-conditions"
import type { StockCodeList } from "@/components/market-live/use-stock-code-list"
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
  Effect.runSync(resetConditions)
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
    onAdd?: (code: StockCode) => void
  } = {},
  pinned: ReadonlyArray<StockCode> = [],
  recorded = false,
  list: StockCodeList = {
    _tag: "Ready",
    codes: [{ code: BBCA, name: "Bank Central Asia Tbk.", kind: "share" }],
  }
) => {
  const stores = {
    dayStates: clientRuntime.runSync(makeDayStateStore()),
    bookFigures: clientRuntime.runSync(makeBookFiguresStore()),
    readings: Effect.runSync(makeBookReadingsStore),
    books: Effect.runSync(makeWatchedBooksStore),
  }
  const host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
  const show = (shownCodes: ReadonlyArray<StockCode>) =>
    act(() =>
      root!.render(
        <WatchlistBooks
          codes={shownCodes}
          pinned={pinned}
          list={list}
          {...stores}
          recorded={recorded}
          onAdd={handlers.onAdd ?? (() => {})}
          onRemove={handlers.onRemove ?? (() => {})}
          onTogglePin={handlers.onTogglePin ?? (() => {})}
          onSelect={handlers.onSelect ?? (() => {})}
        />
      )
    )
  show(codes)
  // Renders the same pane again with the watchlist now `codes`.
  return { host, stores, rerender: show }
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

// A watched book's bars in reading order, each named with the text of the
// label and value over it.
const bars = (host: HTMLElement, code: string) =>
  [...shown(host, code).querySelectorAll<HTMLElement>('[role="meter"]')].map(
    (meter) => [
      meter.getAttribute("aria-label"),
      meter.parentElement?.parentElement?.textContent,
    ]
  )

test("a watched book's three bars each sit under their own label and value: Net flow, RVOL, then Imbalance", () => {
  const { host, stores } = render([BBCA])
  expect(bars(host, "BBCA")).toEqual([
    ["Net flow", "Net flow—"],
    ["RVOL", "RVOL—"],
    ["Imbalance", "Imbalance—"],
  ])
  act(() =>
    stores.readings.apply({
      ...delta([]),
      bookReadings: [
        {
          code: BBCA,
          at: DateTime.makeUnsafe(0),
          imbalance: -0.42,
          bid: { lots: 100, lotsPerOrder: 10 },
          offer: { lots: 245, lotsPerOrder: 10 },
        },
      ],
    })
  )
  const imbalance = shown(host, "BBCA").querySelector<HTMLElement>(
    '[aria-label="Imbalance value"]'
  )
  expect(imbalance?.textContent).toBe("−42%")
  expect(imbalance?.className).toContain("text-down")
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
    ["VWAP", "—"],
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
    ["VWAP", "—"],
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
  expect(figures(host, "BBCA")[6]).toEqual(["Vol", "1.3 M"])
})

// BBCA's book figures: 1,000,000 lots for Rp904.01 B, Rp400 B of it bought
// and Rp245 B sold by an aggressor.
const BBCA_FIGURES: BookFigures = {
  code: BBCA,
  value: 904_012_345_678,
  volume: 1_000_000,
  buyValue: 400_000_000_000,
  sellValue: 245_000_000_000,
}

const withFigures = (bookFigures: ReadonlyArray<BookFigures>): ViewerDown => ({
  ...delta([]),
  bookFigures,
})

// A watched book's Net flow figure, its text and colour.
const netFlow = (host: HTMLElement, code: string) => {
  const figure = shown(host, code).querySelector<HTMLElement>(
    '[aria-label="Net flow value"]'
  )
  return figure && { text: figure.textContent, tone: figure.className }
}

test("a code with no trade yet shows VWAP and Net flow as dashes, its meter reading none", () => {
  const { host } = render([TLKM])
  expect(figures(host, "TLKM")[4]).toEqual(["VWAP", "—"])
  expect(netFlow(host, "TLKM")?.text).toBe("—")
  expect(meterIn(shown(host, "TLKM"), "Net flow")).toEqual({
    slot: "meter",
    range: ["0", "100"],
    now: "0",
    text: "none",
  })
})

test("a watched book's VWAP, tinted against the previous close, and Net flow follow its book figures", async () => {
  const { host, stores } = render([BBCA])
  act(() => {
    stores.dayStates.replace([BBCA_DAY])
    stores.bookFigures.apply(withFigures([BBCA_FIGURES]))
  })
  await settle()
  expect(figures(host, "BBCA")[4]).toEqual(["VWAP", "9,040"])
  const vwap = shown(host, "BBCA").querySelectorAll("dd")[4]!
  expect(vwap.className).toContain("text-up")
  expect(netFlow(host, "BBCA")).toEqual({
    text: "+155 B",
    tone: expect.stringContaining("text-up"),
  })
  // Rp400 B of Rp645 B.
  expect(meterIn(shown(host, "BBCA"), "Net flow")).toMatchObject({
    now: "62",
    text: "62% buy",
  })
  act(() =>
    stores.bookFigures.apply(
      withFigures([
        { ...BBCA_FIGURES, value: 0.9e12, sellValue: 1_160_000_000_000 },
      ])
    )
  )
  await settle()
  expect(figures(host, "BBCA")[4]).toEqual(["VWAP", "9,000"])
  expect(netFlow(host, "BBCA")).toEqual({
    text: "−760 B",
    tone: expect.stringContaining("text-down"),
  })
  expect(meterIn(shown(host, "BBCA"), "Net flow")?.now).toBe("26")
})

// A watched book's RVOL figure, whether it is amber, and its meter.
const rvol = (host: HTMLElement, code: string) => {
  const figure = shown(host, code).querySelector('[aria-label="RVOL value"]')
  return {
    text: figure?.textContent,
    amber: figure?.classList.contains("text-warning"),
    meter: meterIn(shown(host, code), "RVOL"),
  }
}

test("a watched book's RVOL follows its book figures: a dash without a baseline, amber from 2x, the meter full at 3x", async () => {
  const { host, stores } = render([BBCA])
  expect(rvol(host, "BBCA")).toEqual({
    text: "—",
    amber: false,
    meter: { slot: "meter", range: ["0", "3"], now: "0", text: "none" },
  })
  act(() =>
    stores.bookFigures.apply(
      withFigures([{ ...BBCA_FIGURES, baselineVolume: 1_250_000 }])
    )
  )
  await settle()
  expect(rvol(host, "BBCA")).toEqual({
    text: "0.8x",
    amber: false,
    meter: { slot: "meter", range: ["0", "3"], now: "0.8", text: "0.8x" },
  })
  act(() =>
    stores.bookFigures.apply(
      withFigures([{ ...BBCA_FIGURES, baselineVolume: 250_000 }])
    )
  )
  await settle()
  expect(rvol(host, "BBCA")).toEqual({
    text: "4.0x",
    amber: true,
    meter: { slot: "meter", range: ["0", "3"], now: "3", text: "4.0x" },
  })
})

test("on a recorded day a watched book stays live only: the replayed day shows in its header alone, its day figures and meters dashes", async () => {
  const { host, stores } = render([BBCA], {}, [], true)
  // The replay's rows at the cursor, BBCA's book figures with them as when
  // it is also the selected code.
  act(() => {
    stores.dayStates.replace([BBCA_DAY])
    stores.bookFigures.replace([{ ...BBCA_FIGURES, baselineVolume: 250_000 }])
  })
  await settle()
  expect(
    shown(host, "BBCA").querySelector('[aria-label="Last price"]')?.textContent
  ).toBe("9,050")
  expect(figures(host, "BBCA")).toEqual(
    ["Open", "High", "Low", "Prev", "VWAP", "Val", "Vol", "Freq"].map(
      (label) => [label, "—"]
    )
  )
  expect(netFlow(host, "BBCA")?.text).toBe("—")
  expect(meterIn(shown(host, "BBCA"), "Net flow")?.text).toBe("none")
  expect(rvol(host, "BBCA")).toMatchObject({ text: "—", amber: false })
  expect(rvol(host, "BBCA").meter?.text).toBe("none")
})

// Tells the page the market's conditions, as a viewer message brings them.
const tell = (told: {
  conditions?: MarketConditions
  indicative?: ReadonlyArray<IndicativePrice>
}) => act(() => Effect.runSync(applyConditions({ ...delta([]), ...told })))

const conditionsOf = (
  phase: MarketPhase,
  feeds: MarketConditions["feeds"] = { Stockbit: "live", Ajaib: "live" }
): MarketConditions => ({ phase, relayOnline: true, feeds, gaps: [] })

const indicativeAt = (price: number, time: string): IndicativePrice => ({
  code: BBCA,
  price,
  volume: 1_500,
  at: DateTime.makeUnsafe(`2026-11-09T${time}+07:00`),
})

const header = (host: HTMLElement, code: string) =>
  shown(host, code).querySelector("header")!.textContent

test("a code with an indicative price before any Day state shows the indicative price, not a dash", () => {
  const { host } = render([BBCA])
  expect(header(host, "BBCA")).toContain("—")
  // Pre-opening: the first frame of BBCA's day is its indicative price.
  tell({
    conditions: conditionsOf("pre-opening"),
    indicative: [indicativeAt(5_325, "08:50:01")],
  })
  expect(header(host, "BBCA")).toContain("Indicative5,325")
  expect(header(host, "BBCA")).not.toContain("—")
})

test("an indicative price from pre-opening is not shown in pre-closing: only one whose time is in the auction running now", () => {
  const { host } = render([BBCA])
  tell({
    conditions: conditionsOf("pre-opening"),
    indicative: [indicativeAt(5_325, "08:50:01")],
  })
  expect(header(host, "BBCA")).toContain("Indicative5,325")
  // 15:50, with no frame of the closing auction yet.
  tell({ conditions: conditionsOf("pre-closing") })
  expect(header(host, "BBCA")).not.toContain("Indicative")
  tell({ indicative: [indicativeAt(5_400, "15:50:02")] })
  expect(header(host, "BBCA")).toContain("Indicative5,400")
})

test("a Day state without a change, an index's whose frames carry no previous close, shows none rather than 0%", async () => {
  const IHSG = StockCode.make("IHSG")
  const { host, stores } = render([IHSG])
  act(() =>
    stores.dayStates.replace([
      {
        code: IHSG,
        last: 4971.287,
        open: 4955.834,
        high: 4983.81,
        low: 4925.101,
        volume: 241_870_237,
        value: 4_224_616_955_900,
        frequency: 674_825,
        asOf: DateTime.makeUnsafe("2026-11-09T14:19:27+07:00"),
        provenance: "Stockbit",
      },
    ])
  )
  await settle()
  expect(header(host, "IHSG")).toBe("IHSG4,971.29—")
})

const watchlist = (host: HTMLElement) =>
  host.querySelector('section[aria-label="Watchlist"]')!

test("figures from Ajaib's fallback tag the watchlist's header A, with a tooltip naming S and A", async () => {
  const { host, stores } = render([BBCA])
  const tag = () => watchlist(host).querySelector(":scope > header [title]")
  act(() => stores.dayStates.replace([BBCA_DAY]))
  await settle()
  expect(tag()).toBeNull()
  act(() => stores.dayStates.replace([{ ...BBCA_DAY, provenance: "Ajaib" }]))
  await settle()
  expect(tag()?.textContent).toBe("A")
  expect(tag()?.getAttribute("title")).toBe(
    "S's live prices are lost: figures from A and the merged tape."
  )
  expect(watchlist(host).querySelector("header")!.innerHTML).not.toMatch(
    /Stockbit|Ajaib/
  )
})

test("both feeds delayed, or one of them silent, leave the watchlist live; both silent dim it", () => {
  const { host } = render([BBCA])
  const staleWith = (feeds: MarketConditions["feeds"]) => {
    tell({ conditions: conditionsOf("session-2", feeds) })
    return {
      marked: watchlist(host).hasAttribute("data-stale"),
      pill: /stale/i.test(watchlist(host).querySelector("h2")!.textContent),
      dimmed: shown(host, "BBCA").parentElement!.classList.contains(
        "opacity-50"
      ),
    }
  }
  const live = { marked: false, pill: false, dimmed: false }
  expect(staleWith({ Stockbit: "delayed", Ajaib: "delayed" })).toEqual(live)
  expect(staleWith({ Stockbit: "stale", Ajaib: "live" })).toEqual(live)
  expect(staleWith({ Stockbit: "stale", Ajaib: "unavailable" })).toEqual({
    marked: true,
    pill: true,
    dimmed: true,
  })
})

test("an agent finds every control on a watched book by name, the day figures adding none it can't name", async () => {
  const agent = createAgent()
  const { host, stores } = render([BBCA])
  act(() => stores.dayStates.replace([BBCA_DAY]))
  await settle()
  expect(figures(host, "BBCA")).toHaveLength(8)
  const components = agent
    .snapshot()
    .filter((entry) => !entry.offPage && entry.component !== "more")
  for (const entry of components)
    expect(
      entry.label,
      `${entry.component} ${entry.ref} has no name`
    ).toBeTruthy()
  const labels = components.map((entry) => entry.label)
  for (const label of ["Pin BBCA", "Remove BBCA", "Net flow", "RVOL"])
    expect(labels, `${label} is missing from the snapshot`).toContain(label)
})

// The Watchlist filter (spec apinrdw/kumora#1019).

const BBRI = StockCode.make("BBRI")
const ASII = StockCode.make("ASII")
const GOTO = StockCode.make("GOTO")

const LISTED: StockCodeList = {
  _tag: "Ready",
  codes: [
    { code: BBCA, name: "Bank Central Asia Tbk.", kind: "share" },
    { code: BBRI, name: "Bank Rakyat Indonesia (Persero) Tbk.", kind: "share" },
    { code: TLKM, name: "Telkom Indonesia (Persero) Tbk.", kind: "share" },
    { code: ASII, name: "Astra International Tbk.", kind: "share" },
    { code: GOTO, name: "GoTo Gojek Tokopedia Tbk.", kind: "share" },
  ],
}

// Types `text` into the Watchlist filter as an agent would.
const filter = async (agent: ReturnType<typeof createAgent>, text: string) => {
  const result = await agent.act({
    steps: [{ ref: "Filter watchlist", action: "setValue", args: [text] }],
  })
  expect(result.error?.message).toBeUndefined()
}

test("the Watchlist filter narrows the watched books to codes whose stock code or company name holds the text, ignoring case", async () => {
  const agent = createAgent()
  const { host } = render([BBCA, BBRI, TLKM, ASII, GOTO], {}, [], false, LISTED)
  await filter(agent, "bb")
  expect(order(host)).toEqual(["BBCA", "BBRI"])
  await filter(agent, "CA")
  expect(order(host)).toEqual(["BBCA"])
  await filter(agent, "BANK")
  expect(order(host)).toEqual(["BBCA", "BBRI"])
  await filter(agent, "persero")
  expect(order(host)).toEqual(["BBRI", "TLKM"])
  await filter(agent, "")
  expect(order(host)).toEqual(["ASII", "BBCA", "BBRI", "GOTO", "TLKM"])
})

test("pinned codes obey the Watchlist filter, and the shown watched books keep pinned first, then code order", async () => {
  const agent = createAgent()
  const { host } = render(
    [BBCA, BBRI, TLKM, ASII, GOTO],
    {},
    [TLKM, BBRI],
    false,
    LISTED
  )
  await filter(agent, "in")
  // Neither BBCA's name nor GOTO's holds "in".
  expect(order(host)).toEqual(["BBRI", "TLKM", "ASII"])
  await filter(agent, "bank")
  expect(order(host)).toEqual(["BBRI", "BBCA"])
})

// The polite count beside the field.
const count = (host: HTMLElement) =>
  host.querySelector('[aria-live="polite"]')?.textContent

test("while the Watchlist filter has text, the header says how many watched books it shows of the watchlist, politely", async () => {
  const agent = createAgent()
  const { host } = render([BBCA, BBRI, TLKM, ASII, GOTO], {}, [], false, LISTED)
  expect(count(host)).toBe("")
  await filter(agent, "bank")
  expect(count(host)).toBe("2 of 5")
  await filter(agent, "   ")
  expect(count(host)).toBe("")
  expect(order(host)).toHaveLength(5)
})

const field = (host: HTMLElement) =>
  host.querySelector<HTMLInputElement>('input[type="search"]')

test("when nothing matches, 'No codes match' replaces the watched books, and its Clear brings every one back", async () => {
  const agent = createAgent()
  const { host } = render([BBCA, TLKM], {}, [], false, LISTED)
  await filter(agent, "zzz")
  expect(order(host)).toEqual([])
  expect(host.textContent).toContain("No codes match")
  expect(count(host)).toBe("0 of 2")
  const cleared = await agent.act({
    steps: [{ ref: "Clear", action: "press" }],
  })
  expect(cleared.error?.message).toBeUndefined()
  expect(order(host)).toEqual(["BBCA", "TLKM"])
  expect(host.textContent).not.toContain("No codes match")
  expect(field(host)?.value).toBe("")
  // The Clear button is gone: focus goes back to the field.
  expect(document.activeElement).toBe(field(host))
})

// Presses `key` in the Watchlist filter; whether anything above it heard it.
const press = (host: HTMLElement, key: string) => {
  let heard = false
  const listen = () => (heard = true)
  document.addEventListener("keydown", listen)
  act(() => {
    field(host)!.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
    )
  })
  document.removeEventListener("keydown", listen)
  return heard
}

test("Esc in the Watchlist filter clears it without reaching anything above, and its clear button clears it too", async () => {
  const agent = createAgent()
  const { host } = render([BBCA, TLKM], {}, [], false, LISTED)
  await filter(agent, "tlkm")
  expect(order(host)).toEqual(["TLKM"])
  expect(press(host, "Escape")).toBe(false)
  expect(field(host)?.value).toBe("")
  expect(order(host)).toEqual(["BBCA", "TLKM"])

  await filter(agent, "tlkm")
  act(() =>
    host
      .querySelector<HTMLButtonElement>('button[aria-label="Clear filter"]')!
      .click()
  )
  expect(field(host)?.value).toBe("")
  expect(order(host)).toEqual(["BBCA", "TLKM"])
})

test("Enter in the Watchlist filter selects the code only when exactly one watched book is shown", async () => {
  const selected: Array<StockCode> = []
  const agent = createAgent()
  const { host } = render(
    [BBCA, BBRI, TLKM],
    { onSelect: (code) => selected.push(code) },
    [],
    false,
    LISTED
  )
  press(host, "Enter")
  await filter(agent, "bank")
  press(host, "Enter")
  await filter(agent, "zzz")
  press(host, "Enter")
  expect(selected).toEqual([])
  await filter(agent, "rakyat")
  press(host, "Enter")
  expect(selected).toEqual([BBRI])
})

test("Enter in an empty Watchlist filter selects nothing, even when the watchlist holds one code", async () => {
  const selected: Array<StockCode> = []
  const agent = createAgent()
  const { host } = render(
    [BBCA],
    { onSelect: (code) => selected.push(code) },
    [],
    false,
    LISTED
  )
  press(host, "Enter")
  await filter(agent, "   ")
  press(host, "Enter")
  expect(selected).toEqual([])
  await filter(agent, "bca")
  press(host, "Enter")
  expect(selected).toEqual([BBCA])
})

test("adding a code through the picker clears the Watchlist filter, so the new watched book shows", async () => {
  const added: Array<StockCode> = []
  const agent = createAgent()
  const { host, rerender } = render(
    [BBCA, TLKM],
    { onAdd: (code) => added.push(code) },
    [],
    false,
    LISTED
  )
  await filter(agent, "tlkm")
  // The picker's list shows while its input has focus.
  act(() =>
    host.querySelector<HTMLInputElement>('input[role="combobox"]')!.focus()
  )
  const typed = await agent.act({
    steps: [{ ref: "Add code…", action: "setValue", args: ["goto"] }],
  })
  expect(typed.error?.message).toBeUndefined()
  act(() =>
    host.querySelector<HTMLElement>('[role="option"][id$="-GOTO"]')!.click()
  )
  expect(added).toEqual([GOTO])
  expect(field(host)?.value).toBe("")
  // The page adds it to the watchlist.
  rerender([BBCA, TLKM, GOTO])
  expect(order(host)).toEqual(["BBCA", "GOTO", "TLKM"])
})

test("an empty watchlist has no Watchlist filter", () => {
  const { host } = render([], {}, [], false, LISTED)
  expect(host.textContent).toContain("No codes yet. Add one above.")
  expect(field(host)).toBeNull()
})

test("before the stock code list is ready, the Watchlist filter matches by stock code alone", async () => {
  const agent = createAgent()
  const { host } = render([BBCA, BBRI, TLKM], {}, [], false, {
    _tag: "Loading",
  })
  await filter(agent, "bank")
  expect(order(host)).toEqual([])
  await filter(agent, "bb")
  expect(order(host)).toEqual(["BBCA", "BBRI"])
})

test("the Watchlist filter changes only what is shown: it adds, removes, pins and selects nothing", async () => {
  const calls: Array<string> = []
  const agent = createAgent()
  const { host } = render(
    [BBCA, TLKM],
    {
      onAdd: (code) => calls.push(`add ${code}`),
      onRemove: (code) => calls.push(`remove ${code}`),
      onTogglePin: (code) => calls.push(`pin ${code}`),
      onSelect: (code) => calls.push(`select ${code}`),
    },
    [TLKM],
    false,
    LISTED
  )
  await filter(agent, "bca")
  press(host, "Escape")
  await filter(agent, "zzz")
  expect(calls).toEqual([])
  expect(
    agent
      .snapshot()
      .filter((entry) => !entry.offPage)
      .map((entry) => entry.label)
  ).toEqual(expect.arrayContaining(["Filter watchlist", "Clear"]))
})
