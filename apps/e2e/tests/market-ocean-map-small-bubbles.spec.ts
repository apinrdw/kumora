// Market Ocean's market map, its smallest bubbles (spec apinrdw/kumora#1093):
// where the map has room, the smallest bubble writes its stock code, its
// delta % and its value.
import type { Locator, Page } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow, wibTime } from "../support/clock"
import { seedStockSectors } from "../support/holdings"
import {
  ajaibTradeToday,
  freshCode,
  freshTradeNumbers,
  openIngest,
} from "../support/ingest"
import { bubbleOf, mapOf, settledAt } from "../support/market-map"
import { expect, test } from "../support/test"

test.use({ storageState: MEMBER.storageState })

// A sector no other test seeds, shown alone: the specs share one day.
const SECTOR = "Consumer Cyclicals"

// Four of the widest capitals in the map's bold, so as wide as a market code
// gets. No other test trades it; each run adds one tiny trade, which keeps it
// the sector's smallest bubble.
const WIDE_CODE = "MMMM"

const paneOf = (page: Page) => page.getByRole("region", { name: "Market map" })

// The rows of text written in the middle of `bubble`, top to bottom: runs of
// canvas pixel rows with a label's light pixel in them (each channel at
// least 140, past the code's, the metric's and the figure's colours'
// darkest), apart by at least one row with none. Its disc is dark there, its
// tone only near the edge, so these are its written lines.
const writtenRows = (page: Page, bubble: Locator) =>
  bubble.boundingBox().then((box) =>
    mapOf(page)
      .locator("canvas")
      .evaluate(
        (surface: HTMLCanvasElement, { x, y, width }) =>
          new Promise<number>((resolve) =>
            requestAnimationFrame(() => {
              const canvas = surface.getBoundingClientRect()
              const ratio = surface.width / canvas.width
              const half = Math.round((width / 2) * 0.7 * ratio)
              const cx = Math.round((x + width / 2 - canvas.left) * ratio)
              const cy = Math.round((y + width / 2 - canvas.top) * ratio)
              const side = 2 * half
              const { data } = surface
                .getContext("2d")!
                .getImageData(cx - half, cy - half, side, side)
              let rows = 0
              let inRow = false
              for (let row = 0; row < side; row += 1) {
                let lit = false
                for (
                  let at = row * side * 4;
                  at < (row + 1) * side * 4;
                  at += 4
                )
                  if (Math.min(data[at]!, data[at + 1]!, data[at + 2]!) >= 140)
                    lit = true
                if (lit && !inRow) rows += 1
                inRow = lit
              }
              resolve(rows)
            })
          ),
        box!
      )
  )

test("the smallest bubble writes its code, its delta % and its value, on a desktop and on a phone", async ({
  page,
}) => {
  for (const viewport of [
    { width: 2560, height: 1440 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport)
    // Seeded before the page reads the sector map.
    const large = freshCode("BW")
    seedStockSectors({ [large]: SECTOR, [WIDE_CODE]: SECTOR })
    await page.goto(
      `${DASHBOARD}/market-ocean?code=BBCA&sector=${encodeURIComponent(SECTOR)}`
    )
    await expect(paneOf(page)).toHaveAttribute("data-flow", "live")
    // Sent once the map is live, so they reach it as deltas: the page's
    // first load holds only settled trades.
    const relay = await openIngest()
    const base = freshTradeNumbers()
    const time = wibTime(marketNow())
    await relay.sendAjaib([
      ajaibTradeToday({
        seq: base + 1,
        time,
        ticker: large,
        price: 50_000,
        lot: 50_000,
      }),
      ajaibTradeToday({
        seq: base + 2,
        time,
        ticker: WIDE_CODE,
        price: 50,
        lot: 1,
      }),
    ])
    relay.close()
    await paneOf(page).scrollIntoViewIfNeeded()
    const small = bubbleOf(page, WIDE_CODE)
    await settledAt(bubbleOf(page, large))
    await settledAt(small)
    // Away from every bubble, so none is hovered.
    await page.mouse.move(0, 0)

    // At the floor, about 42 px across its radius: where the widest code,
    // delta % and value all fit, with room to spare on a map of two codes.
    const { width } = (await small.boundingBox())!
    expect(width).toBeGreaterThanOrEqual(81)
    expect(width).toBeLessThanOrEqual(85)
    await expect.poll(() => writtenRows(page, small)).toBe(3)
  }
})
