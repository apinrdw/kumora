// @vitest-environment happy-dom
import {
  StockCode,
  TradeNumber,
  WibDate,
  type StandoutLevel,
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

// The day loads never answer, unless a test answers them: the rows come
// from deltas alone. The client keeps the first `fetch` it reads, so each
// test's goes through `onFetch`.
const never = () => new Promise<Response>(() => {})
let onFetch = never
beforeEach(() => {
  onFetch = never
  vi.stubGlobal("fetch", () => onFetch())
})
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

// The live Watchlist sweeps tab over UNTR, as a page load mounts it; `show`
// renders it again for a recorded `day` or other watched `codes`.
const mount = () => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  let store: WatchlistSweepsStore | undefined
  const standouts = Effect.runSync(makeStandoutStore)
  function Page({
    day,
    codes,
  }: {
    day: WibDate | undefined
    codes: ReadonlyArray<StockCode>
  }) {
    const watchlist = useWatchlistSweeps({
      day,
      cursor: undefined,
      today: WibDate.make("2026-11-09"),
      codes,
      standouts,
      onSelect: () => {},
    })
    store = watchlist.store
    return watchlist.tab(true)
  }
  const show = ({
    day,
    codes = CODES,
  }: { day?: WibDate; codes?: ReadonlyArray<StockCode> } = {}) =>
    act(() => root.render(<Page day={day} codes={codes} />))
  show()
  const bigOnly = () =>
    host.querySelector<HTMLButtonElement>('[role="switch"]')!
  const radios = () => [
    ...host.querySelectorAll<HTMLButtonElement>(
      '[role="radiogroup"][aria-label="Standout level"] [role="radio"]'
    ),
  ]
  return {
    show,
    store: () => store!,
    apply: (message: ViewerDown) => act(() => store!.apply(message)),
    standouts,
    // The page's standout store hears `sweep` as a standout at `level`.
    standout: (level: StandoutLevel, standing: Sweep, code = UNTR) =>
      act(() =>
        standouts.apply({
          ...delta([]),
          standoutSweeps: [
            { code, level, sweep: { ...standing, side: "buy" } },
          ],
        })
      ),
    // Each row's sweep alert side: none when it set off none.
    marks: () =>
      [...host.querySelectorAll("ol li button")].map((row) =>
        row.getAttribute("data-sweep-alert")
      ),
    // Whether the picker shows.
    picker: () => radios().length > 0,
    // The picker's levels, and the one checked.
    levels: () => radios().map((radio) => radio.textContent),
    level: () =>
      radios().find((radio) => radio.getAttribute("aria-checked") === "true")
        ?.textContent,
    pick: (level: string) =>
      act(() =>
        radios()
          .find((radio) => radio.textContent === level)!
          .click()
      ),
    // Each row's standout level, newest first: none when it has none.
    rowLevels: () =>
      [...host.querySelectorAll("ol li button")].map((row) =>
        row.getAttribute("data-level")
      ),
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
    return watchlist.tab(true)
  }
  act(() => root.render(<Page day={undefined} />))
  const live = store!
  act(() => live.apply(delta([sweep(1, 10, 10)])))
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

test("a recorded day's list has no Top column, as it has no levels", () => {
  const today = WibDate.make("2026-11-09")
  const standouts = Effect.runSync(makeStandoutStore)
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
    return watchlist.tab(true)
  }
  // The column headers, and each row's cells.
  const headers = () =>
    [...host.querySelectorAll("section div[aria-hidden] > span")].map(
      (header) => header.textContent
    )
  const cells = () =>
    [...host.querySelectorAll("ol li button")].map((row) => row.children.length)
  act(() => root.render(<Page day={undefined} />))
  act(() => store!.apply(delta([sweep(1, 10, 10)])))
  expect(headers()).toContain("Top")
  expect(cells()).toStrictEqual([7])

  act(() => root.render(<Page day={WibDate.make("2026-11-06")} />))
  const recorded = store!
  act(() => {
    for (const load of recorded.awaiting())
      recorded.answer(load, { code: load.code, sweeps: [sweep(1, 10, 10)] })
  })
  expect(headers()).not.toContain("Top")
  expect(cells()).toStrictEqual([6])
  act(() => root.unmount())
  host.remove()
})

