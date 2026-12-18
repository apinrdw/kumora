// Ticket apinrdw/kumora#1025 of spec #1022: Market Ocean's Breadth tab, in
// the Market group at every width, lists today's Up, Down and Unchanged
// codes under sub-tabs whose counts are the header's. A row click selects
// its code; on a recorded day the tab says it shows the live day only.
import type { Page } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow, wibTime } from "../support/clock"
import {
  ajaibTradeToday,
  freshCode,
  freshTradeNumbers,
  openIngest,
  wibToday,
} from "../support/ingest"
import { stockbitLivePriceFrameNow } from "../support/stockbit"
import { expect, test } from "../support/test"

const PAGE = "/market-ocean"

test.use({ storageState: MEMBER.storageState })

const marketBar = (page: Page) =>
  page.getByRole("tablist", { name: "Market", exact: true })

const breadth = (page: Page) => page.getByRole("region", { name: "Breadth" })

const subTab = (page: Page, group: string) =>
  breadth(page)
    .getByRole("tablist", { name: "Breadth groups" })
    .getByRole("tab", { name: new RegExp(`^${group} \\d+$`) })

// The header's count of `group`.
const headerCount = async (page: Page, group: string) => {
  const text = await page
    .getByRole("group", { name: "Market figures" })
    .getByLabel(group, { exact: true })
    .textContent()
  return Number(text?.replace(/\D/g, ""))
}

test("the Breadth tab lists today's Up and Down codes with the header's counts, and a row click selects its code", async ({
  page,
}) => {
  // A code's previous close reaches the map's flow in the backfill it asks
  // for each minute: up to a minute's wait.
  test.setTimeout(120_000)
  const up = freshCode("BU")
  const down = freshCode("BD")
  const base = freshTradeNumbers()
  await page.setViewportSize({ width: 2560, height: 1440 })
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&market=breadth`)
  await expect(
    page.getByRole("region", { name: "Market map", includeHidden: true })
  ).toHaveAttribute("data-flow", "live")
  await expect(
    marketBar(page).getByRole("tab", { name: "Breadth" })
  ).toHaveAttribute("aria-selected", "true")

  const time = wibTime(marketNow())
  const relay = await openIngest()
  // Each code's previous close, then a trade above or below it.
  await relay.sendStockbit([
    stockbitLivePriceFrameNow(up, 1_050, 1_000),
    stockbitLivePriceFrameNow(down, 950, 1_000),
  ])
  await relay.sendAjaib([
    ajaibTradeToday({ seq: base + 1, time, ticker: up, price: 1_050, lot: 7 }),
    ajaibTradeToday({ seq: base + 2, time, ticker: down, price: 950, lot: 4 }),
  ])
  relay.close()

  // Up first, in its default sort.
  const upList = breadth(page).getByRole("table", { name: "Up codes" })
  const upRow = upList.getByRole("row").filter({ hasText: up })
  await expect(upRow).toBeVisible({ timeout: 90_000 })
  await expect(upRow).toContainText("1,050")
  await expect(upRow).toContainText("5.00%")
  await expect(upList.getByRole("row").filter({ hasText: down })).toHaveCount(0)

  // Each sub-tab's count is the header's, and the Up list holds that many
  // rows.
  await expect(async () => {
    for (const group of ["Up", "Down", "Unchanged"])
      await expect(subTab(page, group)).toHaveText(
        `${group} ${await headerCount(page, group)}`
      )
    await expect(upList.locator("tbody tr")).toHaveCount(
      await headerCount(page, "Up")
    )
  }).toPass()

  await subTab(page, "Down").click()
  const downList = breadth(page).getByRole("table", { name: "Down codes" })
  const downRow = downList.getByRole("row").filter({ hasText: down })
  await expect(downRow).toContainText("5.00%")

  // A row click selects its code: the charts follow, the row is marked.
  await downRow.click()
  await expect(page).toHaveURL(new RegExp(`[?&]code=${down}(&|$)`))
  await expect(
    page.getByRole("region", { name: "Chart" }).getByRole("heading", {
      name: down,
      exact: true,
    })
  ).toBeVisible()
  await expect(downRow).toHaveAttribute("aria-selected", "true")
})

test("the Breadth tab is in the Market group at every width", async ({
  page,
}) => {
  for (const width of [390, 1280, 2560]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
    // A click before the page hydrates does nothing: click until it takes.
    await expect(async () => {
      await marketBar(page).getByRole("tab", { name: "Breadth" }).click()
      await expect(page).toHaveURL(/[?&]market=breadth(&|$)/, {
        timeout: 1_000,
      })
    }).toPass()
    await expect(subTab(page, "Up")).toBeVisible()
  }
})

test("on a recorded day the Breadth tab says it shows the live day only", async ({
  page,
}) => {
  // Any day in the URL is a recorded day's mode.
  const yesterday = new Date(`${wibToday()}T00:00:00Z`)
  yesterday.setUTCDate(yesterday.getUTCDate() - 1)
  const day = yesterday.toISOString().slice(0, 10)
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&day=${day}&market=breadth`)
  await expect(page.getByRole("tabpanel", { name: "Breadth" })).toContainText(
    "Live day only"
  )
})
