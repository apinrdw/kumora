// Market Summary (spec apinrdw/kumora#1045): the latest sealed trading day,
// read from its seeded Day close, with its date, IHSG and Breadth; and the
// page before any seal wrote one.
import { DASHBOARD, MEMBER } from "../support/accounts"
import { tradingDaysBeforeToday } from "../support/broker-totals"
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
  ).toHaveText(["Basic Materials", "▲ 5.00% naik", "Rp4 B", "1", "1", "0"])
  await expect(
    sectors.getByRole("row", { name: /Unclassified/ }).getByRole("cell")
  ).toHaveText(["Unclassified", "0.00% tidak berubah", "Rp1 B", "0", "0", "1"])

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
