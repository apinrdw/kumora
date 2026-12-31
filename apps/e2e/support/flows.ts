import { expect, type Page } from "@playwright/test"

import { DASHBOARD } from "./accounts"

interface Credentials {
  readonly name: string
  readonly email: string
  readonly password: string
}

/** Fills Create account on the page already open and waits for "Check your inbox". */
export async function signUp(page: Page, account: Credentials) {
  await page.getByLabel("Name").fill(account.name)
  await page.getByLabel("Email").fill(account.email)
  await page.getByLabel("Password").fill(account.password)
  await page.getByRole("button", { name: "Create account" }).click()
  await expect(
    page.getByRole("heading", { name: "Check your inbox" })
  ).toBeVisible()
}

/** Fills Sign in on the page already open. */
export async function signIn(page: Page, account: Credentials) {
  await page.getByLabel("Email").fill(account.email)
  await page.getByLabel("Password").fill(account.password)
  await page.getByRole("button", { name: "Sign in" }).click()
}

export const accountMenu = (page: Page, name: string) =>
  page.getByRole("button", { name: `Account menu for ${name}` })

/**
 * Waits until the dashboard's home, `/`, has ended on Market Ocean with the
 * code the page puts in its URL. It does so once hydrated, and a dev server
 * serves its 650 modules one by one: 5 s under an evidence run's load.
 */
export const expectHome = (page: Page) =>
  expect(page).toHaveURL(/\/market-ocean\?code=[A-Z]{4}$/, { timeout: 15_000 })

export const signInUrl = (redirect: string) =>
  `${DASHBOARD}/sign-in?redirect=${encodeURIComponent(redirect)}`

/**
 * Opens the command palette by its shortcut on a page just loaded, retried
 * until the page is hydrated and lets it open.
 */
export async function openPalette(page: Page) {
  const palette = page.getByRole("dialog", { name: "Command palette" })
  await expect(async () => {
    await page.keyboard.press("Control+k")
    await expect(palette).toBeVisible({ timeout: 1000 })
  }).toPass()
  return palette
}
