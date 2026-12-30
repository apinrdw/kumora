// The peak repaint bench of spec apinrdw/kumora#263 (ticket
// apinrdw/kumora#272): with VKTR's busy open on both charts, at 4× CPU
// slowdown, each chart's full repaint stays within a 60 Hz frame at p95
// over a 120-frame pan at the default zoom. So does the candle chart's on a day
// of 300 traded prices, its day profiles in all three columns and a pointed
// price's band over them (apinrdw/kumora#1215), while the pointer moves over it
// and through a drag begun on the columns. A drag over that day's candles isn't
// held to it.
import type { Page } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { VKTR_OPEN, vktrBook, vktrOpenTape } from "../support/busy-open"
import { marketNow, untilMinuteHasRoom, wibTime } from "../support/clock"
import { freshCode, freshTradeNumbers, openIngest } from "../support/ingest"
import { stockbitTradeToday } from "../support/stockbit"
import { expect, test } from "../support/test"

const CPU_SLOWDOWN = 4
const FRAMES = 120
const P95_BAR_MS = 16
// The footprint chart draws its widest view, `sell × buy` text, at this size:
// Market Ocean's charts column is too narrow for it at 1920 px.
const VIEWPORT = { width: 5120, height: 1440 }
// Frames a send carries: about 200 KB of Ajaib JSON.
const BATCH = 1_000
// How long the bench serves books, one every half second, so the minutes it
// spans carry a heatmap as dense as VKTR's book.
const BOOK_SECONDS = 15

test.use({ storageState: MEMBER.storageState })

declare global {
  interface Window {
    // Every chart repaint while recording: the chart it drew and its ms.
    __repaints?: Array<{ chart: string; ms: number }>
  }
}

// Times each animation-frame callback that draws a chart's canvas: one
// Lightweight Charts paint, start to end, attributed to the chart whose
// host (`data-chart`) holds the canvas it first takes a context of. Each
// chart paints in a callback of its own (ChartWidget's `_drawPlanned`), and
// takes every canvas's context afresh each paint (fancy-canvas).
const timeRepaints = () => {
  const request = window.requestAnimationFrame.bind(window)
  let current: { chart?: string } | undefined
  window.requestAnimationFrame = (callback) =>
    request((time) => {
      const painted: { chart?: string } = {}
      current = painted
      const start = performance.now()
      try {
        callback(time)
      } finally {
        current = undefined
        if (painted.chart !== undefined)
          window.__repaints?.push({
            chart: painted.chart,
            ms: performance.now() - start,
          })
      }
    })
  // The canvas's own getContext, kept as a function the wrapper calls with
  // the canvas as `this`.
  const canvas: {
    getContext: (
      this: HTMLCanvasElement,
      ...args: Parameters<HTMLCanvasElement["getContext"]>
    ) => ReturnType<HTMLCanvasElement["getContext"]>
  } = HTMLCanvasElement.prototype
  const { getContext } = canvas
  HTMLCanvasElement.prototype.getContext = function (
    this: HTMLCanvasElement,
    ...args: Parameters<typeof getContext>
  ) {
    if (current !== undefined && current.chart === undefined)
      current.chart =
        this.closest("[data-chart]")?.getAttribute("data-chart") ?? undefined
    return getContext.apply(this, args)
  } as HTMLCanvasElement["getContext"]
}

const quantile = (values: ReadonlyArray<number>, q: number) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!
}

const figuresOf = (ms: ReadonlyArray<number>) => ({
  repaints: ms.length,
  p50: quantile(ms, 0.5),
  p95: quantile(ms, 0.95),
  max: Math.max(...ms),
})

// The repaints of one turn of FRAMES mouse moves at the slowed CPU, `at` a
// turn's angle. Each step is one move, then two frames, so each frame paints
// both charts once.
const repaintsOver = async (
  page: Page,
  at: (turn: number) => readonly [x: number, y: number]
) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN })
  await page.evaluate(() => (window.__repaints = []))
  for (let frame = 0; frame < FRAMES; frame++) {
    await page.mouse.move(...at((frame / FRAMES) * 2 * Math.PI))
    await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done))
        )
    )
  }
  const repaints = await page.evaluate(() => window.__repaints ?? [])
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 })
  return repaints
}

