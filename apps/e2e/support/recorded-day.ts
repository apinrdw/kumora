import type { Page } from "@playwright/test"
import {
  type StockCode,
  type WibDate,
  decodeRecordedCandles,
  recordedDayPath,
} from "@workspace/relay"
import { Effect } from "effect"

import { DASHBOARD } from "./accounts"
import { expect } from "./test"

// Waits until `day`'s recorded candles of `code` hold `volume` lots: the
// relay's close flushed its trades.
export const untilRecorded = (
  page: Page,
  day: WibDate,
  code: StockCode,
  volume: number
) => {
  const candlesUrl = `${DASHBOARD}${Effect.runSync(
    recordedDayPath(day, { _tag: "Candles", code })
  )}`
  return expect
    .poll(
      async () => {
        const answer = await page.request.get(candlesUrl)
        if (answer.status() !== 200) return 0
        const { candles } = await Effect.runPromise(
          decodeRecordedCandles(await answer.text())
        )
        return candles.reduce((sum, candle) => sum + candle.volume, 0)
      },
      { timeout: 15_000, intervals: [500] }
    )
    .toBe(volume)
}