test("a hidden tab reads no rows while deltas arrive, and lists them once shown", () => {
  const standouts = Effect.runSync(makeStandoutStore)
  // How many sweeps the store looked up a level for: a list's work.
  let looked = 0
  const counting = {
    ...standouts,
    level: (...args: Parameters<typeof standouts.level>) => {
      looked += 1
      return standouts.level(...args)
    },
  }
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  let store: WatchlistSweepsStore | undefined
  function Page({ shown }: { shown: boolean }) {
    const watchlist = useWatchlistSweeps({
      day: undefined,
      cursor: undefined,
      today: WibDate.make("2026-11-09"),
      codes: CODES,
      standouts: counting,
      onSelect: () => {},
    })
    store = watchlist.store
    return watchlist.tab(shown)
  }
  act(() => root.render(<Page shown={false} />))
  for (let second = 1; second <= 30; second++)
    act(() => store!.apply(delta([sweep(second, second, 10)])))
  // The page renders again for its own reasons, the tab still hidden.
  act(() => root.render(<Page shown={false} />))
  expect(looked).toBe(0)
  act(() => root.render(<Page shown />))
  expect(host.querySelectorAll("ol li button")).toHaveLength(1)
  expect(looked).toBeGreaterThan(0)
  act(() => root.unmount())
  host.remove()
})

// Watched codes of a large watchlist, each with a day to load.
const MANY = Array.from({ length: 10 }, (_, index) =>
  StockCode.make(`WL${String(index).padStart(2, "0")}`)
)

// A few event-loop turns: long enough for a started load to reach `fetch`.
const settle = () => act(() => new Promise((done) => setTimeout(done, 30)))

test("a watchlist's day loads wait for the tab to show, then go a few at a time", async () => {
  // Each day load's request, open until the test answers it.
  const asked: Array<(response: Response) => void> = []
  onFetch = () => new Promise<Response>((answer) => asked.push(answer))
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const standouts = Effect.runSync(makeStandoutStore)
  function Page({ shown }: { shown: boolean }) {
    return useWatchlistSweeps({
      day: undefined,
      cursor: undefined,
      today: WibDate.make("2026-11-09"),
      codes: MANY,
      standouts,
      onSelect: () => {},
    }).tab(shown)
  }
  act(() => root.render(<Page shown={false} />))
  await settle()
  expect(asked).toHaveLength(0)

  act(() => root.render(<Page shown />))
  await vi.waitFor(() => expect(asked).toHaveLength(4))
  await settle()
  expect(asked).toHaveLength(4)

  // A day with nothing recorded yet frees its place for the next code's.
  asked[0]!(new Response(null, { status: 404 }))
  await vi.waitFor(() => expect(asked).toHaveLength(5))
  await settle()
  expect(asked).toHaveLength(5)
  act(() => root.unmount())
  host.remove()
})

test("the standout level picker offers All, 1%, 5% and 10%, All by default, which lists every sweep", () => {
  const page = mount()
  page.apply(delta(sweeps))
  page.standout(1, sweeps[0]!)
  expect(page.levels()).toStrictEqual(["All", "1%", "5%", "10%"])
  expect(page.level()).toBe("All")
  expect(page.listed()).toBe(3)
  page.unmount()
})

// UNTR's sweeps newest first: a level 1, an unranked, a level 10 and a level 5
// standout, the first and last Big trades.
const ranked = [
  sweep(4, 40, 20_000),
  sweep(3, 30, 10),
  sweep(2, 20, 10),
  sweep(1, 10, 10_000),
]
const rank = (page: ReturnType<typeof mount>) => {
  page.apply(delta(ranked))
  page.standout(1, ranked[0]!)
  page.standout(10, ranked[2]!)
  page.standout(5, ranked[3]!)
}

test("each level lists only the standouts at or under it, and the header counts the rows shown", () => {
  const page = mount()
  rank(page)
  page.pick("1%")
  expect(page.level()).toBe("1%")
  expect(page.rowLevels()).toStrictEqual(["1"])
  expect(page.shown()).toBe("showing 1")
  page.pick("5%")
  expect(page.rowLevels()).toStrictEqual(["1", "5"])
  expect(page.bigShown()).toBe("Big 2")
  page.pick("10%")
  expect(page.rowLevels()).toStrictEqual(["1", "10", "5"])
  expect(page.shown()).toBe("showing 3")
  page.pick("All")
  expect(page.rowLevels()).toStrictEqual(["1", null, "10", "5"])
  page.unmount()
})

