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
  type RelayGap,
  MINUTE_MS,
} from "@workspace/relay"
import { DateTime, Deferred, Effect, Option } from "effect"
import { act, useMemo } from "react"
import { createRoot } from "react-dom/client"
import { beforeEach, expect, test, vi } from "vitest"

import { makeCandleStore } from "@/components/market-live/candle-store"
import { makeBookFiguresStore } from "@/components/market-live/book-figures-store"
import { makeDayStateStore } from "@/components/market-live/day-state-store"
import { makeOrderBookStore } from "@/components/market-live/order-book-store"
import { useRecordedDay } from "@/components/market-live/recorded-day"
import { makeReplayCursor } from "@/components/market-live/replay-cursor"
import { dayStateAt } from "@/lib/recorded-day"
import { replayDay } from "@/lib/replay"

import { answered } from "../recorded-answer"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mocks = vi.hoisted(() => ({
  bookChunk:
    vi.fn<
      (minute: DateTime.Utc) => Effect.Effect<Option.Option<BookChunk>, unknown>
    >(),
  // Each day's candles of a code; none unless a test sets them.
  candles: new Map<string, RecordedCandles>(),
  // A day's Candles request of a code that answers some other way: it fails,
  // never answers, or answers when the test says.
  requests: new Map<
    string,
    Effect.Effect<Option.Option<RecordedCandles>, unknown>
  >(),
  candlesAsked: [] as Array<string>,
  // Each day's Gaps request; a day without one has no relay gap.
  gaps: new Map<string, Effect.Effect<ReadonlyArray<RelayGap>, unknown>>(),
  strip: [] as Array<RecordedDay>,
  stripAsked: 0,
}))

// The recorded day's GETs, answered here.
vi.mock("@workspace/client", async (importOriginal) => ({
  ...(await importOriginal<typeof Client>()),
  fetchRecordedGaps: (day: WibDate) =>
    Effect.suspend(() => mocks.gaps.get(day) ?? Effect.succeed([])),
  fetchDayStrip: () =>
    Effect.sync(() => {
      mocks.stripAsked += 1
      return mocks.strip
    }),
  fetchRecordedCandles: (day: WibDate, code: StockCode) =>
    Effect.suspend(() => {
      mocks.candlesAsked.push(`${day} ${code}`)
      return (
        mocks.requests.get(`${day} ${code}`) ??
        Effect.succeed(
          Option.fromNullishOr(mocks.candles.get(`${day} ${code}`))
        )
      )
    }),
  fetchRecordedBookChunk: (
    _day: WibDate,
    _code: StockCode,
    minute: DateTime.Utc
  ) => mocks.bookChunk(minute),
}))

beforeEach(() => {
  mocks.candles.clear()
  mocks.requests.clear()
  mocks.gaps.clear()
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

// A replay context: what the page hands the hook. No day is the live day.
interface Shown {
  readonly day: WibDate | undefined
  readonly selected: StockCode
  readonly watchlist?: ReadonlyArray<StockCode>
}

const cursorOf = (day: WibDate) =>
  Effect.runSync(Effect.flatMap(replayDay(day, []), makeReplayCursor))

// The hook over one replay context after another, as a page that keeps its
// stores would show them: one Day state store and one book figures store for
// all of them, a cursor per day, and a candle store and a book per selected
// code. `show` moves to the next context; `cursor` is a day's, and `gaps`
// the relay gaps the hook last returned.
const mountShown = async (
  stores: ReturnType<typeof watchedStores>,
  first: Shown
) => {
  const cursors = new Map<WibDate, ReturnType<typeof cursorOf>>()
  const cursor = (day: WibDate) => {
    const held = cursors.get(day) ?? cursorOf(day)
    cursors.set(day, held)
    return held
  }
  function Harness({ day, selected, watchlist = [] }: Shown) {
    const candles = useMemo(
      () => Effect.runSync(makeCandleStore(selected)),
      [selected]
    )
    const book = useMemo(
      () => Effect.runSync(makeOrderBookStore(selected)),
      [selected]
    )
    returned.gaps = useRecordedDay({
      day,
      cursor: day === undefined ? undefined : cursor(day),
      selected,
      watchlist,
      candles,
      book,
      ...stores,
    })
    return null
  }
  const returned: { gaps: ReadonlyArray<RelayGap> } = { gaps: [] }
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  const show = (shown: Shown) =>
    act<void>(() => root.render(<Harness {...shown} />))
  await show(first)
  return {
    show,
    cursor,
    gaps: () => returned.gaps,
    unmount: () => act(() => root.unmount()),
  }
}

const NEXT = WibDate.make("2026-11-10")
const BBRI = StockCode.make("BBRI")

const rowOf = (stores: ReturnType<typeof watchedStores>, code: StockCode) =>
  stores.dayStates.getSnapshot().get(code)

// Figures and a row of `code` the stores hold from another replay context:
// the live day's, as the viewer socket left them.
const hold = async (
  stores: ReturnType<typeof watchedStores>,
  code: StockCode
) => {
  stores.bookFigures.replace([
    { code, value: 1, volume: 1, buyValue: 1, sellValue: 0 },
  ])
  const row = Effect.runSync(
    dayStateAt(
      { code, candles: [{ ...candleAt(DAY, "09:00"), code }] },
      DateTime.makeUnsafe(at("09:00:30"))
    )
  )
  stores.dayStates.replace(row === undefined ? [] : [row])
  await vi.waitFor(() => {
    expect(figuresOf(stores, code)).toBeDefined()
    expect(rowOf(stores, code)).toBeDefined()
  })
}

// Long enough for every load a context started to have run its course.
const settled = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 50)))

