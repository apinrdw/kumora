import type { Locator, Page } from "@playwright/test"
import { encodeRecordedBubbles, StockCode } from "@workspace/relay"
import { Effect } from "effect"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow, wibTime } from "../support/clock"
import { freshCode, freshTradeNumbers, openIngest } from "../support/ingest"
import { stockbitIndexFrameNow, stockbitTradeToday } from "../support/stockbit"
import { expect, newClientContext, test } from "../support/test"
import { resizeTo } from "../support/viewport"

// Market Ocean's charts as Market Live Waves drew them: an index's, and on a
// phone, where market-ocean-layout.spec.ts drives the tab bars under them.
const PAGE = "/market-ocean"

test.use({ storageState: MEMBER.storageState })

test("an index shows candles and total volume, and one line in place of the footprint chart and the sweep log", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  // The order flow GETs the page asks, by path.
  const orderFlow: Array<string> = []
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    if (/\/(heatmap|sweeps)\//.test(path)) orderFlow.push(path)
  })
  await page.goto(`${DASHBOARD}${PAGE}?code=IHSG`)
  const chart = page.getByRole("region", { name: "Chart" })
  await expect(chart.getByRole("heading", { name: "IHSG" })).toBeVisible()
  await expect(chart.locator('[data-chart="candles"]')).toBeVisible()
  await expect(page.getByRole("region", { name: "Footprint" })).toHaveCount(0)
  await expect(page.getByRole("region", { name: "Sweep log" })).toHaveCount(0)
  // No top-N filter, as no bubbles are drawn.
  await expect(page.getByLabel("Top N percent of sweeps")).toHaveCount(0)

  // An index has no order flow to ask for.
  expect(orderFlow).toEqual([])

  // A share again: the footprint chart and the log are back, and their GETs go.
  const asked = Promise.all([
    page.waitForRequest(/\/heatmap\/BBCA$/),
    page.waitForRequest(/\/sweeps\/BBCA$/),
  ])
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
  await asked
  await expect(page.getByRole("region", { name: "Footprint" })).toBeVisible()
  await expect(page.getByRole("region", { name: "Sweep log" })).toBeVisible()
})

// Answers the page's bubbles GET with a day whose figures are as long as the
// header's get: Rp999.99 B in 999.99 K trades, 300 codes in each Breadth group.
async function answerFullDay(page: Page) {
  const minute = marketNow() - (marketNow() % 60_000)
  const letter = (n: number) => String.fromCharCode(65 + (n % 26))
  const lasts = [1_050, 950, 1_000]
  const body = await Effect.runPromise(
    encodeRecordedBubbles({
      settledBefore: marketNow(),
      codes: Array.from({ length: 900 }, (_, index) => {
        const value = 1_111_100_000
        const trades = index === 0 ? 1_201 : 1_111
        return {
          code: StockCode.make(
            `Q${letter(index / 676)}${letter(index / 26)}${letter(index)}`
          ),
          previousClose: 1_000,
          day: [value, 11_111, trades, 0, 0],
          minutes: [
            [minute, value, 11_111, trades, 0, 0, lasts[index % 3] ?? 0],
          ],
        }
      }),
    })
  )
  await page.route(/\/bubbles(\?|$)/, (route) =>
    route.fulfill({ contentType: "application/json", body })
  )
}

// The header strip's height at each width of the window.
async function headerHeights(page: Page) {
  const header = page.locator("header", {
    has: page.getByRole("heading", { name: "Market Ocean", exact: true }),
  })
  const heights: Record<number, number | undefined> = {}
  for (const width of [
    320, 360, 390, 430, 600, 768, 834, 1024, 1280, 1920, 2560,
  ]) {
    await page.setViewportSize({ width, height: 844 })
    heights[width] = (await header.boundingBox())?.height
  }
  return heights
}

