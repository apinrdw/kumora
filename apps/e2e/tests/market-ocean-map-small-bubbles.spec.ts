// Market Ocean's market map, its smallest bubbles (spec apinrdw/kumora#1093):
// where the map has room, the smallest bubble writes its stock code, its
// Buy/Sell delta % and its value, and a tapped one writes all three where it
// has not.
import type { Locator, Page } from "@playwright/test"

import { THREE_LINE_RADIUS } from "../../dashboard/src/lib/bubbles.ts"
import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow, wibTime } from "../support/clock"
import { seedStockSectors } from "../support/holdings"
import { freshCode, freshTradeNumbers, openIngest } from "../support/ingest"
import { stockbitTradeToday } from "../support/stockbit"
import { bubbleOf, mapOf, settledAt, tipOf } from "../support/market-map"
import { expect, test } from "../support/test"

test.use({ storageState: MEMBER.storageState })

// A sector no other test seeds, shown alone: the specs share one day.
const SECTOR = "Consumer Cyclicals"

// Four of the widest capitals in the map's bold, past every listed code's
// width (WIDEST_CODE in apps/dashboard/src/lib/bubbles.ts). No other test
// trades it; each run adds one tiny trade, which keeps it the sector's
// smallest bubble.
const WIDE_CODE = "MMMM"

const paneOf = (page: Page) => page.getByRole("region", { name: "Market map" })

// How much larger a hovered or tapped bubble is drawn: HOVER_SCALE in
// apps/dashboard/src/components/market-bubbles/bubble-physics.ts.
const HOVER_SCALE = 1.7

// The least each channel of a label's light pixel reaches: under the darkest
// of the code's, metric's and figure's colours, --bubble-label-muted's
// #b0c2d2 (176), in apps/dashboard/src/styles.css, and past the dark disc.
const LIT = 140

// The rows of text written in the middle 70 % of `bubble`'s disc, inside the
// white ring a hovered one wears, top to bottom: runs of canvas pixel rows
// with a label's light pixel in them (each channel at least LIT), apart by at
// least one row with none. Its disc is dark there, its
// tone only near the edge, so these are its written lines. A hovered bubble
// is drawn at `drawn`, past its node's radius, moved in from the canvas's
// edges so all of it shows.
const writtenRows = (page: Page, bubble: Locator, drawn?: number) =>
  bubble.boundingBox().then((box) =>
    mapOf(page)
      .locator("canvas")
      .evaluate(
        (surface: HTMLCanvasElement, { x, y, width, r, least }) =>
          new Promise<number>((resolve) =>
            requestAnimationFrame(() => {
              const canvas = surface.getBoundingClientRect()
              const ratio = surface.width / canvas.width
              const radius = r ?? width / 2
              const inside = (at: number, side: number) =>
                Math.min(Math.max(at, radius), side - radius)
              const half = Math.round(radius * 0.7 * ratio)
              const cx = Math.round(
                inside(x + width / 2 - canvas.left, canvas.width) * ratio
              )
              const cy = Math.round(
                inside(y + width / 2 - canvas.top, canvas.height) * ratio
              )
              const side = 2 * half
              const { data } = surface
                .getContext("2d")!
                .getImageData(cx - half, cy - half, side, side)
              let rows = 0
              let inRow = false
              for (let row = 0; row < side; row += 1) {
                let lit = false
                for (let column = 0; column < side; column += 1) {
                  const at = (row * side + column) * 4
                  if (
                    Math.hypot(row - half, column - half) <= half &&
                    Math.min(data[at]!, data[at + 1]!, data[at + 2]!) >= least
                  )
                    lit = true
                }
                if (lit && !inRow) rows += 1
                inRow = lit
              }
              resolve(rows)
            })
          ),
        { ...box!, r: drawn, least: LIT }
      )
  )

test("the smallest bubble writes its code, its Buy/Sell delta % and its value, on a desktop and on a phone", async ({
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
    await relay.sendStockbit([
      stockbitTradeToday({
        seq: base + 1,
        time,
        ticker: large,
        price: 50_000,
        lot: 50_000,
      }),
      stockbitTradeToday({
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

    // At the floor, Value's three-line radius of about 42 px: where the
    // widest code, Buy/Sell delta % and value all fit, with room to spare on a
    // map of two codes.
    const { width } = (await small.boundingBox())!
    expect(Math.abs(width - 2 * THREE_LINE_RADIUS.value)).toBeLessThanOrEqual(2)
    await expect.poll(() => writtenRows(page, small)).toBe(3)
  }
})

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  // Another sector no other test seeds, crowded by many small codes.
  const CROWDED = "Consumer Non-Cyclicals"
  // About as wide as MMMM, with a larger trade than the crowd's: Rp900.00 M,
  // as wide as a real Value figure gets (a 0 is
  // Manrope's widest digit, 9 the widest that can lead), which 1.7 times the
  // lowered floor has no room for, but Value's three-line radius has. A
  // single buy writes the widest Buy/Sell delta %, +100.00%.
  const TAPPED = "MMMN"

  test("where the room limit lowered the floor, a tapped small bubble writes its code, its Buy/Sell delta % and its value", async ({
    page,
  }) => {
    const large = freshCode("BX")
    const crowd = Array.from({ length: 24 }, () => freshCode("BY"))
    seedStockSectors(
      Object.fromEntries(
        [large, TAPPED, ...crowd].map((code) => [code, CROWDED])
      )
    )
    // Top All: the Top N ranks the whole market before the sector is picked,
    // and on the shared day other specs' codes outrank the crowd's Rp5,000
    // trades, so a phone's Top 50 cut part of it (#1128).
    await page.goto(
      `${DASHBOARD}/market-ocean?code=BBCA&top=all&sector=${encodeURIComponent(CROWDED)}`
    )
    await expect(paneOf(page)).toHaveAttribute("data-flow", "live")
    const relay = await openIngest()
    const base = freshTradeNumbers()
    const time = wibTime(marketNow())
    await relay.sendStockbit([
      stockbitTradeToday({
        seq: base + 1,
        time,
        ticker: large,
        price: 50_000,
        lot: 50_000,
      }),
      stockbitTradeToday({
        seq: base + 2,
        time,
        ticker: TAPPED,
        price: 90_000,
        lot: 100,
      }),
      ...crowd.map((ticker, index) =>
        stockbitTradeToday({
          seq: base + 3 + index,
          time,
          ticker,
          price: 50,
          lot: 1,
        })
      ),
    ])
    relay.close()
    await paneOf(page).scrollIntoViewIfNeeded()
    // The whole crowd on the Map before anything is measured: MMMN can settle
    // before the rest arrives, and without it the floor isn't lowered. Each
    // seeded code by name, not the Map's count, since the specs share one day.
    for (const code of [large, TAPPED, ...crowd])
      await expect(bubbleOf(page, code)).toBeAttached()
    const small = bubbleOf(page, TAPPED)
    await settledAt(bubbleOf(page, large))
    const at = await settledAt(small)

    // The crowd lowered the floor so far that 1.7 times it falls short of
    // where Value's three lines fit.
    const { width } = (await small.boundingBox())!
    expect(width).toBeLessThan((2 * THREE_LINE_RADIUS.value) / HOVER_SCALE)

    await page.touchscreen.tap(at.x, at.y)
    await expect(tipOf(page, TAPPED)).toBeVisible()
    await expect
      .poll(() => writtenRows(page, small, THREE_LINE_RADIUS.value))
      .toBe(3)
  })
})