// A Candles request that fails, and one that hasn't answered.
const UNANSWERED = [
  ["fails", Effect.fail("recorded day not served")],
  ["hasn't answered", Effect.never],
] as const

test.each(UNANSWERED)(
  "a day chosen from the live day shows none of the live figures and rows while its Candles request %s",
  async (_, request) => {
    const stores = watchedStores()
    await hold(stores, BBCA)
    mocks.requests.set(`${DAY} ${BBCA}`, request)
    const { unmount } = await mountShown(stores, { day: DAY, selected: BBCA })
    await vi.waitFor(() => {
      expect(figuresOf(stores, BBCA)).toBeUndefined()
      expect(rowOf(stores, BBCA)).toBeUndefined()
    })
    await settled()
    expect(figuresOf(stores, BBCA)).toBeUndefined()
    expect(rowOf(stores, BBCA)).toBeUndefined()
    unmount()
  }
)

test.each(UNANSWERED)(
  "another day chosen shows none of the first day's figures and rows while its Candles request %s",
  async (_, request) => {
    recordDays()
    const stores = watchedStores()
    const { show, unmount } = await mountShown(stores, {
      day: DAY,
      selected: BBCA,
      watchlist: [TLKM],
    })
    await vi.waitFor(() => {
      expect(figuresOf(stores, BBCA)?.volume).toBe(40)
      expect(rowOf(stores, TLKM)).toBeDefined()
    })
    mocks.requests.set(`${NEXT} ${BBCA}`, request)
    mocks.requests.set(`${NEXT} ${TLKM}`, request)
    await show({ day: NEXT, selected: BBCA, watchlist: [TLKM] })
    await vi.waitFor(() => {
      expect(figuresOf(stores, BBCA)).toBeUndefined()
      expect(rowOf(stores, BBCA)).toBeUndefined()
      expect(rowOf(stores, TLKM)).toBeUndefined()
    })
    await settled()
    expect(figuresOf(stores, BBCA)).toBeUndefined()
    expect(rowOf(stores, BBCA)).toBeUndefined()
    unmount()
  }
)

test.each(UNANSWERED)(
  "another code chosen on the day drops the first code's figures, and the watchlist's rows keep following the cursor, while its Candles request %s",
  async (_, request) => {
    recordDays()
    mocks.candles.set(`${DAY} ${TLKM}`, {
      code: TLKM,
      candles: [
        { ...candleAt(DAY, "09:00"), code: TLKM },
        { ...candleAt(DAY, "09:01"), code: TLKM, volume: 5 },
      ],
    })
    const stores = watchedStores()
    const { show, cursor, unmount } = await mountShown(stores, {
      day: DAY,
      selected: BBCA,
      watchlist: [TLKM],
    })
    act(() => cursor(DAY).seek(at("09:00:30")))
    await vi.waitFor(() => {
      expect(figuresOf(stores, BBCA)?.volume).toBe(10)
      expect(rowOf(stores, TLKM)?.volume).toBe(10)
    })
    mocks.requests.set(`${DAY} ${BBRI}`, request)
    await show({ day: DAY, selected: BBRI, watchlist: [TLKM] })
    await vi.waitFor(() => {
      expect(figuresOf(stores, BBCA)).toBeUndefined()
      expect(rowOf(stores, BBCA)).toBeUndefined()
    })
    // The cursor moves on: no row stays at the minute the code was chosen.
    act(() => cursor(DAY).seek(at("09:01:30")))
    await vi.waitFor(() => expect(rowOf(stores, TLKM)?.volume).toBe(15))
    expect(figuresOf(stores, BBRI)).toBeUndefined()
    expect(rowOf(stores, BBRI)).toBeUndefined()
    unmount()
  }
)

