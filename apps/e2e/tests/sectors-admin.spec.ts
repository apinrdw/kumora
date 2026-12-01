import type { Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { ADMIN, DASHBOARD } from "../support/accounts"
import { seedStockSectors } from "../support/holdings"

const SHAREHOLDING = `${DASHBOARD}/admin/shareholding`

const sectorsRow = (page: Page) =>
  page.getByRole("rowgroup", { name: "Sectors", exact: true })

// A row of the sector table counts, "—" while it has none.
const shownRows = async (page: Page) =>
  Number(
    /(\d+) rows?, filled/.exec(
      (await sectorsRow(page).textContent()) ?? ""
    )?.[1] ?? 0
  )

// A code no other spec seeds, so this spec's row is its own.
const unseededCode = () =>
  `Z${Array.from({ length: 3 }, () =>
    String.fromCharCode(65 + Math.floor(Math.random() * 26))
  ).join("")}`

test.use({ storageState: ADMIN.storageState })

// The row's Run now is never clicked here: it reads IDX's company
// profiles from the Worker, which Playwright can't stub, and the Test stage
// has no stand-in for IDX. The unit tests (apps/dashboard/tests/server/admin/
// sectors.test.ts) run it against a stub HttpClient.
test("the Sectors row counts stock_sector's rows, shows the last run and offers Run now", async ({
  page,
}) => {
  await page.goto(SHAREHOLDING)
  const row = sectorsRow(page)
  await expect(row).toBeVisible()
  await expect(row.getByRole("button", { name: "Run now" })).toBeEnabled()
  await expect(row).toContainText(
    "Fills stock_sector from IDX's company profiles"
  )
  // No spec runs the sector run.
  await expect(row.getByRole("cell").nth(0)).toHaveText(/Never$/)
  const before = await shownRows(page)

  // Specs running at once share stock_sector, so a seeded row only adds.
  seedStockSectors({ [unseededCode()]: "Energy" })
  await page.reload()
  await expect(row.getByRole("button", { name: "Run now" })).toBeEnabled()
  expect(await shownRows(page)).toBeGreaterThanOrEqual(before + 1)
  // Every seeded row carries the same fetched_at.
  await expect(row).toContainText("filled Nov 16, 22:00 WIB")
})
