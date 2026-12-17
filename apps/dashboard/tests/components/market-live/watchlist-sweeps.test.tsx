// @vitest-environment happy-dom
import {
  StockCode,
  TradeNumber,
  WibDate,
  type Sweep,
  type ViewerDown,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { makeStandoutStore } from "@/components/market-live/standout-store"
import { useWatchlistSweeps } from "@/components/market-live/watchlist-sweeps"
import type { WatchlistSweepsStore } from "@/components/market-live/watchlist-sweeps-store"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const UNTR = StockCode.make("UNTR")
const CODES = [UNTR]

// The day loads never answer: the rows come from deltas alone.
beforeEach(() => vi.stubGlobal("fetch", () => new Promise(() => {})))
afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

// A buy sweep of UNTR at Rp1,000 a share: 10,000 lots is Rp1 B, a Big trade.
const sweep = (firstTrade: number, second: number, lots: number): Sweep => ({
  side: "buy",
  firstTrade: TradeNumber.make(String(firstTrade)),
  time: DateTime.makeUnsafe(
    `2026-11-09T09:00:${String(second).padStart(2, "0")}+07:00`
  ),
  first: 1_000,
  last: 1_000,
  lots,
  value: lots * 100_000,
  trades: 1,
})

const delta = (sweeps: ReadonlyArray<Sweep>): ViewerDown => ({
  _tag: "Delta",
  at: DateTime.makeUnsafe(0),
  tape: [],
  candles: [],
  sweeps: [
    {
      code: UNTR,
      minute: DateTime.makeUnsafe("2026-11-09T09:00:00+07:00"),
      sweeps,
    },
  ],
})

// The live Watchlist sweeps tab over UNTR, as a page load mounts it.
const mount = () => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  let store: WatchlistSweepsStore | undefined
  const standouts = Effect.runSync(makeStandoutStore)
  function Page() {
    const watchlist = useWatchlistSweeps({
      day: undefined,
      cursor: undefined,
      today: WibDate.make("2026-11-09"),
      codes: CODES,
      standouts,
      onSelect: () => {},
    })
    store = watchlist.store
    return watchlist.tab
  }
  act(() => root.render(<Page />))
  const bigOnly = () =>
    host.querySelector<HTMLButtonElement>('[role="switch"]')!
  return {
    apply: (message: ViewerDown) => act(() => store!.apply(message, false)),
    bigOnly: () => bigOnly().getAttribute("aria-checked"),
    toggle: () => act(() => bigOnly().click()),
    listed: () => host.querySelectorAll("ol li button").length,
    bigShown: () =>
      host.querySelector('[aria-label="Big sweeps shown"]')!.textContent,
    // The list's note, under the header's.
    empty: () => [...host.querySelectorAll("section p")].at(-1)?.textContent,
    shown: () => host.querySelector('[aria-label="Rows shown"]')!.textContent,
    unmount: () => {
      act(() => root.unmount())
      host.remove()
    },
  }
}

const sweeps = [sweep(3, 30, 20_000), sweep(2, 20, 9_999), sweep(1, 10, 10_000)]

test("Big only is off by default and lists every sweep", () => {
  const page = mount()
  page.apply(delta(sweeps))
  expect(page.bigOnly()).toBe("false")
  expect(page.listed()).toBe(3)
  expect(page.bigShown()).toBe("Big 2")
  expect(page.shown()).toBe("showing 3")
  page.unmount()
})

test("Big only lists the Big trades alone, and the header's big count matches the rows shown", () => {
  const page = mount()
  page.apply(delta(sweeps))
  page.toggle()
  expect(page.bigOnly()).toBe("true")
  expect(page.listed()).toBe(2)
  expect(page.bigShown()).toBe("Big 2")
  expect(page.shown()).toBe("showing 2")
  page.toggle()
  expect(page.listed()).toBe(3)
  page.unmount()
})

test("Big only survives a reload in the same browser", () => {
  const first = mount()
  first.toggle()
  first.unmount()
  const reloaded = mount()
  reloaded.apply(delta(sweeps))
  expect(reloaded.bigOnly()).toBe("true")
  expect(reloaded.listed()).toBe(2)
  reloaded.toggle()
  reloaded.unmount()
  const again = mount()
  expect(again.bigOnly()).toBe("false")
  again.unmount()
})

test("Big only with no Big trade says so", () => {
  const page = mount()
  page.apply(delta([sweep(2, 20, 9_999)]))
  page.toggle()
  expect(page.listed()).toBe(0)
  expect(page.empty()).toBe("No Big trades of the watchlist's codes yet today.")
  page.unmount()
})

test("today played as a recorded day after live starts its own rows, with no live level", () => {
  const today = WibDate.make("2026-11-09")
  const standouts = Effect.runSync(makeStandoutStore)
  // The live page heard UNTR's trade 1 as a level 5 standout.
  standouts.apply({
    _tag: "Delta",
    at: DateTime.makeUnsafe("2026-11-09T09:00:30+07:00"),
    tape: [],
    candles: [],
    standoutSweeps: [
      { code: UNTR, level: 5, sweep: { ...sweep(1, 10, 10), side: "buy" } },
    ],
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  let store: WatchlistSweepsStore | undefined
  function Page({ day }: { day: WibDate | undefined }) {
    const watchlist = useWatchlistSweeps({
      day,
      cursor: undefined,
      today,
      codes: CODES,
      standouts,
      onSelect: () => {},
    })
    store = watchlist.store
    return watchlist.tab
  }
  act(() => root.render(<Page day={undefined} />))
  const live = store!
  act(() => live.apply(delta([sweep(1, 10, 10)]), false))
  expect(live.rows(false)[0]?.level).toBe(5)

  act(() => root.render(<Page day={today} />))
  const recorded = store!
  expect(recorded).not.toBe(live)
  act(() => {
    for (const load of recorded.awaiting())
      recorded.answer(load, { code: load.code, sweeps: [sweep(1, 10, 10)] })
  })
  expect(recorded.rows(false)).toHaveLength(1)
  expect(recorded.rows(false)[0]?.level).toBeUndefined()
  expect(host.querySelector("ol li button")?.hasAttribute("data-level")).toBe(
    false
  )
  act(() => root.unmount())
  host.remove()
})
