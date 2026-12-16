// @vitest-environment happy-dom
import type * as Client from "@workspace/client"
import { clientRuntime } from "@workspace/client"
import {
  StockCode,
  WibDate,
  type BookChunk,
  type Candle,
  type OrderBook,
  type RecordedCandles,
  type RecordedDay,
  MINUTE_MS,
} from "@workspace/relay"
import { DateTime, Effect, Option } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { beforeEach, expect, test, vi } from "vitest"

import { makeCandleStore } from "@/components/market-live/candle-store"
import { makeBookFiguresStore } from "@/components/market-live/book-figures-store"
import { makeDayStateStore } from "@/components/market-live/day-state-store"
import { makeOrderBookStore } from "@/components/market-live/order-book-store"
import { useRecordedDay } from "@/components/market-live/recorded-day"
import { makeReplayCursor } from "@/components/market-live/replay-cursor"
import { replayDay } from "@/lib/replay"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mocks = vi.hoisted(() => ({
  bookChunk:
    vi.fn<
      (minute: DateTime.Utc) => Effect.Effect<Option.Option<BookChunk>, unknown>
    >(),
  // Each day's candles of a code; none unless a test sets them.
  candles: new Map<string, RecordedCandles>(),
  candlesAsked: [] as Array<string>,
  strip: [] as Array<RecordedDay>,
  stripAsked: 0,
}))

// The recorded day's GETs, answered here.
vi.mock("@workspace/client", async (importOriginal) => ({
  ...(await importOriginal<typeof Client>()),
  fetchRecordedGaps: () => Effect.succeed([]),
  fetchDayStrip: () =>
    Effect.sync(() => {
      mocks.stripAsked += 1
      return mocks.strip
    }),
  fetchRecordedCandles: (day: WibDate, code: StockCode) =>
    Effect.sync(() => {
      mocks.candlesAsked.push(`${day} ${code}`)
      return Option.fromNullishOr(mocks.candles.get(`${day} ${code}`))
    }),
  fetchRecordedBookChunk: (
    _day: WibDate,
    _code: StockCode,
    minute: DateTime.Utc
  ) => mocks.bookChunk(minute),
}))

beforeEach(() => {
  mocks.candles.clear()
  mocks.candlesAsked.length = 0
  mocks.strip.length = 0
  mocks.stripAsked = 0
  mocks.bookChunk.mockImplementation(() => Effect.succeed(Option.none()))
})

const BBCA = StockCode.make("BBCA")
const DAY = WibDate.make("2026-11-09")

const bookOf = (minute: number): OrderBook => ({
  _tag: "OrderBook",
  code: BBCA,
  bids: [{ price: 9_000, lots: 1, orders: 1 }],
  offers: [],
  bidLots: 1,
  offerLots: 0,
  at: DateTime.makeUnsafe(minute),
  provenance: "Stockbit",
})

// A minute's chunk: its book at its start, and no delta.
const chunkOf = (minute: number): BookChunk => ({
  code: BBCA,
  minute: DateTime.makeUnsafe(minute),
  start: bookOf(minute),
  deltas: [],
})

// The hook over `cursor`, filling `book`; returns the unmount.
const mount = async (
  cursor: Effect.Success<ReturnType<typeof makeReplayCursor>>,
  book: Effect.Success<ReturnType<typeof makeOrderBookStore>>,
  stores = {
    dayStates: clientRuntime.runSync(makeDayStateStore()),
    bookFigures: clientRuntime.runSync(makeBookFiguresStore()),
  },
  watchlist: ReadonlyArray<StockCode> = [],
  selected = BBCA
) => {
  const candles = Effect.runSync(makeCandleStore(selected))
  function Harness() {
    useRecordedDay({
      day: DAY,
      cursor,
      selected,
      watchlist,
      candles,
      book,
      ...stores,
    })
    return null
  }
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  await act<void>(() => root.render(<Harness />))
  return () => act(() => root.unmount())
}

