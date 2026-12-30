// Seam (b) of spec apinrdw/kumora#138, a recorded day, on Market Ocean: the
// day strip's dropdown opens a day at its close under `?day=`, with its whole-day
// candles, its sweeps and the RECORDED pill; the replay cursor scrubs back,
// plays forward and reads "Not recorded" in a relay gap; Today · live goes
// back to the live page; a 401 answer sends the viewer to sign in. A kept
// Market Live Waves link lands here.
import {
  WibDate,
  encodeRecordedCandles,
  recordedDayPath,
} from "@workspace/relay"
import type { Locator } from "@playwright/test"
import { DateTime, Effect } from "effect"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { cursorPlace, volumeInk } from "../support/chart"
import { untilRecorded } from "../support/recorded-day"
import {
  MERGE_WINDOW,
  marketNow,
  untilMarketTime,
  wibTime,
} from "../support/clock"
import { signInUrl } from "../support/flows"
import {
  expectNoCodeListYet,
  freshCode,
  freshTradeNumbers,
  openIngest,
  wibToday,
} from "../support/ingest"
import { stockbitTradeToday } from "../support/stockbit"
import { expect, test } from "../support/test"
import { WATCHLIST_KEY } from "../support/watchlist"

const PAGE = "/market-ocean"

test.use({ storageState: MEMBER.storageState })

// A book's figure by its label in its day figures grid.
const figureIn = (scope: Locator, label: string) =>
  scope
    .getByLabel("Day figures")
    .locator("dt", { hasText: label })
    .locator("+ dd")