test("both charts repaint within 16 ms at p95 on VKTR's open at 4× CPU slowdown", async ({
  page,
}) => {
  test.setTimeout(180_000)
  const code = freshCode("VK")
  // The page must open, and the books land, in the tape's last minute: the
  // chart shades only a minute with a candle, and no book is recorded before a
  // page views the code (apinrdw/kumora#640).
  await page.waitForTimeout(untilMinuteHasRoom((BOOK_SECONDS + 5) * 1_000))
  const now = marketNow()
  const tape = vktrOpenTape(code, freshTradeNumbers(), now)
  const relay = await openIngest()
  for (let from = 0; from < tape.length; from += BATCH)
    await relay.sendStockbit(tape.slice(from, from + BATCH))
  // The books, served as the page opens and draws.
  const books = (async () => {
    for (let half = 0; half < BOOK_SECONDS * 2; half++) {
      await relay.sendAjaib([
        vktrBook(code, VKTR_OPEN.firstPrice, marketNow(), half),
      ])
      await page.waitForTimeout(500)
    }
  })()

  await page.addInitScript(timeRepaints)
  await page.setViewportSize(VIEWPORT)
  await page.goto(`${DASHBOARD}/market-ocean?code=${code}`)
  const footprint = page.getByRole("region", { name: "Footprint" })
  await expect(footprint).toContainText(
    `Footprint minutes: ${VKTR_OPEN.minutes}`,
    { timeout: 30_000 }
  )
  const candleChart = page.locator('[data-chart="candles"]')
  const footprintChart = page.locator('[data-chart="footprint"]')
  await expect(candleChart).toHaveAttribute("data-bubbles", /^[1-9]\d*$/)
  await expect(footprintChart).toHaveAttribute("data-draw-mode", "text")
  await books
  relay.close()
  await expect(candleChart).toHaveAttribute("data-heatmap-slices", /^[1-9]\d*$/)
  const drawn = {
    bubbles: await candleChart.getAttribute("data-bubbles"),
    heatSlices: await candleChart.getAttribute("data-heatmap-slices"),
    imbalances: await footprintChart.getAttribute("data-imbalances"),
    vwapPoints: await footprintChart.getAttribute("data-vwap-points"),
  }

  // A day's thousands of sweeps scroll inside the log: they never stretch
  // the charts beside it past the window.
  for (const chart of [candleChart, footprintChart])
    expect((await chart.boundingBox())!.height).toBeLessThan(VIEWPORT.height)

  // The footprint chart leads: a sine of ±1.5 of its bars, which the candle
  // chart follows minute for minute through the pair.
  await footprintChart.scrollIntoViewIfNeeded()
  const box = (await footprintChart.boundingBox())!
  const amplitude = (box.width / VKTR_OPEN.minutes) * 1.5
  const x = box.x + box.width / 2
  const y = box.y + box.height * 0.4
  await page.mouse.move(x, y)
  await page.mouse.down()
  const repaints = await repaintsOver(page, (turn) => [
    x + Math.sin(turn) * amplitude,
    y,
  ])
  await page.mouse.up()

  const of = (chart: string) =>
    repaints.filter((repaint) => repaint.chart === chart).map((r) => r.ms)
  const figures = {
    candles: figuresOf(of("candles")),
    footprint: figuresOf(of("footprint")),
  }
  const report = JSON.stringify({ cpuSlowdown: CPU_SLOWDOWN, drawn, figures })
  test.info().annotations.push({ type: "repaint", description: report })
  console.log(`Repaint bench: ${report}`)

  for (const chart of ["candles", "footprint"]) {
    // Each frame of the pan repainted the chart.
    expect(of(chart).length).toBeGreaterThanOrEqual(FRAMES * 0.9)
    expect(
      quantile(of(chart), 0.95),
      `${chart} p95 repaint ms`
    ).toBeLessThanOrEqual(P95_BAR_MS)
  }
})

