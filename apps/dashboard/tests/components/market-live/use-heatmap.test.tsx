// @vitest-environment happy-dom
import type * as Client from "@workspace/client"
import {
  StockCode,
  WibDate,
  decodeRecordedHeatmap,
  type OrderBook,
  type RecordedHeatmap,
  type ViewerDown,
} from "@workspace/relay"
import { DateTime, Effect, Option } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, test, vi } from "vitest"

import type { HeatmapStore } from "@/components/market-live/heatmap-store"
import { useHeatmap } from "@/components/market-live/use-heatmap"

import { answered, cutShort, pagesOpened, unreached } from "../recorded-answer"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mocks = vi.hoisted(() => ({
  heatmap:
    vi.fn<() => Effect.Effect<Option.Option<RecordedHeatmap>, unknown>>(),
}))

// Counted when the load runs, not when it is built.
vi.mock("@workspace/client", async (importOriginal) => ({
  ...(await importOriginal<typeof Client>()),
  fetchRecordedHeatmap: () => Effect.suspend(() => mocks.heatmap()),
}))

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  mocks.heatmap.mockReset()
})

const UNTR = StockCode.make("UNTR")
const TODAY = WibDate.make("2026-11-09")
const wib = (time: string) => Date.parse(`2026-11-09T${time}+07:00`)

const book = (at: number, bid: number): OrderBook => ({
  _tag: "OrderBook",
  code: UNTR,
  bids: [{ price: 8_000, lots: bid, orders: 1 }],
  offers: [],
  bidLots: bid,
  offerLots: 0,
  at: DateTime.makeUnsafe(at),
  provenance: "Stockbit",
})

const snapshot = (orderBook: OrderBook): ViewerDown => ({
  _tag: "Snapshot",
  at: DateTime.makeUnsafe(0),
  selected: UNTR,
  tape: [],
  candles: [],
  footprints: [],
  orderBook,
  conditions: {
    phase: "session-1",
    relayOnline: true,
    feeds: { Stockbit: "live", Ajaib: "live" },
    gaps: [],
  },
})

const answer = (
  through: string,
  slices: ReadonlyArray<readonly [string, number]>
): RecordedHeatmap => ({
  code: UNTR,
  through: DateTime.makeUnsafe(wib(through)),
  slices: slices.map(([at, bid]) => ({
    at: DateTime.makeUnsafe(wib(at)),
    levels: [[8_000, bid, 0]],
  })),
})

// The store's slices as [WIB time, bid lots at 8,000].
const shown = (store: HeatmapStore) =>
  store
    .slices()
    .map((slice) => [
      DateTime.formatIso(DateTime.add(slice.at, { hours: 7 })).slice(11, 19),
      slice.levels[0]?.[1],
    ])

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))

test("a reconnect's snapshot loads the heatmap again, its slices replacing the ones built across the disconnect", async () => {
  let now = wib("14:20:10")
  vi.spyOn(Date, "now").mockImplementation(() => now)
  mocks.heatmap.mockReturnValue(
    Effect.succeed(Option.some(answer("14:20:10", [["14:20:00", 7]])))
  )
  let store: HeatmapStore | undefined
  function Harness() {
    store = useHeatmap(UNTR, undefined, TODAY)
    return null
  }
  const root = createRoot(document.createElement("div"))
  await act<void>(() => root.render(<Harness />))
  act(() => store!.apply(snapshot(book(now, 50))))
  await settle()
  expect(shown(store!)).toEqual([
    ["14:20:00", 7],
    ["14:20:10", 50],
  ])

  // The socket drops; the page keeps ticking on the last book it heard.
  now = wib("14:20:40")
  act(() => store!.tick())
  expect(shown(store!).slice(1)).toEqual([
    ["14:20:10", 50],
    ["14:20:20", 50],
    ["14:20:30", 50],
    ["14:20:40", 50],
  ])

  // The object recorded a different book meanwhile.
  mocks.heatmap.mockReturnValue(
    Effect.succeed(
      Option.some(
        answer("14:20:40", [
          ["14:20:00", 7],
          ["14:20:10", 30],
          ["14:20:20", 3],
          ["14:20:30", 3],
        ])
      )
    )
  )
  act(() => store!.apply(snapshot(book(now, 90))))
  await settle()
  expect(shown(store!)).toEqual([
    ["14:20:00", 7],
    ["14:20:10", 30],
    ["14:20:20", 3],
    ["14:20:30", 3],
    ["14:20:40", 90],
  ])
  await act<void>(() => root.unmount())
})

