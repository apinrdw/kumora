// A recorded day at its replay cursor (spec apinrdw/kumora#138, "Closed
// market and recorded days", "Recorded day loads"): the day's GETs fill the
// same stores the viewer socket fills live, so the chart, watchlist, order
// book and tape render unchanged, each read as of the cursor.
import {
  clientRuntime,
  fetchDayStrip,
  fetchRecordedBookChunk,
  fetchRecordedCandles,
  fetchRecordedGaps,
  fetchRecordedTape,
  makeBrokerCodesFollower,
  makeNewestWins,
  type RecordedTradeCodes,
} from "@workspace/client"
import {
  bookAt,
  marketPhases,
  type BookChunk,
  type BookEvent,
  type MarketPhase,
  type RecordedCandles,
  type RelayGap,
  type RunningTrade,
  type StockCode,
  type WibDate,
  MINUTE_MS,
} from "@workspace/relay"
import { DateTime, Effect, Fiber, Option, Predicate, Semaphore } from "effect"
import type { HttpClient } from "effect/http/HttpClient"
import { useEffect, useMemo, useState } from "react"

import { KStatusPill } from "@/components/k/status-pill"
import type {
  OrderQueueLevel,
  ShownLevel,
} from "@/components/order-queue/order-queue-panel"
import { isIndex } from "@/lib/bubbles"
import { dayLabel, tapeTime } from "@/lib/format"
import { bookFiguresAt, dayStateAt, earlierBaseline } from "@/lib/recorded-day"
import type { VolumeBaseline } from "@/lib/volume-baseline"
import { TAPE_INTERVAL_MS, gapAt, replayDay, tapeInstant } from "@/lib/replay"

import type { CandleStore } from "./candle-store"
import type { BookFiguresStore } from "./book-figures-store"
import type { DayStateStore } from "./day-state-store"
import type { HeatmapStore } from "./heatmap-store"
import { useHeatmapNotRecorded } from "./use-heatmap"
import { TAPE_HEIGHT, TapeSection } from "./live-tape"
import { PhaseLabel } from "./market-conditions"
import { OrderBookPanel } from "./order-book-panel"
import type { OrderBookStore } from "./order-book-store"
import { makeReplayCursor, useReplay, type ReplayCursor } from "./replay-cursor"
import { signInAgain } from "./sign-in-again"
import { TapeList, useFramedTape } from "./tape-list"

// The book frame follows the cursor in quarter seconds, the
// relay's book delta cadence; finer redraws would show the same frame.
const BOOK_STEP_MS = 250

// The loads one effect started, each stopped when the effect cleans up; a
// 401 sends the visitor to sign in.
function makeLoads() {
  const fibers = new Set<Fiber.Fiber<void>>()
  return {
    run: (load: Effect.Effect<void, unknown, HttpClient>) => {
      const fiber = clientRuntime.runFork(
        load.pipe(
          Effect.catchIf(
            (error) => Predicate.isTagged(error, "SignInRequired"),
            () => signInAgain
          ),
          Effect.catchCause((cause) =>
            Effect.logWarning("Recorded day not loaded", cause)
          )
        )
      )
      fibers.add(fiber)
      fiber.addObserver(() => fibers.delete(fiber))
    },
    stop: () => {
      clientRuntime.runFork(Fiber.interruptAll([...fibers]))
    },
  }
}

// Runs one load until the effect that started it cleans up.
export const runLoad = (load: Effect.Effect<void, unknown, HttpClient>) => {
  const loads = makeLoads()
  loads.run(load)
  return loads.stop
}

// Calls `listener` now and whenever `key` of the cursor changes.
function onCursorKey(
  cursor: ReplayCursor,
  key: (at: number) => number,
  listener: () => void
) {
  let last: number | undefined
  const check = () => {
    const next = key(cursor.state().at)
    if (next === last) return
    last = next
    listener()
  }
  check()
  return cursor.subscribe(check)
}

/** A recorded day's replay cursor, opened paused at its close. */
export function useReplayCursor(day: WibDate | undefined) {
  const cursor = useMemo(
    () =>
      day === undefined
        ? undefined
        : Effect.runSync(
            marketPhases(day).pipe(
              Effect.orElseSucceed(() => []),
              Effect.flatMap((phases) => replayDay(day, phases)),
              Effect.flatMap(makeReplayCursor)
            )
          ),
    [day]
  )
  useEffect(() => () => cursor?.dispose(), [cursor])
  return cursor
}

