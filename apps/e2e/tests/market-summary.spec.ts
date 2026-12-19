// Market Summary (spec apinrdw/kumora#1045): the latest sealed trading day,
// read from its seeded Day close, with its date, IHSG and Breadth; Foreign
// flow from its broker totals, or building before they are built; and the
// page before any seal wrote one.
import { isTradingDay } from "@workspace/relay"
import { Effect } from "effect"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { seedBuiltDay, tradingDaysBeforeToday } from "../support/broker-totals"
import { marketNow, wibDate } from "../support/clock"
import { seedDayClose } from "../support/day-close"
import { expect, test } from "../support/test"

test.use({ storageState: MEMBER.storageState })

// The cases replace the one DayCloseDb.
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
// broker totals sit past every day the stocks spec reads, which reads up to
// today and keeps today unbuilt.
const nextTradingDay = () => {
  for (let ahead = 1; ; ahead++) {
    const day = wibDate(marketNow() + ahead * DAY)
    if (Effect.runSync(isTradingDay(day))) return day
  }
}

test("on a built day, shows Foreign flow's figures and its largest net buys and sells", async ({
  page,
}) => {
  const day = nextTradingDay()
  seedDayClose([
    {
      day,
      ihsgClose: 7_100,
      closes: [{ code: "BBCA", last: 8_100, previousClose: 8_000 }],
    },
  ])
  const flow = page.getByRole("region", { name: "Foreign flow" })
  // The stocks spec's seed replaces every built day: seed again until the
  // page reads this one.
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
  await expect(
    flow.locator("dt", { hasText: "Net" }).locator("+ dd")
  ).toHaveText("+Rp7 Bnet buy")

  const buys = flow.getByRole("table", { name: "Largest net buys" })
  await expect(buys.getByRole("row")).toHaveCount(2)
  await expect(buys.getByRole("row").nth(1)).toContainText("+Rp10 B")
  await expect(buys.getByRole("link", { name: "BBCA" })).toHaveAttribute(
    "href",
    "/stocks/BBCA"
  )
  const sells = flow.getByRole("table", { name: "Largest net sells" })
  await expect(sells.getByRole("row").nth(1)).toContainText("−Rp3 B")
  await sells.getByRole("link", { name: "TLKM" }).click()
  await expect(page).toHaveURL(/\/stocks\/TLKM/)
})

test("on a sealed day not built yet, Foreign flow is building while the price parts show", async ({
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
  await expect(
    page.getByRole("region", { name: "Foreign flow" })
  ).toContainText("Building after the close")
})