// A header that grew as its figures came in moved the page under a finger's
// drag, and the chart then took the drag for one up or down
// (apinrdw/kumora#1391).
test("the header is as tall in the server's render as with a full day's figures, at every width", async ({
  page,
  browser,
}) => {
  const served = await (
    await newClientContext(browser, {
      context: { storageState: MEMBER.storageState, javaScriptEnabled: false },
    })
  ).newPage()
  await served.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
  await expect(served.getByLabel("IHSG")).toContainText("—")

  const relay = await openIngest()
  await relay.sendStockbit([stockbitIndexFrameNow(7_243.18)])
  await answerFullDay(page)
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
  const figures = page.getByRole("group", { name: "Market figures" })
  await expect(figures.getByLabel("Value")).toContainText(/Rp\d/)
  await expect(
    figures.getByRole("button", { name: /^Up \d{3}$/ })
  ).toBeVisible()
  await expect(page.getByLabel("IHSG")).toContainText(/\d,\d{3}/)
  await expect(page.getByLabel("Market phase").first()).toBeVisible()

  expect(await headerHeights(page)).toEqual(await headerHeights(served))
  relay.close()
})

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  // A finger dragged `dx` px across `target`, through Chromium's touch input.
  const touchDrag = async (page: Page, target: Locator, dx: number) => {
    const box = (await target.boundingBox())!
    const cdp = await page.context().newCDPSession(page)
    const x = box.x + box.width / 2
    const y = box.y + box.height * 0.4
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", at: number) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x: at, y }],
      })
    await touch("touchStart", x)
    for (let step = 1; step <= 10; step++)
      await touch("touchMove", x + (dx * step) / 10)
    await touch("touchEnd", x + dx)
    await cdp.detach()
  }

  test("the trading day reads in full in its dropdown, live and recorded", async ({
    page,
  }) => {
    // A year's widest date.
    const day = "2026-05-20"
    await page.route(
      (url) => url.pathname === "/market-live/days",
      (route) =>
        route.fulfill({
          json: {
            days: [
              {
                day,
                ihsg: { close: 7_035, change: 35, changePercent: 0.5 },
                trades: 2,
                gap: false,
              },
            ],
          },
        })
    )
    const dropdown = page.getByRole("combobox", { name: "Trading day" })
    for (const [search, text, widths] of [
      ["", "Today · live", [360, 390, 430]],
      [`&day=${day}`, "Wed, May 20", [390, 430]],
    ] as const) {
      const days = page.waitForResponse(
        (response) => new URL(response.url()).pathname === "/market-live/days"
      )
      await page.goto(`${DASHBOARD}${PAGE}?code=BBCA${search}`)
      await days
      const label = dropdown.getByText(text, { exact: true })
      await expect(label).toBeVisible()
      for (const width of widths) {
        await resizeTo(page, width, 844)
        expect(
          await label.evaluate((node) => node.scrollWidth - node.clientWidth),
          `${text}: px cut off at ${width} px`
        ).toBe(0)
      }
    }
  })

  test("a busy code's sweep log scrolls inside its pane", async ({ page }) => {
    const relay = await openIngest()
    const base = freshTradeNumbers()
    const code = freshCode("PB")
    const now = marketNow()
    // 200 sweeps, one a second on alternating sides: 3,200 px of rows.
    await relay.sendStockbit(
      Array.from({ length: 200 }, (_, index) =>
        stockbitTradeToday({
          seq: base + index + 1,
          time: wibTime(now - (199 - index) * 1_000),
          ticker: code,
          price: 500,
          lot: 10,
          type: index % 2 === 0 ? "SELL" : "BUY",
        })
      )
    )
    await page.goto(`${DASHBOARD}${PAGE}?code=${code}&pane=sweeps`)
    const log = page.getByRole("region", { name: "Sweep log" })
    await expect(log.locator("[data-sweep-id]").first()).toBeVisible()
    await expect(log).toContainText("200 sweeps")
    // Within its pane, at most 75% of the window's height.
    expect((await log.boundingBox())!.height).toBeLessThanOrEqual(844 * 0.75)
    relay.close()
  })

  test("the charts stack full width with the Watchlist · Book bar below them, and a finger drag pans both charts", async ({
    page,
  }) => {
    const relay = await openIngest()
    const base = freshTradeNumbers()
    const code = freshCode("PH")
    const now = marketNow()
    // 20 minutes up to now: enough bars to pan.
    await relay.sendStockbit(
      Array.from({ length: 20 }, (_, index) =>
        stockbitTradeToday({
          seq: base + index + 1,
          time: wibTime(now - (19 - index) * 60_000),
          ticker: code,
          price: 500 + (index % 4) * 5,
          lot: 100,
          type: index % 2 === 0 ? "SELL" : "BUY",
        })
      )
    )
    await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
    const chart = page.getByRole("region", { name: "Chart" })
    const footprint = page.getByRole("region", { name: "Footprint" })
    await expect(footprint).toContainText("Footprint minutes: 20")
    const candleChart = page.locator('[data-chart="candles"]')
    const footprintChart = page.locator('[data-chart="footprint"]')

    // The footprint chart, then the candle chart, each across the page.
    const box1 = (await footprintChart.boundingBox())!
    const box2 = (await candleChart.boundingBox())!
    expect(box1.width).toBeGreaterThan(300)
    expect(Math.abs(box2.width - box1.width)).toBeLessThan(2)
    expect(box2.y).toBeGreaterThan(box1.y + box1.height)

    // The top-N control and the footprint tabs wrap under their titles.
    const below = async (lower: Locator, upper: Locator) => {
      const [a, b] = [
        (await lower.boundingBox())!,
        (await upper.boundingBox())!,
      ]
      return a.y >= b.y + b.height
    }
    expect(
      await below(
        chart.getByLabel("Top N percent of sweeps"),
        chart.getByRole("heading", { name: "Candles" })
      )
    ).toBe(true)
    expect(
      await below(
        footprint.getByRole("tablist", { name: "Footprint view" }),
        footprint.getByRole("heading", { name: "Footprint" })
      )
    ).toBe(true)

    // Below the charts, the first of the tab bars.
    const tabs = page.getByRole("tablist", {
      name: "Watchlist and Book",
      exact: true,
    })
    expect((await tabs.boundingBox())!.y).toBeGreaterThan(box2.y + box2.height)

    // A finger dragged across the candle chart pans the footprint chart by the
    // same minutes.
    const range = async (host: Locator) => ({
      from: Number(await host.getAttribute("data-from")),
      to: Number(await host.getAttribute("data-to")),
    })
    const settled = async () => {
      let last = ""
      await expect
        .poll(
          async () => {
            const current = JSON.stringify([
              await range(candleChart),
              await range(footprintChart),
            ])
            const still = current === last
            last = current
            return still
          },
          { intervals: [250] }
        )
        .toBe(true)
      return [await range(candleChart), await range(footprintChart)] as const
    }
    await expect
      .poll(async () => (await range(footprintChart)).to)
      .toBeGreaterThan(0)
    const [opened1, opened2] = await settled()
    await candleChart.scrollIntoViewIfNeeded()
    await touchDrag(page, candleChart, 150)
    await expect
      .poll(async () => (await range(candleChart)).from)
      .toBeLessThan(opened1.from - 1)
    await expect
      .poll(async () => {
        const [one, two] = await Promise.all([
          range(candleChart),
          range(footprintChart),
        ])
        return Math.abs(two.from - opened2.from - (one.from - opened1.from))
      })
      .toBeLessThan(0.05)

    // And a finger on the footprint chart pans the candle chart.
    const [dragged1, dragged2] = await settled()
    await footprintChart.scrollIntoViewIfNeeded()
    await touchDrag(page, footprintChart, -150)
    await expect
      .poll(async () => (await range(footprintChart)).from)
      .toBeGreaterThan(dragged2.from + 1)
    await expect
      .poll(async () => {
        const [one, two] = await Promise.all([
          range(candleChart),
          range(footprintChart),
        ])
        return Math.abs(one.from - dragged1.from - (two.from - dragged2.from))
      })
      .toBeLessThan(0.05)
    relay.close()
  })
})
