import type { Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { followRequests } from "../support/answered"
import { accountMenu, expectHome, openPalette } from "../support/flows"
import { wibToday } from "../support/ingest"

test.use({ storageState: MEMBER.storageState })

/** The console errors and uncaught errors `page` reports from here on. */
function errorsOf(page: Page) {
  const errors: string[] = []
  page.on("console", (message) => {
    const { url } = message.location()
    // Until a relay sends the day's stock code list, its request answers 404
    // by design, which the browser logs; this project runs no relay.
    if (url === `${DASHBOARD}/market-live/days/${wibToday()}/codes`) return
    if (message.type() === "error") errors.push(`${message.text()} ${url}`)
  })
  page.on("pageerror", (error) => errors.push(error.message))
  return errors
}

test("the home opens Market Ocean with no console errors", async ({ page }) => {
  const errors = errorsOf(page)
  const requests = followRequests(page)

  await page.goto(`${DASHBOARD}/`)

  await expectHome(page)
  await expect(page).toHaveTitle("Market Ocean · KUMORA Terminal")
  await expect(page.getByText("WIB", { exact: true })).toBeVisible()
  await expect(accountMenu(page, MEMBER.name)).toBeVisible()
  // The page's own requests are answered, so a failed one has been logged.
  await requests.answered()
  expect(errors).toEqual([])
})

test("an unknown address answers 404 in the shell, with a link home", async ({
  page,
}) => {
  const response = await page.goto(`${DASHBOARD}/no-such-page`)

  expect(response?.status()).toBe(404)
  await expect(page).toHaveTitle("KUMORA Terminal")
  await expect(
    page.getByRole("heading", { name: "Page not found" })
  ).toBeVisible()
  await expect(accountMenu(page, MEMBER.name)).toBeVisible()
  await page.getByRole("link", { name: "go to the home page" }).click()
  await expectHome(page)
})

for (const [place, width] of [
  ["sidebar", 1440],
  ["phone header", 390],
] as const)
  test(`the ${place}'s logo opens the home without loading the page again`, async ({
    page,
  }) => {
    let loads = 0
    page.on("domcontentloaded", () => {
      loads += 1
    })
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`${DASHBOARD}/account`)
    // Before the page hydrates, a click on a link loads the next document. The
    // network can go idle long before that, between two waves of modules.
    const palette = await openPalette(page)
    await page.keyboard.press("Escape")
    await expect(palette).toBeHidden()
    await page.getByRole("link", { name: "KUMORA AI" }).click()
    await expectHome(page)
    expect(loads).toBe(1)
  })

test("the sidebar's links aren't underlined, and Collapse holds it to the icon rail across a reload", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${DASHBOARD}/account`)
  const sidebar = page.getByRole("navigation", { name: "Main navigation" })
  const ocean = sidebar.getByRole("link", {
    name: "Market Ocean",
    exact: true,
  })
  await expect(ocean).toBeVisible()
  await expect(ocean).toHaveCSS("text-decoration-line", "none")
  await expect(sidebar.getByText("Investor Tides")).toBeVisible()
  await expect(sidebar).toHaveCSS("width", "244px")

  const collapse = sidebar.getByRole("button", { name: "Collapse navigation" })
  await expect(collapse).toBeEnabled()
  await collapse.click()
  await expect(collapse).toHaveAttribute("aria-pressed", "true")
  await expect(sidebar).toHaveCSS("width", "64px")
  await expect(sidebar.getByText("Market Ocean", { exact: true })).toBeHidden()

  await page.reload()
  await expect(sidebar).toHaveCSS("width", "64px")
  await expect(collapse).toBeEnabled()
  await collapse.click()
  await expect(collapse).toHaveAttribute("aria-pressed", "false")
  await expect(sidebar).toHaveCSS("width", "244px")
  await expect(sidebar.getByText("Market Ocean", { exact: true })).toBeVisible()
})

test("a server function answers the dashboard's own pages alone", async ({
  page,
}) => {
  await page.goto(`${DASHBOARD}/account`)
  const called = page.waitForRequest(/\/_serverFn\//)
  const search = page.getByRole("combobox", { name: "Open a stock" })
  // A focus before the page hydrates asks for nothing.
  await expect(async () => {
    await search.blur()
    await search.focus()
    await Promise.race([
      called,
      expect(search).toHaveAttribute("aria-expanded", "true", {
        timeout: 1000,
      }),
    ])
  }).toPass()
  const request = await called
  expect((await request.response())?.status()).toBe(200)

  const from = async (site: string) => {
    const headers = { ...(await request.allHeaders()), "sec-fetch-site": site }
    const answer = await page.request.fetch(request.url(), { headers })
    return answer.status()
  }
  expect(await from("same-origin")).toBe(200)
  expect(await from("same-site")).toBe(403)
  expect(await from("cross-site")).toBe(403)
})
