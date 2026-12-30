// What a day's tape offers (tape-chunks.ts), and the time arithmetic its
// reads share with the cold tape (cold-tape.ts).
import {
  MINUTE_MS,
  type RunningTrade,
  type StockCode,
  type TapeCursor,
  type TradeNumber,
} from "@workspace/relay"
import { type DateTime, Effect } from "effect"

// The most a stored trade's time can run before the time of the trade
// numbered before it: Ajaib's and the backfill's rounding to the second.
export const TIME_SKEW_MS = 1_000

// A held trade's fields the broker codes store reads (broker-codes.ts).
export interface TapeFields {
  readonly number: number
  // Epoch ms; none for a walk row, which keeps no time.
  readonly time: number | undefined
  readonly code: StockCode
  readonly price: number
  readonly lots: number
  readonly board: RunningTrade["board"]
}

// The first and last minute that can hold a stored trade.
interface MinuteSpan {
  readonly first: number
  readonly last: number
}

// Decision: code run inside a synchronous transaction stays plain, not an Effect
// (apps/dashboard/docs/adr/0076-methods-called-inside-a-synchronous-transaction-stay-plain.md)
export interface Tape {
  // The trades, inside a transaction. A number is written once.
  readonly write: (trades: ReadonlyArray<RunningTrade>) => void
  // The board and side of trades the tape holds, inside a transaction; a
  // number it lacks is left out.
  readonly correct: (trades: ReadonlyArray<RunningTrade>) => void
  readonly highestNumber: () => number | undefined
  // The numbers held from `low` to `high`, ascending.
  readonly numbersBetween: (low: number, high: number) => Array<number>
  readonly has: (tradeNumber: TradeNumber) => Effect.Effect<boolean>
  // The trades held among `numbers`, ascending.
  readonly tradesOf: (
    numbers: ReadonlyArray<TradeNumber>
  ) => Effect.Effect<Array<RunningTrade>>
  // How many trades the day stored so far.
  readonly count: Effect.Effect<number>
  // The newest `limit` trades, ascending.
  readonly newest: (limit: number) => Effect.Effect<Array<RunningTrade>>
  // The newest `limit` trades at or before `at`, below `before` when it is
  // given, ascending.
  readonly tradesAt: (
    cursor: TapeCursor,
    limit: number
  ) => Effect.Effect<Array<RunningTrade>>
  // The trades after `after` and at or before `through`, ascending.
  readonly tradesBetween: (
    after: DateTime.Utc,
    through: DateTime.Utc
  ) => Effect.Effect<Array<RunningTrade>>
  // The first and last minute that can hold a stored trade, widened by
  // TIME_SKEW_MS; none when the day stored none.
  readonly minuteSpan: Effect.Effect<MinuteSpan | undefined>
  // The minutes the stored trades numbered `first` to `last` fall in,
  // ascending; none when it holds none of them.
  readonly minutesOf: (
    first: TradeNumber,
    last: TradeNumber
  ) => Effect.Effect<Array<number>>
  // The numbers from `low` to `high` the tape lacks, marked 1 in `marks`
  // from `low`.
  readonly markLacking: (
    low: number,
    high: number,
    marks: Uint8Array
  ) => Effect.Effect<void>
  // The fields of the trades held from `low` to `high`, ascending.
  readonly fieldsBetween: (
    low: number,
    high: number
  ) => Effect.Effect<Array<TapeFields>>
}

// The minute `time` falls in.
export const minuteFloor = (time: number) =>
  Effect.sync(() => Math.floor(time / MINUTE_MS) * MINUTE_MS)

// The minutes from `earliest`'s to `latest`'s, ascending; none when
// `earliest` is after `latest`.
export const minutesSpanning = Effect.fnUntraced(function* (
  earliest: number,
  latest: number
) {
  const minutes: Array<number> = []
  for (
    let minute = yield* minuteFloor(earliest);
    minute <= latest;
    minute += MINUTE_MS
  )
    minutes.push(minute)
  return minutes
})
