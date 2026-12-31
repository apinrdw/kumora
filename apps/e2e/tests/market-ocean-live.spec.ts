import type { Locator, Page } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { volumeInk } from "../support/chart"
import { marketNow, untilMinuteHasRoom, wibTime } from "../support/clock"
import { signInUrl } from "../support/flows"
import {
  ajaibTradeToday,
  freshCode,
  freshTradeNumbers,
  openIngest,
  openSilentIngest,
} from "../support/ingest"
import { stockbitTradeToday } from "../support/stockbit"
import { expect, test } from "../support/test"

// Market Ocean's live day, as Market Live Waves drove it: the charts, the
// feeds' pills and the page's viewer socket, and the ingest socket that
// feeds them.
const PAGE = "/market-ocean"
// BBCA selected, at the default 1280 px.
const LIVE = `${PAGE}?code=BBCA`
// Ajaib's trades enter after 5 s without Stockbit's; the rest is slack.
const TAKEOVER = 15_000

// A chart's visible logical range, in bars.
const range = async (chart: Locator) => ({
  from: Number(await chart.getAttribute("data-from")),
  to: Number(await chart.getAttribute("data-to")),
})

// The candle and the footprint chart's ranges, once neither has moved for a
// moment.
const settled = async (page: Page) => {
  const ranges = async () =>
    [
      await range(page.locator('[data-chart="candles"]')),
      await range(page.locator('[data-chart="footprint"]')),
    ] as const
  let last: Awaited<ReturnType<typeof ranges>> | undefined
  await expect
    .poll(
      async () => {
        const before = JSON.stringify(last)
        last = await ranges()
        return JSON.stringify(last) === before
      },
      { intervals: [250] }
    )
    .toBe(true)
  return last!
}