test("the day strip opens a recorded day at its close, it replays, and Today · live returns", async ({
  page,
  request,
}) => {
  // Past the relay gap the Order book must not read "Not recorded".
  await expectNoCodeListYet(request)
  const base = freshTradeNumbers()
  // A code of its own: today's object keeps every code's candles.
  const code = freshCode("RP")
  const day = WibDate.make(wibToday())
  const sentAt = marketNow()
  const time = wibTime(sentAt)
  const relay = await openIngest()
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
    }),
  ])
  // Today has not sealed, so the index lists no day yet: the strip is
  // answered with today as a recorded day, whose GETs the object answers
  // from what it flushed.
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
  // A relay gap ending 5 minutes before the trades.
  const gapFrom = Math.floor(sentAt / 1_000) * 1_000 - 15 * 60_000
  const gapTo = gapFrom + 10 * 60_000
  await page.route(
    (url) => url.pathname === `/market-live/days/${day}/gaps`,
    (route) => route.fulfill({ json: { gaps: [{ from: gapFrom, to: gapTo }] } })
  )
  await page.addInitScript(
    ([key, watched]) => window.localStorage.setItem(key, watched),
    [WATCHLIST_KEY, JSON.stringify([code])] as const
  )
  // A wide desktop's width: 10 minutes of the footprint chart then read as
  // text in Market Ocean's charts column.
  await page.setViewportSize({ width: 5120, height: 1440 })
  await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
  const conditions = page.getByRole("group", { name: "Market conditions" })
  await expect(
    conditions.getByRole("group", { name: "Feed", exact: true })
  ).toBeVisible()

  // The merge window is waited out from when the live page shows
  // the trades, not from `sentAt`. The window opens when the object takes a
  // trade (candles.ts), which is after the spec sent it and no later than the
  // page showing it, so a slow connection or object can't make the relay
  // close on trades still inside it.
  // The two buys are one sweep, numbered by its first trade.
  const sweep = page
    .getByRole("region", { name: "Sweep log" })
    .locator(`[data-sweep-id="${base + 1}"]`)
  await expect(sweep).toBeVisible()
  const arrivedBy = marketNow()
  // The relay closing flushes at once what has left its 5 s merge window
  // (candles.ts), so it closes once the trades have, rather than waiting for
  // the next minute's flush.
  await page.waitForTimeout(untilMarketTime(arrivedBy + MERGE_WINDOW))
  relay.close()

  // Recorded once the close's flush has run.
  await untilRecorded(page, day, code, 5)

  const strip = page.getByRole("combobox", { name: "Trading day" })
  await strip.click()
  await page.getByRole("option", { name: /IHSG 0\.50% naik/ }).click()
  await expect(page).toHaveURL(new RegExp(`[?&]day=${day}(&|$)`))
  await expect(conditions).toContainText("RECORDED")
  await expect(conditions).toContainText("at the close")
  await expect(
    conditions.getByRole("group", { name: "Feed", exact: true })
  ).toHaveCount(0)
  await expect(strip).toContainText(/IHSG.*0\.50%/)

  await expect(page.getByText("One-minute candles: 1")).toBeAttached()
  // At the close, the candle chart's volume bar shows the 5 lots bought in
  // green.
  const candles = page.locator('[data-chart="candles"]')
  await expect
    .poll(async () => (await volumeInk(candles)).buy)
    .toBeGreaterThan(0)
  // The footprint chart draws the recorded footprint: 5 lots bought.
  const footprint = page.getByRole("region", { name: "Footprint" })
  const tradedMinute = `${time.slice(0, 5)}:00`
  await expect(footprint).toContainText(
    `Footprint minutes: 1. ${tradedMinute}: Vol 5, Δ +5, CVD +5`
  )
  await expect(footprint.locator('[data-chart="footprint"]')).toHaveAttribute(
    "data-draw-mode",
    "text"
  )
  // The watched book's last price, worked out in the browser.
  const last = page
    .getByRole("region", { name: "Watchlist" })
    .locator(`[data-code="${code}"]`)
    .getByLabel("Last price")
  await expect(last).toHaveText("505")
  // The watched book stays live only: the replayed day shows in its header,
  // not in its day figures or meters.
  const card = page
    .getByRole("region", { name: "Watchlist" })
    .locator(`[data-code="${code}"]`)
  await expect(card.getByLabel("Day figures").locator("dd")).toHaveText(
    Array.from({ length: 8 }, () => "—")
  )
  await expect(card.getByLabel("Net flow value")).toHaveText("—")
  await expect(card.getByLabel("RVOL value")).toHaveText("—")
  await expect(sweep).toBeVisible()

  // Scrubbed back into the relay gap: nothing traded yet, and the book says
  // it wasn't recorded.
  const scrubber = page.getByRole("slider", { name: "Replay cursor" })
  await scrubber.fill(String(gapFrom + 60_000))
  await expect(conditions).toContainText(`at ${wibTime(gapFrom + 60_000)}`)
  await expect(sweep).toHaveCount(0)
  await expect(
    page.getByRole("region", { name: "Order book", exact: true })
  ).toContainText("Not recorded")
  await expect(last).toHaveCount(0)
  // The footprint follows the cursor: its minute hasn't come yet.
  await expect(footprint).toContainText("Footprint minutes: 0")
  // The candle chart's volume bar is greyed: its minute comes after the cursor.
  await expect.poll(() => volumeInk(candles)).toEqual({ buy: 0, sell: 0 })
  // The scrubber shades the gap.
  await expect(
    page
      .getByRole("group", { name: "Replay" })
      .locator('[title="Not recorded"]')
  ).toHaveCount(1)

  // Past the gap, then Play at 60× runs into the trades.
  await scrubber.fill(String(gapTo + 60_000))
  await expect(
    page.getByRole("region", { name: "Order book", exact: true })
  ).not.toContainText("Not recorded")
  const replay = page.getByRole("group", { name: "Replay" })
  await replay.getByRole("button", { name: "60×" }).click()
  await replay.getByRole("button", { name: "Play" }).click()
  await expect(last).toHaveText("505", { timeout: 15_000 })
  await expect(sweep).toBeVisible()
  await replay.getByRole("button", { name: "Pause" }).click()
  await expect(replay.getByRole("button", { name: "Play" })).toBeVisible()

  // Half way through the trades' minute, the cursor line sits half way from
  // that minute's centre to the next.
  const tradedAt = Math.floor(sentAt / 60_000) * 60_000
  await scrubber.fill(String(tradedAt + 30_000))
  await expect(conditions).toContainText(`at ${wibTime(tradedAt + 30_000)}`)
  await expect
    .poll(async () => {
      const { x, minute, spacing } = await cursorPlace(candles)
      return Math.round(((x - minute) / spacing) * 100) / 100
    })
    .toBe(0.5)
  const { x, minute, spacing } = await cursorPlace(candles)
  expect(minute).toBeGreaterThan(0)
  expect(spacing).toBeGreaterThan(0)
  expect(x).toBeGreaterThan(minute)
  expect(x).toBeLessThan(minute + spacing)

  // Dragged to its end, its last whole-second step, the cursor is at the
  // close, not a second before.
  await scrubber.fill(String(Number(await scrubber.getAttribute("max")) - 999))
  await expect(conditions).toContainText("at the close")

  await strip.click()
  await page.getByRole("option", { name: "Today · live" }).click()
  await expect(page).not.toHaveURL(/[?&]day=/)
  await expect(
    conditions.getByRole("group", { name: "Feed", exact: true })
  ).toBeVisible()
})