test("a book chunk whose load failed is asked for again when the cursor visits its minute again", async () => {
  const cursor = Effect.runSync(
    Effect.flatMap(replayDay(DAY, []), makeReplayCursor)
  )
  const closeMinute = Math.floor(cursor.state().at / MINUTE_MS) * MINUTE_MS
  // The close minute's chunk: the relay's first answer fails, the next is the
  // chunk; any other minute has no book.
  let closeAsked = 0
  mocks.bookChunk.mockImplementation((minute) => {
    if (DateTime.toEpochMillis(minute) !== closeMinute)
      return Effect.succeed(Option.none())
    closeAsked += 1
    return closeAsked === 1
      ? Effect.fail("recorded day not served")
      : Effect.succeed(Option.some(chunkOf(closeMinute)))
  })
  const book = Effect.runSync(makeOrderBookStore(BBCA))
  const unmount = await mount(cursor, book)
  await vi.waitFor(() => expect(closeAsked).toBe(1))
  expect(book.book()).toBeUndefined()

  // Away to the minute before, then back.
  act(() => cursor.seek(closeMinute - MINUTE_MS))
  act(() => cursor.seek(closeMinute))
  await vi.waitFor(() => expect(book.book()?._tag).toBe("OrderBook"))
  expect(closeAsked).toBe(2)
  unmount()
})

test("the cursor on a minute whose chunk hasn't answered shows no book, the last minute's included after its load failed", async () => {
  const cursor = Effect.runSync(
    Effect.flatMap(replayDay(DAY, []), makeReplayCursor)
  )
  const closeMinute = Math.floor(cursor.state().at / MINUTE_MS) * MINUTE_MS
  const earlier = closeMinute - MINUTE_MS
  // The close minute's chunk answers; the minute before never does.
  let earlierAsked = 0
  mocks.bookChunk.mockImplementation((minute) => {
    const at = DateTime.toEpochMillis(minute)
    if (at === closeMinute)
      return Effect.succeed(Option.some(chunkOf(closeMinute)))
    if (at !== earlier) return Effect.succeed(Option.none())
    earlierAsked += 1
    return Effect.fail("recorded day not served")
  })
  const book = Effect.runSync(makeOrderBookStore(BBCA))
  const unmount = await mount(cursor, book)
  await vi.waitFor(() => expect(book.book()?._tag).toBe("OrderBook"))

  act(() => cursor.seek(earlier))
  expect(book.book()).toBeUndefined()
  await vi.waitFor(() => expect(earlierAsked).toBe(1))
  // Paused on the minute, the failed load leaves nothing shown.
  await vi.waitFor(() => expect(mocks.bookChunk).toHaveBeenCalledTimes(2))
  expect(book.book()).toBeUndefined()
  unmount()
})

const TLKM = StockCode.make("TLKM")

// `code`'s candle at `wib` (HH:MM) on `day`.
const candleAt = (
  day: WibDate,
  wib: string,
  figures: Partial<Candle> = {}
): Candle => ({
  code: BBCA,
  minute: DateTime.makeUnsafe(`${day}T${wib}:00+07:00`),
  open: 9_000,
  high: 9_000,
  low: 9_000,
  close: 9_000,
  volume: 10,
  value: 9_000_000,
  buyValue: 0,
  sellValue: 0,
  frequency: 1,
  ...figures,
})

const at = (wib: string) => Date.parse(`${DAY}T${wib}+07:00`)

// The 5 recorded days before DAY: BBCA traded 10 lots at 09:00 on each, so
// its baseline holds 10 lots from 09:00 on. The strip lists a later day too.
const EARLIER = [
  "2026-11-02",
  "2026-11-03",
  "2026-11-04",
  "2026-11-05",
  "2026-11-06",
].map((day) => WibDate.make(day))

const recordDays = () => {
  for (const day of [...EARLIER, WibDate.make("2026-11-10")])
    mocks.candles.set(`${day} ${BBCA}`, {
      code: BBCA,
      candles: [candleAt(day, "09:00")],
    })
  mocks.strip.push(
    ...[...EARLIER, DAY, WibDate.make("2026-11-10")]
      .reverse()
      .map((day) => ({ day, trades: 1, gap: false }))
  )
  const shown: RecordedCandles = {
    code: BBCA,
    previousClose: 8_900,
    candles: [
      candleAt(DAY, "09:00"),
      candleAt(DAY, "09:01", {
        volume: 30,
        value: 27_150_000,
        buyValue: 18_100_000,
        sellValue: 9_050_000,
      }),
    ],
  }
  mocks.candles.set(`${DAY} ${BBCA}`, shown)
  mocks.candles.set(`${DAY} ${TLKM}`, {
    code: TLKM,
    candles: [{ ...candleAt(DAY, "09:00"), code: TLKM }],
  })
}

// A Day state store and a book figures store whose rows and figures are
// read, as the books read them: the code stores apply changes only while
// subscribed.
const watchedStores = () => {
  const dayStates = clientRuntime.runSync(makeDayStateStore())
  const bookFigures = clientRuntime.runSync(makeBookFiguresStore())
  dayStates.subscribe(() => {})
  bookFigures.subscribe(() => {})
  return { dayStates, bookFigures }
}

