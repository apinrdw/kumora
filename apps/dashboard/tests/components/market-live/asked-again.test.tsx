// @vitest-environment happy-dom
// The Sweep log's, the Watchlist sweeps' and the book events' loads when an
// answer is a server fault.
import type * as Client from "@workspace/client"
import {
  StockCode,
  TradeNumber,
  WibDate,
  type RecordedBookEvents,
  type RecordedOrderFlowEvents,
  type RecordedSweeps,
  type ViewerDown,
} from "@workspace/relay"
import { DateTime, Effect, Option } from "effect"
import { act, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import type { BookEventStore } from "@/components/market-live/book-event-store"
import { useBookEvents } from "@/components/market-live/book-events"
import { makeStandoutStore } from "@/components/market-live/standout-store"
import { useSweeps } from "@/components/market-live/sweep-log"
import type { SweepStore } from "@/components/market-live/sweep-store"
import { useWatchlistSweeps } from "@/components/market-live/watchlist-sweeps"

import { answered } from "../recorded-answer"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

type Answer<A> = Effect.Effect<Option.Option<A>, unknown>

const mocks = vi.hoisted(() => ({
  sweeps: vi.fn<(code: string) => Answer<RecordedSweeps>>(),
  bookEvents: vi.fn<() => Answer<RecordedBookEvents>>(),
  orderFlow: vi.fn<() => Answer<RecordedOrderFlowEvents>>(),
}))

// Counted when a load runs, not when it is built. The sweeps take a moment to
// answer, as a request does.
vi.mock("@workspace/client", async (importOriginal) => ({
  ...(await importOriginal<typeof Client>()),
  fetchRecordedSweeps: (_day: WibDate, code: StockCode) =>
    Effect.delay(
      Effect.suspend(() => mocks.sweeps(code)),
      1
    ),
  fetchRecordedBookEvents: () => Effect.suspend(() => mocks.bookEvents()),
  fetchRecordedOrderFlowEvents: () => Effect.suspend(() => mocks.orderFlow()),
  followSweepBrokers: () => Effect.void,
}))

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  for (const mock of Object.values(mocks)) mock.mockReset()
})

const BBCA = StockCode.make("BBCA")
const TLKM = StockCode.make("TLKM")
const TODAY = WibDate.make("2026-11-09")

const sweepsOf = (code: StockCode): RecordedSweeps => ({
  code,
  sweeps: [
    {
      side: "buy",
      firstTrade: TradeNumber.make("1"),
      time: DateTime.makeUnsafe("2026-11-09T09:00:10+07:00"),
      first: 1_000,
      last: 1_000,
      lots: 10_000,
      value: 1_000_000_000,
      trades: 1,
    },
  ],
})

const snapshot: ViewerDown = {
  _tag: "Snapshot",
  at: DateTime.makeUnsafe(0),
  selected: BBCA,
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

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

const mount = async (Harness: () => ReactNode) => {
  const host = document.createElement("div")
  const root = createRoot(host)
  await act(async () => root.render(<Harness />))
  await pass(20)
  return { host, unmount: () => act(async () => root.unmount()) }
}

test("a recorded day's sweeps whose first answer is a 500 show after 15 s", async () => {
  mocks.sweeps
    .mockReturnValueOnce(answered(500))
    .mockReturnValue(Effect.succeed(Option.some(sweepsOf(BBCA))))
  let store: SweepStore | undefined
  const { unmount } = await mount(() => {
    store = useSweeps(BBCA, TODAY, TODAY)
    return null
  })
  expect(store!.sweeps()).toEqual([])
  await pass(15_000)
  expect(store!.sweeps()).toHaveLength(1)
  await unmount()
})

test("a reconnect's ask for the live Sweep log stops the older one's", async () => {
  mocks.sweeps.mockReturnValueOnce(answered(500)).mockReturnValue(Effect.never)
  let store: SweepStore | undefined
  const { unmount } = await mount(() => {
    store = useSweeps(BBCA, undefined, TODAY)
    return null
  })
  for (let connects = 1; connects <= 2; connects++) {
    act(() => store!.apply(snapshot))
    await pass(20)
    expect(mocks.sweeps).toHaveBeenCalledTimes(connects)
  }
  await pass(3_600_000)
  expect(mocks.sweeps).toHaveBeenCalledTimes(2)
  await unmount()
})

test("a watched code's sweeps whose first answer is a 500 are listed after 15 s, the other code's at once", async () => {
  let failed = false
  mocks.sweeps.mockImplementation((code) => {
    if (code === BBCA && !failed) {
      failed = true
      return answered(500)
    }
    return Effect.succeed(Option.some(sweepsOf(StockCode.make(code))))
  })
  const standouts = Effect.runSync(makeStandoutStore)
  const codes = [BBCA, TLKM]
  const { host, unmount } = await mount(() =>
    useWatchlistSweeps({
      day: TODAY,
      cursor: undefined,
      today: TODAY,
      codes,
      standouts,
      onSelect: () => {},
    }).tab(true)
  )
  const listed = () => host.querySelectorAll("ol li button").length
  expect(listed()).toBe(1)
  await pass(15_000)
  expect(listed()).toBe(2)
  await pass(3_600_000)
  expect(mocks.sweeps).toHaveBeenCalledTimes(3)
  await unmount()
})

test("a watched code whose sweeps keep failing is given up once, not asked for from the start again", async () => {
  mocks.sweeps.mockImplementation(() => answered(500))
  const standouts = Effect.runSync(makeStandoutStore)
  const codes = [BBCA]
  const { unmount } = await mount(() =>
    useWatchlistSweeps({
      day: TODAY,
      cursor: undefined,
      today: TODAY,
      codes,
      standouts,
      onSelect: () => {},
    }).tab(true)
  )
  await pass(3_600_000)
  expect(mocks.sweeps).toHaveBeenCalledTimes(9)
  await unmount()
})

test("a recorded day's book and order flow events whose first answers are 500 show after 15 s", async () => {
  mocks.bookEvents.mockReturnValueOnce(answered(500)).mockReturnValue(
    Effect.succeed(
      Option.some({
        code: BBCA,
        recorded: true,
        events: [
          {
            kind: "appeared",
            code: BBCA,
            at: DateTime.makeUnsafe("2026-11-09T09:00:10+07:00"),
            side: "bid",
            price: 9_000,
            lots: 50_000,
            orders: 1,
            ticks: 6,
          },
        ],
      })
    )
  )
  mocks.orderFlow
    .mockReturnValueOnce(answered(500))
    .mockReturnValue(
      Effect.succeed(Option.some({ code: BBCA, recorded: false, events: [] }))
    )
  let store: BookEventStore | undefined
  const { unmount } = await mount(() => {
    store = useBookEvents(BBCA, TODAY)
    return null
  })
  expect(store!.events()).toEqual([])
  expect(store!.orderFlowRecorded()).toBe(true)
  await pass(15_000)
  expect(store!.events()).toHaveLength(1)
  expect(store!.orderFlowRecorded()).toBe(false)
  await unmount()
})