test("a watchlist code whose Candles request fails costs only its own row", async () => {
  recordDays()
  mocks.requests.set(`${DAY} ${TLKM}`, Effect.fail("recorded day not served"))
  const stores = watchedStores()
  const { unmount } = await mountShown(stores, {
    day: DAY,
    selected: BBCA,
    watchlist: [TLKM],
  })
  await vi.waitFor(() => {
    expect(figuresOf(stores, BBCA)?.volume).toBe(40)
    expect(rowOf(stores, BBCA)?.volume).toBe(40)
  })
  expect(rowOf(stores, TLKM)).toBeUndefined()
  unmount()
})

// The day's candles are asked for side by side (`makeLoads`): were one load to
// stop the others, only the last code's row would show.
test("codes whose Candles answers are out at once each get their row, the selected code's figures too", async () => {
  recordDays()
  for (const code of [BBCA, TLKM])
    mocks.requests.set(
      `${DAY} ${code}`,
      Effect.delay(
        Effect.sync(() =>
          Option.fromNullishOr(mocks.candles.get(`${DAY} ${code}`))
        ),
        20
      )
    )
  const stores = watchedStores()
  const { unmount } = await mountShown(stores, {
    day: DAY,
    selected: BBCA,
    watchlist: [TLKM],
  })
  await settled()
  await settled()
  expect(rowOf(stores, TLKM)?.volume).toBe(10)
  expect(rowOf(stores, BBCA)?.volume).toBe(40)
  expect(figuresOf(stores, BBCA)?.volume).toBe(40)
  unmount()
})

test("the chart's candles and the relay gaps whose first answers are 500 land after 15 s, the figures' own asks left to the cursor", async () => {
  recordDays()
  const gap = {
    from: DateTime.makeUnsafe(at("10:05:00")),
    to: DateTime.makeUnsafe(at("10:20:00")),
  }
  mocks.requests.set(`${DAY} ${BBCA}`, answered(500))
  mocks.gaps.set(DAY, answered(500))
  vi.useFakeTimers()
  const candles = Effect.runSync(makeCandleStore(BBCA))
  const drawn = vi.spyOn(candles, "apply")
  const cursor = cursorOf(DAY)
  const book = Effect.runSync(makeOrderBookStore(BBCA))
  const stores = watchedStores()
  const watchlist: ReadonlyArray<StockCode> = []
  let gaps: ReadonlyArray<RelayGap> = []
  function Harness() {
    gaps = useRecordedDay({
      day: DAY,
      cursor,
      selected: BBCA,
      watchlist,
      candles,
      book,
      ...stores,
    })
    return null
  }
  const root = createRoot(document.createElement("div"))
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  try {
    await act(async () => root.render(<Harness />))
    await pass(20)
    const asked = () =>
      mocks.candlesAsked.filter((each) => each === `${DAY} ${BBCA}`).length
    // The chart's ask and the figures'.
    expect(asked()).toBe(2)
    mocks.requests.delete(`${DAY} ${BBCA}`)
    mocks.gaps.set(DAY, Effect.succeed([gap]))
    await pass(15_000)
    expect(drawn).toHaveBeenCalledTimes(1)
    expect(gaps).toEqual([gap])
    expect(asked()).toBe(3)
    expect(figuresOf(stores, BBCA)).toBeUndefined()
  } finally {
    await act(async () => root.unmount())
    vi.useRealTimers()
  }
})

test("a book chunk answered 500 is asked for again by the cursor alone", async () => {
  mocks.bookChunk.mockImplementation(() => answered(500))
  vi.useFakeTimers()
  try {
    const cursor = cursorOf(DAY)
    const unmount = await mount(
      cursor,
      Effect.runSync(makeOrderBookStore(BBCA))
    )
    await act(() => vi.advanceTimersByTimeAsync(3_600_000))
    expect(mocks.bookChunk).toHaveBeenCalledTimes(1)
    unmount()
  } finally {
    vi.useRealTimers()
  }
})

test("a code whose Candles request failed is asked for again at the cursor's next minute", async () => {
  recordDays()
  mocks.requests.set(`${DAY} ${BBCA}`, Effect.fail("recorded day not served"))
  const stores = watchedStores()
  const { cursor, unmount } = await mountShown(stores, {
    day: DAY,
    selected: BBCA,
  })
  await vi.waitFor(() => expect(mocks.candlesAsked).toContain(`${DAY} ${BBCA}`))
  await settled()
  expect(figuresOf(stores, BBCA)).toBeUndefined()
  mocks.requests.delete(`${DAY} ${BBCA}`)
  act(() => cursor(DAY).seek(at("09:00:30")))
  await vi.waitFor(() => expect(figuresOf(stores, BBCA)?.volume).toBe(10))
  unmount()
})

