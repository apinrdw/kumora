import { fetchRecordedCandles, fetchRecordedGaps } from "@workspace/client"
import {
  IHSG,
  type Candle,
  type RelayGap,
  type WibDate,
} from "@workspace/relay"
import { Effect, Option } from "effect"
import { useEffect, useState } from "react"

import { runLoad } from "@/components/market-live/recorded-day"

/** What Market Summary reads of its day's recorded GETs. */
interface RecordedSummary {
  /** The day's relay gaps: a partial day has one or more. */
  readonly gaps: ReadonlyArray<RelayGap>
  /** IHSG's 1-minute candles; none while loading or when not recorded. */
  readonly ihsg?: ReadonlyArray<Candle>
}

const NOTHING: RecordedSummary = { gaps: [] }

// Reads `day`'s relay gaps and IHSG candles, then hands them to `done`.
const loadSummary = Effect.fnUntraced(function* (
  day: WibDate,
  done: (summary: RecordedSummary) => void
) {
  const [gaps, candles] = yield* Effect.all(
    [fetchRecordedGaps(day), fetchRecordedCandles(day, IHSG)],
    { concurrency: 2 }
  )
  const ihsg = Option.getOrUndefined(candles)?.candles
  yield* Effect.sync(() => done(ihsg === undefined ? { gaps } : { gaps, ihsg }))
})

/**
 * `day`'s relay gaps and IHSG candles, from the recorded day GETs, once the
 * page is in the browser. A day sealed with a gap has its gaps fact
 * non-empty, as its day index row's gap flag says, so the gaps alone
 * decide a partial day.
 */
export function useRecordedSummary(day: WibDate | undefined) {
  const [held, setHeld] = useState<{
    readonly day: WibDate
    readonly summary: RecordedSummary
  }>()
  useEffect(() => {
    if (day === undefined) return
    return runLoad(loadSummary(day, (summary) => setHeld({ day, summary })))
  }, [day])
  return held !== undefined && held.day === day ? held.summary : NOTHING
}