const figuresOf = (stores: ReturnType<typeof watchedStores>, code: StockCode) =>
  stores.bookFigures.getSnapshot().get(code)

test("the selected code's book figures follow the cursor, with its baseline from the days before", async () => {
  recordDays()
  const cursor = Effect.runSync(
    Effect.flatMap(replayDay(DAY, []), makeReplayCursor)
  )
  const book = Effect.runSync(makeOrderBookStore(BBCA))
  const stores = watchedStores()
  const unmount = await mount(cursor, book, stores, [TLKM])
  act(() => cursor.seek(at("09:00:30")))
  await vi.waitFor(() =>
    expect(figuresOf(stores, BBCA)).toEqual({
      code: BBCA,
      value: 9_000_000,
      volume: 10,
      buyValue: 0,
      sellValue: 0,
      baselineVolume: 10,
    })
  )
  act(() => cursor.seek(at("09:01:30")))
  await vi.waitFor(() =>
    expect(figuresOf(stores, BBCA)).toEqual({
      code: BBCA,
      value: 36_150_000,
      volume: 40,
      buyValue: 18_100_000,
      sellValue: 9_050_000,
      baselineVolume: 10,
    })
  )
  // Watched books stay live only: a watchlist code gets its row, no figures.
  expect(stores.dayStates.getSnapshot().get(TLKM)).toMatchObject({ volume: 10 })
  expect(figuresOf(stores, TLKM)).toBeUndefined()
  unmount()
})

test("the earlier days' candles are asked for once, however the cursor moves", async () => {
  recordDays()
  const cursor = Effect.runSync(
    Effect.flatMap(replayDay(DAY, []), makeReplayCursor)
  )
  const book = Effect.runSync(makeOrderBookStore(BBCA))
  const stores = watchedStores()
  const unmount = await mount(cursor, book, stores)
  await vi.waitFor(() =>
    expect(figuresOf(stores, BBCA)?.baselineVolume).toBe(10)
  )
  for (let minute = 0; minute < 30; minute++)
    act(() => cursor.seek(at("09:00:00") + minute * MINUTE_MS))
  await vi.waitFor(() => expect(figuresOf(stores, BBCA)?.volume).toBe(40))
  const earlier = mocks.candlesAsked.filter((asked) => !asked.startsWith(DAY))
  expect([...earlier].sort()).toEqual(EARLIER.map((day) => `${day} ${BBCA}`))
  unmount()
})

test("a code the day didn't record shows no figures, not the ones held before", async () => {
  mocks.strip.push({ day: DAY, trades: 1, gap: false })
  const cursor = Effect.runSync(
    Effect.flatMap(replayDay(DAY, []), makeReplayCursor)
  )
  const book = Effect.runSync(makeOrderBookStore(BBCA))
  const stores = watchedStores()
  // Live figures held before the day was chosen.
  stores.bookFigures.replace([
    { code: BBCA, value: 1, volume: 1, buyValue: 1, sellValue: 0 },
  ])
  await vi.waitFor(() => expect(figuresOf(stores, BBCA)).toBeDefined())
  const unmount = await mount(cursor, book, stores)
  await vi.waitFor(() => expect(mocks.candlesAsked).toContain(`${DAY} ${BBCA}`))
  await vi.waitFor(() => expect(figuresOf(stores, BBCA)).toBeUndefined())
  unmount()
})

test("an index asks for no earlier day, as it has no book figures to compare", async () => {
  const IHSG = StockCode.make("IHSG")
  for (const day of [...EARLIER, DAY])
    mocks.candles.set(`${day} ${IHSG}`, {
      code: IHSG,
      candles: [{ ...candleAt(day, "09:00"), code: IHSG }],
    })
  mocks.strip.push(
    ...[...EARLIER, DAY]
      .reverse()
      .map((day) => ({ day, trades: 1, gap: false }))
  )
  const cursor = Effect.runSync(
    Effect.flatMap(replayDay(DAY, []), makeReplayCursor)
  )
  const book = Effect.runSync(makeOrderBookStore(IHSG))
  const stores = watchedStores()
  const unmount = await mount(cursor, book, stores, [], IHSG)
  await vi.waitFor(() =>
    expect(stores.dayStates.getSnapshot().get(IHSG)).toBeDefined()
  )
  // Every load the day started has run its course.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  expect(mocks.stripAsked).toBe(0)
  expect(mocks.candlesAsked.filter((asked) => !asked.startsWith(DAY))).toEqual(
    []
  )
  expect(figuresOf(stores, IHSG)).toBeUndefined()
  unmount()
})
