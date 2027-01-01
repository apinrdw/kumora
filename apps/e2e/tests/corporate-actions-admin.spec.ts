// The Corporate actions admin page (spec apinrdw/kumora#1113, issue
// apinrdw/kumora#1117): an admin applies a held split's factor from
// Stockbit's terms, dismisses it and restores it, at desktop, phone and
// 5120 px widths; and a click on a row a reply corrected since the page
// loaded resolves nothing.
import type { Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { ADMIN, DASHBOARD } from "../support/accounts"
import {
  correctNewShares,
  seedCorporateActions,
} from "../support/corporate-actions"

const PAGE = `${DASHBOARD}/admin/corporate-actions`

// A code no other spec seeds, so this spec's rows are its own.
const unseededCode = () =>
  `Z${Array.from({ length: 3 }, () =>
    String.fromCharCode(65 + Math.floor(Math.random() * 26))
  ).join("")}`

test.use({ storageState: ADMIN.storageState })

const fitsTheWidth = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth <=
      document.documentElement.clientWidth
  )

test("an admin applies a held split's factor, dismisses it and restores it", async ({
  page,
}) => {
  const code = unseededCode()
  seedCorporateActions([
    {
      code,
      kind: "split",
      exDate: "2026-07-17",
      oldShares: 1,
      newShares: 5,
      status: "held",
    },
    {
      code,
      kind: "rights_issue",
      exDate: "2026-11-24",
      oldShares: 655,
      newShares: 104,
      exercisePrice: 350,
      status: "applied",
      factor: 0.975029,
    },
  ])
  await page.goto(`${PAGE}?status=held`)
  await expect(
    page.getByRole("heading", { name: "Corporate actions", level: 1 })
  ).toBeVisible()
  // A held action needs attention.
  await expect(page.getByText("Needs attention", { exact: true })).toBeVisible()
  const split = page.getByRole("row").filter({ hasText: code })
  await expect(split).toHaveCount(1)
  await expect(split).toContainText("Split")
  await expect(split).toContainText("2026-07-17")
  await expect(split).toContainText("1:5")
  await expect(split).toContainText("Held")

  // The filter shows every status, the rights issue too.
  await page
    .getByRole("group", { name: "Filter corporate actions" })
    .getByRole("button", { name: "All" })
    .click()
  await expect(page).toHaveURL(PAGE)
  const rows = page.getByRole("row").filter({ hasText: code })
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText("Rights issue")
  await expect(rows.first()).toContainText("655:104")
  await expect(rows.first()).toContainText("350")
  await expect(rows.first()).toContainText("0.975")

  const named = `${code} split ex 2026-07-17`
  const row = rows.filter({ hasText: "2026-07-17" })
  await row
    .getByRole("button", { name: `Apply Stockbit's factor for ${named}` })
    .click()
  await expect(
    row.getByText(`Applied Stockbit's factor to ${named}.`)
  ).toBeVisible()
  await expect(row).toContainText("Applied")
  await expect(row).toContainText("0.2")
  await expect(row).toContainText("Stockbit's terms")
  await expect(row).toContainText(ADMIN.email)

  await row.getByRole("button", { name: `Dismiss for ${named}` }).click()
  await expect(row).toContainText("Dismissed")
  await row.getByRole("button", { name: `Restore for ${named}` }).click()
  await expect(row).toContainText("Applied")
  await expect(row).toContainText("0.2")

  // In the sidebar, under Admin.
  await expect(
    page.getByRole("link", { name: "Corporate actions" }).first()
  ).toBeVisible()

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(row).toBeAttached()
  expect(await fitsTheWidth(page)).toBe(true)
  await page.setViewportSize({ width: 5120, height: 1440 })
  await expect(row).toBeVisible()
  expect(await fitsTheWidth(page)).toBe(true)
})

test("an admin applies a held bonus issue's factor, its payout day shown", async ({
  page,
}) => {
  const code = unseededCode()
  seedCorporateActions([
    {
      code,
      kind: "bonus",
      exDate: "2026-07-09",
      paidOn: "2026-07-30",
      oldShares: 100,
      newShares: 30,
      status: "held",
    },
  ])
  await page.goto(PAGE)
  const row = page.getByRole("row").filter({ hasText: code })
  for (const text of ["Bonus issue", "2026-07-09", "100:30", "2026-07-30"])
    await expect(row).toContainText(text)
  await row
    .getByRole("button", {
      name: `Apply Stockbit's factor for ${code} bonus issue ex 2026-07-09`,
    })
    .click()
  await expect(row).toContainText("Applied")
  // 100 ÷ 130, not 100 ÷ 30.
  await expect(row).toContainText("0.769")
})

test("a click on a held split a reply corrected since the page loaded resolves nothing", async ({
  page,
}) => {
  const code = unseededCode()
  seedCorporateActions([
    {
      code,
      kind: "split",
      exDate: "2026-07-17",
      oldShares: 1,
      newShares: 5,
      status: "held",
    },
  ])
  await page.goto(`${PAGE}?status=held`)
  const row = page.getByRole("row").filter({ hasText: code })
  await expect(row).toContainText("1:5")
  // Stockbit's later reply says 1:10; the open page still shows 1:5.
  correctNewShares(code, 10)
  await row
    .getByRole("button", {
      name: `Apply Stockbit's factor for ${code} split ex 2026-07-17`,
    })
    .click()
  await expect(
    row.getByText("This corporate action changed meanwhile. Reload the page.")
  ).toBeVisible()
  await page.reload()
  await expect(row).toContainText("1:10")
  await expect(row).toContainText("Held")
  await expect(row).not.toContainText("Stockbit's terms")
})