test.describe("signed in", () => {
  test.use({ storageState: MEMBER.storageState })

  test("the selected code's candles draw on the chart as trades arrive", async ({
    page,
  }) => {
    const relay = await openIngest()
    const base = freshTradeNumbers()
    // A code of its own, so its candles are this test's alone, a repeat's
    // too: today's object keeps every code's candles.
    const code = freshCode("CN")
    const sentAt = marketNow()
    const tradeAt = (sequence: number, price: number, minutes: number) =>
      stockbitTradeToday({
        seq: base + sequence,
        time: wibTime(sentAt + minutes * 60_000),
        ticker: code,
        price,
        lot: 1,
      })
    await relay.sendStockbit([tradeAt(1, 9275, 0)])
    await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
    const chart = page.getByRole("region", { name: "Chart" })
    await expect(chart.getByRole("heading", { name: code })).toBeVisible()
    await expect(chart).toContainText("One-minute candles: 1")
    await expect(chart).toContainText("9,275")
    await expect(chart.locator("canvas").first()).toBeVisible()
    const credit = chart.getByRole("link", {
      name: "TradingView Lightweight Charts™",
    })
    await expect(credit).toHaveAttribute("href", "https://www.tradingview.com/")
    // `--text-muted` in apps/dashboard/src/styles.css, the credit's own colour.
    await expect(credit).toHaveCSS("color", "rgb(131, 154, 174)")

    // A delta: the next minute opens its own candle.
    await relay.sendStockbit([tradeAt(2, 9300, 1)])
    await expect(chart).toContainText("One-minute candles: 2")
    await expect(chart).toContainText("9,300")
    relay.close()
  })

  test("the footprint chart draws the selected code's footprint cells and footer as trades arrive", async ({
    page,
  }) => {
    const relay = await openIngest()
    const base = freshTradeNumbers()
    // A code of its own: today's object keeps every code's footprints.
    const code = freshCode("FP")
    const sentAt = marketNow()
    const time = wibTime(sentAt)
    await relay.sendStockbit([
      stockbitTradeToday({
        seq: base + 1,
        time,
        ticker: code,
        price: 500,
        lot: 3,
      }),
      stockbitTradeToday({
        seq: base + 2,
        time,
        ticker: code,
        price: 505,
        lot: 2,
        type: "SELL",
      }),
    ])
    // A 5K screen's width: 10 minutes of the footprint chart, in Market
    // Ocean's charts column, then read as text.
    await page.setViewportSize({ width: 5120, height: 1440 })
    await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
    const footprint = page.getByRole("region", { name: "Footprint" })
    const minute = (at: number) => `${wibTime(at).slice(0, 5)}:00`
    // 3 lots bought at 500, 2 sold at 505.
    await expect(footprint).toContainText(
      `Footprint minutes: 1. ${minute(sentAt)}: Vol 5, Δ +1, CVD +1`
    )
    // The opening window is 10 minutes wide: each reads as `sell × buy`
    // text, over a footer of numbers.
    const canvas = footprint.locator('[data-chart="footprint"]')
    await expect(canvas).toHaveAttribute("data-draw-mode", "text")
    await expect(canvas).toHaveAttribute("data-footer", "numbers")

    // A delta: the next minute's sell runs CVD below zero.
    const next = sentAt + 60_000
    await relay.sendStockbit([
      stockbitTradeToday({
        seq: base + 3,
        time: wibTime(next),
        ticker: code,
        price: 500,
        lot: 4,
        type: "SELL",
      }),
    ])
    await expect(footprint).toContainText(
      `Footprint minutes: 2. ${minute(next)}: Vol 4, Δ −4, CVD −3`
    )
    relay.close()
  })

  test("a negotiated block only Ajaib sent, naming no board, stays out of the charts", async ({
    page,
  }) => {
    const relay = await openIngest()
    const base = freshTradeNumbers()
    const code = freshCode("BT")
    const sentAt = marketNow()
    const next = sentAt + 60_000
    const trade = (seq: number, at: number, price: number, lot: number) =>
      ajaibTradeToday({
        seq: base + seq,
        time: wibTime(at),
        ticker: code,
        price,
        lot,
      })
    // Stockbit sends nothing, so all three enter once Ajaib's trades take over.
    // VKTR's block of 2026-12-29, between two regular trades.
    await relay.sendAjaib([
      trade(1, sentAt, 197, 392),
      trade(2, sentAt, 200, 21_250_000),
      trade(3, next, 197, 3),
    ])
    await page.setViewportSize({ width: 5120, height: 1440 })
    await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
    const minute = (at: number) => `${wibTime(at).slice(0, 5)}:00`
    const footprint = page.getByRole("region", { name: "Footprint" })
    await expect(footprint).toContainText("Footprint minutes: 2.", {
      timeout: TAKEOVER,
    })
    await expect(footprint).toContainText(
      `${minute(next)}: Vol 3, Δ +3, CVD +395`
    )
    relay.close()
  })

  test("Ajaib's trades wait while Stockbit sends, enter under BACKUP once it stops, and stand by again when it returns", async ({
    page,
  }) => {
    const relay = await openIngest()
    const base = freshTradeNumbers()
    const code = freshCode("SB")
    const sentAt = marketNow()
    const trade = (seq: number, lot: number) => ({
      seq: base + seq,
      time: wibTime(sentAt),
      ticker: code,
      price: 500,
      lot,
    })
    await page.setViewportSize({ width: 5120, height: 1440 })
    await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
    const footprint = page.getByRole("region", { name: "Footprint" })
    const feed = page.getByRole("group", { name: "Feed", exact: true })
    await expect(feed).toBeVisible()

    // Stockbit sends, which ends a takeover an earlier test left. Ajaib's
    // trade then arrives before Stockbit's next, so that one on the page says
    // Ajaib's is held.
    await relay.sendStockbit([stockbitTradeToday(trade(1, 1))])
    await relay.sendAjaib([ajaibTradeToday(trade(3, 20))])
    await relay.sendStockbit([stockbitTradeToday(trade(2, 2))])
    await expect(footprint).toContainText("Vol 3,")
    await expect(feed).not.toContainText("BACKUP")

    await expect(feed).toContainText("BACKUP", { timeout: TAKEOVER })
    await expect(footprint).toContainText("Vol 23,")

    await relay.sendStockbit([stockbitTradeToday(trade(4, 4))])
    await expect(feed).not.toContainText("BACKUP")
    await expect(footprint).toContainText("Vol 27,")
    relay.close()
  })

  test("the footprint chart opens on 10 minutes, pans with the candle chart both ways, zooms alone and shows a ladder of exact lots", async ({
    page,
  }) => {
    const relay = await openIngest()
    const base = freshTradeNumbers()
    const code = freshCode("NV")
    const now = marketNow()
    // 20 minutes up to now, each 12,345 lots sold and 1,500 bought.
    await relay.sendStockbit(
      Array.from({ length: 20 }, (_, index) => {
        const time = wibTime(now - (19 - index) * 60_000)
        const price = 500 + (index % 4) * 5
        return [
          stockbitTradeToday({
            seq: base + 2 * index + 1,
            time,
            ticker: code,
            price,
            lot: 12_345,
            type: "SELL",
          }),
          stockbitTradeToday({
            seq: base + 2 * index + 2,
            time,
            ticker: code,
            price: price + 5,
            lot: 1_500,
          }),
        ]
      }).flat()
    )
    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
    const footprint = page.getByRole("region", { name: "Footprint" })
    await expect(footprint).toContainText("Footprint minutes: 20")
    const candleChart = page.locator('[data-chart="candles"]')
    const footprintChart = page.locator('[data-chart="footprint"]')
    const width = async (chart: typeof candleChart) => {
      const { from, to } = await range(chart)
      return to - from
    }

    // Exactly 10 whole minutes: a range 9 bars wide.
    await expect.poll(() => width(footprintChart)).toBe(9)
    const [opened1, opened2] = await settled(page)
    expect(Number.isInteger(opened2.from)).toBe(true)

    // Dragging the candle chart moves the footprint chart by the same minutes,
    // and back.
    const box1 = (await candleChart.boundingBox())!
    const drag = async (dx: number) => {
      const y = box1.y + box1.height * 0.4
      await page.mouse.move(box1.x + box1.width / 2, y)
      await page.mouse.down()
      await page.mouse.move(box1.x + box1.width / 2 + dx, y, { steps: 8 })
      await page.mouse.up()
    }
    await drag(240)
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
    await drag(-240)
    await expect
      .poll(async () => (await range(footprintChart)).from.toFixed(1))
      .toBe(opened2.from.toFixed(1))
    expect((await range(candleChart)).from).toBeCloseTo(opened1.from, 1)

    // A horizontal wheel on the candle chart pans the footprint chart too, and
    // back.
    await page.mouse.wheel(-150, 0)
    await page.mouse.wheel(-150, 0)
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
    await page.mouse.wheel(300, 0)
    await expect
      .poll(async () => (await range(footprintChart)).from.toFixed(1))
      .toBe(opened2.from.toFixed(1))

    // Hovering a minute on the footprint chart: its ladder of exact lots.
    const box2 = (await footprintChart.boundingBox())!
    await page.mouse.move(box2.x + (box2.width - 72) / 2, box2.y + 120)
    const ladder = page.getByRole("tooltip", { name: "Footprint ladder" })
    await expect(ladder).toContainText("12,345")
    await expect(ladder).toContainText("1,500")
    await expect(ladder).toContainText("Vol13,845")
    await expect(ladder).toContainText("Δ−10,845")
    await expect(ladder.locator("tr[data-here]")).toHaveCount(1)

    // Dragging the footprint chart moves the candle chart by the same minutes.
    const [dragged1, dragged2] = await settled(page)
    const y2 = box2.y + 120
    await page.mouse.move(box2.x + box2.width / 2, y2)
    await page.mouse.down()
    await page.mouse.move(box2.x + box2.width / 2 + 300, y2, { steps: 8 })
    await page.mouse.up()
    await expect
      .poll(async () => (await range(footprintChart)).from)
      .toBeLessThan(dragged2.from - 1)
    await expect
      .poll(async () => {
        const [one, two] = await Promise.all([
          range(candleChart),
          range(footprintChart),
        ])
        return Math.abs(one.from - dragged1.from - (two.from - dragged2.from))
      })
      .toBeLessThan(0.05)
    // The drag ended over its price scale, so the pointer is on no minute.
    await expect(ladder).toHaveCount(0)

    // The wheel zooms the footprint chart alone, over its plot.
    await page.mouse.move(box2.x + box2.width / 2, y2)
    const before1 = await range(candleChart)
    await page.mouse.wheel(0, -600)
    await expect.poll(() => width(footprintChart)).toBeLessThan(9)
    expect(await range(candleChart)).toEqual(before1)

    // A click on the candle chart jumps the footprint chart there, at the
    // minutes the wheel zoomed it to. Left of the day profiles' columns, which
    // take no click, and as high as the drags above: the chart's lower half is
    // out of the window.
    const zoomed = await range(footprintChart)
    await page.mouse.click(
      box1.x + box1.width * 0.4,
      box1.y + box1.height * 0.4
    )
    await expect
      .poll(async () => (await range(footprintChart)).from)
      .not.toBeCloseTo(zoomed.from, 0)
    expect(await width(footprintChart)).toBeCloseTo(zoomed.to - zoomed.from, 1)
    relay.close()
  })

  test("a new minute scrolls the candle chart on and leaves the footprint chart where it was dragged, with no ladder, the pointer resting on the candle chart", async ({
    page,
  }) => {
    const relay = await openIngest()
    const base = freshTradeNumbers()
    const code = freshCode("NM")
    const now = marketNow()
    const trade = (seq: number, at: number) =>
      stockbitTradeToday({
        seq: base + seq,
        time: wibTime(at),
        ticker: code,
        price: 500,
        lot: 10,
      })
    // 20 minutes up to now.
    await relay.sendStockbit(
      Array.from({ length: 20 }, (_, index) =>
        trade(index + 1, now - (19 - index) * 60_000)
      )
    )
    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
    await expect(page.getByRole("region", { name: "Footprint" })).toContainText(
      "Footprint minutes: 20"
    )
    const candleChart = page.locator('[data-chart="candles"]')
    const footprintChart = page.locator('[data-chart="footprint"]')
    await expect
      .poll(async () => {
        const { from, to } = await range(footprintChart)
        return to - from
      })
      .toBe(9)
    const [, opened2] = await settled(page)

    // The footprint chart dragged back, its newest minute out of view; then the
    // pointer rests on the candle chart, on the minute 8 before that one.
    const box1 = (await candleChart.boundingBox())!
    const box2 = (await footprintChart.boundingBox())!
    await page.mouse.move(box2.x + box2.width / 2, box2.y + 120)
    await page.mouse.down()
    await page.mouse.move(box2.x + box2.width / 2 + 300, box2.y + 120, {
      steps: 8,
    })
    await page.mouse.up()
    await expect
      .poll(async () => (await range(footprintChart)).from)
      .toBeLessThan(opened2.from - 1)
    const [rested1, rested2] = await settled(page)
    const bars = rested1.to - rested1.from + 1
    await page.mouse.move(
      box1.x +
        ((opened2.to - 8 - rested1.from + 0.5) / bars) * (box1.width - 72),
      box1.y + box1.height * 0.4
    )

    // A minute after every one drawn: the candle chart scrolls on a bar by
    // itself.
    await relay.sendStockbit([trade(21, now + 2 * 60_000)])
    await expect
      .poll(async () => (await range(candleChart)).from)
      .toBeCloseTo(rested1.from + 1, 1)
    expect((await settled(page))[1]).toEqual(rested2)
    // The footprint chart's header goes on to that minute, not to the pointed
    // one.
    await expect(
      page.getByRole("group", { name: "Footprint minute" })
    ).toContainText(wibTime(now + 2 * 60_000).slice(0, 5))
    await expect(
      page.getByRole("tooltip", { name: "Footprint ladder" })
    ).toHaveCount(0)
    relay.close()
  })

  // The gap's minute is on the charts as a blank one, after the code's last
  // candle, and the code's next trade takes its place.
  for (const [opened, reload] of [
    ["open through", false],
    ["opened after", true],
  ] as const)
    test(`on a page ${opened} a relay gap, both charts go on to the code's next trade, in the minute the gap left blank`, async ({
      page,
    }) => {
      const relay = await openIngest()
      const base = freshTradeNumbers()
      const code = freshCode("RG")
      const trade = (seq: number, at: number) =>
        stockbitTradeToday({
          seq: base + seq,
          time: wibTime(at),
          ticker: code,
          price: 500,
          lot: 10,
        })
      // 20 minutes up to the one before now.
      const traded = marketNow() - 60_000
      await relay.sendStockbit(
        Array.from({ length: 20 }, (_, index) =>
          trade(index + 1, traded - (19 - index) * 60_000)
        )
      )
      await page.setViewportSize({ width: 1920, height: 1080 })
      await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
      const footprintChart = page.locator('[data-chart="footprint"]')
      // The footprint chart's last column is the minute of `at`: its ladder
      // names it.
      const expectLastColumn = (at: number) =>
        expect(async () => {
          const box = (await footprintChart.boundingBox())!
          // The price scale is 72 px wide.
          await page.mouse.move(box.x + 5, box.y + 120)
          await page.mouse.move(box.x + (box.width - 72) * 0.95, box.y + 120)
          await expect(
            page.getByRole("tooltip", { name: "Footprint ladder" })
          ).toContainText(`${wibTime(at).slice(0, 5)} WIB`, { timeout: 500 })
        }).toPass({ timeout: 10_000 })
      await expectLastColumn(traded)

      // The gap opens and closes in one minute, so it leaves one blank.
      await page.waitForTimeout(untilMinuteHasRoom(10_000))
      const gapAt = marketNow()
      const pill = page.getByRole("group", { name: "Feed", exact: true })
      await relay.report("Stockbit", "closed")
      await expect(pill).toContainText("UNAVAILABLE")
      await relay.report("Stockbit", "alive")
      await expect(pill).toContainText("LIVE")
      if (reload) await page.reload()
      await expectLastColumn(traded)

      const [rested1, rested2] = await settled(page)
      await relay.sendStockbit([trade(21, gapAt)])
      await expectLastColumn(gapAt)
      // The candle chart goes on by as many bars: more than one when another
      // test's gap left a minute between them blank too.
      await expect
        .poll(async () => {
          const [one, two] = await Promise.all([
            range(page.locator('[data-chart="candles"]')),
            range(footprintChart),
          ])
          return Math.abs(two.from - rested2.from - (one.from - rested1.from))
        })
        .toBeLessThan(0.05)
      relay.close()
    })

  test("the candle chart's volume pane splits each minute into buy and sell lots", async ({
    page,
  }) => {
    const relay = await openIngest()
    const base = freshTradeNumbers()
    const code = freshCode("VP")
    const time = wibTime(marketNow())
    // 3 lots bought, then 2 sold, in one minute.
    await relay.sendStockbit([
      stockbitTradeToday({
        seq: base + 1,
        time,
        ticker: code,
        price: 500,
        lot: 3,
      }),
      stockbitTradeToday({
        seq: base + 2,
        time,
        ticker: code,
        price: 495,
        lot: 2,
        type: "SELL",
      }),
    ])
    await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
    await expect(page.getByText("One-minute candles: 1")).toBeAttached()
    const chart = page.locator('[data-chart="candles"]')
    // Its bar is green at the bottom and red above, 3 lots to 2: more
    // green than red.
    await expect
      .poll(async () => {
        const ink = await volumeInk(chart)
        return ink.sell > 0 && ink.buy > ink.sell
      })
      .toBe(true)
    relay.close()
  })

  test("the pill reads the feed still arriving, and both down dims the panes with STALE", async ({
    page,
  }) => {
    const relay = await openIngest()
    // On-time trades, so an earlier test's past-stamped ones don't leave
    // Stockbit DELAYED.
    const base = freshTradeNumbers()
    const code = freshCode("PL")
    const time = wibTime(marketNow())
    await relay.sendStockbit(
      Array.from({ length: 5 }, (_, index) =>
        stockbitTradeToday({
          seq: base + index + 1,
          time,
          ticker: code,
          price: 500,
          lot: 1,
        })
      )
    )
    await relay.report("Stockbit", "alive")
    await relay.report("Ajaib", "alive")
    await page.goto(`${DASHBOARD}${LIVE}`)
    const conditions = page.getByRole("group", { name: "Market conditions" })
    const pill = conditions.getByRole("group", { name: "Feed", exact: true })
    const chart = page.getByRole("region", { name: "Chart" })
    // The Test stage's clock offset puts the market in session 1.
    await expect(conditions.getByLabel("Market phase")).toHaveText("Session 1")
    await expect(pill).toContainText("LIVE")

    // Down to Ajaib alone: the panes stay live.
    await relay.report("Stockbit", "closed")
    await expect(pill).toContainText("LIVE")
    await expect(chart).not.toHaveAttribute("data-stale")

    await relay.report("Ajaib", "closed")
    await expect(pill).toContainText("UNAVAILABLE")
    for (const name of ["Chart", "Watchlist", "Order book"])
      await expect(page.getByRole("region", { name })).toHaveAttribute(
        "data-stale",
        "true"
      )
    relay.close()
  })

  test("a dropped page socket shows Reconnecting… without blaming the feeds", async ({
    page,
  }) => {
    // The page's socket goes through Playwright: the test drops it, then
    // refuses reconnects until it lets one through.
    let accept = true
    let dropPage: (() => void) | undefined
    await page.routeWebSocket(/\/market-live\/live$/, (socket) => {
      if (!accept) return socket.close({ code: 1012, reason: "Restart" })
      socket.connectToServer()
      dropPage = () => {
        accept = false
        void socket.close({ code: 1012, reason: "Restart" })
      }
    })
    await page.goto(`${DASHBOARD}${LIVE}`)
    const conditions = page.getByRole("group", { name: "Market conditions" })
    await expect(
      conditions.getByRole("group", { name: "Feed", exact: true })
    ).toBeVisible()
    await expect.poll(() => dropPage !== undefined).toBe(true)
    dropPage!()
    await expect(conditions.getByRole("status")).toHaveText("Reconnecting…")
    await expect(
      conditions.getByRole("group", { name: "Feed", exact: true })
    ).toBeHidden()
    await expect(page.getByRole("region", { name: "Chart" })).toHaveAttribute(
      "data-stale",
      "true"
    )
    // The reconnect's fresh snapshot brings the pills back.
    accept = true
    await expect(
      conditions.getByRole("group", { name: "Feed", exact: true })
    ).toBeVisible({
      timeout: 15_000,
    })
  })

  test("a signed-out reconnect closes with 4401 and lands on sign-in", async ({
    page,
    context,
  }) => {
    // The page's socket goes through Playwright, so the test can drop it.
    let dropPage: (() => void) | undefined
    await page.routeWebSocket(/\/market-live\/live$/, (socket) => {
      socket.connectToServer()
      dropPage = () => socket.close({ code: 1012, reason: "Restart" })
    })
    await page.goto(`${DASHBOARD}${LIVE}`)
    await expect(
      page
        .getByRole("group", { name: "Market conditions" })
        .getByRole("group", { name: "Feed", exact: true })
    ).toBeVisible()
    await expect.poll(() => dropPage !== undefined).toBe(true)
    await page.unrouteAll()
    await context.clearCookies()
    dropPage!()
    await expect(page).toHaveURL(signInUrl(LIVE), {
      timeout: 15_000,
    })
  })

  test("a 4426 close asks for a reload", async ({ page }) => {
    await page.routeWebSocket(/\/market-live\/live$/, (socket) =>
      socket.close({ code: 4426, reason: "New version, reload" })
    )
    await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
    const alert = page.getByRole("alert")
    await expect(alert).toBeVisible()
    await expect(alert).toContainText("Reload to continue")
  })
})

test("a signed-out visit goes to sign-in, keeping the page", async ({
  page,
}) => {
  await page.goto(`${DASHBOARD}${PAGE}`)
  await expect(page).toHaveURL(signInUrl(PAGE))
})

test("a wrong ingest token closes the ingest socket with 4403", async () => {
  const relay = await openIngest("not the token")
  expect(await relay.closed).toBe(4403)
})

test("an ingest socket that sends no token is closed with 4408", async () => {
  // Between 10 and 20 s after it opened, at the trading-day object's alarm.
  test.setTimeout(25_000)
  const silent = await openSilentIngest()
  expect(await silent.closed).toBe(4408)
})
