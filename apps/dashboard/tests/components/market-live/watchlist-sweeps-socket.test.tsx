// @vitest-environment happy-dom
import {
  decodeViewerUp,
  encodeViewerDown,
  StockCode,
  TradeNumber,
  type Sweep,
  type ViewerDown,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { act, useEffect, useMemo } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, test, vi } from "vitest"

import { makeStandoutStore } from "@/components/market-live/standout-store"
import { useViewerSocket } from "@/components/market-live/use-viewer-socket"
import { makeWatchlistSweepsStore } from "@/components/market-live/watchlist-sweeps-store"

// The page's real viewer socket feeding the real Watchlist sweeps store, as
// Market Ocean wires them, over a browser WebSocket the test plays the
// trading-day object on: it answers each Select when the test says so, so a
// test can change the watchlist while an earlier answer is on its way.

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const UNTR = StockCode.make("UNTR")
const BBCA = StockCode.make("BBCA")
const TLKM = StockCode.make("TLKM")

// The sockets the page opened, oldest first.
const sockets: Array<FakeSocket> = []
class FakeSocket extends EventTarget {
  readyState = 0
  // The Selects the page sent, oldest first, and how many were answered.
  readonly sent: Array<string> = []
  private answered = 0
  constructor() {
    super()
    sockets.push(this)
  }
  send(text: string) {
    this.sent.push(text)
  }
  close() {
    this.readyState = 3
  }
  open() {
    this.readyState = 1
    this.dispatchEvent(new Event("open"))
  }
  // The object's snapshot answering the oldest Select not yet answered.
  answer() {
    const select = Effect.runSync(decodeViewerUp(this.sent[this.answered]!))
    this.answered += 1
    const snapshot: ViewerDown = {
      _tag: "Snapshot",
      at: DateTime.makeUnsafe("2026-11-09T09:01:00+07:00"),
      selected: select.selected,
      tape: [],
      candles: [],
      footprints: [],
      conditions: {
        phase: "session-1",
        relayOnline: true,
        feeds: { Stockbit: "live", Ajaib: "live" },
        gaps: [],
      },
    }
    this.dispatchEvent(
      new MessageEvent("message", {
        data: Effect.runSync(encodeViewerDown(snapshot)),
      })
    )
    return select
  }
}
vi.stubGlobal("WebSocket", FakeSocket)

afterEach(() => {
  sockets.length = 0
})

const sweep = (firstTrade: number, time: string, lots: number): Sweep => ({
  side: "buy",
  firstTrade: TradeNumber.make(String(firstTrade)),
  time: DateTime.makeUnsafe(`2026-11-09T${time}+07:00`),
  first: 1_000,
  last: 1_000,
  lots,
  value: lots * 100_000,
  trades: 1,
})

// Lets the socket's fibers run: a Select goes out, a snapshot comes in.
const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))

// A live page selecting `selected` and watching `codes`, its socket open.
const mount = async (selected: StockCode, codes: ReadonlyArray<StockCode>) => {
  const store = Effect.runSync(
    makeWatchlistSweepsStore(Effect.runSync(makeStandoutStore))
  )
  function Page(shown: {
    readonly selected: StockCode
    readonly codes: ReadonlyArray<StockCode>
  }) {
    const selection = useMemo(
      () => ({ selected: shown.selected, watchlist: shown.codes }),
      [shown.selected, shown.codes]
    )
    useViewerSocket(selection, store.apply, () => undefined)
    useEffect(() => store.watch(shown.codes), [shown.codes])
    return null
  }
  const root = createRoot(document.createElement("div"))
  const show = async (
    nextSelected: StockCode,
    nextCodes: ReadonlyArray<StockCode>
  ) => {
    await act<void>(() =>
      root.render(<Page selected={nextSelected} codes={nextCodes} />)
    )
    await settle()
  }
  await show(selected, codes)
  const socket = sockets[0]!
  socket.open()
  await settle()
  return {
    store,
    socket,
    show,
    // The object's next snapshot, heard by the page.
    answer: async () => {
      const select = socket.answer()
      await settle()
      return select
    },
    // Every day load the page waits for is answered with `days`' sweeps of
    // its code: what a GET read at this instant holds.
    load: (days: Partial<Record<string, ReadonlyArray<Sweep>>>) => {
      for (const asked of store.awaiting())
        store.answer(asked, {
          code: asked.code,
          sweeps: days[asked.code] ?? [],
        })
    },
    shown: () =>
      store
        .rows(false)
        .map((row) => `${row.code} ${row.sweep.firstTrade} ${row.sweep.lots}`),
    unmount: () => act<void>(() => root.unmount()),
  }
}

// What every test here ends on. BBCA's sweep came after the page's last day
// load of BBCA and before the object read the Select that watches BBCA, so
// no delta carried it: only a day load made after that Select's snapshot
// holds it.
const BBCA_SWEEP = sweep(7, "09:00:30", 30)
const loadsTheMissedSweep = (page: Awaited<ReturnType<typeof mount>>) => {
  expect(page.store.awaiting().map((asked) => asked.code)).toStrictEqual([BBCA])
  page.load({ BBCA: [BBCA_SWEEP] })
  expect(page.shown()).toStrictEqual(["BBCA 7 30"])
}

test("a code added while the socket's first snapshot is on its way loads its day again once its own Select is answered", async () => {
  const page = await mount(UNTR, [UNTR])
  await page.show(UNTR, [UNTR, BBCA])
  expect(page.socket.sent).toHaveLength(2)
  // The first Select's snapshot: it names UNTR alone.
  expect((await page.answer()).watchlist).toStrictEqual([UNTR])
  // BBCA's day, read before the object heard of BBCA: no sweep yet.
  page.load({})
  expect((await page.answer()).watchlist).toStrictEqual([UNTR, BBCA])
  loadsTheMissedSweep(page)
  await page.unmount()
})

test("a code added while a code click's snapshot is on its way loads its day again once its own Select is answered", async () => {
  const page = await mount(UNTR, [UNTR, TLKM])
  await page.answer()
  page.load({})
  // A click on TLKM, then BBCA joins the watchlist before its answer.
  await page.show(TLKM, [UNTR, TLKM])
  await page.show(TLKM, [UNTR, TLKM, BBCA])
  expect((await page.answer()).watchlist).toStrictEqual([UNTR, TLKM])
  page.load({})
  expect((await page.answer()).watchlist).toStrictEqual([UNTR, TLKM, BBCA])
  loadsTheMissedSweep(page)
  await page.unmount()
})

test("a code removed and added back while the removal's snapshot is on its way loads its day again once its own Select is answered", async () => {
  const page = await mount(UNTR, [UNTR, BBCA])
  await page.answer()
  page.load({})
  await page.show(UNTR, [UNTR])
  await page.show(UNTR, [UNTR, BBCA])
  // The removal's snapshot: from it on the object sends no sweep of BBCA.
  expect((await page.answer()).watchlist).toStrictEqual([UNTR])
  page.load({})
  expect((await page.answer()).watchlist).toStrictEqual([UNTR, BBCA])
  loadsTheMissedSweep(page)
  await page.unmount()
})

test("a code click's snapshot loads no day again", async () => {
  const page = await mount(UNTR, [UNTR, BBCA])
  await page.answer()
  page.load({ BBCA: [BBCA_SWEEP] })
  await page.show(BBCA, [UNTR, BBCA])
  expect((await page.answer()).selected).toBe(BBCA)
  expect(page.store.awaiting()).toStrictEqual([])
  expect(page.shown()).toStrictEqual(["BBCA 7 30"])
  await page.unmount()
})
