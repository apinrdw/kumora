import type { Locator, Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { seedCloses } from "../support/broker-totals"
import { seedCorporateActions } from "../support/corporate-actions"

const INVESTOR_TIDES = `${DASHBOARD}/investor-tides`

const title = (page: Page) =>
  page.getByRole("heading", { name: "Investor Tides" })

const headline = (page: Page) =>
  title(page).locator("xpath=../following-sibling::p")

const table = (page: Page) =>
  page.getByRole("table", { name: "Investor Tides by stock" })

const moves = (page: Page) => table(page).locator("tbody tr[data-move]")

const stock = (page: Page, code: string) =>
  table(page).locator(`tbody[data-stock="${code}"]`)

const tapePeriod = (page: Page, day: RegExp) =>
  page.getByRole("button", { name: day })

const rankedTide = (page: Page, code: string) =>
  page
    .getByRole("region", { name: "Ranked tides list" })
    .getByRole("button", { name: new RegExp(`^${code} tide `) })

const searchBox = (page: Page) =>
  page.getByRole("searchbox", { name: "Search stock, holder or broker" })

const kindToggle = (page: Page, name: "Daily" | "Monthly") =>
  page.getByRole("radiogroup", { name: "Kind" }).getByRole("radio", { name })

const moveFilter = (page: Page, name: RegExp) =>
  page.getByRole("radiogroup", { name: "Move" }).getByRole("radio", { name })

const directionFilter = (page: Page, name: "All" | "In" | "Out") =>
  page
    .getByRole("radiogroup", { name: "Direction" })
    .getByRole("radio", { name, exact: true })

// Clicks, retried until `then` holds, since a click before hydration does
// nothing.
async function clickUntil(target: Locator, then: () => Promise<void>) {
  await expect(async () => {
    await target.click()
    await then()
  }).toPass()
}

test.describe("Investor Tides", () => {
  test.use({ storageState: MEMBER.storageState })

  test("opens from its former path, search kept", async ({ page }) => {
    await page.goto(`${DASHBOARD}/holder-moves?day=2026-11-20`)
    await expect(page).toHaveURL(`${INVESTOR_TIDES}?day=2026-11-20`)
    // The URL holds on an error page too.
    await expect(title(page)).toBeVisible()
  })

  test("reads a day's tides, picks a stock, filters, searches and opens it", async ({
    page,
  }) => {
    // 19 Nov's closes: every mover but CPGT traded that day. Investor
    // Harbor's spec seeds 20 Nov's, so this one reads 19 Nov's tides.
    seedCloses("2026-11-19", {
      ASRI: 150,
      BIKE: 300,
      ENRG: 400,
      MAMIP: 80,
      NSSS: 90,
      TRUE: 150,
    })
    // BIKE's is the new price of a 1:5 split, whose new shares KSEI's list of
    // that day doesn't count yet. No other spec values BIKE.
    seedCorporateActions([
      {
        code: "BIKE",
        kind: "split",
        exDate: "2026-11-19",
        oldShares: 1,
        newShares: 5,
        status: "applied",
        factor: 0.2,
      },
    ])
    await page.goto(`${DASHBOARD}/account`)
    await page.getByRole("link", { name: "Investor Tides" }).first().click()
    await expect(page).toHaveURL(INVESTOR_TIDES)
    await expect(page).toHaveTitle("Investor Tides · KUMORA Terminal")
    // It opens on the newest parsed day: the tape's last, pressed.
    await expect(
      page.getByRole("button", { name: /^\d+ \w{3} 2026: / }).last()
    ).toHaveAttribute("aria-pressed", "true")

    // 20 Nov: ENRG's Maybank renamed with a trade, one holder Up; ASRI's
    // repeat blocks, gone that day, no move.
    // The newest day when no other spec seeded a later one.
    await page.goto(`${INVESTOR_TIDES}?day=2026-11-20`)
    await expect(headline(page)).toContainText(
      "4 holder moves in 3 stocks, 20 Nov 2026 vs 19 Nov"
    )
    await expect(moves(page)).toHaveCount(4)
    await expect(
      moves(page).filter({ hasText: "MAYBANK SEKURITAS INDONESIA" })
    ).toContainText(
      /Renamed from PT MAYBANK SEKURITAS INDONESIA - REGISTRAR\s*Up\s*ZP.*▲ 200 up/
    )
    await expect(stock(page, "ASRI")).toHaveCount(0)

    // 19 Nov, against 25 Jun.
    await clickUntil(tapePeriod(page, /^19 Nov 2026: in /), () =>
      expect(page).toHaveURL(/\/investor-tides\?day=2026-11-19$/, {
        timeout: 1000,
      })
    )
    await expect(headline(page)).toContainText(
      /^13 holder moves in 5 stocks, 19 Nov 2026 vs 25 Jun\s*Biggest (in|out) /
    )
    await expect(
      table(page)
        .locator("tbody[data-stock]")
        .locator("th[scope=rowgroup] a")
        .first()
    ).toBeVisible()
    await expect(
      table(page).getByText(/^KSEI's list doesn't count the new shares/)
    ).toHaveText([
      "KSEI's list doesn't count the new shares of 19 Nov 2026 yet.",
    ])
    await expect(stock(page, "BIKE")).toContainText("new shares of")

    // A ranked tide picks its stock, which the URL keeps.
    await clickUntil(rankedTide(page, "ENRG"), () =>
      expect(page).toHaveURL(/[?&]stock=ENRG/, { timeout: 1000 })
    )
    await expect(stock(page, "ENRG")).toHaveAttribute("data-picked", "true")

    // Retried: a click as the page settles from the pick can be lost.
    await clickUntil(directionFilter(page, "Out"), () =>
      expect(page).toHaveURL(/[?&]dir=out/, { timeout: 1000 })
    )
    await clickUntil(directionFilter(page, "All"), () =>
      expect(page).not.toHaveURL(/[?&]dir=/, { timeout: 1000 })
    )

    await moveFilter(page, /^New/).click()
    await expect(page).toHaveURL(/[?&]move=new/)
    await expect(moves(page)).toHaveCount(3)
    await moveFilter(page, /^All/).click()

    // A broker code matches the moves through it.
    await searchBox(page).fill("zp")
    await expect(page).toHaveURL(/[?&]q=zp/)
    await expect(moves(page)).toHaveCount(3)
    await searchBox(page).fill("no such holder")
    await expect(table(page).locator("tbody tr")).toHaveText([
      "No holder matches. Clear the search or pick All.",
    ])
    // Typed letter by letter, as a member does.
    await searchBox(page).fill("")
    await searchBox(page).pressSequentially("trimegah", { delay: 60 })
    await expect(searchBox(page)).toHaveValue("trimegah")
    await expect(moves(page)).toHaveCount(1)

    // The stock opens ENRG's Daily holders on that day.
    await stock(page, "ENRG")
      .getByRole("link", { name: /^ENRG / })
      .click()
    await expect(page).toHaveURL(
      /\/stocks\/ENRG\?tab=holdings&holdersDay=2026-11-19#daily-holders$/
    )
    await expect(
      page
        .getByRole("region", { name: "Daily holders" })
        .getByRole("combobox", { name: "Trading day" })
    ).toHaveValue("2026-11-19")
  })

  test("switches to a month's moves, keeping each kind's period, and opens a stock", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_TIDES}?day=2026-11-19`)
    await expect(kindToggle(page, "Daily")).toHaveAttribute(
      "aria-checked",
      "true"
    )
    await clickUntil(kindToggle(page, "Monthly"), () =>
      expect(page).toHaveURL(/[?&]kind=monthly/, { timeout: 1000 })
    )
    // The newest parsed month, against the one before.
    await expect(headline(page)).toContainText(
      "15 holder moves in 5 stocks, Oct 2026 vs Sep"
    )
    await expect(table(page).locator("thead th")).toHaveText(
      ["Holder", "Move", "Value", "Lots", "Stake", "Trend"],
      // A header's closed tooltip stays in it, hidden.
      { useInnerText: true }
    )
    // TLKM's Danantara, back on the list under a new name.
    await expect(
      stock(page, "TLKM")
        .locator("tr[data-move]")
        .filter({ hasText: /^DANANTARA ASSET MANAGEMENTNew/ })
    ).toContainText("under 1% → 52.16%")

    await tapePeriod(page, /^Sep 2026: /).click()
    await expect(page).toHaveURL(/[?&]month=2026-09/)
    await expect(headline(page)).toContainText(
      "8 holder moves in 5 stocks, Sep 2026 vs Aug"
    )

    // Each kind comes back on the period picked in it.
    await kindToggle(page, "Daily").click()
    await expect(headline(page)).toContainText("19 Nov 2026 vs")
    await kindToggle(page, "Monthly").click()
    await expect(headline(page)).toContainText("Sep 2026 vs")

    // The stock opens TLKM's Major holders in that month.
    await stock(page, "TLKM")
      .getByRole("link", { name: /^TLKM / })
      .click()
    await expect(page).toHaveURL(
      /\/stocks\/TLKM\?tab=holdings&month=2026-09#major-holders$/
    )
    const majorHolders = page.getByRole("region", { name: "Major holders" })
    await expect(majorHolders.locator("[data-panel-month]")).toHaveText(
      "Sep 2026"
    )
    await expect(
      majorHolders
        .getByRole("table", { name: "Major holders" })
        .getByRole("row")
        // Not its depositary receipts' holder, off list since April.
        .filter({ hasText: /THE BANK OF NEW YORK MELLON(?! DR)/ })
    ).toContainText("Down")
  })
})