const slices = Effect.succeed(
  Option.some(answer("14:20:10", [["14:20:00", 7]]))
)

// The heatmap of `day`, or live, on a clock the test moves.
const mount = async (day?: WibDate) => {
  vi.useFakeTimers({ now: wib("14:20:10") })
  let store: HeatmapStore | undefined
  function Harness() {
    store = useHeatmap(UNTR, day, TODAY)
    return null
  }
  const root = createRoot(document.createElement("div"))
  await act(async () => root.render(<Harness />))
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  await pass(20)
  return {
    pass,
    shown: () => shown(store!),
    connect: async () => {
      act(() => store!.apply(snapshot(book(Date.now(), 50))))
      await pass(20)
    },
    unmount: () => act(async () => root.unmount()),
  }
}

test("a recorded day's heatmap whose first answer is a 500 shows after 15 s", async () => {
  mocks.heatmap.mockReturnValueOnce(answered(500)).mockReturnValue(slices)
  const page = await mount(TODAY)
  await page.pass(14_900)
  expect(mocks.heatmap).toHaveBeenCalledTimes(1)
  expect(page.shown()).toEqual([])
  await page.pass(100)
  expect(page.shown()).toEqual([["14:20:00", 7]])
  await page.pass(3_600_000)
  expect(mocks.heatmap).toHaveBeenCalledTimes(2)
  await page.unmount()
})

test("the live heatmap whose first answer is a 500 shows after 15 s", async () => {
  mocks.heatmap.mockReturnValueOnce(answered(500)).mockReturnValue(slices)
  const page = await mount()
  await page.connect()
  expect(page.shown()).toEqual([])
  await page.pass(15_000)
  expect(page.shown()[0]).toEqual(["14:20:00", 7])
  await page.unmount()
})

test("a heatmap answered 401 opens sign-in and is not asked for again", async () => {
  const opened = pagesOpened()
  mocks.heatmap.mockReturnValue(answered(401))
  const page = await mount(TODAY)
  await page.pass(3_600_000)
  expect(mocks.heatmap).toHaveBeenCalledTimes(1)
  expect(opened).toHaveLength(1)
  expect(opened[0]).toMatch(/^\/sign-in\?redirect=/)
  await page.unmount()
})

test("a reconnect's ask for the live heatmap stops the older one's", async () => {
  mocks.heatmap.mockReturnValueOnce(answered(500)).mockReturnValue(Effect.never)
  const page = await mount()
  await page.connect()
  await page.connect()
  expect(mocks.heatmap).toHaveBeenCalledTimes(2)
  await page.pass(3_600_000)
  expect(mocks.heatmap).toHaveBeenCalledTimes(2)
  await page.unmount()
})

test("leaving the page stops the heatmap's waiting ask", async () => {
  mocks.heatmap.mockReturnValue(answered(500))
  const page = await mount(TODAY)
  await page.unmount()
  await page.pass(3_600_000)
  expect(mocks.heatmap).toHaveBeenCalledTimes(1)
})

// How a heatmap that always fails so is asked for in an hour: the first ask,
// then 8 more, 15 s apart, or none when asking again can't help.
test.each([
  ["a 503", answered(503), 9],
  ["no answer from the Worker", unreached, 9],
  ["an answer that breaks off", cutShort, 9],
  ["a 400", answered(400), 1],
  ["a 403", answered(403), 1],
  ["a body that doesn't decode", decodeRecordedHeatmap("{}"), 1],
])(
  "a heatmap that keeps failing with %s stops being asked for",
  async (_, failed, asks) => {
    mocks.heatmap.mockReturnValue(
      Effect.andThen(failed, Effect.succeed(Option.none()))
    )
    const page = await mount(TODAY)
    await page.pass(120_000)
    expect(mocks.heatmap).toHaveBeenCalledTimes(asks)
    await page.pass(3_600_000)
    expect(mocks.heatmap).toHaveBeenCalledTimes(asks)
    await page.unmount()
  }
)
