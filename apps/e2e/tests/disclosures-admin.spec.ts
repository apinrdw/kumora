import type { Locator, Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { ADMIN, DASHBOARD, MEMBER } from "../support/accounts"
import {
  seedDisclosureDay,
  seedDisclosureRun,
  seedLatestDisclosureRun,
  type SeededDisclosureRun,
  seedUnavailableAttachment,
} from "../support/disclosures"

const DISCLOSURES = `${DASHBOARD}/admin/disclosures`

const COMPLETE: SeededDisclosureRun = {
  id: "admin-1795662000000",
  trigger: "admin",
  startedAt: "2026-11-26T03:00:00.000Z",
  finishedAt: "2026-11-26T03:04:30.000Z",
  outcome: "complete",
  days: ["2026-11-26", "2026-11-25"],
  backfillDays: [],
  unlistedDays: [],
  versionsAdded: 380,
  entriesSkipped: 0,
  skipped: [],
  attachmentsStored: 612,
  attachmentsWaiting: 0,
  notStored: [],
  error: null,
}

const PARTIAL: SeededDisclosureRun = {
  ...COMPLETE,
  id: "admin-1795662060000",
  outcome: "partial",
  attachmentsStored: 611,
  attachmentsWaiting: 1,
  notStored: [
    {
      disclosure: "20261126090000-B/3",
      path: "/StaticData/NewsAndAnnouncement/ANNOUNCEMENTSTOCK/From_EREP/202611/b3.pdf",
      message: "IDX answered 503",
    },
  ],
}

const SKIPPED: SeededDisclosureRun = {
  ...COMPLETE,
  id: "admin-1795662090000",
  outcome: "partial",
  entriesSkipped: 1,
  skipped: [
    "IDX listed disclosure 20261126090000-B/4 (id) with an attachment at not a url, not a URL of at most 400 characters",
  ],
}

const UNLISTED: SeededDisclosureRun = {
  ...COMPLETE,
  id: "admin-1795662100000",
  outcome: "partial",
  unlistedDays: [
    {
      day: "2023-07-03",
      message:
        "IDX's disclosures of 2023-07-03 (id) answered 500 (https://www.idx.id/primary/ListedCompany/GetAnnouncement?pageSize=500)",
    },
  ],
}

const LISTING_ERROR =
  "IDX's disclosures of 2026-11-26 (id) answered 500 (https://www.idx.id/primary/ListedCompany/GetAnnouncement?pageSize=500)"

const FAILED: SeededDisclosureRun = {
  ...COMPLETE,
  id: "admin-1795662120000",
  outcome: "failed",
  versionsAdded: 0,
  attachmentsStored: 0,
  error: LISTING_ERROR,
}

const DAY = 86_400_000

// A run that started `ago` ms before now, named like Run now's runs.
const runAgo = (
  ago: number,
  run: Partial<SeededDisclosureRun>
): SeededDisclosureRun => {
  const started = Math.floor((Date.now() - ago) / 1000) * 1000
  return {
    ...COMPLETE,
    id: `admin-${started}`,
    startedAt: new Date(started).toISOString(),
    finishedAt: new Date(started + 60_000).toISOString(),
    ...run,
  }
}

const lastRunCard = (page: Page) =>
  page.getByRole("region", { name: /Last disclosure run/ })

// A count on the card, by its label: the dt and dd pair in the counts' dl.
const stat = (card: Locator, label: string) =>
  card
    .locator("dl > div")
    .filter({
      has: card.page().getByRole("term").getByText(label, { exact: true }),
    })
    .getByRole("definition")

test.describe("a member", () => {
  test.use({ storageState: MEMBER.storageState })

  test("gets no Disclosures entry and the not-found page", async ({ page }) => {
    const response = await page.goto(DISCLOSURES)
    expect(response?.status()).toBe(404)
    await expect(
      page.getByRole("heading", { name: "Halaman tidak ditemukan" })
    ).toBeVisible()
    await expect(page.getByRole("link", { name: "Disclosures" })).toHaveCount(0)
  })
})

// Serial, since each test makes its own run the last one.
test.describe.serial("an admin's Disclosures page", () => {
  test.use({ storageState: ADMIN.storageState })

  test("a complete run shows its pill, times and counts", async ({ page }) => {
    await seedLatestDisclosureRun(COMPLETE)
    await page.goto(DASHBOARD)
    await page.getByRole("link", { name: "Disclosures" }).click()
    await expect(page).toHaveURL(DISCLOSURES)
    await expect(page).toHaveTitle("Disclosures · KUMORA Terminal")
    await expect(
      page.getByRole("heading", { name: "Disclosures", level: 1 })
    ).toBeVisible()
    const card = lastRunCard(page)
    await expect(card).toContainText("Complete")
    await expect(card).toContainText("Started Nov 26, 10:00 WIB")
    await expect(card).toContainText("took 4 min 30 s")
    await expect(card).toContainText(COMPLETE.id)
    await expect(stat(card, "Versions added")).toHaveText("380")
    await expect(stat(card, "Attachments stored")).toHaveText("612")
    await expect(stat(card, "Attachments waiting")).toHaveText("0")
    await expect(card).toContainText(
      /Production runs every 15 minutes\. Next: \w{3} \d{2}, \d{2}:(00|15|30|45) WIB\./
    )
    await expect(card.getByRole("button", { name: "Run now" })).toBeEnabled()
  })

  test("a partial run names the attachments it couldn't store", async ({
    page,
  }) => {
    await seedLatestDisclosureRun(PARTIAL)
    await page.goto(DISCLOSURES)
    const card = lastRunCard(page)
    await expect(card).toContainText("Partial")
    await expect(stat(card, "Attachments waiting")).toHaveText("1")
    await expect(card).toContainText(
      "1 attachment waits for the next run. Some could not be downloaded:"
    )
    await expect(
      card.getByRole("list", { name: "Not stored" }).getByRole("listitem")
    ).toHaveText([
      `${PARTIAL.notStored[0]?.path} (20261126090000-B/3): IDX answered 503`,
    ])
  })

  test("a partial run names the listing entries it skipped", async ({
    page,
  }) => {
    await seedLatestDisclosureRun(SKIPPED)
    await page.goto(DISCLOSURES)
    const card = lastRunCard(page)
    await expect(card).toContainText("Partial")
    await expect(card).toContainText(
      "1 listing entry was skipped. IDX listed them in a shape the archive can't key or download:"
    )
    await expect(card).not.toContainText("waits for the next run")
    await expect(
      card.getByRole("list", { name: "Skipped" }).getByRole("listitem")
    ).toHaveText(SKIPPED.skipped ?? [])
  })

  test("a partial run names the older days it couldn't list", async ({
    page,
  }) => {
    await seedLatestDisclosureRun(UNLISTED)
    await page.goto(DISCLOSURES)
    const card = lastRunCard(page)
    await expect(card).toContainText("Partial")
    await expect(card).toContainText(
      "1 older day couldn't be listed. The next run lists it again:"
    )
    await expect(card).not.toContainText("waits for the next run")
    await expect(
      card.getByRole("list", { name: "Not listed" }).getByRole("listitem")
    ).toHaveText([`2023-07-03: ${UNLISTED.unlistedDays[0]?.message}`])
  })

  test("a failed run shows IDX's answer", async ({ page }) => {
    await seedLatestDisclosureRun(FAILED)
    await page.goto(DISCLOSURES)
    await expect(lastRunCard(page)).toContainText("Failed")
    await expect(lastRunCard(page).getByRole("alert")).toContainText(
      `Run failed: ${LISTING_ERROR}`
    )
  })

  test("Run now is disabled while the latest run is running", async ({
    page,
  }) => {
    // In progress only while its start is within START_WINDOW_MS: the Test
    // stage holds no Workflow instance for it.
    await seedLatestDisclosureRun(
      runAgo(0, {
        finishedAt: null,
        outcome: "running",
        days: [],
        versionsAdded: 0,
        attachmentsStored: 0,
      })
    )
    await page.goto(DISCLOSURES)
    const card = lastRunCard(page)
    await expect(card).toContainText("Running")
    await expect(card).toContainText("A run is in progress")
    await expect(card.getByRole("button", { name: "Run now" })).toBeDisabled()
  })
})

test.describe("an admin's disclosure days", () => {
  test.use({ storageState: ADMIN.storageState })

  // Seeds the two days the tests open, and opens the page once it hydrated.
  const openDays = async (page: Page) => {
    seedDisclosureDay("2023-07-03", { complete: true, stored: 2, waiting: 0 })
    seedDisclosureDay("2023-07-04", { complete: false, stored: 1, waiting: 1 })
    await page.goto(DISCLOSURES)
    const card = page.getByRole("region", { name: "All days", exact: true })
    const july = card.getByRole("button", { name: /^July 2023:/ })
    await expect(async () => {
      if ((await july.getAttribute("aria-pressed")) !== "true")
        await july.click()
      await expect(
        card.getByRole("region", { name: "July 2023", exact: true })
      ).toBeVisible({ timeout: 500 })
    }).toPass()
    return card
  }

  test("every month shows its days, and a day opens to its detail", async ({
    page,
  }) => {
    const card = await openDays(page)
    await expect(card).toContainText("Holds disclosures from 2023-07-03.")
    await expect(card).toContainText(
      /1 day complete, 1 incomplete, \d+ not yet listed\./
    )
    await expect(
      card.getByRole("list", { name: "Legend" }).getByRole("listitem")
    ).toHaveText(["Complete", "Recent", "Incomplete", "Not yet listed"])

    // A button per month from July 2023, newest year first, none folded.
    const now = new Date(Date.now() + 7 * 3_600_000)
    const months = (now.getUTCFullYear() - 2023) * 12 + now.getUTCMonth() - 5
    const buttons = card.getByRole("button", {
      name: /\d{4}: \d+ of \d+ days?/,
    })
    await expect(buttons).toHaveCount(months)
    await expect(buttons.first()).toHaveAccessibleName(
      new RegExp(`January ${now.getUTCFullYear()}: `)
    )
    const july = card.getByRole("button", { name: /^July 2023:/ })
    await expect(july).toHaveAccessibleName(
      "July 2023: 1 of 29 days complete, 1 incomplete, 27 not yet listed"
    )
    await expect(
      card.getByRole("region", { name: "2023", exact: true })
    ).toContainText("1 of 182 days complete")
    // Its days open under its year.
    const days = card
      .getByRole("region", { name: "2023", exact: true })
      .getByRole("region", { name: "July 2023", exact: true })
    await expect(days.getByRole("button")).toHaveCount(29)

    // The keyboard reaches a day: the arrows move within the month.
    await days.getByRole("button", { name: "3 July 2023: Complete" }).focus()
    await page.keyboard.press("ArrowRight")
    const fourth = days.getByRole("button", {
      name: "4 July 2023: Incomplete (1 attachment waits)",
    })
    await expect(fourth).toBeFocused()
    await page.keyboard.press("Enter")

    const detail = days.getByRole("region", {
      name: "4 July 2023",
      exact: true,
    })
    await expect(stat(detail, "Disclosures")).toHaveText("1")
    await expect(stat(detail, "Attachments stored")).toHaveText("1")
    await expect(stat(detail, "Waiting")).toHaveText("1")
    await expect(stat(detail, "Unavailable")).toHaveText("0")
    await expect(stat(detail, "Last listed")).toHaveText(
      "Jul 05, 2023, 03:00 WIB"
    )
    await expect(stat(detail, "Completed")).toHaveText("—")
    await expect(
      detail
        .getByRole("list", { name: "Waiting attachments" })
        .getByRole("listitem")
    ).toContainText("/StaticData/e2e/1.pdf")

    await july.click()
    await expect(days).toHaveCount(0)
  })

  test("the backfill shows while older days are left", async ({ page }) => {
    await page.goto(DISCLOSURES)
    const card = page.getByRole("region", { name: "Backfill", exact: true })
    await expect(card).toContainText(/\d+ of \d+ older days complete/)
    await expect(
      card.getByRole("progressbar", { name: "Older days complete" })
    ).toBeVisible()
  })

  for (const { width, height, perRow } of [
    { width: 1440, height: 900, perRow: 12 },
    { width: 1024, height: 768, perRow: 6 },
    { width: 390, height: 844, perRow: 3 },
  ])
    test(`nothing scrolls sideways at ${width}px, with targets of 24px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height })
      const card = await openDays(page)
      await card.getByRole("button", { name: /^4 July 2023/ }).click()
      await expect(
        card.getByRole("list", { name: "Waiting attachments" })
      ).toBeVisible()

      // The page, and anything in the card that could scroll sideways.
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth
        )
      ).toBeLessThanOrEqual(0)
      const overflowing = await card.evaluate((element) =>
        [element, ...element.querySelectorAll("*")]
          .filter(
            ({ scrollWidth, clientWidth }) =>
              clientWidth > 1 && scrollWidth > clientWidth
          )
          .map((each) => each.outerHTML.slice(0, 200))
      )
      expect(overflowing).toEqual([])

      const boxes = await card
        .getByRole("button")
        .evaluateAll((all) =>
          all.map((each) => each.getBoundingClientRect().toJSON() as DOMRect)
        )
      for (const box of boxes) {
        expect(box.width).toBeGreaterThanOrEqual(24)
        expect(box.height).toBeGreaterThanOrEqual(24)
      }

      // Each month keeps its own column, `perRow` to a row.
      const left = async (name: RegExp) =>
        Math.round(
          (await card.getByRole("button", { name }).boundingBox())?.x ?? NaN
        )
      const january = await left(/^January 2025:/)
      const across = new Set(
        await card
          .getByRole("group", { name: "Months of 2025" })
          .getByRole("button")
          .evaluateAll((all) =>
            all.map((each) => Math.round(each.getBoundingClientRect().x))
          )
      )
      expect(across.size).toBe(perRow)
      expect(await left(/^January 2024:/)).toBe(january)
      expect(await left(/^July 2023:/)).toBe(await left(/^July 2024:/))
    })
})

// These seed runs without changing the last run, so they run beside the
// serial tests above.
test.describe("an admin's disclosure run history", () => {
  test.use({ storageState: ADMIN.storageState })

  test("the recent runs table lists the past 30 days", async ({ page }) => {
    const partial = runAgo(1 * DAY, {
      outcome: "partial",
      versionsAdded: 12,
      attachmentsStored: 20,
    })
    const complete = runAgo(2 * DAY, {
      versionsAdded: 7,
      attachmentsStored: 9,
    })
    const old = runAgo(40 * DAY, {})
    for (const run of [old, complete, partial]) await seedDisclosureRun(run)

    await page.goto(DISCLOSURES)
    const table = page.getByRole("table", { name: "Recent runs" })
    await expect(
      table.getByRole("row").filter({ hasText: partial.id })
    ).toContainText("Partial1220")
    await expect(
      table.getByRole("row").filter({ hasText: complete.id })
    ).toContainText("Complete79")
    await expect(
      table.getByRole("row").filter({ hasText: old.id })
    ).toHaveCount(0)
  })

  test("lists the attachments no run could download for 7 days", async ({
    page,
  }) => {
    seedUnavailableAttachment(
      "20261101090000-E2E/UNAVAILABLE",
      "/StaticData/e2e/gone.pdf",
      "2026-11-10T03:00:00.000Z"
    )

    await page.goto(DISCLOSURES)

    const card = page.getByRole("region", {
      name: "Unavailable attachments",
      exact: true,
    })
    const row = card
      .getByRole("table", { name: "Unavailable attachments" })
      .getByRole("row")
      .filter({ hasText: "/StaticData/e2e/gone.pdf" })
    await expect(row).toContainText("20261101090000-E2E/UNAVAILABLE")
    await expect(row).toContainText("IDX answered 404")
    await expect(card).toContainText("No run tries them again.")
  })
})
