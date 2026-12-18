// What a recorded day shows at its replay cursor, worked out in the browser
// from the day's GETs (spec apinrdw/kumora#138, "Recorded day loads").
import { MINUTE_MS } from "@workspace/relay"
import type {
  BookFigures,
  Candle,
  DayState,
  RecordedCandles,
  RelayGap,
  StockCode,
  WibDate,
} from "@workspace/relay"
import { DateTime, Effect, Option } from "effect"

import {
  BASELINE_DAYS,
  baselineVolumeAt,
  earlierDays,
  isPartialDay,
  makeBaselineFold,
  wibMinuteOf,
  type VolumeBaseline,
} from "./volume-baseline"
import { isIndex } from "./bubbles"

// Where a recorded day opens: the end of the close's minute, 16:15 WIB, when
// post-trading ends. Every regular-board trade of the day is at or before
// it; the negotiated board's run on until the relay stops at 16:35
// (`replayDay`'s end).
export const closeOf = (day: WibDate) =>
  Effect.sync(() => DateTime.makeUnsafe(`${day}T16:15:59.999+07:00`))

/**
 * One code's watchlist row at `cursor`, to the minute: last is the close of
 * the cursor's minute (or the latest minute before it that traded), totals
 * sum every candle up to it. Undefined before the code's first candle.
 */
export const dayStateAt = Effect.fnUntraced(function* (
  answer: RecordedCandles,
  cursor: DateTime.Utc
): Effect.fn.Return<DayState | undefined> {
  const upTo = answer.candles.filter((candle) =>
    DateTime.isLessThanOrEqualTo(candle.minute, cursor)
  )
  const first = upTo[0]
  const latest = upTo.at(-1)
  if (first === undefined || latest === undefined) return undefined
  // A code whose day had no `liveprice` frame with a previous
  // close (an index's never carry one) has no change: the row shows none
  // rather than one run from the day's open.
  const previousClose = answer.previousClose
  const amount =
    previousClose === undefined ? undefined : latest.close - previousClose
  return {
    code: answer.code,
    last: latest.close,
    ...(previousClose === undefined || amount === undefined
      ? {}
      : {
          previousClose,
          change: {
            amount,
            percent: previousClose === 0 ? 0 : (amount / previousClose) * 100,
          },
        }),
    open: first.open,
    high: Math.max(...upTo.map((candle) => candle.high)),
    low: Math.min(...upTo.map((candle) => candle.low)),
    volume: upTo.reduce((sum, candle) => sum + candle.volume, 0),
    value: upTo.reduce((sum, candle) => sum + candle.value, 0),
    frequency: upTo.reduce((sum, candle) => sum + candle.frequency, 0),
    asOf: DateTime.makeUnsafe(
      DateTime.toEpochMillis(latest.minute) + MINUTE_MS
    ),
    // The candles are built from the merged tape, with Stockbit's fields.
    provenance: "Stockbit",
  }
})

/**
 * The selected code's book figures at `cursor`, to the minute, as the live
 * book's equal the sums of the candles a viewer holds: the
 * candles up to the cursor's minute summed, so VWAP is the footprint chart's
 * line at the cursor. With `baseline`, its mean lots up to the cursor's
 * minute. None before the code's first candle, and none for an index, which
 * has no regular-board trades.
 */
// Decision: book figures count the trades still inside their merge window
// (packages/relay/docs/adr/0030-book-figures-count-the-trades-still-inside-their-merge-window.md)
export const bookFiguresAt = Effect.fnUntraced(function* (
  answer: RecordedCandles,
  cursor: DateTime.Utc,
  baseline?: VolumeBaseline
): Effect.fn.Return<BookFigures | undefined> {
  if (isIndex(answer.code)) return undefined
  const upTo = answer.candles.filter((candle) =>
    DateTime.isLessThanOrEqualTo(candle.minute, cursor)
  )
  if (upTo.length === 0) return undefined
  const sum = (figure: (candle: Candle) => number) =>
    upTo.reduce((total, candle) => total + figure(candle), 0)
  const baselineVolume =
    baseline === undefined
      ? undefined
      : yield* baselineVolumeAt(
          baseline,
          yield* wibMinuteOf(DateTime.toEpochMillis(cursor))
        )
  return {
    code: answer.code,
    value: sum((candle) => candle.value),
    volume: sum((candle) => candle.volume),
    buyValue: sum((candle) => candle.buyValue),
    sellValue: sum((candle) => candle.sellValue),
    ...(baselineVolume === undefined ? {} : { baselineVolume }),
  }
})

// How many earlier days' candles are asked for at once.
const ASK_AT_ONCE = 4

/**
 * One code's volume baseline on recorded day `day`, as today's object folds
 * every code's: of the `recorded` days before it, the newest 40,
 * newest first, each day's candles asked for through `candles` beside its
 * relay gaps through `gaps`; no candles is a day the terminal didn't keep,
 * and a partial day is left out. It never asks more days at once than it
 * still needs traded ones, and stops once the code holds 20, as later days
 * would not count. None with fewer than 5.
 */
// Decision: today's volume baselines fold at most 40 recorded days, once a day
// (packages/relay/docs/adr/0031-today-s-object-keeps-every-code-s-volume-baseline.md)
export const earlierBaseline = Effect.fnUntraced(function* <E, R>(options: {
  readonly day: WibDate
  readonly code: StockCode
  readonly recorded: ReadonlyArray<WibDate>
  readonly candles: (
    date: WibDate
  ) => Effect.Effect<Option.Option<RecordedCandles>, E, R>
  readonly gaps: (date: WibDate) => Effect.Effect<ReadonlyArray<RelayGap>, E, R>
}) {
  const days = yield* earlierDays(options.recorded, options.day)
  const fold = yield* makeBaselineFold
  let traded = 0
  let from = 0
  while (from < days.length && traded < BASELINE_DAYS) {
    // No more days than it still needs, so a failure past them never counts.
    const batch = days.slice(
      from,
      from + Math.min(ASK_AT_ONCE, BASELINE_DAYS - traded)
    )
    from += batch.length
    const answers = yield* Effect.forEach(
      batch,
      (date) =>
        Effect.all([options.candles(date), options.gaps(date)], {
          concurrency: 2,
        }).pipe(
          Effect.flatMap(([candles, gaps]) =>
            Effect.map(isPartialDay(date, gaps), (partial) =>
              partial ? Option.none() : candles
            )
          )
        ),
      { concurrency: ASK_AT_ONCE }
    )
    for (const answer of answers) {
      if (Option.isNone(answer)) continue
      const minutes = yield* Effect.forEach(answer.value.candles, (candle) =>
        Effect.map(
          wibMinuteOf(DateTime.toEpochMillis(candle.minute)),
          (minute) => [minute, candle.volume] as const
        )
      )
      if (minutes.some(([, lots]) => lots > 0)) traded++
      yield* fold.add([[options.code, minutes]])
    }
  }
  return yield* fold.baselineOf(options.code)
})

/**
 * The close the chart header shows before the code has a Day state: the last
 * candle's, or at `cursor` the latest candle's at or before it, so scrubbing
 * before the code's first candle shows no price rather than a later one.
 */
export const lastCloseAt = (
  candles: ReadonlyArray<Candle>,
  cursor: DateTime.Utc | undefined
): Effect.Effect<number | undefined> =>
  Effect.sync(() => {
    if (cursor === undefined) return candles.at(-1)?.close
    for (let index = candles.length - 1; index >= 0; index--) {
      const candle = candles[index]!
      if (DateTime.isLessThanOrEqualTo(candle.minute, cursor))
        return candle.close
    }
    return undefined
  })
