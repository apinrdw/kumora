import type { Page } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { expect, test } from "../support/test"

test.use({ storageState: MEMBER.storageState })

// Both charts' files, as the dev server names them.
const CHART_FILES = /\/market-live\/(chart|footprint)-canvas\.tsx/
// The Stock page's Holdings tab's.
const HOLDINGS_FILE = /\/stocks\/holdings-tab\.tsx/

// Answers `files` as a Release that removed them does, until the page loads
// again, when it asks for the new Release's.
const removeFiles = async (page: Page, files: RegExp) => {
  const seen = { loads: 0, missing: 0 }
  page.on("domcontentloaded", () => {
    seen.loads += 1
  })
  await page.route(files, (route) => {
    if (seen.loads > 1) return route.fallback()
    seen.missing += 1
    return route.fulfill({ status: 404, body: "" })
  })
  return seen
}

test("a page open across a Release reloads once to show Market Ocean's charts, and not when a link is hovered", async ({
  page,
}) => {
  const seen = await removeFiles(page, CHART_FILES)
  await page.goto(`${DASHBOARD}/market-summary`)
  const link = page.getByRole("link", { name: "Market Ocean", exact: true })

  // The hover loads the link's page file, and nothing reloads.
  const pageFile = page.waitForResponse(/\/routes\/.*market-ocean.*\.tsx/)
  await link.hover()
  await pageFile
  await page.waitForLoadState("networkidle")
  expect(seen.loads).toBe(1)

  await link.click()
  // Two page loads fit in this wait, so it is longer than the default.
  await expect(page.locator('[data-chart="footprint"]')).toBeVisible({
    timeout: 15_000,
  })
  await expect(page.locator('[data-chart="candles"]')).toBeVisible()
  await expect(page.getByText("Something went wrong!")).toBeHidden()
  expect(seen.missing).toBeGreaterThan(0)
  expect(seen.loads).toBe(2)
})

test("a Stock page open across a Release reloads once to show a tab whose file it removed, with no error on the way", async ({
  page,
}) => {
  const errors: Array<string> = []
  page.on("console", (message) => {
    // The missing file's own 404.
    if (message.text().startsWith("Failed to load resource")) return
    if (message.type() === "error") errors.push(message.text())
  })
  page.on("pageerror", (error) => errors.push(error.message))
  const seen = await removeFiles(page, HOLDINGS_FILE)
  await page.goto(`${DASHBOARD}/stocks/BBCA`)
  const tab = page.getByRole("tab", { name: "Holdings", exact: true })
  // Until the page hydrates, a click does nothing.
  await expect(async () => {
    await tab.click()
    await expect(page).toHaveURL(/\?tab=holdings$/, { timeout: 1000 })
  }).toPass()

  await expect(tab).toHaveAttribute("aria-selected", "true", {
    timeout: 15_000,
  })
  await expect(page.getByText("Something went wrong!")).toBeHidden()
  expect(seen.missing).toBeGreaterThan(0)
  expect(seen.loads).toBe(2)
  expect(errors).toEqual([])
})