test("a recorded day's Order book shows its day figures, VWAP, Net flow and RVOL as of the replay cursor", async ({
  page,
}) => {
  const base = freshTradeNumbers()
  const code = freshCode("RF")
  const day = WibDate.make(wibToday())
  const now = marketNow()
  const minute = Math.floor(now / 60_000) * 60_000
  const before = minute - 2 * 60_000
  // 10 lots sold at 500 two minutes before 40 bought at 505: Rp0.5 M sold,
  // then Rp2.02 M bought, a VWAP of 500 and then 25,200 / 50 = 504.
  const relay = await openIngest()
  await relay.sendStockbit([
    stockbitTradeToday({
      seq: base + 1,
      time: wibTime(before + 10_000),
      ticker: code,
      price: 500,
      lot: 10,
      type: "SELL",
    }),
    stockbitTradeToday({
      seq: base + 2,
      time: wibTime(now),
      ticker: code,
      price: 505,
      lot: 40,
    }),
  ])
  // Five recorded days before today, as the strip lists them: the code
  // traded 5 lots in the first trade's minute on each, so its baseline is 5
  // lots from that minute on. The Test stage keeps no earlier day, so their
  // candles and relay gaps, none, are answered here.
  const earlier = [1, 2, 3, 4, 5].map((back) =>
    WibDate.make(
      new Date(Date.parse(`${day}T00:00:00Z`) - back * 86_400_000)
        .toISOString()
        .slice(0, 10)
    )
  )
  await page.route(
    (url) => url.pathname === "/market-live/days",
    (route) =>
      route.fulfill({
        json: {
          days: [day, ...earlier].map((each) => ({
            day: each,
            trades: 1,
            gap: false,
          })),
        },
      })
  )
  for (const each of earlier) {
    const path = Effect.runSync(
      recordedDayPath(each, { _tag: "Candles", code })
    )
    const offset =
      Date.parse(`${each}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)
    const body = Effect.runSync(
      encodeRecordedCandles({
        code,
        candles: [
          {
            code,
            minute: DateTime.makeUnsafe(before + offset),
            open: 500,
            high: 500,
            low: 500,
            close: 500,
            volume: 5,
            value: 250_000,
            buyValue: 250_000,
            sellValue: 0,
            frequency: 1,
          },
        ],
      })
    )
    await page.route(
      (url) => url.pathname === new URL(path, DASHBOARD).pathname,
      (route) =>
        route.fulfill({ body, headers: { "Content-Type": "application/json" } })
    )
    const gapsPath = Effect.runSync(recordedDayPath(each, { _tag: "Gaps" }))
    await page.route(
      (url) => url.pathname === new URL(gapsPath, DASHBOARD).pathname,
      (route) => route.fulfill({ json: { gaps: [] } })
    )
  }
  await page.setViewportSize({ width: 5120, height: 1440 })
  // As the first test: closed once the trades left the merge window, and
  // recorded once the close's flush has run.
  await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
  await expect(
    page
      .getByRole("region", { name: "Sweep log" })
      .locator(`[data-sweep-id="${base + 2}"]`)
  ).toBeVisible()
  const book = page.getByRole("region", { name: "Order book", exact: true })
  await page.waitForTimeout(untilMarketTime(marketNow() + MERGE_WINDOW))
  relay.close()
  await untilRecorded(page, day, code, 50)

  await page.goto(`${DASHBOARD}${PAGE}?code=${code}&day=${day}`)
  const conditions = page.getByRole("group", { name: "Market conditions" })
  await expect(conditions).toContainText("RECORDED")
  // The day's two minutes loaded, and the book read at the close first.
  await expect(page.getByText("One-minute candles: 2")).toBeAttached()
  await expect(figureIn(book, "VWAP")).toHaveText("504")
  const header = page
    .getByRole("region", { name: "Footprint" })
    .getByRole("group", { name: "Footprint minute" })
  const scrubber = page.getByRole("slider", { name: "Replay cursor" })
  const seek = async (at: number) => {
    await scrubber.fill(String(at))
    await expect(conditions).toContainText(`at ${wibTime(at)}`)
  }
  const shows = async (figures: {
    readonly last: string
    readonly vwap: string
    readonly vol: string
    readonly netFlow: RegExp
    readonly buy: string
    readonly rvol: string
  }) => {
    await expect(figureIn(book, "Last")).toHaveText(figures.last)
    await expect(figureIn(book, "VWAP")).toHaveText(figures.vwap)
    await expect(figureIn(book, "Vol")).toHaveText(figures.vol)
    await expect(book.getByLabel("Net flow value")).toHaveText(figures.netFlow)
    await expect(book.getByRole("meter", { name: "Net flow" })).toHaveAttribute(
      "aria-valuetext",
      figures.buy
    )
    await expect(book.getByLabel("RVOL value")).toHaveText(figures.rvol)
  }

  // Before the first trade's minute: nothing traded yet.
  await seek(before - 60_000 + 30_000)
  await shows({
    last: "—",
    vwap: "—",
    vol: "—",
    netFlow: /^—$/,
    buy: "none",
    rvol: "—",
  })
  // In it: the sale alone, at twice the baseline's 5 lots.
  await seek(before + 30_000)
  await shows({
    last: "500",
    vwap: "500",
    vol: "10",
    netFlow: /^−500 K$/,
    buy: "0% buy",
    rvol: "2.0x",
  })
  await expect(header).toContainText("VWAP 500.0")
  await expect(book.getByLabel("RVOL value")).toHaveClass(/\btext-warning\b/)

  // Played at 60× into the purchase's minute.
  const replay = page.getByRole("group", { name: "Replay" })
  await replay.getByRole("button", { name: "60×" }).click()
  await replay.getByRole("button", { name: "Play" }).click()
  await expect(figureIn(book, "VWAP")).toHaveText("504", { timeout: 15_000 })
  await replay.getByRole("button", { name: "Pause" }).click()
  await seek(minute + 30_000)
  await shows({
    last: "505",
    vwap: "504",
    vol: "50",
    netFlow: /^\+1\.52 M$/,
    buy: "80% buy",
    rvol: "10.0x",
  })
  // The footprint chart's VWAP line at the cursor is the book's.
  await expect(header).toContainText("VWAP 504.0")

  // A code the day didn't record shows dashes, never live figures.
  await page.goto(`${DASHBOARD}${PAGE}?code=${freshCode("RN")}&day=${day}`)
  await expect(conditions).toContainText("RECORDED")
  await expect(figureIn(book, "Open")).toHaveText("—")
  await expect(figureIn(book, "VWAP")).toHaveText("—")
  await expect(book.getByLabel("Net flow value")).toHaveText("—")
  await expect(book.getByLabel("RVOL value")).toHaveText("—")
})

test("a 401 recorded day answer sends the viewer to sign in", async ({
  page,
}) => {
  await page.route(
    (url) => url.pathname.startsWith("/market-live/days/"),
    (route) =>
      route.fulfill({
        status: 401,
        json: { error: "Unauthorized", message: "Sign in" },
      })
  )
  const path = `${PAGE}?code=BBCA&day=${wibToday()}`
  await page.goto(`${DASHBOARD}${path}`)
  await expect(page).toHaveURL(signInUrl(path), { timeout: 15_000 })
})

test("a kept Market Live Waves link lands on Market Ocean with its code, day and event", async ({
  page,
}) => {
  const day = wibToday()
  const event = "BBRI-appeared-1"
  await page.goto(
    `${DASHBOARD}/market-live?code=BBRI&day=${day}&event=${event}`
  )
  await expect(page).toHaveURL(new RegExp(`${PAGE}\\?`))
  const search = new URL(page.url()).searchParams
  expect(search.get("code")).toBe("BBRI")
  expect(search.get("day")).toBe(day)
  expect(search.get("event")).toBe(event)
})
