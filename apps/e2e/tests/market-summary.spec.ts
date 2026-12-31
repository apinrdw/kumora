// Market Summary (spec apinrdw/kumora#1045): the latest sealed trading day,
// read from its seeded Day close, with its date, the day in words, IHSG, Breadth, Top gainers,
// Top losers, Most active and Sector change; Foreign flow and Top brokers
// from its broker totals, or building before they are built; IHSG's
// 1-minute line and a partial day's banner, from the day's recorded GETs;
// and the page before any seal wrote one.
import type { Page } from "@playwright/test"
import {
  IHSG,
  WibDate,
  encodeRecordedCandles,
  isTradingDay,
  recordedDayPath,
  type RecordedResource,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { DASHBOARD, MEMBER } from "../support/accounts"
import { seedBuiltDay, tradingDaysBeforeToday } from "../support/broker-totals"
import { removeChartFiles } from "../support/chart-files"
import { marketNow, wibDate } from "../support/clock"
import { seedDayClose } from "../support/day-close"
import { seedStockSectors } from "../support/holdings"
import { freshCode } from "../support/ingest"
import { expect, test } from "../support/test"

test.use({ storageState: MEMBER.storageState })

// Every case replaces the one DayCloseDb.
test.describe.configure({ mode: "serial" })

const PAGE = `${DASHBOARD}/market-summary`

// A `YYYY-MM-DD` day as the page names it: Fri, Nov 6.
const dayName = (day: string) =>
  new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`))

test("shows the latest sealed day's date, IHSG and Breadth", async ({
  page,
}) => {
  const [before, latest] = tradingDaysBeforeToday(2) as [string, string]
  seedDayClose([
    { day: before, ihsgClose: 7_000, closes: [] },
    {
      day: latest,
      ihsgClose: 7_070,
      closes: [
        { code: "BBCA", last: 8_100, previousClose: 8_000 },
        { code: "BBRI", last: 4_200, previousClose: 4_000 },
        { code: "GOTO", last: 55, previousClose: 50 },
        { code: "TLKM", last: 2_900, previousClose: 3_000 },
        { code: "ASII", last: 5_000, previousClose: 5_000 },
        // No previous close: in no Breadth group.
        { code: "NEWS", last: 200 },
      ],
    },
  ])
  await page.goto(PAGE)
  await expect(
    page.getByRole("heading", { level: 1, name: "Market Summary" })
  ).toBeVisible()
  await expect(page.getByText(dayName(latest), { exact: true })).toBeVisible()
  // The Test stage's clock sits in today's session, before its seal.
  await expect(
    page.getByText("Today's summary appears after the close.", {
      exact: false,
    })
  ).toBeVisible()

  const ihsg = page.getByRole("region", { name: "IHSG" })
  await expect(ihsg.getByText("7,070", { exact: true })).toBeVisible()
  await expect(ihsg).toContainText("▲ 1.00%")
  await expect(ihsg).toContainText("naik")

  const breadth = page.getByRole("region", { name: "Breadth" })
  for (const [group, count] of [
    ["Up", "3"],
    ["Down", "1"],
    ["Unchanged", "1"],
  ] as const)
    await expect(
      breadth.locator("dt", { hasText: group }).locator("+ dd")
    ).toHaveText(count)

  // Foreign flow stands beside IHSG at 5120 CSS px, where the page fits the
  // screen, and under it on a phone, with no sideways page scroll.
  const foreignFlow = page.getByRole("region", { name: "Foreign flow" })
  const boxes = async () => {
    const [top, next] = await Promise.all([
      ihsg.boundingBox(),
      foreignFlow.boundingBox(),
    ])
    if (top === null || next === null) throw new Error("A part isn't shown")
    return { top, next }
  }
  await page.setViewportSize({ width: 5120, height: 1440 })
  await expect
    .poll(async () => {
      const { top, next } = await boxes()
      return next.y === top.y && next.x >= top.x + top.width
    })
    .toBe(true)
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollHeight <=
        document.documentElement.clientHeight
    )
  ).toBe(true)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect
    .poll(async () => {
      const { top, next } = await boxes()
      return next.y >= top.y + top.height
    })
    .toBe(true)
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth
    )
  ).toBe(true)
  await page.setViewportSize({ width: 1440, height: 900 })

  // In the sidebar, under Market.
  await expect(
    page.getByRole("link", { name: "Market Summary" }).first()
  ).toBeVisible()
})

test("shows each sector's Sector change, value and Breadth, and Unclassified", async ({
  page,
}) => {
  // Codes no other spec seeds, so their sector is this test's.
  const rose = freshCode("MS")
  const fell = freshCode("MS")
  const unsorted = freshCode("MS")
  seedStockSectors({ [rose]: "Basic Materials", [fell]: "Basic Materials" })
  const [latest] = tradingDaysBeforeToday(1) as [string]
  seedDayClose([
    {
      day: latest,
      ihsgClose: 7_000,
      closes: [
        // +10% on Rp3 B and -10% on Rp1 B: +5% on Rp4 B.
        { code: rose, last: 1_100, previousClose: 1_000, value: 3e9 },
        { code: fell, last: 450, previousClose: 500, value: 1e9 },
        { code: unsorted, last: 200, previousClose: 200, value: 1e9 },
      ],
    },
  ])
  await page.goto(PAGE)
  const sectors = page.getByRole("region", { name: "Sector change" })
  await expect(sectors).toContainText("not IDX's sector index")
  await expect(
    sectors.getByRole("row", { name: /Basic Materials/ }).getByRole("cell")
  ).toHaveText([
    "Basic Materials",
    "▲ 5.00% naik",
    "Rp4 B",
    "1 Up · 0 Unchanged · 1 Down",
  ])
  await expect(
    sectors.getByRole("row", { name: /Unclassified/ }).getByRole("cell")
  ).toHaveText([
    "Unclassified",
    "0.00% tidak berubah",
    "Rp1 B",
    "0 Up · 1 Unchanged · 0 Down",
  ])

  // On a phone the table scrolls inside its own box, never the page.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(sectors.getByRole("table")).toBeVisible()
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth
    )
  ).toBe(true)
})

test("lists Top gainers, Top losers and Most active, each code opening its stock page", async ({
  page,
}) => {
  const [latest] = tradingDaysBeforeToday(1) as [string]
  seedDayClose([
    {
      day: latest,
      ihsgClose: 7_070,
      closes: [
        {
          code: "BBRI",
          last: 4_200,
          previousClose: 4_000,
          value: 50e9,
          volume: 2_000_000,
          frequency: 30_000,
        },
        {
          code: "BBCA",
          last: 8_100,
          previousClose: 8_000,
          value: 900e9,
          volume: 1_000_000,
          frequency: 40_000,
        },
        {
          code: "TLKM",
          last: 2_900,
          previousClose: 3_000,
          value: 400e9,
          volume: 3_000_000,
          frequency: 150_000,
        },
        // Under Rp1 B on the regular board: in neither Top list, though
        // Most active, which has no floor, ranks it by volume.
        {
          code: "PUMP",
          last: 100,
          previousClose: 50,
          value: 2e9,
          regularValue: 5e8,
          volume: 90_000_000,
          frequency: 1_000,
        },
        {
          code: "DUMP",
          last: 50,
          previousClose: 100,
          value: 2e9,
          regularValue: 5e8,
          volume: 10,
          frequency: 5,
        },
      ],
    },
  ])
  await page.goto(PAGE)
  // A list's first row of codes.
  const top = (list: string) =>
    page.getByRole("region", { name: list }).getByRole("row").nth(1)

  const gainers = page.getByRole("region", { name: "Top gainers" })
  await expect(gainers).toContainText("Rp1 B+ on the regular board")
  await expect(top("Top gainers")).toContainText("BBRI")
  await expect(top("Top gainers")).toContainText("▲ 5.00% naik")
  await expect(gainers.getByRole("link", { name: "PUMP" })).toHaveCount(0)

  const losers = page.getByRole("region", { name: "Top losers" })
  await expect(losers).toContainText("Rp1 B+ on the regular board")
  await expect(top("Top losers")).toContainText("TLKM")
  await expect(top("Top losers")).toContainText("▼ 3.33% turun")
  await expect(losers.getByRole("link", { name: "DUMP" })).toHaveCount(0)

  // Value first; the toggle ranks by frequency, then by volume from the
  // keys.
  const active = page.getByRole("region", { name: "Most active" })
  const ranking = active.getByRole("radiogroup", {
    name: "Rank Most active by",
  })
  const picked = ranking.getByRole("radio", { checked: true })
  await expect(picked).toHaveText("Value")
  await expect(top("Most active")).toContainText("BBCA")
  await expect(top("Most active")).toContainText("Rp900 B")
  // Retried: a click before the page hydrates picks nothing.
  await expect(async () => {
    await ranking.getByRole("radio", { name: "Freq" }).click()
    await expect(picked).toHaveText("Freq", { timeout: 1_000 })
  }).toPass()
  await expect(top("Most active")).toContainText("TLKM")
  await expect(top("Most active")).toContainText("150,000")
  await page.keyboard.press("ArrowLeft")
  await expect(picked).toHaveText("Volume")
  await expect(top("Most active")).toContainText("PUMP")
  await expect(top("Most active")).toContainText("90 M")

  // From the keyboard, a code opens its stock page.
  await gainers.getByRole("link", { name: "BBCA" }).focus()
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/stocks\/BBCA$/)
  await expect(page.getByRole("heading", { level: 1 })).toContainText("BBCA")

  // The ranking picked isn't kept.
  await page.goto(PAGE)
  await expect(
    page
      .getByRole("radiogroup", { name: "Rank Most active by" })
      .getByRole("radio", { checked: true })
  ).toHaveText("Value")
})

test("lists ten codes on a laptop, and as many as fit the height of a wide screen", async ({
  page,
}) => {
  const [latest] = tradingDaysBeforeToday(1) as [string]
  // R01 to R60 rose 1% to 60%.
  seedDayClose([
    {
      day: latest,
      ihsgClose: 7_070,
      closes: Array.from({ length: 60 }, (_, i) => ({
        code: `R${String(i + 1).padStart(2, "0")}`,
        last: 1_010 + i * 10,
        previousClose: 1_000,
        value: 2e9,
      })),
    },
  ])
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(PAGE)
  const gainers = page.getByRole("region", { name: "Top gainers" })
  // A header row, then the codes.
  await expect(gainers.getByRole("row")).toHaveCount(11)
  await expect(gainers.getByRole("row").last()).toContainText("R51")

  await page.setViewportSize({ width: 2560, height: 1440 })
  await expect(gainers.getByRole("row")).toHaveCount(51)
  const last = gainers.getByRole("link", { name: "R11" })
  await expect(last).not.toBeInViewport()
  // The list scrolls in its panel, under its header; the page stays put.
  await last.scrollIntoViewIfNeeded()
  await expect(last).toBeInViewport()
  await expect(
    gainers.getByRole("columnheader", { name: "Code" })
  ).toBeInViewport()
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
})

// The pathname of `day`'s recorded GET of `resource`, without its query.
const recordedPathname = (day: WibDate, resource: RecordedResource) =>
  new URL(Effect.runSync(recordedDayPath(day, resource)), DASHBOARD).pathname

// Answers `day`'s recorded GET of `resource` with what `body` gives then,
// as its trading day's object would: e2e can't seed a past day's object, so
// the browser's GET is answered here, as Market Ocean's recorded-day specs
// do.
const answerRecorded = (
  page: Page,
  day: WibDate,
  resource: RecordedResource,
  body: () => string
) => {
  const path = recordedPathname(day, resource)
  return page.route(
    (url) => url.pathname === path,
    (route) =>
      route.fulfill({
        body: body(),
        headers: { "Content-Type": "application/json" },
      })
  )
}

// An instant of `day` at a WIB clock time.
const wib = (day: string, time: string) =>
  DateTime.makeUnsafe(`${day}T${time}:00+07:00`)

// Seeds `latest`'s Day close and answers its IHSG candles: five minutes, each
// 10 points over the one before.
const seedIhsgLine = async (page: Page, latest: string) => {
  seedDayClose([
    {
      day: latest,
      ihsgClose: 7_070,
      closes: [{ code: "BBCA", last: 8_100, previousClose: 8_000 }],
    },
  ])
  const minutes = ["09:00", "09:01", "09:02", "13:30", "15:49"]
  await answerRecorded(
    page,
    WibDate.make(latest),
    { _tag: "Candles", code: IHSG },
    () =>
      Effect.runSync(
        encodeRecordedCandles({
          code: IHSG,
          candles: minutes.map((time, at) => ({
            code: IHSG,
            minute: wib(latest, time),
            open: 7_000 + at * 10,
            high: 7_000 + at * 10,
            low: 7_000 + at * 10,
            close: 7_000 + at * 10,
            volume: 0,
            value: 0,
            buyValue: 0,
            sellValue: 0,
            frequency: 0,
          })),
          footprints: [],
        })
      )
  )
}

test("draws IHSG's 1-minute line, and names a partial day's relay gaps", async ({
  page,
}) => {
  const [latest] = tradingDaysBeforeToday(1) as [string]
  const day = WibDate.make(latest)
  await seedIhsgLine(page, latest)
  // First a day with no relay gap: no banner.
  let gaps: ReadonlyArray<{ from: number; to?: number }> = []
  await answerRecorded(page, day, { _tag: "Gaps" }, () =>
    JSON.stringify({ gaps })
  )
  await page.goto(PAGE)
  const ihsg = page.getByRole("region", { name: "IHSG" })
  const line = ihsg.getByRole("img", { name: "IHSG 1-minute line" })
  await expect(line).toBeVisible()
  // The seeded candles' count and span, under the line.
  await expect(
    ihsg.getByRole("figure", {
      name: "5 one-minute closes, 09:00 to 15:49 WIB",
    })
  ).toBeVisible()
  // Each candle opens and closes on one price, so the last is the high.
  await expect(ihsg).toContainText("High 7,040 · Low 7,000")
  await expect(page.getByRole("status")).toHaveCount(0)

  // A partial day: two relay gaps, one still open at the seal, and a
  // 30-second one the banner leaves out, as too short to make a day partial.
  const at = (time: string) => DateTime.toEpochMillis(wib(latest, time))
  gaps = [
    { from: at("09:30") + 10_000, to: at("09:30") + 40_000 },
    { from: at("10:05"), to: at("10:20") },
    { from: at("15:40") },
  ]
  await page.reload()
  const banner = page.getByRole("status")
  await expect(banner).toContainText("Partial day.")
  await expect(banner).toContainText(
    "The relay missed 10:05–10:20 WIB and 15:40 WIB to the close."
  )
  await expect(banner).toContainText(
    "The figures miss what traded during those gaps."
  )
  await expect(line).toBeVisible()
})

test("a page open across a Release reloads once to draw IHSG's line", async ({
  page,
}) => {
  const [latest] = tradingDaysBeforeToday(1) as [string]
  await seedIhsgLine(page, latest)
  // The chart's file, as the dev server names it.
  const seen = await removeChartFiles(page, /\/market-summary\/ihsg-line\.tsx/)
  await page.goto(PAGE)
  // Two page loads fit in this wait, so it is longer than the default.
  await expect(
    page
      .getByRole("region", { name: "IHSG" })
      .getByRole("img", { name: "IHSG 1-minute line" })
  ).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText("Something went wrong!")).toBeHidden()
  expect(seen.missing).toBeGreaterThan(0)
  expect(seen.loads).toBe(2)
})

test("with no Day close yet, says the first summary comes after the next close", async ({
  page,
}) => {
  seedDayClose([])
  await page.goto(PAGE)
  await expect(
    page.getByText("The first summary comes after the next close.")
  ).toBeVisible()
  await expect(page.getByRole("region", { name: "Breadth" })).toHaveCount(0)
})

const DAY = 86_400_000

// The first trading day after today on the Test stage's market clock. Its
// broker totals sit past every day the Broker inventory spec reads, which
// reads up to today and keeps today unbuilt.
const nextTradingDay = () => {
  for (let ahead = 1; ; ahead++) {
    const day = wibDate(marketNow() + ahead * DAY)
    if (Effect.runSync(isTradingDay(day))) return day
  }
}

test("on a built day, shows Foreign flow's figures, its largest net buys and sells, and Top brokers", async ({
  page,
}) => {
  const day = nextTradingDay()
  seedDayClose([
    {
      day,
      ihsgClose: 7_100,
      closes: [
        { code: "BBCA", last: 8_100, previousClose: 8_000, value: 900e9 },
      ],
    },
  ])
  const flow = page.getByRole("region", { name: "Foreign flow" })
  // The Broker inventory spec's seed replaces every built day: seed again until
  // the page reads this one.
  await expect(async () => {
    seedBuiltDay(day, [
      {
        code: "BBCA",
        broker: "AK",
        investorType: "F",
        buyValue: 12e9,
        sellValue: 2e9,
      },
      // Domestic: not in Foreign flow.
      {
        code: "BBCA",
        broker: "YP",
        investorType: "D",
        buyValue: 50e9,
        sellValue: 50e9,
      },
      {
        code: "TLKM",
        broker: "AK",
        investorType: "F",
        buyValue: 1e9,
        sellValue: 4e9,
      },
    ])
    await page.goto(PAGE)
    await expect(
      flow.locator("dt", { hasText: "Buy" }).locator("+ dd")
    ).toHaveText("Rp13 B", { timeout: 2_000 })
  }).toPass()
  await expect(
    flow.locator("dt", { hasText: "Sell" }).locator("+ dd")
  ).toHaveText("Rp6 B")
  await expect(flow).toContainText("+Rp7 Bnet buy")
  // Rp19 B of the Rp119 B bought plus sold.
  await expect(flow).toContainText("16% of the day's trading was foreign")
  await expect(
    page.getByText(
      "on Rp900 B traded, with 1 code up and 0 down. Foreign investors net bought Rp7 B, led by BBCA."
    )
  ).toBeVisible()

  const buys = flow.getByRole("list", { name: "Largest net buys" })
  await expect(buys.getByRole("listitem")).toHaveCount(1)
  await expect(buys.getByRole("listitem")).toContainText("+Rp10 B")
  await expect(buys.getByRole("link", { name: "BBCA" })).toHaveAttribute(
    "href",
    "/stocks/BBCA"
  )
  const sells = flow.getByRole("list", { name: "Largest net sells" })
  await expect(sells.getByRole("listitem")).toContainText("−Rp3 B")

  // A listed code carries its foreign net, and pointing at it lights it in
  // the other lists.
  const gainer = page
    .getByRole("region", { name: "Top gainers" })
    .getByRole("row", { name: /BBCA/ })
  await expect(gainer.getByRole("cell").last()).toHaveText("+Rp10 B")
  const fill = () =>
    buys
      .getByRole("listitem")
      .evaluate((row) => getComputedStyle(row).backgroundColor)
  const unlit = await fill()
  // Retried: a pointer that arrives before the page hydrates lights nothing.
  await expect(async () => {
    await page.mouse.move(0, 0)
    await gainer.hover()
    expect(await fill()).not.toBe(unlit)
  }).toPass()
  await page.mouse.move(0, 0)
  await expect.poll(fill).toBe(unlit)
  await gainer.getByRole("link").focus()
  await expect.poll(fill).not.toBe(unlit)

  // Top brokers: YP's Rp100 B bought plus sold outranks AK's Rp19 B.
  const brokers = page
    .getByRole("region", { name: "Top brokers" })
    .getByRole("table", { name: "Top brokers by value bought plus sold" })
  await expect(brokers.getByRole("row")).toHaveCount(3)
  await expect(brokers.getByRole("row").nth(1)).toContainText("YP")
  const ak = brokers.getByRole("row").nth(2)
  await expect(ak.getByRole("cell")).toHaveText([
    "AK",
    "+Rp7 B",
    "Rp13 B",
    "Rp6 B",
    "Rp0",
    "+Rp7 B",
  ])
  await expect(brokers.getByRole("link")).toHaveCount(0)

  await sells.getByRole("link", { name: "TLKM" }).click()
  await expect(page).toHaveURL(/\/stocks\/TLKM/)
})

test("on a sealed day not built yet, Foreign flow and Top brokers are building while the price parts show", async ({
  page,
}) => {
  // Today, sealed early on the Test stage's clock: no other spec builds it.
  const today = wibDate(marketNow())
  seedDayClose([
    {
      day: today,
      ihsgClose: 7_200,
      closes: [{ code: "BBCA", last: 8_100, previousClose: 8_000 }],
    },
  ])
  await page.goto(PAGE)
  await expect(
    page
      .getByRole("region", { name: "IHSG" })
      .getByText("7,200", { exact: true })
  ).toBeVisible()
  for (const name of ["Foreign flow", "Top brokers"])
    await expect(page.getByRole("region", { name })).toContainText(
      "Building after the close"
    )
  // A code's foreign net holds its column until then.
  await expect(
    page
      .getByRole("region", { name: "Top gainers" })
      .getByRole("row", { name: /BBCA/ })
      .getByRole("cell")
      .last()
  ).toHaveText("—")
})
