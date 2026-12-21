// Market Ocean's market map, its smallest bubbles (spec apinrdw/kumora#1093):
// no bubble is too small to write its stock code.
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

// How many of the canvas's pixels inside the middle of `bubble` are the
// label's near-white. Its disc is dark there, its tone only near the edge,
// so these are its written lines.
const writtenPixels = (page: Page, bubble: Locator) =>
  bubble.boundingBox().then((box) =>
    mapOf(page)
      .locator("canvas")
      .evaluate(
        (surface: HTMLCanvasElement, { x, y, width }) =>
          new Promise<number>((resolve) =>
            requestAnimationFrame(() => {
              const canvas = surface.getBoundingClientRect()
              const ratio = surface.width / canvas.width
              const half = (width / 2) * 0.7 * ratio
              const cx = (x + width / 2 - canvas.left) * ratio
              const cy = (y + width / 2 - canvas.top) * ratio
              const { data } = surface
                .getContext("2d")!
                .getImageData(cx - half, cy - half, 2 * half, 2 * half)
              let bright = 0
              for (let at = 0; at < data.length; at += 4)
                if (Math.min(data[at]!, data[at + 1]!, data[at + 2]!) >= 215)
                  bright += 1
              resolve(bright)
            })
          ),
        box!
      )
  )

test("the smallest bubble writes its stock code, on a desktop and on a phone", async ({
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

    // At the floor, about 23 px across its radius: where its code fits at
    // 11 px.
    const { width } = (await small.boundingBox())!
    expect(width).toBeGreaterThanOrEqual(45)
    expect(width).toBeLessThanOrEqual(48)
    await expect.poll(() => writtenPixels(page, small)).toBeGreaterThan(20)
  }
})
