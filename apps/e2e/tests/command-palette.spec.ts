import { expect, test } from "../support/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { openPalette } from "../support/flows"

test.use({ storageState: MEMBER.storageState })

test("Ctrl+K opens the command palette, and a page command opens that page", async ({
  page,
}) => {
  await page.goto(`${DASHBOARD}/account`)
  const palette = await openPalette(page)
  const search = palette.getByRole("combobox", { name: "Search commands" })
  await expect(search).toBeFocused()
  await expect(palette.getByRole("option", { name: "Sign out" })).toBeVisible()
  await expect(palette.getByRole("option", { name: "Accounts" })).toHaveCount(0)

  await page.keyboard.type("ocean")
  await page.keyboard.press("Enter")

  await expect(palette).toBeHidden()
  // The page puts the code viewed last in the URL.
  await expect(page).toHaveURL(new RegExp(`^${DASHBOARD}/market-ocean(\\?|$)`))
})

test("the header's Commands button opens the palette, and Escape returns focus to it", async ({
  page,
}) => {
  await page.goto(`${DASHBOARD}/account`)
  const trigger = page.getByRole("button", { name: "Commands" })

  const palette = page.getByRole("dialog", { name: "Command palette" })
  // The page has just loaded: retry until hydration lets the button open it.
  await expect(async () => {
    await trigger.click({ timeout: 1000 })
    await expect(palette).toBeVisible({ timeout: 1000 })
  }).toPass()

  await page.keyboard.press("Escape")
  await expect(palette).toBeHidden()
  await expect(trigger).toBeFocused()
})

test("the palette's commands start right under its search, and its message has room only when none matches", async ({
  page,
}) => {
  await page.goto(`${DASHBOARD}/account`)
  const palette = await openPalette(page)
  const search = palette.getByRole("combobox", { name: "Search commands" })

  const field = (await search.boundingBox())!
  const first = (await palette.getByRole("group").first().boundingBox())!
  expect(first.y - (field.y + field.height)).toBeLessThan(8)

  await search.fill("no such command")
  await expect(palette.getByText("No commands found.")).toHaveCSS(
    "padding",
    "24px 12px"
  )
})