// The selected code's book frame in force at the cursor: the chunk of the
// cursor's minute, replayed to it, and no book until that minute is
// answered, so a minute's frame never shows under a cursor on another;
// during Play the next minute's chunk is fetched ahead. A minute is asked
// for once; a load that failed forgets its minute, so the cursor's next step
// or visit asks again.
function followBook(
  day: WibDate,
  selected: StockCode,
  cursor: ReplayCursor,
  book: OrderBookStore
) {
  const chunks = new Map<number, Option.Option<BookChunk>>()
  const asked = new Set<number>()
  const loads = makeLoads()
  const show = () => {
    const { at, playing } = cursor.state()
    const minute = Math.floor(at / MINUTE_MS) * MINUTE_MS
    const chunk = chunks.get(minute)
    book.replace(
      chunk !== undefined && Option.isSome(chunk)
        ? Effect.runSync(bookAt(chunk.value, DateTime.makeUnsafe(at)))
        : undefined
    )
    if (chunk === undefined) load(minute)
    if (playing) load(minute + MINUTE_MS)
  }
  const load = (minute: number) => {
    if (asked.has(minute)) return
    asked.add(minute)
    loads.run(
      Effect.gen(function* () {
        const chunk = yield* fetchRecordedBookChunk(
          day,
          selected,
          DateTime.makeUnsafe(minute)
        )
        chunks.set(minute, chunk)
        show()
      }).pipe(Effect.onError(() => Effect.sync(() => asked.delete(minute))))
    )
  }
  const stop = onCursorKey(cursor, (at) => Math.floor(at / BOOK_STEP_MS), show)
  return () => {
    stop()
    loads.stop()
  }
}

// The selected code's whole-day candles and footprints, onto the day's fresh
// store.
const loadCandles = (day: WibDate, selected: StockCode, candles: CandleStore) =>
  Effect.gen(function* () {
    const answer = yield* fetchRecordedCandles(day, selected)
    if (Option.isSome(answer))
      candles.apply({
        _tag: "Delta",
        at: yield* DateTime.now,
        tape: [],
        candles: answer.value.candles,
        footprints: answer.value.footprints ?? [],
      })
  })

// The selected code's volume baseline on `day`, from the recorded days
// before it, asked for once per day and code; none until it lands, or when
// it fails. An index has no book figures to compare, so it asks for nothing.
const makeEarlierBaseline = (day: WibDate, selected: StockCode) =>
  Effect.sync(() => {
    let baseline: VolumeBaseline | undefined
    const listeners = new Set<() => void>()
    return {
      get: () => baseline,
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
      load: () =>
        isIndex(selected)
          ? undefined
          : runLoad(
              Effect.gen(function* () {
                const strip = yield* fetchDayStrip()
                baseline = yield* earlierBaseline({
                  day,
                  code: selected,
                  recorded: strip.map((each) => each.day),
                  candles: (date) => fetchRecordedCandles(date, selected),
                })
                for (const listener of listeners) listener()
              })
            ),
    }
  })

type EarlierBaseline = Effect.Success<ReturnType<typeof makeEarlierBaseline>>

// How many of a day's Candles requests run at once.
const CANDLES_AT_ONCE = 4

// One recorded day's Candles answers by code: a code has none until its
// answer lands, and none when the day didn't record it. A code is asked for
// once; a request that failed forgets its code, so the next ask sends it
// again. A day's answers land here and nowhere else: what follows another
// day reads that day's holder, so it never shows these, however late they
// land.
const makeDayCandles = (day: WibDate) =>
  Effect.sync(() => {
    const answers = new Map<StockCode, RecordedCandles>()
    const asked = new Set<StockCode>()
    const listeners = new Set<() => void>()
    const loads = makeLoads()
    const atOnce = Semaphore.makeUnsafe(CANDLES_AT_ONCE)
    const load = (code: StockCode) =>
      Effect.gen(function* () {
        const answer = yield* atOnce.withPermits(1)(
          fetchRecordedCandles(day, code)
        )
        if (Option.isNone(answer)) return
        answers.set(code, answer.value)
        for (const listener of listeners) listener()
      }).pipe(Effect.onError(() => Effect.sync(() => asked.delete(code))))
    return {
      get: (code: StockCode) => answers.get(code),
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
      ask: (codes: ReadonlyArray<StockCode>) => {
        for (const code of codes) {
          if (asked.has(code)) continue
          asked.add(code)
          loads.run(load(code))
        }
      },
      stop: loads.stop,
    }
  })

type DayCandles = Effect.Success<ReturnType<typeof makeDayCandles>>

