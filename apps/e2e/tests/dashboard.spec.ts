import { expect, test } from "../support/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { accountMenu } from "../support/flows"

test.use({ storageState: MEMBER.storageState })

test("/ renders the shell around the not-found page with no console errors", async ({
  page,
}) => {
  const errors: string[] = []
  page.on("console", (message) => {
    // With no pages yet, `/` itself answers 404, which the browser logs.
    if (message.location().url === `${DASHBOARD}/`) return
    if (message.type() === "error") errors.push(message.text())
  })
  page.on("pageerror", (error) => errors.push(error.message))

  const response = await page.goto(`${DASHBOARD}/`, {
    waitUntil: "networkidle",
  })

  expect(response?.status()).toBe(404)
  await expect(page).toHaveTitle("KUMORA Terminal")
  await expect(
    page.getByRole("heading", { name: "Halaman tidak ditemukan" })
  ).toBeVisible()
  await expect(page.getByText("WIB", { exact: true })).toBeVisible()
  await expect(accountMenu(page, MEMBER.name)).toBeVisible()
  expect(errors).toEqual([])
})

test("the sidebar's links aren't underlined, and Collapse holds it to the icon rail across a reload", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${DASHBOARD}/account`)
  const sidebar = page.getByRole("navigation", { name: "Main navigation" })
  const waves = sidebar.getByRole("link", { name: "Market Live Waves" })
  await expect(waves).toBeVisible()
  await expect(waves).toHaveCSS("text-decoration-line", "none")
  await expect(sidebar.getByText("Order Book Sonar")).toBeVisible()
  await expect(sidebar.getByText("Market Ocean Bubbles")).toBeVisible()
  await expect(sidebar).toHaveCSS("width", "244px")

  const collapse = sidebar.getByRole("button", { name: "Collapse navigation" })
  await expect(collapse).toBeEnabled()
  await collapse.click()
  await expect(collapse).toHaveAttribute("aria-pressed", "true")
  await expect(sidebar).toHaveCSS("width", "64px")
  await expect(sidebar.getByText("Market Live Waves")).toBeHidden()

  await page.reload()
  await expect(sidebar).toHaveCSS("width", "64px")
  await expect(collapse).toBeEnabled()
  await collapse.click()
  await expect(collapse).toHaveAttribute("aria-pressed", "false")
  await expect(sidebar).toHaveCSS("width", "244px")
  await expect(sidebar.getByText("Market Live Waves")).toBeVisible()
})
