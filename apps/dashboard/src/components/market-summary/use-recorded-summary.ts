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
import { partialDayGaps } from "@/lib/volume-baseline"

/** What Market Summary reads of its day's recorded GETs. */
interface RecordedSummary {
  /** The relay gaps that make the day partial; none on any other day. */
  readonly gaps: ReadonlyArray<RelayGap>
  /** IHSG's 1-minute candles; none while loading or when not recorded. */
  readonly ihsg?: ReadonlyArray<Candle>
}

const NOTHING: RecordedSummary = { gaps: [] }

// `day`'s IHSG candles, none when the day didn't record IHSG.
const ihsgCandles = (day: WibDate) =>
  Effect.map(
    fetchRecordedCandles(day, IHSG),
    (candles) => Option.getOrUndefined(candles)?.candles
  )

/**
 * `day`'s relay gaps and IHSG candles, from the recorded day GETs, once the
 * page is in the browser. Each GET lands on its own, so one that fails
 * costs only its own figures. Of the day's relay gaps it keeps those that
 * make it a partial day: most last a few seconds and miss nothing worth a
 * banner.
 */
export function useRecordedSummary(day: WibDate | undefined) {
  const [held, setHeld] = useState<{
    readonly day: WibDate
    readonly summary: RecordedSummary
  }>()
  useEffect(() => {
    if (day === undefined) return
    const land = (figures: Partial<RecordedSummary>) =>
      Effect.sync(() =>
        setHeld((last) => ({
          day,
          summary: {
            ...(last?.day === day ? last.summary : NOTHING),
            ...figures,
          },
        }))
      )
    const stops = [
      runLoad(
        fetchRecordedGaps(day).pipe(
          Effect.flatMap((gaps) => partialDayGaps(day, gaps)),
          Effect.flatMap((gaps) => land({ gaps }))
        )
      ),
      runLoad(
        Effect.flatMap(ihsgCandles(day), (ihsg) =>
          ihsg === undefined ? Effect.void : land({ ihsg })
        )
      ),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [day])
  return held !== undefined && held.day === day ? held.summary : NOTHING
}