// A day of 300 traded prices, 505 to 2,000, over 100 minutes: each minute
// trades 30 of 60 neighbouring ones, about as many sweeps in all as VKTR's
// open, around a price that walks up and back.
const WIDE_MINUTES = 100
const MINUTE_TRADES = 30
const wideTape = (code: string, base: number, now: number) => {
  const last = Math.floor(now / 60_000) * 60_000 - 60_000
  return Array.from({ length: WIDE_MINUTES }, (_, minute) => {
    const low = Math.round(
      120 * (1 - Math.cos((minute / (WIDE_MINUTES - 1)) * 2 * Math.PI))
    )
    return Array.from({ length: MINUTE_TRADES }, (_trade, index) =>
      stockbitTradeToday({
        seq: base + minute * MINUTE_TRADES + index + 1,
        time: wibTime(
          last - (WIDE_MINUTES - 1 - minute) * 60_000 + index * 2_000
        ),
        ticker: code,
        price: 505 + (low + ((index * 7 + (minute % 2)) % 60)) * 5,
        lot: 1 + ((index * 37 + minute * 13) % 400),
        type: index % 3 === 0 ? "SELL" : "BUY",
      })
    )
  }).flat()
}

test("the candle chart repaints within 16 ms at p95 with the pointer moving over a day of 300 prices at 4× CPU slowdown", async ({
  page,
}) => {
  test.setTimeout(180_000)
  const code = freshCode("VW")
  const tape = wideTape(code, freshTradeNumbers(), marketNow())
  const relay = await openIngest()
  for (let from = 0; from < tape.length; from += BATCH)
    await relay.sendStockbit(tape.slice(from, from + BATCH))
  relay.close()
  await page.addInitScript(timeRepaints)
  await page.setViewportSize(VIEWPORT)
  await page.goto(`${DASHBOARD}/market-ocean?code=${code}`)
  await expect(page.getByRole("region", { name: "Footprint" })).toContainText(
    `Footprint minutes: ${WIDE_MINUTES}`,
    { timeout: 30_000 }
  )
  const candles = page.locator('[data-chart="candles"]')
  await expect(candles).toHaveAttribute(
    "data-strip-columns",
    "Volume Delta TPO"
  )
  await candles.scrollIntoViewIfNeeded()
  const box = (await candles.boundingBox())!
  // The pointer goes up and down the prices: over the candles, then over the
  // columns, dragging the chart, so every frame draws all of it again. A drag
  // over the candles would time the sweep tooltips it opens on the way: on
  // this day they take it past the bar with no column shown too.
  const over = (x: number) => (turn: number) =>
    [
      box.x + x + Math.sin(turn) * 90,
      box.y + box.height * (0.35 + Math.sin(turn * 3) * 0.25),
    ] as const
  const strip = Number(await candles.getAttribute("data-strip-width"))
  const plot = await candles.evaluate((host) =>
    Math.max(
      ...[...host.querySelectorAll("canvas")].map(
        (canvas) => canvas.getBoundingClientRect().width
      )
    )
  )
  const onCandles = over((plot - strip) / 2)
  await page.mouse.move(...onCandles(0))
  await expect(candles).toHaveAttribute("data-pointed-price", /^\d+$/)
  const hover = await repaintsOver(page, onCandles)
  const onColumns = over(plot - strip / 2)
  await page.mouse.move(...onColumns(0))
  await page.mouse.down()
  const pan = await repaintsOver(page, onColumns)
  await page.mouse.up()

  const ms = (repaints: typeof hover) =>
    repaints.filter(({ chart }) => chart === "candles").map((each) => each.ms)
  const rows = (await candles.getAttribute("data-volume-profile"))!
  const report = JSON.stringify({
    cpuSlowdown: CPU_SLOWDOWN,
    drawnRows: rows.split(" ").length,
    figures: { hover: figuresOf(ms(hover)), pan: figuresOf(ms(pan)) },
  })
  test.info().annotations.push({ type: "repaint", description: report })
  console.log(`Repaint bench, 300 prices: ${report}`)
  for (const repaints of [hover, pan]) {
    expect(ms(repaints).length).toBeGreaterThanOrEqual(FRAMES * 0.9)
    expect(quantile(ms(repaints), 0.95), "p95 repaint ms").toBeLessThanOrEqual(
      P95_BAR_MS
    )
  }
})