// The selected code's and each watchlist code's row at each minute of the
// cursor, and the selected code's book figures with it; a watched book stays
// live only. Every write replaces the stores with what this day's and this
// code's own holders (`candles`, `baseline`) hold: at once, before anything
// is asked for, then as each answer lands. So the stores never keep another
// day's or code's figures while a request is out, or after it failed. Each
// minute of the cursor asks again for a code whose request failed.
function followFigures(
  candles: DayCandles,
  codes: readonly [StockCode, ...Array<StockCode>],
  cursor: ReplayCursor,
  dayStates: DayStateStore,
  bookFigures: BookFiguresStore,
  baseline: EarlierBaseline
) {
  const show = () => {
    const at = DateTime.makeUnsafe(cursor.state().at)
    const shown = candles.get(codes[0])
    const figures =
      shown === undefined
        ? undefined
        : Effect.runSync(bookFiguresAt(shown, at, baseline.get()))
    dayStates.replace(
      codes.flatMap((code) => {
        const answer = candles.get(code)
        return answer === undefined
          ? []
          : (Effect.runSync(dayStateAt(answer, at)) ?? [])
      })
    )
    bookFigures.replace(figures === undefined ? [] : [figures])
  }
  const stops = [
    candles.subscribe(show),
    baseline.subscribe(show),
    onCursorKey(
      cursor,
      (at) => Math.floor(at / MINUTE_MS),
      () => {
        show()
        candles.ask(codes)
      }
    ),
  ]
  return () => {
    for (const stop of stops) stop()
  }
}

// The tape at the cursor, and its trades' broker codes asked for the same
// instant. Paused, each move asks at once; during Play at most 4 times a
// second. The newest answer asked for wins.
function followTape(
  cursor: ReplayCursor,
  replace: (trades: ReadonlyArray<RunningTrade>) => void,
  showCodes: (codes: RecordedTradeCodes) => void
) {
  const loads = makeLoads()
  const codes = Effect.runSync(
    makeBrokerCodesFollower(cursor.day.date, showCodes)
  )
  loads.run(codes.recheck)
  const newest = Effect.runSync(makeNewestWins)
  let askedAt = Number.NEGATIVE_INFINITY
  let timer: ReturnType<typeof setTimeout> | undefined
  const ask = () => {
    clearTimeout(timer)
    timer = undefined
    askedAt = performance.now()
    const at = DateTime.makeUnsafe(
      Effect.runSync(tapeInstant(cursor.day, cursor.state().at))
    )
    loads.run(newest(fetchRecordedTape(cursor.day.date, at), replace))
    loads.run(codes.ask(at))
  }
  const moved = () => {
    if (!cursor.state().playing) return ask()
    if (timer !== undefined) return
    const wait = askedAt + TAPE_INTERVAL_MS - performance.now()
    if (wait <= 0) ask()
    else timer = setTimeout(ask, wait)
  }
  const stop = onCursorKey(
    cursor,
    (at) => Effect.runSync(tapeInstant(cursor.day, at)),
    moved
  )
  return () => {
    stop()
    clearTimeout(timer)
    loads.stop()
  }
}

/**
 * Fills the stores with `day` at the cursor, when there is one: the selected
 * code's whole-day candles and its book frame in force, and its and each
 * watchlist code's Day state. Returns the day's relay gaps. `dayStates` and
 * `bookFigures` may hold another day's or the live day's figures: they show
 * none of them under `day`, and none of `day`'s once it is left.
 */
export function useRecordedDay({
  day,
  cursor,
  selected,
  watchlist,
  candles,
  book,
  dayStates,
  bookFigures,
}: {
  day: WibDate | undefined
  cursor: ReplayCursor | undefined
  selected: StockCode
  watchlist: ReadonlyArray<StockCode>
  candles: CandleStore
  book: OrderBookStore
  dayStates: DayStateStore
  bookFigures: BookFiguresStore
}): ReadonlyArray<RelayGap> {
  // Kept with the day they answer for, so another day shows none of them.
  const [held, setHeld] = useState<{
    readonly day: WibDate
    readonly gaps: ReadonlyArray<RelayGap>
  }>()
  useEffect(() => {
    if (day === undefined) return
    return runLoad(
      Effect.map(fetchRecordedGaps(day), (gaps) => setHeld({ day, gaps }))
    )
  }, [day])
  useEffect(() => {
    if (day === undefined) return
    return runLoad(loadCandles(day, selected, candles))
  }, [day, selected, candles])
  useEffect(() => {
    if (day === undefined || cursor === undefined) return
    return followBook(day, selected, cursor, book)
  }, [day, selected, cursor, book])
  // The selected code's figures head the chart.
  const watched = useMemo(
    (): readonly [StockCode, ...Array<StockCode>] => [
      selected,
      ...watchlist.filter((code) => code !== selected),
    ],
    [selected, watchlist]
  )
  const baseline = useMemo(
    () =>
      day === undefined
        ? undefined
        : Effect.runSync(makeEarlierBaseline(day, selected)),
    [day, selected]
  )
  useEffect(() => baseline?.load(), [baseline])
  const dayCandles = useMemo(
    () => (day === undefined ? undefined : Effect.runSync(makeDayCandles(day))),
    [day]
  )
  // Leaving the day stops its loads and takes its rows and figures off the
  // stores: the next day's are its own, and the live day's come from the
  // viewer socket.
  useEffect(() => {
    if (dayCandles === undefined) return
    return () => {
      dayCandles.stop()
      dayStates.replace([])
      bookFigures.replace([])
    }
  }, [dayCandles, dayStates, bookFigures])
  useEffect(() => {
    if (
      dayCandles === undefined ||
      cursor === undefined ||
      baseline === undefined
    )
      return
    return followFigures(
      dayCandles,
      watched,
      cursor,
      dayStates,
      bookFigures,
      baseline
    )
  }, [dayCandles, cursor, watched, dayStates, bookFigures, baseline])
  return held !== undefined && held.day === day ? held.gaps : NO_GAPS
}

