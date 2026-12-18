import { WIB_UTC_OFFSET_HOURS, isTradingDay, wibDateAt } from "@workspace/relay"
import { DateTime, Effect } from "effect"

// The WIB time of day the Test stage's market clock reads at the start
// of a run: session 1, where silence counts and trades are expected.
const MARKET_TIME = "10:00:00"
const DAY = 86_400_000

/** WIB's offset from UTC, in ms. */
export const WIB_OFFSET = WIB_UTC_OFFSET_HOURS * 3_600_000

/** An instant's WIB date. */
export const wibDate = (at: number) =>
  Effect.runSync(wibDateAt(DateTime.makeUnsafe(at)))

/** The instant a WIB wall-clock time (`YYYY-MM-DDTHH:MM:SS`) names, in epoch ms. */
export const wibInstant = (wall: string) => Date.parse(`${wall}Z`) - WIB_OFFSET

/** An instant's WIB time of day, as the page writes it: `10:15:32`. */
export const wibTime = (at: number) =>
  new Date(at + WIB_OFFSET).toISOString().slice(11, 19)

// The latest trading day at or before today (WIB), `YYYY-MM-DD`.
const latestTradingDay = (now: number) => {
  for (let back = 0; back < 31; back++) {
    const date = wibDate(now - back * DAY)
    if (Effect.runSync(isTradingDay(date))) return date
  }
  throw new Error("No trading day in the last month")
}

/**
 * Milliseconds the Test stage's market clock runs ahead of (or behind)
 * the real one, so the page opens in session 1 of a trading day
 * (apps/dashboard/src/server/market-live/market-clock.ts). Computed once,
 * where playwright.config.ts first loads this, and kept in the environment,
 * so the dashboard and every test worker read the same value.
 */
export const MARKET_CLOCK_OFFSET = Number(
  (process.env.MARKET_LIVE_CLOCK_OFFSET ??= String(
    wibInstant(`${latestTradingDay(Date.now())}T${MARKET_TIME}`) - Date.now()
  ))
)

/** Now on the Test stage's market clock, in epoch ms. */
export const marketNow = () => Date.now() + MARKET_CLOCK_OFFSET

/**
 * How long a trade stays in its candle's merge window after it arrives, as
 * apps/dashboard/src/server/market-live/candles.ts defines it.
 */
export const MERGE_WINDOW = 5_000

/** Milliseconds until `at` on the market clock has passed, 500 ms to spare. */
export const untilMarketTime = (at: number) =>
  Math.max(0, at + 500 - marketNow())

const MINUTE = 60_000

/**
 * Milliseconds until the market clock's current minute has `room` left: 0
 * when it has, else until the next minute starts.
 */
export const untilMinuteHasRoom = (room: number) => {
  const left = MINUTE - (marketNow() % MINUTE)
  return left >= room ? 0 : left
}
