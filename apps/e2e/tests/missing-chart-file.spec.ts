import { DASHBOARD, MEMBER } from "../support/accounts"
import { removeChartFiles } from "../support/chart-files"
import { expect, test } from "../support/test"

test.use({ storageState: MEMBER.storageState })

// Both charts' files, as the dev server names them.
const CHART_FILES = /\/market-live\/(chart|footprint)-canvas\.tsx/

test("a page open across a Release reloads once to show Market Ocean's charts, and not when a link is hovered", async ({
  page,
}) => {
  const seen = await removeChartFiles(page, CHART_FILES)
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
