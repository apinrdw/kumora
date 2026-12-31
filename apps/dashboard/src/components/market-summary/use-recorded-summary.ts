import {
  clientRuntime,
  fetchRecordedCandles,
  fetchRecordedGaps,
} from "@workspace/client"
import {
  IHSG,
  type Candle,
  type RelayGap,
  type WibDate,
} from "@workspace/relay"
import { Effect, Option } from "effect"
import { useEffect, useState } from "react"

import { askAgain, runLoad } from "@/components/run-load"
import { partialDayGaps } from "@/lib/volume-baseline"

import { startIhsgLine } from "./ihsg-line-file"

/** What Market Summary reads of its day's recorded GETs. */
interface RecordedSummary {
  /** The relay gaps that make the day partial; none on any other day. */
  readonly gaps: ReadonlyArray<RelayGap>
  /** IHSG's 1-minute candles: absent while loading, empty when there are none. */
  readonly ihsg?: ReadonlyArray<Candle>
}

const NOTHING: RecordedSummary = { gaps: [] }

// `day`'s IHSG candles, empty when the day didn't record IHSG.
const ihsgCandles = (day: WibDate) =>
  Effect.map(
    fetchRecordedCandles(day, IHSG),
    (candles) => Option.getOrUndefined(candles)?.candles ?? []
  )

/**
 * `day`'s relay gaps and IHSG candles, from the recorded day GETs, once the
 * page is in the browser. Each GET lands on its own, so one that fails
 * costs only its own figures. The file of the chart that draws the candles
 * starts with them. Of the day's relay gaps it keeps those that make it a
 * partial day: most last a few seconds and miss nothing worth a banner.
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
    clientRuntime.runFork(startIhsgLine)
    const stops = [
      runLoad(
        askAgain(fetchRecordedGaps(day)).pipe(
          Effect.flatMap((gaps) => partialDayGaps(day, gaps)),
          Effect.flatMap((gaps) => land({ gaps }))
        )
      ),
      runLoad(
        // The first failure already shows no line; a later answer draws it.
        askAgain(
          Effect.tapError(ihsgCandles(day), () => land({ ihsg: [] }))
        ).pipe(Effect.flatMap((ihsg) => land({ ihsg })))
      ),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [day])
  return held !== undefined && held.day === day ? held.summary : NOTHING
}