test("a level and Big only stack, and an empty list says no sweep reached the level", () => {
  const page = mount()
  rank(page)
  page.pick("10%")
  page.toggle()
  expect(page.rowLevels()).toStrictEqual(["1", "5"])
  expect(page.shown()).toBe("showing 2")
  expect(page.bigShown()).toBe("Big 2")
  page.toggle()
  page.unmount()

  const quiet = mount()
  quiet.apply(delta(ranked))
  quiet.standout(10, ranked[2]!)
  quiet.pick("5%")
  expect(quiet.listed()).toBe(0)
  expect(quiet.empty()).toBe(
    "No sweep of the watchlist's codes reached their top 5% yet today."
  )
  quiet.pick("10%")
  quiet.toggle()
  expect(quiet.listed()).toBe(0)
  expect(quiet.empty()).toBe(
    "No Big trade of the watchlist's codes reached their top 10% yet today."
  )
  quiet.unmount()
})

test("the picked level survives a reload, apart from All codes' level", () => {
  const first = mount()
  first.pick("5%")
  first.unmount()
  expect(window.localStorage.getItem("kumora:market-live:standout-level")).toBe(
    null
  )
  window.localStorage.setItem("kumora:market-live:standout-level", "10")
  const reloaded = mount()
  rank(reloaded)
  expect(reloaded.level()).toBe("5%")
  expect(reloaded.rowLevels()).toStrictEqual(["1", "5"])
  reloaded.pick("All")
  reloaded.unmount()
  expect(window.localStorage.getItem("kumora:market-live:standout-level")).toBe(
    "10"
  )
  const again = mount()
  expect(again.level()).toBe("All")
  again.unmount()
})

test("a recorded day hides the picker and lists every sweep, and live applies the stored level again", () => {
  const page = mount()
  page.pick("1%")
  page.show({ day: WibDate.make("2026-11-06") })
  expect(page.picker()).toBe(false)
  const recorded = page.store()
  act(() => {
    for (const load of recorded.awaiting())
      recorded.answer(load, { code: load.code, sweeps: ranked })
  })
  expect(page.listed()).toBe(4)
  page.show()
  rank(page)
  expect(page.level()).toBe("1%")
  expect(page.rowLevels()).toStrictEqual(["1"])
  page.unmount()
})

test("a standout arriving live, or a code just added, joins the picked level", () => {
  const page = mount()
  page.pick("5%")
  page.apply(delta(ranked))
  expect(page.listed()).toBe(0)
  page.standout(5, ranked[1]!)
  expect(page.rowLevels()).toStrictEqual(["5"])

  // BBCA joins the watchlist with a 1% standout of its day so far.
  const BBCA = StockCode.make("BBCA")
  const early = sweep(9, 5, 10)
  page.standout(1, early, BBCA)
  page.show({ codes: [UNTR, BBCA] })
  const store = page.store()
  act(() => {
    for (const load of store.awaiting())
      if (load.code === BBCA)
        store.answer(load, { code: BBCA, sweeps: [early] })
  })
  expect(page.rowLevels()).toStrictEqual(["5", "1"])
  // And leaves it.
  page.show()
  expect(page.rowLevels()).toStrictEqual(["5"])
  page.unmount()
})

test("a wider level still lists a 1% standout the 1% list keeps after the wider list dropped it", () => {
  const page = mount()
  page.apply(delta([sweep(1, 10, 10)]))
  page.standout(1, sweep(1, 10, 10))
  // 500 newer 5% standouts of an unwatched code fill the 5% list's newest
  // 500, so UNTR's 1% row is held only by the 1% list.
  const ASII = StockCode.make("ASII")
  act(() =>
    page.standouts.apply({
      _tag: "Delta",
      at: DateTime.makeUnsafe(0),
      tape: [],
      candles: [],
      standoutSweeps: Array.from({ length: 500 }, (_, index) => ({
        code: ASII,
        level: 5 as const,
        sweep: {
          ...sweep(index + 1, 0, 10),
          side: "buy" as const,
          time: DateTime.makeUnsafe(
            Date.parse("2026-11-09T09:01:00+07:00") + index * 1000
          ),
        },
      })),
    })
  )
  page.pick("5%")
  expect(page.rowLevels()).toStrictEqual(["1"])
  page.pick("10%")
  expect(page.rowLevels()).toStrictEqual(["1"])
  page.unmount()
})

test("an alerted row keeps its mark at a wider level", () => {
  const page = mount()
  rank(page)
  // UNTR's trade 4 set off a buy alert.
  page.apply({
    _tag: "Delta",
    at: DateTime.makeUnsafe(0),
    tape: [],
    candles: [],
    sweepAlerts: [
      {
        code: UNTR,
        side: "buy",
        lots: 20_000,
        tradeNumbers: [TradeNumber.make("4")],
      },
    ],
  })
  page.pick("10%")
  expect(page.marks()).toStrictEqual(["buy", null, null])
  page.unmount()
})
