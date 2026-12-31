import { expect, newClientContext, test } from "../support/test"

import { testUrl } from "../support/accounts"

const WEB = testUrl("web")

// Foil (`--foil` in apps/web/src/styles.css), the ink for type set on the
// blue cloth, 9 to 1 against it.
const FOIL = "rgb(233, 238, 248)"

test("GET / serves the landing page", async ({ page }) => {
  const response = await page.goto(`${WEB}/`)
  expect(response?.status()).toBe(200)
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "See who is buying. Line by line.",
    })
  ).toBeVisible()
  await expect(
    page.getByRole("table", { name: "BBRI · 10 Nov 2026" })
  ).toBeVisible()
  // The terminal shows brokers on a recorded day's sweeps, never on every
  // trade, and has no tape.
  await expect(page.getByRole("main")).not.toContainText(
    /running trade|the tape|every trade/i
  )
  const ocean = page.getByRole("definition").first()
  await ocean.scrollIntoViewIfNeeded()
  await expect(ocean).toContainText("On recorded days")
  await expect(
    page.getByRole("link", { name: "Baca dalam Bahasa Indonesia" })
  ).toHaveCSS("color", FOIL)
})

test("a page that doesn't exist answers 404, readable on the cloth, with one link home", async ({
  page,
}) => {
  const response = await page.goto(`${WEB}/no-such-page`)
  expect(response?.status()).toBe(404)
  await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("color", FOIL)
  await expect(page.getByText("could not be found")).toHaveCSS("color", FOIL)
  const links = page.getByRole("link")
  await expect(links).toHaveCount(1)
  await expect(links).toHaveCSS("color", FOIL)
  await links.click()
  await expect(page).toHaveURL(`${WEB}/`)
})

test("a page that doesn't exist under /id/ answers 404 in Indonesian, with one link to the Indonesian page", async ({
  page,
}) => {
  const response = await page.goto(`${WEB}/id/no-such-page`)
  expect(response?.status()).toBe(404)
  await expect(page.locator("html")).toHaveAttribute("lang", "id")
  await expect(page.getByRole("main")).toContainText(
    "Halaman yang Anda minta tidak ditemukan."
  )
  const links = page.getByRole("link")
  await expect(links).toHaveCount(1)
  await expect(links).toHaveText("Buka halaman utama")
  await links.click()
  await expect(page).toHaveURL(`${WEB}/id`)
  await expect(
    page.getByRole("heading", { level: 1, name: /Lihat siapa yang membeli/ })
  ).toBeVisible()
})

test("keyboard focus on a link shows a foil ring on the cloth", async ({
  page,
}) => {
  for (const path of ["/", "/no-such-page"]) {
    await page.goto(`${WEB}${path}`)
    const link = page.getByRole("link").first()
    await page.keyboard.press("Tab")
    await expect(link).toBeFocused()
    await expect(link).toHaveCSS("outline", `${FOIL} solid 2px`)
  }
})

test("GET /id serves the Indonesian landing page", async ({ page }) => {
  const response = await page.goto(`${WEB}/id`)
  expect(response?.status()).toBe(200)
  await expect(page.locator("html")).toHaveAttribute("lang", "id")
  await expect(
    page.getByRole("heading", { level: 1, name: /Lihat siapa yang membeli/ })
  ).toBeVisible()
  await expect(page.getByRole("main")).not.toContainText(
    /running trade|setiap transaksi di/i
  )
  const ocean = page.getByRole("definition").first()
  await ocean.scrollIntoViewIfNeeded()
  await expect(ocean).toContainText("Pada hari rekaman")
})

test("joining the waitlist prints a queue number, once per email", async ({
  page,
  browser,
}) => {
  // Unique per run: the Test stage's waitlist keeps its rows between runs.
  const email = `waitlist-${Date.now()}@example.com`
  await page.goto(`${WEB}/`)
  const slip = page.locator("form").first()

  await slip.getByLabel("Email").fill("not-an-email")
  await slip.getByRole("button", { name: "Take a queue number" }).click()
  await expect(page.getByRole("alert")).toHaveText(
    "That email doesn't look right. Check it and try again."
  )

  await slip.getByLabel("Email").fill(email)
  await slip.getByRole("button", { name: "Take a queue number" }).click()
  const ticket = page.getByRole("status").first()
  await expect(ticket).toContainText("You're in the queue.")
  const number = (await ticket.textContent())?.match(/A-\d{4}/)?.[0] ?? ""
  expect(number).toMatch(/^A-\d{4}$/)

  // The same email from another browser gets the number it already holds.
  const other = await (await newClientContext(browser)).newPage()
  await other.goto(`${WEB}/`)
  const otherSlip = other.locator("form").first()
  await otherSlip.getByLabel("Email").fill(email.toUpperCase())
  await otherSlip.getByRole("button", { name: "Take a queue number" }).click()
  await expect(other.getByRole("status").first()).toContainText(number)
  await expect(other.getByRole("status").first()).toContainText(
    "already in the queue"
  )
})

test("GET /probe proves the secret reached the Worker", async ({ request }) => {
  const response = await request.get(`${WEB}/probe`)
  expect(response.status()).toBe(200)
  expect(response.headers()["cache-control"]).toBe("no-store")
  expect(await response.json()).toEqual({
    origin: WEB,
    secretPresent: true,
    secretSha256Prefix: expect.stringMatching(/^[0-9a-f]{12}$/),
  })
})
