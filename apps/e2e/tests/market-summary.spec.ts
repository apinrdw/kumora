// Market Summary (spec apinrdw/kumora#1045): the latest sealed trading day,
// read from its seeded Day close, with its date, IHSG and Breadth; IHSG's
// 1-minute line and a partial day's banner, from the day's recorded GETs;
// and the page before any seal wrote one.
import type { Page } from "@playwright/test"
import {
  IHSG,
  WibDate,
  encodeRecordedCandles,
  recordedDayPath,
  type RecordedResource,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { tradingDaysBeforeToday } from "../support/broker-totals"
import { seedDayClose } from "../support/day-close"
import { expect, test } from "../support/test"

test.use({ storageState: MEMBER.storageState })

// Both cases replace the one DayCloseDb.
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

  // Side by side at 5120 CSS px; stacked on a phone, with no sideways
  // page scroll.
  const boxes = async () => {
    const [top, next] = await Promise.all([
      ihsg.boundingBox(),
      breadth.boundingBox(),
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

// Answers `day`'s recorded GET of `resource` with `body`, as its trading
// day's object would: e2e can't seed a past day's object, so the browser's
// GET is answered here, as Market Ocean's recorded-day specs do.
const answerRecorded = (
  page: Page,
  day: WibDate,
  resource: RecordedResource,
  body: string
) => {
  const path = Effect.runSync(recordedDayPath(day, resource))
  return page.route(
    (url) => url.pathname === path,
    (route) =>
      route.fulfill({ body, headers: { "Content-Type": "application/json" } })
  )
}

// An instant of `day` at a WIB clock time.
const wib = (day: string, time: string) =>
  DateTime.makeUnsafe(`${day}T${time}:00+07:00`)

test("draws IHSG's 1-minute line, and names a partial day's relay gaps", async ({
  page,
}) => {
  const [latest] = tradingDaysBeforeToday(1) as [string]
  const day = WibDate.make(latest)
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
    day,
    { _tag: "Candles", code: IHSG },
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
  // First a day with no relay gap: no banner.
  await answerRecorded(page, day, { _tag: "Gaps" }, `{"gaps":[]}`)
  await page.goto(PAGE)
  const ihsg = page.getByRole("region", { name: "IHSG" })
  const line = ihsg.getByRole("img", { name: "IHSG 1-minute line" })
  await expect(line).toBeVisible()
  await expect(line).toHaveAccessibleDescription(
    "5 one-minute closes, 09:00 to 15:49 WIB"
  )
  await expect(page.getByRole("status")).toHaveCount(0)

  // A partial day: two relay gaps, one still open at the seal.
  await page.unroute(
    (url) =>
      url.pathname === Effect.runSync(recordedDayPath(day, { _tag: "Gaps" }))
  )
  await answerRecorded(
    page,
    day,
    { _tag: "Gaps" },
    JSON.stringify({
      gaps: [
        {
          from: DateTime.toEpochMillis(wib(latest, "10:05")),
          to: DateTime.toEpochMillis(wib(latest, "10:20")),
        },
        { from: DateTime.toEpochMillis(wib(latest, "15:40")) },
      ],
    })
  )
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
