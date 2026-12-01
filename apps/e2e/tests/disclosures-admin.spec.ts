import type { Locator, Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { ADMIN, DASHBOARD, MEMBER } from "../support/accounts"
import {
  seedAttachmentObject,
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

// What a run in progress has recorded.
const RUNNING: Partial<SeededDisclosureRun> = {
  finishedAt: null,
  outcome: "running",
  days: [],
  versionsAdded: 0,
  attachmentsStored: 0,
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

const unavailableList = (page: Page) =>
  page.getByRole("region", { name: "Unavailable attachments", exact: true })

// An unavailable attachment's row, once the list is opened.
const unavailableRow = (page: Page, path: string) =>
  unavailableList(page).getByRole("listitem").filter({ hasText: path })

// A click before the page hydrates opens nothing: retried until it opens.
const openUnavailable = async (page: Page) => {
  const trigger = unavailableList(page).getByRole("button", {
    name: /^Unavailable attachments/,
  })
  await expect(async () => {
    if ((await trigger.getAttribute("aria-expanded")) !== "true")
      await trigger.click()
    await expect(trigger).toHaveAttribute("aria-expanded", "true", {
      timeout: 1000,
    })
  }).toPass()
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

  test("Try again stores an unavailable attachment, which leaves the list", async ({
    page,
  }) => {
    await seedLatestDisclosureRun(COMPLETE)
    const disclosure = "20261103090000-E2E-RETRIED"
    const path = "/StaticData/e2e/retried.pdf"
    seedUnavailableAttachment(disclosure, path, "2026-11-11T03:00:00.000Z")
    await seedAttachmentObject(disclosure, path)
    await page.goto(DISCLOSURES)
    await openUnavailable(page)

    await unavailableRow(page, path)
      .getByRole("button", { name: "Try again" })
      .click()

    await expect(
      page.getByRole("status").filter({ hasText: `Stored ${path}.` })
    ).toBeVisible()
    await expect(unavailableRow(page, path)).toHaveCount(0)
    await page.reload()
    await expect(lastRunCard(page)).toBeVisible()
    await expect(unavailableRow(page, path)).toHaveCount(0)
  })

  test("a run that starts after the page loaded refuses Try again", async ({
    page,
  }) => {
    await seedLatestDisclosureRun(COMPLETE)
    const path = "/StaticData/e2e/refused.pdf"
    seedUnavailableAttachment(
      "20261104090000-E2E-REFUSED",
      path,
      "2026-11-12T03:00:00.000Z"
    )
    await page.goto(DISCLOSURES)
    await openUnavailable(page)
    const row = unavailableRow(page, path)
    await expect(row.getByRole("button", { name: "Try again" })).toBeEnabled()
    await seedLatestDisclosureRun(runAgo(0, RUNNING))

    await row.getByRole("button", { name: "Try again" }).click()

    await expect(
      page
        .getByRole("status")
        .filter({ hasText: `${path}. Not tried: A run is in progress.` })
    ).toBeVisible()
    await expect(row).toContainText("Not tried: A run is in progress.")
    // The page read the run with the list.
    await expect(row.getByRole("button", { name: "Try again" })).toBeDisabled()
  })

  test("Run now is disabled while the latest run is running", async ({
    page,
  }) => {
    // In progress only while its start is within START_WINDOW_MS: the Test
    // stage holds no Workflow instance for it.
    await seedLatestDisclosureRun(runAgo(0, RUNNING))
    await page.goto(DISCLOSURES)
    const card = lastRunCard(page)
    await expect(card).toContainText("Running")
    await expect(card).toContainText("A run is in progress")
    await expect(card.getByRole("button", { name: "Run now" })).toBeDisabled()
  })
})

test.describe("an admin's disclosure coverage", () => {
  test.use({ storageState: ADMIN.storageState })

  test("the coverage shows each day from IDX's first, and the earliest day held", async ({
    page,
  }) => {
    seedDisclosureDay("2023-07-03", { complete: true, stored: 2, waiting: 0 })
    seedDisclosureDay("2023-07-04", { complete: false, stored: 1, waiting: 1 })

    await page.goto(DISCLOSURES)

    const card = page.getByRole("region", { name: "Coverage", exact: true })
    await expect(card).toContainText("Holds disclosures from 2023-07-03.")
    await expect(card).toContainText(
      /1 day complete, 1 incomplete, \d+ not yet listed\./
    )
    const table = card.getByRole("table", { name: "Disclosure coverage" })
    const july = table
      .getByRole("row")
      .filter({
        has: page.getByRole("rowheader", { name: "Jul 2023", exact: true }),
      })
      .getByRole("cell")
    // Blank before IDX's first disclosure day, 3 July 2023.
    await expect(july.nth(1)).toHaveText("")
    await expect(july.nth(2)).toHaveText("Complete")
    await expect(july.nth(3)).toHaveText("Incomplete")
    await expect(july.nth(3)).toHaveAttribute(
      "title",
      "4 July 2023: Incomplete (1 attachment waits)"
    )
    await expect(july.nth(4)).toHaveText("Not yet listed")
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

    const card = unavailableList(page)
    const row = unavailableRow(page, "/StaticData/e2e/gone.pdf")
    await expect(row).toBeHidden()
    await openUnavailable(page)
    await expect(row).toContainText("20261101090000-E2E/UNAVAILABLE")
    await expect(row).toContainText("IDX answered 404")
    await expect(card).toContainText("No run tries these again.")
    const link = row.getByRole("link", { name: "/StaticData/e2e/gone.pdf" })
    await expect(link).toHaveAttribute(
      "href",
      "https://www.idx.id/StaticData/e2e/gone.pdf"
    )
    await expect(link).toHaveAttribute("target", "_blank")
  })

  test("an unavailable attachment's long path fits a phone", async ({
    page,
  }) => {
    const path = `/StaticData/e2e/${"long".repeat(90)}.pdf`
    seedUnavailableAttachment(
      "20261105090000-E2E-LONG",
      path,
      "2026-11-13T03:00:00.000Z"
    )
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(DISCLOSURES)
    await openUnavailable(page)
    const row = unavailableRow(page, path)
    await expect(row).toBeVisible()

    const [box, button] = [
      await unavailableList(page).boundingBox(),
      await row.getByRole("button", { name: "Try again" }).boundingBox(),
    ]
    expect(box!.x + box!.width).toBeLessThanOrEqual(390)
    expect(button!.x + button!.width).toBeLessThanOrEqual(390)
    expect(
      await row.evaluate((each) => each.scrollWidth <= each.clientWidth)
    ).toBe(true)
  })
})
