import type { Page } from "@playwright/test"

import { DASHBOARD } from "./accounts"

// Where Market Ocean keeps the browser's watchlist, as
// `KEY` in apps/dashboard/src/components/market-live/use-watchlist.ts.
export const WATCHLIST_KEY = "kumora:market-live:watchlist"

/** The Ajaib on-demand set the relay was last sent. */
export const lastOnDemandCodes = (received: ReadonlyArray<string>) =>
  received
    .map((text) => JSON.parse(text))
    .filter((message) => message._tag === "OnDemandCodes")
    .at(-1)?.codes

/**
 * Loads Market Ocean on BBCA and waits until it is hydrated: its viewer socket
 * opens from an effect.
 */
export async function openMarketOcean(page: Page) {
  const live = page.waitForEvent("websocket", (socket) =>
    socket.url().endsWith("/market-live/live")
  )
  await page.goto(`${DASHBOARD}/market-ocean?code=BBCA`)
  await live
}
