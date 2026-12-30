import { DASHBOARD, MEMBER } from "../support/accounts"
import { removeChartFiles } from "../support/chart-files"
import { expect, test } from "../support/test"

test.use({ storageState: MEMBER.storageState })

// Both charts' files, as the dev server names them.
const CHART_FILES = /\/market-live\/(chart|footprint)-canvas\.tsx/
// The Stock page's Holdings tab's.
const HOLDINGS_FILE = /\/stocks\/holdings-tab\.tsx/
// Market Summary's own.
const PAGE_FILE = /\/routes\/_app\/market-summary\.tsx\?tsr-split=component/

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
  const seen = await removeChartFiles(page, HOLDINGS_FILE)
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

for (const hovered of [false, true])
  test(`a page open across a Release stays as it is until it reloads to show the page of a link ${hovered ? "hovered, then clicked" : "clicked"}`, async ({
    page,
  }) => {
    const seen = await removeChartFiles(page, PAGE_FILE)
    // What the page shows as it goes.
    await page.addInitScript(() =>
      addEventListener("pagehide", () =>
        sessionStorage.setItem(
          "last-shown",
          document.querySelector("main")?.innerText ?? ""
        )
      )
    )
    // Before the page hydrates, a click on a link loads the next document.
    await page.goto(`${DASHBOARD}/account`, { waitUntil: "networkidle" })
    const link = page.getByRole("link", { name: "Market Summary", exact: true })
    if (hovered) {
      const pageFile = page.waitForResponse(PAGE_FILE)
      await link.hover()
      await pageFile
      await page.waitForLoadState("networkidle")
      expect(seen.loads).toBe(1)
    }

    await link.click()
    await expect(
      page.getByRole("heading", { name: "Market Summary", exact: true })
    ).toBeVisible({ timeout: 15_000 })
    expect(
      await page.evaluate(() => sessionStorage.getItem("last-shown"))
    ).toContain("Display name")
    expect(seen.missing).toBeGreaterThan(0)
    expect(seen.loads).toBe(2)
  })

test("a page whose file is still missing after its reload shows the error, and does not reload again", async ({
  page,
}) => {
  let loads = 0
  page.on("domcontentloaded", () => {
    loads += 1
  })
  await page.route(PAGE_FILE, (route) =>
    route.fulfill({ status: 404, body: "" })
  )
  await page.goto(`${DASHBOARD}/account`, { waitUntil: "networkidle" })
  await page.getByRole("link", { name: "Market Summary", exact: true }).click()
  await expect(page.getByText("Something went wrong!")).toBeVisible({
    timeout: 15_000,
  })
  await page.waitForLoadState("networkidle")
  expect(loads).toBe(2)
})