const NO_GAPS: ReadonlyArray<RelayGap> = []
const NO_CODES: RecordedTradeCodes = new Map()

// The day's newest 200 trades at or before the cursor, with the relay gaps
// it has reached.
export function RecordedTape({
  cursor,
  gaps,
  selected,
  onSelect,
}: {
  cursor: ReplayCursor
  gaps: ReadonlyArray<RelayGap>
  selected: StockCode
  onSelect: (code: StockCode) => void
}) {
  const { tape, frame, replace } = useFramedTape()
  const [codes, setCodes] = useState<RecordedTradeCodes>(NO_CODES)
  useEffect(() => followTape(cursor, replace, setCodes), [cursor, replace])
  // The gaps that began by the cursor.
  const reached = useReplay(
    cursor,
    ({ at }) =>
      gaps.filter((gap) => DateTime.toEpochMillis(gap.from) <= at).length
  )
  const shownGaps = useMemo(
    () => gaps.filter((_, index) => index < reached),
    [gaps, reached]
  )
  return (
    <TapeSection>
      <TapeList
        tape={tape}
        frame={frame}
        codes={codes}
        selected={selected}
        onSelect={onSelect}
        gaps={shownGaps}
        className={TAPE_HEIGHT}
      />
    </TapeSection>
  )
}

// The selected code's stored book frame at the cursor, or "Not recorded"
// while the cursor is inside a relay gap, or all day when the day did not
// record the code's book, as its heatmap answer says.
export function RecordedOrderBook({
  store,
  dayStates,
  bookFigures,
  heatmap,
  cursor,
  gaps,
  marks,
  onLevel,
  picked,
}: {
  store: OrderBookStore
  dayStates: DayStateStore
  bookFigures: BookFiguresStore
  heatmap: HeatmapStore
  cursor: ReplayCursor
  gaps: ReadonlyArray<RelayGap>
  marks?: ReadonlyArray<BookEvent> | undefined
  // A level's price and lot open its recorded Order queue.
  onLevel?: ((level: OrderQueueLevel, from: HTMLElement) => void) | undefined
  picked?: ShownLevel | undefined
}) {
  const inGap = useReplay(
    cursor,
    ({ at }) => Effect.runSync(gapAt(gaps, at)) !== undefined
  )
  const notRecorded = useHeatmapNotRecorded(heatmap)
  return (
    <OrderBookPanel
      store={store}
      dayStates={dayStates}
      bookFigures={bookFigures}
      recorded
      notRecorded={inGap || notRecorded}
      marks={marks}
      onLevel={onLevel}
      picked={picked}
    />
  )
}

// A recorded day's market conditions bar: the RECORDED pill in place of the feed
// pills, the day shown and where the cursor is; while the market is shut,
// its phase and next open.
export function RecordedConditionsBar({
  cursor,
  closed,
}: {
  cursor: ReplayCursor
  closed?:
    | { readonly phase: MarketPhase; readonly nextOpen?: number }
    | undefined
}) {
  const second = useReplay(cursor, ({ at }) =>
    at >= cursor.day.close ? undefined : Math.floor(at / 1_000) * 1_000
  )
  return (
    <div
      role="group"
      aria-label="Market conditions"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]"
    >
      <KStatusPill status="recorded" />
      <span aria-label="Day shown" className="font-medium">
        {Effect.runSync(dayLabel(cursor.day.date))}
        <span className="font-normal text-muted-foreground">
          {" "}
          ·{" "}
          {second === undefined
            ? "at the close"
            : `at ${Effect.runSync(tapeTime(second))}`}
        </span>
      </span>
      {closed !== undefined && (
        <PhaseLabel
          phase={closed.phase}
          nextOpen={
            closed.nextOpen === undefined
              ? undefined
              : DateTime.makeUnsafe(closed.nextOpen)
          }
        />
      )}
    </div>
  )
}