test("the live day chosen from a recorded day shows none of the day's figures and rows", async () => {
  recordDays()
  const stores = watchedStores()
  const { show, unmount } = await mountShown(stores, {
    day: DAY,
    selected: BBCA,
    watchlist: [TLKM],
  })
  await vi.waitFor(() => {
    expect(figuresOf(stores, BBCA)?.volume).toBe(40)
    expect(rowOf(stores, TLKM)).toBeDefined()
  })
  await show({ day: undefined, selected: BBCA, watchlist: [TLKM] })
  await vi.waitFor(() => {
    expect(figuresOf(stores, BBCA)).toBeUndefined()
    expect(rowOf(stores, BBCA)).toBeUndefined()
    expect(rowOf(stores, TLKM)).toBeUndefined()
  })
  unmount()
})

// The first day's Candles land after the next day is chosen: in the same
// turn as the switch, and once the next day's figures show.
test.each(["as the next day is chosen", "after the next day's figures show"])(
  "a day's Candles answer landing %s never shows under the next day",
  async (when) => {
    recordDays()
    const late = Deferred.makeUnsafe<Option.Option<RecordedCandles>>()
    const first = Option.fromNullishOr(mocks.candles.get(`${DAY} ${BBCA}`))
    const land = () => void Deferred.doneUnsafe(late, Effect.succeed(first))
    mocks.requests.set(`${DAY} ${BBCA}`, Deferred.await(late))
    const stores = watchedStores()
    const { show, cursor, unmount } = await mountShown(stores, {
      day: DAY,
      selected: BBCA,
    })
    await vi.waitFor(() =>
      expect(mocks.candlesAsked).toContain(`${DAY} ${BBCA}`)
    )
    if (when === "as the next day is chosen") land()
    await show({ day: NEXT, selected: BBCA })
    // The next day's own: 10 lots at 09:00.
    await vi.waitFor(() => expect(figuresOf(stores, BBCA)?.volume).toBe(10))
    land()
    // The first day's cursor moves, as one left playing would.
    act(() => cursor(DAY).seek(at("09:00:30")))
    await settled()
    expect(figuresOf(stores, BBCA)?.volume).toBe(10)
    expect(rowOf(stores, BBCA)?.volume).toBe(10)
    unmount()
  }
)

test("a code's Candles answer landing after another code is chosen shows no figures of the code left", async () => {
  recordDays()
  const late = Deferred.makeUnsafe<Option.Option<RecordedCandles>>()
  mocks.requests.set(`${DAY} ${BBCA}`, Deferred.await(late))
  const stores = watchedStores()
  const { show, cursor, unmount } = await mountShown(stores, {
    day: DAY,
    selected: BBCA,
  })
  await vi.waitFor(() => expect(mocks.candlesAsked).toContain(`${DAY} ${BBCA}`))
  await show({ day: DAY, selected: TLKM })
  await vi.waitFor(() => expect(rowOf(stores, TLKM)).toBeDefined())
  Deferred.doneUnsafe(
    late,
    Effect.succeed(Option.fromNullishOr(mocks.candles.get(`${DAY} ${BBCA}`)))
  )
  act(() => cursor(DAY).seek(at("09:01:30")))
  await settled()
  expect(figuresOf(stores, BBCA)).toBeUndefined()
  expect(rowOf(stores, BBCA)).toBeUndefined()
  unmount()
})

test.each(UNANSWERED)(
  "another day chosen shows none of the first day's relay gaps while its Gaps request %s",
  async (_, request) => {
    const gap: RelayGap = {
      from: DateTime.makeUnsafe(at("10:00:00")),
      to: DateTime.makeUnsafe(at("10:05:00")),
    }
    mocks.gaps.set(DAY, Effect.succeed([gap]))
    mocks.gaps.set(NEXT, request)
    const stores = watchedStores()
    const { show, gaps, unmount } = await mountShown(stores, {
      day: DAY,
      selected: BBCA,
    })
    await vi.waitFor(() => expect(gaps()).toEqual([gap]))
    await show({ day: NEXT, selected: BBCA })
    expect(gaps()).toEqual([])
    await settled()
    expect(gaps()).toEqual([])
    unmount()
  }
)
