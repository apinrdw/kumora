import type { Locator, Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { ADMIN, DASHBOARD, MEMBER } from "../support/accounts"
import {
  emptyDisclosures,
  seedAttachmentFile,
  seedAttachmentObject,
  seedDisclosureDay,
  seedDisclosureHistory,
  seedCategorizedDisclosures,
  seedListedDisclosures,
  seedDisclosureRun,
  seedFailedDownloads,
  seedLatestDisclosureRun,
  type SeededDisclosureRun,
  seedUnavailableAttachment,
  replaceWorkersAiSpend,
} from "../support/disclosures"
import {
  seedOwnershipChangeReads,
  seedParsedDisclosures,
  seedRegisterReportReads,
} from "../support/holdings"
import { seedRunRow } from "../support/runs"

// In order, on one worker: the status is of the whole archive, which the other
// tests seed days and runs into. Not serial, so a failure skips nothing.
// Decision: tests, not files, run in parallel; a sequence uses a serial describe
// (apps/e2e/docs/adr/0002-tests-not-files-are-the-unit-of-parallelism.md)
test.describe.configure({ mode: "default" })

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
  fieldsFilled: 250,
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

// The page's header: the status and why, Run now, the last and the next run.
const header = (page: Page) =>
  page
    .getByRole("banner")
    .or(page.locator("header"))
    .filter({
      has: page.getByRole("heading", { name: "Disclosures", level: 1 }),
    })

const attention = (page: Page) =>
  page.getByRole("region", { name: "Needs attention", exact: true })

// A problem's item, by its heading.
const problem = (page: Page, title: string | RegExp) =>
  attention(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: title, level: 3 }) })

// A count on a detail, by its label: the dt and dd pair in the counts' dl.
const stat = (card: Locator, label: string) =>
  card
    .locator("dl > div")
    .filter({
      has: card.page().getByRole("term").getByText(label, { exact: true }),
    })
    .getByRole("definition")

// The WIB date `daysAgo` days before today, and how the page names it.
const wibDate = (daysAgo: number) =>
  new Date(Date.now() + 7 * 3_600_000 - daysAgo * DAY)
    .toISOString()
    .slice(0, 10)
const dayName = (date: string) =>
  new Date(date).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
const monthName = (date: string) => dayName(date).replace(/^\d+ /, "")

// Neither the page nor anything in `card` scrolls sideways.
const expectNoSidewaysScroll = async (page: Page, card: Locator) => {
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
}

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

  const recentDay = wibDate(2)

  test("an empty archive says so, with one Run now", async ({ page }) => {
    emptyDisclosures()
    await page.goto(DASHBOARD)
    await page.getByRole("link", { name: "Disclosures" }).click()
    await expect(page).toHaveURL(DISCLOSURES)
    await expect(page).toHaveTitle("Disclosures · KUMORA Terminal")
    const top = header(page)
    await expect(top).toContainText("Nothing archived")
    await expect(top).toContainText(
      "The first run stores the last 7 days, then works back to 3 July 2023. This stage runs no schedule."
    )
    await expect(top).toContainText("No run yet")
    await expect(page.getByRole("button", { name: /^Run now/ })).toHaveCount(1)
    await expect(
      top.getByRole("button", { name: "Run now", exact: true })
    ).toBeEnabled()
    await expect(attention(page)).toHaveCount(0)
  })

  test("a current archive says why, and names its last run", async ({
    page,
  }) => {
    seedDisclosureHistory(wibDate(0))
    await seedLatestDisclosureRun(COMPLETE)
    await page.goto(DISCLOSURES)
    const top = header(page)
    await expect(top).toContainText("Current")
    await expect(top).toContainText(
      "Nothing waits in the last 7 days, and every older day is complete back to 3 July 2023. This stage runs no schedule."
    )
    await expect(top).toContainText("Last run Nov 26, 10:00 WIB Complete")
    // Only Production's schedule has a next one.
    await expect(top).not.toContainText("Next run")
    await expect(attention(page)).toHaveCount(0)
    await expect(
      page.getByRole("region", { name: "Backfill", exact: true })
    ).toHaveCount(0)
    await expect(page.getByText("kept as published")).toHaveCount(0)
  })

  test("a partial run that only spent its budget is no problem", async ({
    page,
  }) => {
    seedDisclosureDay(recentDay, { complete: false, stored: 1, waiting: 2 })
    await seedLatestDisclosureRun({
      ...PARTIAL,
      attachmentsWaiting: 2,
      notStored: [],
    })
    await page.goto(DISCLOSURES)
    const top = header(page)
    await expect(top).toContainText("Waiting")
    await expect(top).toContainText("2 attachments wait in the last 7 days.")
    await expect(top).toContainText("Partial, budget spent")
    await expect(attention(page)).toHaveCount(0)
  })

  test("a partial run that skipped an entry says it needs a code change", async ({
    page,
  }) => {
    await seedLatestDisclosureRun(SKIPPED)
    await page.goto(DISCLOSURES)
    const top = header(page)
    await expect(top).toContainText("Needs attention")
    await expect(top).toContainText("The last run skipped 1 listing entry.")
    const item = problem(page, "1 listing entry was skipped")
    await expect(item).toContainText("it needs a code change")
    await expect(
      item.getByRole("list", { name: "Skipped" }).getByRole("listitem")
    ).toHaveText(SKIPPED.skipped ?? [])
    await expect(item.getByRole("button")).toHaveCount(0)
  })

  test("a failed run shows IDX's answer, with Run now, on a phone too", async ({
    page,
  }) => {
    await seedLatestDisclosureRun(FAILED)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(DISCLOSURES)
    await expect(header(page)).toContainText("The last run failed.")
    const item = problem(page, "The last run failed")
    await expect(item).toContainText(LISTING_ERROR)
    await expect(item.getByRole("button", { name: /^Run now/ })).toBeEnabled()
    await expectNoSidewaysScroll(page, attention(page))
    const boxes = await attention(page)
      .getByRole("button")
      .or(header(page).getByRole("button"))
      .evaluateAll((all) =>
        all.map((each) => each.getBoundingClientRect().height)
      )
    expect(Math.min(...boxes)).toBeGreaterThanOrEqual(24)
  })

  test("a run in progress changes nothing, and refuses Run now", async ({
    page,
  }) => {
    // In progress only while its start is within START_WINDOW_MS: the Test
    // stage holds no Workflow instance for it.
    await seedLatestDisclosureRun(FAILED)
    await seedLatestDisclosureRun(runAgo(0, RUNNING))
    await page.goto(DISCLOSURES)
    const top = header(page)
    await expect(top).toContainText("Needs attention")
    await expect(top).toContainText("The last run failed.")
    await expect(top).toContainText("Run in progress for")
    await expect(top).toContainText("Last run Nov 26, 10:00 WIB Failed")
    await expect(top).toContainText("A run is in progress")
    await expect(
      top.getByRole("button", { name: "Run now", exact: true })
    ).toBeDisabled()
    await expect(
      problem(page, "The last run failed").getByRole("button", {
        name: /^Run now/,
      })
    ).toBeDisabled()
  })

  test("the page follows a run to its end, with what is open left open", async ({
    page,
  }) => {
    const running = runAgo(0, RUNNING)
    await seedLatestDisclosureRun(running)
    await page.goto(DISCLOSURES)
    const top = header(page)
    const runNow = top.getByRole("button", { name: "Run now", exact: true })
    await expect(top).toContainText("Run in progress for")
    const days = page.getByRole("region", { name: "Last 7 days", exact: true })
    const day = days.getByRole("button", {
      name: new RegExp(`${dayName(recentDay)}:`),
    })
    const detail = days.getByRole("region", {
      name: dayName(recentDay),
      exact: true,
    })
    await expect(async () => {
      if ((await day.getAttribute("aria-expanded")) !== "true")
        await day.click()
      await expect(detail).toContainText(/Waiting\s*2/, { timeout: 1000 })
    }).toPass()

    const log = page.getByRole("region", { name: "Run log", exact: true })
    const notComplete = log.getByRole("button", { name: "Not complete" })
    await notComplete.click()
    // The filter is a navigation, which the page's gate answers first: the
    // rows are in place once it is pressed.
    await expect(notComplete).toHaveAttribute("aria-pressed", "true")
    const row = log
      .getByRole("button")
      .filter({ has: page.locator(`time[datetime="${running.startedAt}"]`) })
    await row.press("Enter")
    const opened = log.getByRole("region", {
      name: `Disclosure run ${running.id} detail`,
    })
    const took = opened.getByText(/^Running for/)
    const before = await took.textContent()
    // Its time so far goes up as the page refreshes.
    await expect(took).not.toHaveText(before ?? "", { timeout: 15_000 })
    await expect(row).toBeFocused()
    const place = await row.boundingBox()

    // It ends quiet, and out of the filter.
    seedDisclosureDay(recentDay, { complete: false, stored: 2, waiting: 1 })
    await seedLatestDisclosureRun({
      ...COMPLETE,
      id: running.id,
      startedAt: running.startedAt,
      finishedAt: new Date(
        Date.parse(running.startedAt) + 72_000
      ).toISOString(),
      versionsAdded: 0,
      attachmentsStored: 0,
    })
    await expect(runNow).toBeEnabled({ timeout: 15_000 })
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Disclosure run ended, complete: Nothing new." })
    ).toHaveCount(1)
    await expect(row).toContainText("Complete")
    await expect(opened).toContainText(/Took\s*1 min 12 s/)
    await expect(row).toBeFocused()
    await expect(row).toBeInViewport()
    // Under the reader's eyes, though the page above it grew or shrank.
    const after = await row.boundingBox()
    expect(Math.abs((after?.y ?? 0) - (place?.y ?? Number.NaN))).toBeLessThan(
      40
    )
    await expect(notComplete).toHaveAttribute("aria-pressed", "true")
    await expect(day).toHaveAttribute("aria-expanded", "true")
    await expect(detail).toContainText(/Waiting\s*1/)
    // As the next test finds it.
    seedDisclosureDay(recentDay, { complete: false, stored: 1, waiting: 2 })
  })

  test("a stuck day is an item, and marked in the months and the last 7 days", async ({
    page,
  }) => {
    await seedLatestDisclosureRun(COMPLETE)
    seedFailedDownloads(
      recentDay,
      new Date(Date.now() - DAY - 60_000).toISOString()
    )
    await page.goto(DISCLOSURES)
    await expect(header(page)).toContainText("2 attachments are stuck.")
    const item = problem(
      page,
      `2 attachments of ${dayName(recentDay)} are stuck`
    )
    await expect(item).toContainText(
      /attachment becomes unavailable at its first failed download/
    )
    await expect(
      item.getByRole("list", { name: "Stuck attachments" })
    ).toContainText("/StaticData/e2e/1.pdf: IDX answered 503")
    const row = page
      .getByRole("region", { name: "Last 7 days", exact: true })
      .getByRole("button", { name: new RegExp(`${dayName(recentDay)}: Stuck`) })
    await expect(row).toHaveAccessibleName(/2 waiting, 2 stuck/)
    await expect(row).toContainText("2 stuck")
    await expect(
      page
        .getByRole("region", { name: "All days", exact: true })
        .getByRole("button", { name: new RegExp(`^${monthName(recentDay)}:`) })
        .locator("[data-state]")
    ).toHaveAttribute("data-state", "stuck")
  })

  test("a newly unavailable attachment's item tries it again and goes", async ({
    page,
  }) => {
    const disclosure = `${wibDate(8).replaceAll("-", "")}090000-E2E-NEWLY`
    const path = "/StaticData/e2e/newly.pdf"
    seedUnavailableAttachment(
      disclosure,
      path,
      new Date(Date.now() - DAY).toISOString()
    )
    await seedAttachmentObject(disclosure, path)
    await page.goto(DISCLOSURES)
    const item = problem(
      page,
      `An attachment of ${dayName(wibDate(8))} became unavailable`
    )
    const again = item.getByRole("button", { name: "Try again" })
    await expect(again).toBeEnabled()
    await again.click()
    await expect(
      page.getByRole("status").filter({ hasText: `Stored ${path}.` })
    ).toBeVisible()
    await expect(item).toHaveCount(0)
    await expect(
      page.getByRole("heading", { name: "Disclosures", level: 1 })
    ).toBeFocused()
  })

  test("an attachment IDX answers 404 for asks for nothing, and stays listed", async ({
    page,
  }) => {
    seedFailedDownloads(
      recentDay,
      new Date(Date.now() - DAY - 60_000).toISOString(),
      404
    )
    const disclosure = `${wibDate(8).replaceAll("-", "")}090000-E2E-GONE`
    const path = "/StaticData/e2e/gone.pdf"
    seedUnavailableAttachment(
      disclosure,
      path,
      new Date(Date.now() - DAY).toISOString(),
      404
    )
    await page.goto(DISCLOSURES)
    await expect(header(page)).not.toContainText("stuck")
    await expect(
      problem(page, `2 attachments of ${dayName(recentDay)} are stuck`)
    ).toHaveCount(0)
    await expect(
      problem(
        page,
        `An attachment of ${dayName(wibDate(8))} became unavailable`
      )
    ).toHaveCount(0)
    await openUnavailable(page)
    await expect(unavailableRow(page, path)).toContainText("IDX answered 404")
  })

  // The other tests seed their own days into an archive not yet backfilled.
  test.afterAll(emptyDisclosures)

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
    await expect(header(page)).toContainText("Last run")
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
})

test.describe("an admin's disclosure days", () => {
  test.use({ storageState: ADMIN.storageState })

  // A recent day no other test seeds runs on: they seed theirs from 0 to 2
  // days ago, and on 26 November 2026, over 4 days ago.
  const recentDay = wibDate(4)

  // Once a worker, not a test: a seed locks the database the page reads. The
  // recent day has three runs, at 09:00, 12:00 and 23:45 WIB.
  test.beforeAll(async () => {
    seedDisclosureDay("2023-07-03", { complete: true, stored: 2, waiting: 0 })
    seedDisclosureDay("2023-07-04", { complete: false, stored: 1, waiting: 1 })
    seedDisclosureDay(recentDay, { complete: false, stored: 3, waiting: 1 })
    for (const [at, run] of [
      ["09:00", { attachmentsStored: 1 }],
      ["12:00", { attachmentsStored: 2 }],
      ["23:45", { attachmentsStored: 0, outcome: "failed", error: "IDX" }],
    ] as const) {
      const started = new Date(`${recentDay}T${at}:00+07:00`)
      await seedDisclosureRun({
        ...COMPLETE,
        id: `cron-${started.toISOString().slice(0, 16).replace(":", "")}`,
        trigger: "cron",
        startedAt: started.toISOString(),
        finishedAt: new Date(started.getTime() + 60_000).toISOString(),
        ...run,
      })
    }
  })

  // Opens the page, with July 2023 open, once it hydrated.
  const openDays = async (page: Page) => {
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
      /1 day complete, 1 recent, 1 incomplete, \d+ not yet listed\./
    )
    await expect(
      card.getByRole("list", { name: "Legend" }).getByRole("listitem")
    ).toHaveText([
      "Complete",
      "Recent",
      "Incomplete",
      "Stuck",
      "Not yet listed",
    ])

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
    // Its cell is marked by its worst day, with its days complete.
    await expect(july).toContainText("1/29")
    await expect(july.locator("[data-state]")).toHaveAttribute(
      "data-state",
      "incomplete"
    )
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

  test("the arrow keys move between a year's months, and Enter and Space open and close one", async ({
    page,
  }) => {
    const card = await openDays(page)
    const july = card.getByRole("button", { name: /^July 2023:/ })
    const august = card.getByRole("button", { name: /^August 2023:/ })
    const opened = (name: string) =>
      card.getByRole("region", { name, exact: true })
    await july.focus()
    await page.keyboard.press("ArrowRight")
    await expect(august).toBeFocused()
    // Moving opens nothing.
    await expect(opened("July 2023")).toBeVisible()
    await page.keyboard.press("Enter")
    await expect(opened("August 2023")).toBeVisible()
    await expect(opened("July 2023")).toHaveCount(0)
    await expect(august).toBeFocused()
    await page.keyboard.press("Space")
    await expect(opened("August 2023")).toHaveCount(0)
    await page.keyboard.press("End")
    await expect(
      card.getByRole("button", { name: /^December 2023:/ })
    ).toBeFocused()
    await page.keyboard.press("Home")
    await expect(july).toBeFocused()
    // A year is one tab stop.
    await page.keyboard.press("Shift+Tab")
    await expect(
      card
        .getByRole("group", { name: "Months of 2024" })
        .getByRole("button")
        .and(page.locator(":focus"))
    ).toHaveCount(1)
  })

  test("an open month and day stay open through a resize", async ({ page }) => {
    const card = await openDays(page)
    const day = card.getByRole("button", { name: /^4 July 2023/ })
    await day.click()
    for (const width of [390, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 })
      await expect(day).toHaveAttribute("aria-pressed", "true")
      await expect(
        card.getByRole("region", { name: "4 July 2023", exact: true })
      ).toBeVisible()
      await expect(day).toBeFocused()
    }
  })

  const recentCard = (page: Page) =>
    page.getByRole("region", { name: "Last 7 days", exact: true })

  // The recent day's row, opened once the page hydrated.
  const openRecentDay = async (page: Page) => {
    await page.goto(DISCLOSURES)
    const rows = recentCard(page).getByRole("heading", { level: 3 })
    const row = rows.getByRole("button").nth(4)
    await expect(async () => {
      if ((await row.getAttribute("aria-expanded")) !== "true")
        await row.click()
      await expect(row).toHaveAttribute("aria-expanded", "true", {
        timeout: 500,
      })
    }).toPass()
    return row
  }

  test("each of the last 7 days shows its counts and runs, and opens to its detail", async ({
    page,
  }) => {
    const row = await openRecentDay(page)
    const card = recentCard(page)
    const rows = card.getByRole("heading", { level: 3 }).getByRole("button")
    await expect(rows).toHaveCount(7)
    await expect(rows.first()).toHaveAccessibleName(/^Today, /)
    const name = dayName(recentDay)
    await expect(row).toHaveAccessibleName(
      new RegExp(
        `, ${name}: Recent, 1 disclosure, 3 attachments stored, 1 waiting\\. ` +
          "3 runs stored 3 attachments, 1 failed$"
      )
    )
    // A bar each: 09:00, 12:00 and 23:45, the last one's run failed.
    const bars = row.locator("[data-slot-of-day]")
    await expect(bars).toHaveCount(3)
    for (const [index, slot] of ["36", "48", "95"].entries())
      await expect(bars.nth(index)).toHaveAttribute("data-slot-of-day", slot)
    await expect(bars.nth(2)).toHaveAttribute("data-outcome", "failed")
    const heights = await bars.evaluateAll((all) =>
      all.map((bar) => bar.getBoundingClientRect().height)
    )
    expect(heights[1]).toBeGreaterThanOrEqual(heights[0] ?? NaN)
    expect(Math.min(...heights)).toBeGreaterThan(0)
    await expect(card).toContainText(
      "This stage runs no schedule: a run starts only when an admin starts it."
    )

    // The same detail a day of the months opens.
    const detail = card.getByRole("region", { name, exact: true })
    await expect(detail.getByRole("heading", { name, level: 4 })).toBeVisible()
    await expect(stat(detail, "Attachments stored")).toHaveText("3")
    await expect(stat(detail, "Waiting")).toHaveText("1")

    // The months mark it recent too.
    const all = page.getByRole("region", { name: "All days", exact: true })
    await all
      .getByRole("button", { name: new RegExp(`^${monthName(recentDay)}:`) })
      .click()
    await expect(
      all.getByRole("button", {
        name: `${name}: Recent (1 attachment waits)`,
      })
    ).toBeVisible()

    // Enter closes it.
    await row.focus()
    await page.keyboard.press("Enter")
    await expect(row).toHaveAttribute("aria-expanded", "false")
    await expect(detail).toHaveCount(0)
  })

  for (const { width, height } of [
    { width: 1440, height: 900 },
    { width: 1024, height: 768 },
    { width: 390, height: 844 },
  ])
    test(`the last 7 days scroll nothing sideways at ${width}px, with targets of 24px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height })
      const row = await openRecentDay(page)
      const card = recentCard(page)
      await expect(
        card.getByRole("list", { name: "Waiting attachments" })
      ).toBeVisible()
      await expectNoSidewaysScroll(page, card)
      const boxes = await card
        .getByRole("button")
        .evaluateAll((all) =>
          all.map((each) => each.getBoundingClientRect().height)
        )
      expect(Math.min(...boxes)).toBeGreaterThanOrEqual(24)
      // The bars are wide enough to tell apart.
      const bar = await row.locator("[data-slot-of-day]").first().boundingBox()
      expect(bar?.width).toBeGreaterThanOrEqual(1)
    })

  test("the categories show each one's count, the Uncategorized share and Not categorized yet apart", async ({
    page,
  }) => {
    seedCategorizedDisclosures(wibDate(400), 3)
    await page.goto(DISCLOSURES)
    const card = page.getByRole("region", { name: "Categories", exact: true })
    await expect(card).toContainText(/\d+\.\d% uncategorized/)
    // Its count's item, not its parsing switch's.
    await expect(
      card.getByRole("listitem").filter({ hasText: /Ownership change\s*\d/ })
    ).toContainText(/Ownership change\s*[\d,]+\s*\d+\.\d%/)
    await expect(
      card.getByRole("listitem").filter({ hasText: "Uncategorized" })
    ).toContainText(/Uncategorized\s*[\d,]+\s*\d+\.\d%/)
    // Its count alone: a share is of the decided disclosures.
    await expect(
      card.getByRole("listitem").filter({ hasText: "Not categorized yet" })
    ).toHaveText(/^\s*Not categorized yet\s*[\d,]+\s*$/)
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
    { width: 1024, height: 768, perRow: 12 },
    { width: 390, height: 844, perRow: 4 },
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

      await expectNoSidewaysScroll(page, card)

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
      // Its name shows in the cell on a phone, else over the column.
      await expect(
        card.getByRole("button", { name: /^July 2023:/ }).getByText("Jul")
      ).toBeVisible({ visible: perRow === 4 })
    })
})

// These seed runs without changing the last run, which stays as the serial
// tests above left it: the file's tests run in order (see its top).
test.describe("an admin's disclosure run history", () => {
  test.use({ storageState: ADMIN.storageState })

  // Yesterday's runs, and one of 9 days ago, each known by its versions.
  const PROBLEM = 4321
  const BUDGET = 5432
  const STORED = 6543
  const OLDER = 7654

  test.beforeAll(async () => {
    // Noon WIB yesterday, so none of them leaves its day.
    const noon = Date.parse(`${wibDate(1)}T12:00:00+07:00`)
    const at = (minutes: number, run: Partial<SeededDisclosureRun>) =>
      runAgo(Date.now() - noon - minutes * 60_000, run)
    for (const run of [
      at(0, {
        outcome: "partial",
        versionsAdded: PROBLEM,
        attachmentsWaiting: 1,
        notStored: PARTIAL.notStored,
      }),
      at(15, {
        outcome: "partial",
        versionsAdded: BUDGET,
        attachmentsStored: 1000,
        attachmentsWaiting: 40,
      }),
      at(30, { versionsAdded: STORED, attachmentsStored: 9 }),
      at(45, { versionsAdded: 0, attachmentsStored: 0 }),
      // A run that never recorded how it ended.
      at(60, {
        outcome: "running",
        finishedAt: null,
        versionsAdded: 0,
        attachmentsStored: 0,
      }),
      at(-8 * 24 * 60, { versionsAdded: OLDER }),
    ])
      await seedDisclosureRun(run)
    // The card shows only with one.
    seedUnavailableAttachment(
      "20261101090000-E2E/UNAVAILABLE",
      "/StaticData/e2e/gone.pdf",
      "2026-11-10T03:00:00.000Z"
    )
  })

  const runLog = (page: Page) =>
    page.getByRole("region", { name: "Run log", exact: true })

  const rowOf = (log: Locator, versions: number) =>
    log
      .getByRole("listitem")
      .filter({ hasText: `${versions.toLocaleString("en-US")} versions` })

  // Yesterday's day in the log, opened once the page hydrated.
  const openYesterday = async (page: Page) => {
    await page.goto(DISCLOSURES)
    const log = runLog(page)
    const day = log.getByRole("button", {
      name: new RegExp(
        `^${new Date(wibDate(1)).toLocaleDateString("en-US", {
          weekday: "short",
          month: "short",
          day: "numeric",
          timeZone: "UTC",
        })}: \\d+ runs`
      ),
    })
    // Closed, it shows its problems alone.
    await expect(day).toHaveAttribute("aria-expanded", "false")
    await expect(rowOf(log, PROBLEM)).toHaveText(
      /12:00 Partial 4,321 versions, 612 attachments, 1 not stored/
    )
    await expect(
      log
        .getByRole("listitem")
        .filter({ hasText: "13:00 Failed Ended without recording its result" })
    ).toHaveCount(1)
    await expect(rowOf(log, BUDGET)).toHaveCount(0)
    await expect(rowOf(log, STORED)).toHaveCount(0)
    await expect(async () => {
      if ((await day.getAttribute("aria-expanded")) !== "true")
        await day.click()
      await expect(rowOf(log, STORED)).toBeVisible({ timeout: 500 })
    }).toPass()
    return { log, day }
  }

  test("the run log groups the last 7 days' runs, folds the quiet ones and filters", async ({
    page,
  }) => {
    const { log, day } = await openYesterday(page)
    await expect(rowOf(log, STORED)).toHaveText(
      /12:30 Complete 6,543 versions, 9 attachments/
    )
    await expect(rowOf(log, BUDGET)).toHaveText(
      /12:15 Partial, budget spent 5,432 versions, 1,000 attachments/
    )
    const quiet = log.getByRole("listitem").filter({ hasText: "Nothing new" })
    await expect(quiet).toHaveCount(0)
    const fold = log.getByRole("button", {
      name: /more, nothing new on \w{3}, /,
    })
    await fold.focus()
    await page.keyboard.press("Enter")
    await expect(quiet.first()).toBeVisible()
    await expect(fold).toBeFocused()
    await day.focus()
    await page.keyboard.press("Enter")
    await expect(rowOf(log, STORED)).toHaveCount(0)
    await expect(rowOf(log, PROBLEM)).toBeVisible()

    await log.getByRole("button", { name: "Not complete" }).click()
    await expect(rowOf(log, PROBLEM)).toBeVisible()
    await expect(rowOf(log, BUDGET)).toHaveCount(0)
    await expect(day).toHaveCount(0)
    await expect(rowOf(log, OLDER)).toHaveCount(0)

    // The filter is in the URL, so a reload and Show 30 days keep it.
    await expect(page).toHaveURL(`${DISCLOSURES}?runs=not-complete`)
    await page.reload()
    const filter = log.getByRole("button", { name: "Not complete" })
    await expect(filter).toHaveAttribute("aria-pressed", "true")
    await expect(rowOf(log, PROBLEM)).toBeVisible()
    await expect(rowOf(log, BUDGET)).toHaveCount(0)
    // Until the page hydrates a press does nothing.
    await expect(async () => {
      await log.getByRole("button", { name: "Show 30 days" }).click()
      await expect(log.getByRole("status")).toHaveText("The past 30 days.", {
        timeout: 500,
      })
    }).toPass()
    await expect(filter).toHaveAttribute("aria-pressed", "true")
    await expect(page).toHaveURL(`${DISCLOSURES}?runs=not-complete`)
  })

  test("Show 30 days reads the older runs, and again after a failure", async ({
    page,
  }) => {
    const { log } = await openYesterday(page)
    let fail = true
    await page.route("**/_serverFn/**", (route) =>
      fail ? route.abort() : route.continue()
    )
    await log.getByRole("button", { name: "Show 30 days" }).click()
    await expect(log.getByRole("alert")).toHaveText(
      "Couldn't read the older runs."
    )
    fail = false
    await log.getByRole("button", { name: "Read again" }).click()
    await expect(log.getByRole("status")).toHaveText("The past 30 days.")
    await expect(log.getByRole("alert")).toHaveCount(0)
    const older = log.getByRole("heading", { level: 3 }).filter({
      hasText: `${OLDER.toLocaleString("en-US")} versions`,
    })
    await older.getByRole("button").click()
    await expect(rowOf(log.getByRole("list"), OLDER)).toBeVisible()
    await log.getByRole("button", { name: "Show 7 days" }).click()
    await expect(older).toHaveCount(0)
  })

  test("a partial run that is no longer the last opens to its full record", async ({
    page,
  }) => {
    const { log } = await openYesterday(page)
    const row = rowOf(log, PROBLEM).getByRole("button").first()
    await expect(row).toHaveAttribute("aria-expanded", "false")
    await page.route("**/_serverFn/**", (route) => route.abort())
    await row.focus()
    await page.keyboard.press("Enter")
    await expect(row).toHaveAttribute("aria-expanded", "true")
    await expect(row).toBeFocused()
    const detail = log.getByRole("region", {
      name: /^Disclosure run admin-\d+ detail$/,
    })
    await expect(detail.getByRole("alert")).toHaveText("Couldn't load the run.")
    await page.unroute("**/_serverFn/**")
    // It may have tried again by itself.
    await expect(async () => {
      const again = detail.getByRole("button", { name: "Try again" })
      if (await again.isVisible()) await again.click({ timeout: 500 })
      await expect(detail.getByRole("alert")).toHaveCount(0, { timeout: 500 })
    }).toPass()
    await expect(detail).toContainText("An admin")
    await expect(detail).toContainText(/Fields filled\s*250/)
    await expect(detail).toContainText(/Versions added\s*4,321/)
    await expect(detail).toContainText(/Attachments stored\s*612/)
    await expect(detail).toContainText(/Attachments waiting\s*1/)
    await expect(detail).toContainText(/Backfill days\s*None/)
    await expect(
      detail.getByRole("list", { name: "Not stored" })
    ).toContainText("b3.pdf (20261126090000-B/3): IDX answered 503")

    // Open over the filter, and on a phone.
    const notComplete = log.getByRole("button", { name: "Not complete" })
    await notComplete.click()
    await expect(notComplete).toHaveAttribute("aria-pressed", "true")
    await expect(detail).toBeVisible()
    await page.setViewportSize({ width: 390, height: 844 })
    await expectNoSidewaysScroll(page, log)
    await row.press("Space")
    await expect(row).toHaveAttribute("aria-expanded", "false")
    await expect(detail).toHaveCount(0)
  })

  for (const { width, height } of [
    { width: 1440, height: 900 },
    { width: 1024, height: 768 },
    { width: 390, height: 844 },
  ])
    test(`the run log scrolls nothing sideways at ${width}px, with targets of 24px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height })
      const { log } = await openYesterday(page)
      await log.getByRole("button", { name: "Show 30 days" }).click()
      await expect(log.getByRole("status")).toHaveText("The past 30 days.")
      await expectNoSidewaysScroll(page, log)
      const boxes = await log
        .getByRole("button")
        .evaluateAll((all) =>
          all.map((each) => each.getBoundingClientRect().toJSON() as DOMRect)
        )
      for (const box of boxes) {
        expect(box.width).toBeGreaterThanOrEqual(24)
        expect(box.height).toBeGreaterThanOrEqual(24)
      }
      // Its place in the one column.
      const regions = await page
        .getByRole("region", {
          name: /^(All days|Run log|Unavailable attachments)/,
        })
        .evaluateAll((all) =>
          all.map((each) => each.querySelector("h2")?.textContent)
        )
      expect(regions.map((title) => title?.replace(/\s*\d+$/, ""))).toEqual([
        "All days",
        "Run log",
        "Unavailable attachments",
      ])
    })

  test("lists the attachments no run could download for 7 days", async ({
    page,
  }) => {
    await page.goto(DISCLOSURES)

    const card = unavailableList(page)
    const row = unavailableRow(page, "/StaticData/e2e/gone.pdf")
    await expect(row).toBeHidden()
    await openUnavailable(page)
    await expect(row).toContainText("20261101090000-E2E/UNAVAILABLE")
    await expect(row).toContainText("IDX answered 503")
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

  test("a 5120px window has three columns, and what opens in one moves no other", async ({
    page,
  }) => {
    // An item of Needs attention, over the columns.
    seedUnavailableAttachment(
      "20261125090000-E2E/COLUMNS",
      "/StaticData/e2e/columns.pdf",
      new Date(Date.now() - DAY).toISOString()
    )
    await page.setViewportSize({ width: 5120, height: 1440 })
    const { log } = await openYesterday(page)
    const region = (name: string) =>
      page.getByRole("region", { name, exact: true })
    const backfill = region("Backfill")
    const recent = region("Last 7 days")
    const categories = region("Categories")
    const jobs = region("Other jobs")
    const reports = region("Register reports by month")
    const months = region("All days")
    const unavailable = unavailableList(page)
    const main = page.getByRole("main")

    // On the page, however far it is scrolled.
    const place = (card: Locator) =>
      card.evaluate((element) => {
        const { x, y, width, height } = element.getBoundingClientRect()
        return { x, y: y + window.scrollY, width, height }
      })

    // Equal, side by side, under the status and Needs attention.
    const [first, second, third] = [
      await place(recent),
      await place(months),
      await place(log),
    ]
    expect(second.x).toBeGreaterThan(first.x + first.width)
    expect(third.x).toBeGreaterThan(second.x + second.width)
    expect(first.width).toBeGreaterThan(1500)
    expect(second.width).toBeCloseTo(first.width, 0)
    expect(third.width).toBeCloseTo(first.width, 0)
    const top = await place(backfill)
    expect(second.y).toBe(top.y)
    expect(third.y).toBe(top.y)
    const alerts = await place(attention(page))
    for (const over of [alerts, await place(header(page))]) {
      expect(over.x).toBe(first.x)
      expect(over.width).toBeCloseTo(third.x + third.width - first.x, 0)
      expect(over.y + over.height).toBeLessThan(top.y)
    }
    // The first column: Backfill, Last 7 days, Unavailable attachments, with
    // no gap for a column that is taller.
    expect(top.x).toBe(first.x)
    expect(first.y).toBeCloseTo(top.y + top.height + 24, 0)
    const foot = await place(unavailable)
    expect(foot.x).toBe(first.x)
    expect(foot.width).toBeCloseTo(first.width, 0)
    expect(foot.y).toBeCloseTo(first.y + first.height + 24, 0)
    await expectNoSidewaysScroll(page, main)

    // What opens in one column leaves the others where they were.
    const cards = { backfill, recent, months, log, unavailable }
    const others = async (...open: Array<keyof typeof cards>) => {
      const places: Array<unknown> = []
      for (const [name, card] of Object.entries(cards))
        if (!open.includes(name as keyof typeof cards))
          places.push({ name, ...(await place(card)) })
      return places
    }

    let before = await others("months")
    await months.getByRole("button", { name: /^July 2023:/ }).click()
    await months.getByRole("button", { name: /^4 July 2023/ }).click()
    const day = months.getByRole("region", { name: "4 July 2023", exact: true })
    await expect(stat(day, "Disclosures")).toBeVisible()
    expect((await place(months)).height).toBeGreaterThan(second.height)
    expect(await others("months")).toEqual(before)
    await expectNoSidewaysScroll(page, main)

    before = await others("log")
    const runs = log.getByRole("region", { name: /^Disclosure run .* detail$/ })
    for (const versions of [PROBLEM, BUDGET, STORED]) {
      await rowOf(log, versions).getByRole("button").click()
      await expect(
        runs.filter({
          hasText: new RegExp(
            `Versions added\\s*${versions.toLocaleString("en-US")}`
          ),
        })
      ).toBeVisible()
    }
    await log.getByRole("button", { name: "Show 30 days" }).click()
    await expect(log.getByRole("status")).toHaveText("The past 30 days.")
    // Far past the first column's foot.
    expect((await place(log)).height).toBeGreaterThan(
      foot.y + foot.height - top.y + 300
    )
    expect(await others("log")).toEqual(before)
    await expectNoSidewaysScroll(page, main)

    // Last 7 days moves Unavailable attachments, in its own column.
    before = await others("recent", "unavailable")
    const row = recent
      .getByRole("heading", { level: 3 })
      .getByRole("button")
      .nth(4)
    await row.click()
    await expect(row).toHaveAttribute("aria-expanded", "true")
    await openUnavailable(page)
    await expect(unavailableRow(page, "/StaticData/e2e/gone.pdf")).toBeVisible()
    expect((await place(unavailable)).y).toBeGreaterThan(foot.y)
    expect(await others("recent", "unavailable")).toEqual(before)
    await expectNoSidewaysScroll(page, main)

    // The tab order is the one column's: the log, then Unavailable.
    await months.getByRole("button").last().focus()
    await page.keyboard.press("Tab")
    await expect(
      log.getByRole("button").and(page.locator(":focus"))
    ).toHaveCount(1)
    await log.getByRole("button").last().focus()
    await page.keyboard.press("Tab")
    await expect(
      unavailable.getByRole("button").and(page.locator(":focus"))
    ).toHaveCount(1)

    // The columns start at 282rem of the page's own width, in a window of
    // 4804px with the sidebar's 244px and the page's padding. Below, one
    // column, with what was open.
    await page.setViewportSize({ width: 4804, height: 1440 })
    expect((await place(log)).x).toBeGreaterThan((await place(months)).x)
    await expectNoSidewaysScroll(page, main)
    for (const width of [4803, 3840, 2560, 1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 1440 })
      const places = []
      for (const card of [
        backfill,
        recent,
        months,
        log,
        unavailable,
        categories,
        jobs,
        reports,
      ])
        places.push(await place(card))
      const [one] = places
      for (const [index, each] of places.entries()) {
        expect(each.x).toBe(one?.x)
        expect(each.width).toBe(one?.width)
        const over = places[index - 1]
        if (over !== undefined)
          expect(each.y).toBeCloseTo(over.y + over.height + 24, 0)
      }
      await expect(day).toBeVisible()
      await expect(runs).toHaveCount(3)
      await expectNoSidewaysScroll(page, main)
    }
  })
})

const REPORTS_PARTIAL = {
  id: "cron-2026-11-13",
  trigger: "cron",
  startedAt: "2026-11-13T14:00:00.000Z",
  finishedAt: "2026-11-13T14:06:30.000Z",
  outcome: "partial",
  reportsParsed: 940,
  reportsPassedOver: 3,
  reportsFailed: 2,
  failures: [
    {
      disclosure: "20261110101500-E009/BTEL",
      stockCode: "BTEL",
      message: "The register report has no ultimate-beneficial-owner table",
    },
    {
      disclosure: "20261110101600-E009/TYRE",
      stockCode: "TYRE",
      message: "The register report has no ultimate-beneficial-owner table",
    },
  ],
  more: false,
  error: null,
} as const

const registerReports = (page: Page) =>
  page.getByRole("rowgroup", { name: "Register reports", exact: true })

// Last, since each test makes its own run the Test stage's one last
// register-report parse run, which the status is of too.
test.describe.serial("an admin's register reports", () => {
  test.use({ storageState: ADMIN.storageState })

  test("a partial run shows its counts and each failure's stock and reason", async ({
    page,
  }) => {
    seedRunRow("disclosure", "parse-register-report", REPORTS_PARTIAL, {
      latest: true,
    })
    await page.goto(DISCLOSURES)
    const row = registerReports(page)
    await expect(row).toContainText("Partial")
    await expect(row).toContainText("Nov 13, 21:00 WIB")
    await expect(row).toContainText("940 parsed, 2 failed, 3 passed over")
    await expect(row.getByRole("button", { name: "Parse now" })).toBeEnabled()
    const item = problem(page, "2 register reports could not be parsed")
    await expect(
      item.getByRole("list", { name: "Register reports not parsed" })
    ).toHaveText(
      "The register report has no ultimate-beneficial-owner table: BTEL, TYRE"
    )
    await expect(item.getByRole("button", { name: "Parse now" })).toBeEnabled()
    await expect(header(page)).toContainText(
      "2 register reports could not be parsed"
    )
  })

  test("a run opens in the run log to its whole record", async ({ page }) => {
    const started = Math.floor(Date.now() / 1000) * 1000 - 2 * DAY
    const run = {
      ...REPORTS_PARTIAL,
      id: `admin-${started}`,
      trigger: "admin",
      startedAt: new Date(started).toISOString(),
      finishedAt: new Date(started + 390_000).toISOString(),
    } as const
    seedRunRow("disclosure", "parse-register-report", run, { latest: false })
    await page.goto(DISCLOSURES)
    const log = page.getByRole("region", { name: "Run log", exact: true })
    // A closed day still shows it.
    const logged = log
      .getByRole("button")
      .filter({ has: page.locator(`time[datetime="${run.startedAt}"]`) })
    await expect(logged).toContainText(
      /Partial\s*Register-report parse run: 940 register reports parsed, 2 register reports not parsed/
    )
    await expect(logged).toBeEnabled()
    await logged.press("Enter")
    const detail = log.getByRole("region", {
      name: `Register-report parse run ${run.id} detail`,
    })
    await expect(detail).toContainText(/Took\s*6 min 30 s/)
    await expect(detail).toContainText(/Passed over\s*3/)
    await expect(
      detail.getByRole("list", { name: "Register reports not parsed" })
    ).toHaveText(
      "The register report has no ultimate-beneficial-owner table: BTEL, TYRE"
    )
  })

  test("the coverage names a month's companies once it is opened", async ({
    page,
  }) => {
    seedRegisterReportReads([
      { stock: "AADI", period: "2026-05", failure: null },
      { stock: "BISI", period: "2026-05", failure: null },
      { stock: "BTEL", period: "2026-05", failure: "The PDF has no table" },
    ])
    await page.goto(DISCLOSURES)
    const card = page.getByRole("region", {
      name: "Register reports by month",
    })
    // The stocks spec replaces the classification months beside this one, so
    // which are missing is the unit tests'
    // (apps/dashboard/tests/server/admin/register-reports.test.ts).
    const may = card.getByText(/^May 2026/)
    const parsed = card.getByRole("region", { name: "Parsed (2)" })
    await expect(parsed).toBeHidden()
    await may.click()
    await expect(parsed).toContainText("AADI, BISI")
    await expect(
      card.getByRole("region", { name: "Failed (1)" })
    ).toContainText("The PDF has no table: BTEL")
    await may.click()
    await expect(parsed).toBeHidden()
  })

  test("Parse now starts a run over the archive", async ({ page }) => {
    await page.goto(DISCLOSURES)
    const row = registerReports(page)
    await row.getByRole("button", { name: "Parse now" }).click()
    await expect(row).toContainText(/Started admin-\d+\./)
    // The run ends on its own, and the page follows it there. The archive may
    // hold reports it can't parse, so it ends either way.
    await expect(row).toContainText(/Complete|Partial/, { timeout: 25_000 })
    await expect(row.getByRole("button", { name: "Parse now" })).toBeEnabled()
  })

  test("Parse now is disabled while the latest run is running", async ({
    page,
  }) => {
    // Its record says running and the Test stage holds no Workflow instance
    // for it, so it is in progress only while its start is within
    // START_WINDOW_MS (run-view.ts): it starts as it is seeded.
    const started = Date.now()
    const running = {
      ...REPORTS_PARTIAL,
      id: `admin-${started}`,
      trigger: "admin",
      startedAt: new Date(started).toISOString(),
      finishedAt: null,
      outcome: "running",
      failures: [],
    } as const
    seedRunRow("disclosure", "parse-register-report", running, { latest: true })
    await page.goto(DISCLOSURES)
    const row = registerReports(page)
    await expect(row).toContainText("Running")
    await expect(row).toContainText("A run is in progress")
    await expect(row.getByRole("button", { name: "Parse now" })).toBeDisabled()
  })

  test("parsing register reports turned off disables Parse now, and on again enables it", async ({
    page,
  }) => {
    seedCategorizedDisclosures(wibDate(400), 3)
    // Past the running run the test before seeded.
    const started = Date.now() - DAY
    const finished = {
      ...REPORTS_PARTIAL,
      id: `admin-${started}`,
      trigger: "admin",
      startedAt: new Date(started).toISOString(),
      finishedAt: new Date(started + 60_000).toISOString(),
    } as const
    seedRunRow("disclosure", "parse-register-report", finished, {
      latest: true,
    })
    await page.goto(DISCLOSURES)
    const parsing = page
      .getByRole("region", { name: "Categories", exact: true })
      .getByRole("region", { name: "Parsing", exact: true })
    const toggle = parsing.getByRole("switch", { name: "Register report" })
    const row = registerReports(page)
    const parseNow = row.getByRole("button", { name: "Parse now" })
    const failures = problem(page, "2 register reports could not be parsed")
    await expect(toggle).toBeChecked()
    await expect(failures).toBeVisible()

    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await expect(parsing).toContainText("Parsing off.")
    await expect(parseNow).toBeDisabled()
    await expect(row).toContainText("Parsing register reports is off.")
    // No run is due, and none may start.
    await expect(failures).toBeHidden()
    await page.reload()
    await expect(toggle).not.toBeChecked()

    await toggle.click()
    await expect(toggle).toBeChecked()
    await expect(parseNow).toBeEnabled()
    await expect(row).not.toContainText("Parsing register reports is off.")
    await expect(failures).toBeVisible()
  })
})

const ownershipChanges = (page: Page) =>
  page.getByRole("rowgroup", { name: "Ownership changes", exact: true })

// Serial, since the second turns the category's parsing on and off again.
test.describe.serial("an admin's ownership changes", () => {
  test.use({ storageState: ADMIN.storageState })

  test("the coverage counts the reads and names those to look at", async ({
    page,
  }) => {
    seedOwnershipChangeReads([
      { stock: "JSMR", addsUp: true, failure: null },
      { stock: "BJTM", addsUp: false, failure: null },
      {
        stock: "TRIS",
        addsUp: true,
        failure: "No figures found in its files",
      },
    ])
    await page.goto(DISCLOSURES)
    const card = page.getByRole("region", {
      name: "Ownership changes",
      exact: true,
    })
    // How many wait is the disclosure index's, which other specs reseed.
    await expect(card).toContainText(/2\s*parsed/)
    await expect(card).toContainText(/1\s*not adding up/)
    await expect(card).toContainText(/1\s*failed/)
    await expect(
      card.getByRole("region", { name: "Not adding up (1)" })
    ).toContainText("BJTM")
    await expect(
      card.getByRole("region", { name: "Failed (1)" })
    ).toContainText("TRIS: No figures found in its files")
  })

  test("a run shows its Workers AI spend, the day's against the cap, and those over it", async ({
    page,
  }) => {
    const started = Math.floor(Date.now() / 1000) * 1000 - DAY
    const run = {
      id: `admin-${started}`,
      trigger: "admin",
      startedAt: new Date(started).toISOString(),
      finishedAt: new Date(started + 600_000).toISOString(),
      outcome: "partial",
      changesParsed: 398,
      changesNotAddingUp: 0,
      changesFailed: 0,
      changesWaiting: 0,
      changesRefused: 0,
      changesOverCap: 2,
      refusalError: null,
      failures: [],
      costTicks: 1_110_000_000,
      more: false,
      error: null,
    } as const
    seedRunRow("disclosure", "parse-ownership-change", run, { latest: true })
    replaceWorkersAiSpend(1_150_000_000)
    await page.goto(DISCLOSURES)
    const row = ownershipChanges(page)
    await expect(row).toContainText(
      "at most 10,000 neurons ($0.1100) of Workers AI a day"
    )
    await expect(row).toContainText(
      "Workers AI cost $0.1110 this run, and $0.1150 today."
    )
    await expect(row).toContainText(
      "2 ownership changes wait for tomorrow: Workers AI spend reached the daily cap."
    )
    const log = page.getByRole("region", { name: "Run log", exact: true })
    const logged = log
      .getByRole("button")
      .filter({ has: page.locator(`time[datetime="${run.startedAt}"]`) })
    await expect(logged).toContainText(
      "2 ownership changes left for tomorrow at the Workers AI cap"
    )
    // It opens once the page hydrates.
    await expect(logged).toBeEnabled()
    await logged.press("Enter")
    const detail = log.getByRole("region", {
      name: `Ownership-change parse run ${run.id} detail`,
    })
    await expect(detail).toContainText(/Workers AI spent\s*\$0\.1110/)
    await expect(detail).toContainText(
      /Over the cap\s*2 ownership changes wait for tomorrow/
    )
  })

  test("parsing ownership changes starts off, and on enables Parse now", async ({
    page,
  }) => {
    await page.goto(DISCLOSURES)
    const toggle = page
      .getByRole("region", { name: "Categories", exact: true })
      .getByRole("region", { name: "Parsing", exact: true })
      .getByRole("switch", { name: "Ownership change" })
    const row = ownershipChanges(page)
    const parseNow = row.getByRole("button", { name: "Parse now" })
    await expect(toggle).not.toBeChecked()
    await expect(parseNow).toBeDisabled()
    await expect(row).toContainText("Parsing ownership changes is off.")

    await toggle.click()
    await expect(toggle).toBeChecked()
    await expect(parseNow).toBeEnabled()
    await expect(row).not.toContainText("Parsing ownership changes is off.")

    // Off again, as every other spec expects it.
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await expect(parseNow).toBeDisabled()
  })
})

// An attachment migration run that moved its budget's worth and left more.
const MIGRATION_PARTIAL = {
  id: "admin-1795100000000",
  trigger: "admin",
  startedAt: "2026-11-13T03:00:00.000Z",
  finishedAt: "2026-11-13T09:00:00.000Z",
  outcome: "partial",
  attachmentsMoved: 99_999,
  attachmentsFailed: 1,
  failures: [
    {
      disclosure: "20261110101500-E009/BTEL",
      path: "/StaticData/gone.pdf",
      message: "The bucket has no object at its key",
    },
  ],
  more: true,
  error: null,
} as const

const migrations = (page: Page) =>
  page.getByRole("rowgroup", { name: "Attachment migration", exact: true })

// Each test makes its own run the Test stage's last attachment migration run.
test.describe.serial("an admin's attachment migration", () => {
  test.use({ storageState: ADMIN.storageState })

  test("a run shows its counts, and opens in the run log to its whole record", async ({
    page,
  }) => {
    const started = Math.floor(Date.now() / 1000) * 1000 - 2 * DAY
    const run = {
      ...MIGRATION_PARTIAL,
      id: `admin-${started}`,
      startedAt: new Date(started).toISOString(),
      finishedAt: new Date(started + 390_000).toISOString(),
    } as const
    seedRunRow("disclosure", "migrate-attachments", run, { latest: true })
    await page.goto(DISCLOSURES)
    const row = migrations(page)
    await expect(row).toContainText("Partial")
    await expect(row).toContainText("99,999 moved, 1 failed")
    await expect(row).toContainText("More attachments wait for the next run")
    await expect(row.getByRole("button", { name: "Migrate now" })).toBeEnabled()
    const log = page.getByRole("region", { name: "Run log", exact: true })
    // A closed day still shows it: one attachment wasn't moved.
    const logged = log
      .getByRole("button")
      .filter({ has: page.locator(`time[datetime="${run.startedAt}"]`) })
    await expect(logged).toContainText(
      /Partial\s*Attachment migration run: 99,999 attachments moved, 1 attachment not moved/
    )
    await logged.press("Enter")
    const detail = log.getByRole("region", {
      name: `Attachment migration run ${run.id} detail`,
    })
    await expect(detail).toContainText(/Attachments moved\s*99,999/)
    await expect(detail).toContainText(
      "/StaticData/gone.pdf (20261110101500-E009/BTEL): The bucket has no object at its key"
    )
  })

  test("Migrate now starts a run over the archive", async ({ page }) => {
    await page.goto(DISCLOSURES)
    const row = migrations(page)
    await row.getByRole("button", { name: "Migrate now" }).click()
    await expect(row).toContainText(/Started admin-\d+\./)
    // The run ends on its own, and the page follows it there.
    await expect(row).toContainText(/Complete|Partial/, { timeout: 25_000 })
    await expect(row.getByRole("button", { name: "Migrate now" })).toBeEnabled()
  })
})

// The Disclosure list, in this file since its disclosures count in the
// archive's status, which the tests above read. Each test seeds disclosures
// of its own stock codes and days, long before any other test's.
test.describe("the Disclosure list", () => {
  test.use({ storageState: ADMIN.storageState })

  const LIST = `${DISCLOSURES}/list`

  const opener = (page: Page) =>
    page.getByRole("button", { name: /^Attachments of / })

  // The keys of a day, newest last: `count` disclosures a second apart.
  const keysOf = (day: string, tag: string, count: number) =>
    Array.from(
      { length: count },
      (_, n) =>
        `${day.replaceAll("-", "")}09${String(Math.floor(n / 60)).padStart(2, "0")}${String(n % 60).padStart(2, "0")}-E2E/${tag}/${n}`
    )

  test("each Categories count opens the list of its category", async ({
    page,
  }) => {
    seedListedDisclosures([
      {
        key: keysOf("2024-01-08", "LA", 1)[0] ?? "",
        stockCode: "E2LA",
        title: "Laporan Hasil Public Expose",
        category: "public-expose",
      },
    ])
    await page.goto(DISCLOSURES)
    await page
      .getByRole("region", { name: "Categories", exact: true })
      .getByRole("link", { name: /Public expose disclosures$/ })
      .click()
    await expect(page).toHaveURL(
      /\/admin\/disclosures\/list\?category=public-expose$/
    )
    await expect(page).toHaveTitle("Disclosure list · KUMORA Terminal")
    await expect(page.getByRole("navigation", { name: "Pages" })).toContainText(
      /[\d,]+ disclosures?/
    )
    await expect(
      page.getByRole("combobox", { name: "Category" })
    ).toContainText("Public expose")
  })

  test("filters by stock code, category and day, kept in the URL", async ({
    page,
  }) => {
    const [first = "", second = "", third = ""] = [
      ...keysOf("2024-02-05", "LB", 1),
      ...keysOf("2024-02-06", "LB", 1),
      ...keysOf("2024-02-07", "LB", 1),
    ]
    seedListedDisclosures([
      {
        key: first,
        stockCode: "E2LB",
        title: "Public expose 1",
        category: "public-expose",
      },
      {
        key: second,
        stockCode: "E2LB",
        title: "Laporan bulanan",
        category: "periodic-report",
      },
      {
        key: third,
        stockCode: "E2LB",
        title: "Public expose 2",
        category: "public-expose",
      },
    ])
    await page.goto(LIST)
    const stock = page.getByRole("textbox", { name: "Stock code" })
    // Typed before the page hydrates, a code is lost: typed until it holds.
    await expect(async () => {
      await stock.fill("e2lb")
      await stock.press("Enter")
      await expect(page).toHaveURL(/stockCode=E2LB/, { timeout: 1000 })
    }).toPass()
    await expect(opener(page)).toHaveCount(3)

    await page.getByRole("combobox", { name: "Category" }).click()
    await page
      .getByRole("option", { name: "Public expose", exact: true })
      .click()
    await expect(page).toHaveURL(/category=public-expose/)
    await expect(opener(page)).toHaveCount(2)

    await page.getByLabel("From").fill("2024-02-06")
    await expect(page).toHaveURL(/from=2024-02-06/)
    await expect(opener(page)).toHaveCount(1)
    await expect(
      page.getByRole("table", { name: "Disclosures" })
    ).toContainText("Public expose 2")

    await page.reload()
    await expect(opener(page)).toHaveCount(1)
    await expect(page.getByLabel("From")).toHaveValue("2024-02-06")
  })

  test("searches titles by any part of a word, 3 characters or more", async ({
    page,
  }) => {
    const [owned = "", other = "", shouted = ""] = keysOf("2024-02-26", "LT", 3)
    seedListedDisclosures([
      {
        key: owned,
        stockCode: "E2LT",
        title: "Laporan Kepemilikan Saham E2LT",
        category: "public-expose",
      },
      {
        key: other,
        stockCode: "E2LT",
        title: "Penyampaian Bukti Iklan E2LT",
        category: "company-info-and-press",
      },
      {
        key: shouted,
        stockCode: "E2LT",
        title: "PERUBAHAN KEPEMILIKAN E2LT",
        category: "public-expose",
      },
    ])
    await page.goto(LIST)
    const stock = page.getByRole("textbox", { name: "Stock code" })
    // Typed before the page hydrates, a code is lost: typed until it holds.
    await expect(async () => {
      await stock.fill("E2LT")
      await stock.press("Enter")
      await expect(page).toHaveURL(/stockCode=E2LT/, { timeout: 1000 })
    }).toPass()
    await expect(opener(page)).toHaveCount(3)

    const title = page.getByRole("textbox", { name: "Title" })
    await title.fill("pemilik")
    await title.press("Enter")
    await expect(page).toHaveURL(/title=pemilik/)
    await expect(page).toHaveURL(/stockCode=E2LT/)
    await expect(opener(page)).toHaveCount(2)
    const table = page.getByRole("table", { name: "Disclosures" })
    await expect(table).toContainText("Laporan Kepemilikan Saham E2LT")
    await expect(table).toContainText("PERUBAHAN KEPEMILIKAN E2LT")

    await title.fill("ik")
    await title.press("Enter")
    await expect(title).toHaveAccessibleDescription("Type 3 characters or more")
    await expect(page).toHaveURL(/title=pemilik/)

    await title.fill("")
    await title.press("Enter")
    await expect(page).not.toHaveURL(/title=/)
    await expect(opener(page)).toHaveCount(3)
  })

  test("pages Older and Newer, 50 a page", async ({ page }) => {
    seedListedDisclosures(
      keysOf("2024-02-12", "LC", 53).map((key) => ({
        key,
        stockCode: "E2LC",
        title: `Disclosure ${key}`,
        category: "company-info-and-press",
      }))
    )
    await page.goto(`${LIST}?stockCode=E2LC`)
    const pages = page.getByRole("navigation", { name: "Pages" })
    await expect(opener(page)).toHaveCount(50)
    await expect(pages.getByRole("link", { name: "Newer" })).toHaveCount(0)

    await pages.getByRole("link", { name: "Older" }).click()
    await expect(page).toHaveURL(/older=/)
    await expect(opener(page)).toHaveCount(3)
    await expect(pages.getByRole("link", { name: "Older" })).toHaveCount(0)

    await pages.getByRole("link", { name: "Newer" }).click()
    await expect(page).toHaveURL(/newer=/)
    await expect(opener(page)).toHaveCount(50)
    await expect(pages.getByRole("link", { name: "Newer" })).toHaveCount(0)
  })

  test("a revised row shows its current files, and opens to each earlier revision's", async ({
    page,
  }) => {
    const [revised = ""] = keysOf("2024-02-21", "LR", 1)
    seedListedDisclosures([
      {
        key: revised,
        stockCode: "E2LR",
        title: "Pengumuman Bursa (A)",
        category: "exchange-notice",
        attachments: [
          { path: "/StaticData/e2e/LR/peng_r.pdf", main: true, stored: true },
          { path: "/StaticData/e2e/LR/lamp_r.pdf", main: false },
        ],
        revisions: [
          {
            title: "Pengumuman Bursa",
            attachments: [
              { path: "/StaticData/e2e/LR/peng.pdf", main: true, stored: true },
            ],
          },
        ],
      },
    ])
    await page.goto(`${LIST}?stockCode=E2LR`)
    const table = page.getByRole("table", { name: "Disclosures" })
    await expect(table).toContainText("Pengumuman Bursa (A)")
    await expect(table).toContainText("revised")
    // Its main attachment is the current revision's, beside one more.
    await expect(table).toContainText(
      /peng_r\.pdf on IDX \(opens in a new tab\)\+1 more/
    )

    const toggle = page.getByRole("button", {
      name: `Attachments of ${revised}`,
    })
    // A click before the page hydrates opens nothing: clicked until it opens.
    await expect(async () => {
      if ((await toggle.getAttribute("aria-expanded")) !== "true")
        await toggle.click()
      await expect(toggle).toHaveAttribute("aria-expanded", "true", {
        timeout: 1000,
      })
    }).toPass()
    const current = page.getByRole("list", {
      name: `Attachments of ${revised}`,
      exact: true,
    })
    await expect(current.getByRole("listitem")).toHaveCount(2)
    await expect(
      current.getByRole("listitem").filter({ hasText: "lamp_r.pdf" })
    ).toContainText("Waiting")
    const earlier = page.getByRole("region", { name: "Earlier revisions" })
    await expect(earlier).toContainText(
      "Revision 1 (Indonesian): Pengumuman Bursa"
    )
    const first = earlier.getByRole("list", {
      name: `Revision 1 (Indonesian) attachments of ${revised}`,
    })
    await expect(first.getByRole("listitem")).toHaveCount(1)
    await expect(
      first.getByRole("link", { name: "peng.pdf on IDX (opens in a new tab)" })
    ).toHaveAttribute("href", "https://www.idx.id/StaticData/e2e/LR/peng.pdf")
  })

  test("a row opens to its attachments, and says what isn't decided or read", async ({
    page,
  }) => {
    const [notCategorizedYet = "", older = "", english = ""] = keysOf(
      "2024-02-19",
      "LD",
      3
    )
    seedListedDisclosures([
      { key: notCategorizedYet, stockCode: "E2LD", category: null },
      {
        key: older,
        stockCode: "E2LD",
        title: "Ralat Public Expose",
        category: "public-expose",
        olderRules: true,
        attachments: [
          { path: "/StaticData/e2e/LD/cover.pdf", main: false, stored: true },
          { path: "/StaticData/e2e/LD/main.pdf", main: true, stored: true },
          { path: "/StaticData/e2e/LD/late.pdf", main: false },
        ],
      },
      { key: english, englishOnly: true },
    ])
    await page.goto(`${LIST}?stockCode=E2LD`)
    const table = page.getByRole("table", { name: "Disclosures" })
    await expect(table).toContainText("Not categorized yet")
    await expect(table).toContainText("Title not read yet")
    await expect(table).toContainText("older rules")
    await expect(table).toContainText(
      /main\.pdf \(opens in a new tab\)main\.pdf on IDX \(opens in a new tab\)\+2 more/
    )
    await expect(page.getByRole("status")).toContainText(
      /[\d,]+ disclosures? (is|are) not categorized yet/
    )

    const toggle = page.getByRole("button", { name: `Attachments of ${older}` })
    const attachments = page.getByRole("list", {
      name: `Attachments of ${older}`,
    })
    await expect(attachments).toBeHidden()
    // A click before the page hydrates opens nothing: clicked until it opens.
    await expect(async () => {
      if ((await toggle.getAttribute("aria-expanded")) !== "true")
        await toggle.click()
      await expect(toggle).toHaveAttribute("aria-expanded", "true", {
        timeout: 1000,
      })
    }).toPass()
    await expect(attachments.getByRole("listitem")).toHaveCount(3)
    await expect(attachments.getByRole("listitem").first()).toContainText(
      "main.pdf"
    )
    await expect(
      attachments.getByRole("link", {
        name: "main.pdf on IDX (opens in a new tab)",
      })
    ).toHaveAttribute("href", "https://www.idx.id/StaticData/e2e/LD/main.pdf")
    await expect(
      attachments.getByRole("listitem").filter({ hasText: "late.pdf" })
    ).toContainText("Waiting")

    await page.goto(
      `${LIST}?category=uncategorized&from=2024-02-19&through=2024-02-19`
    )
    await expect(opener(page)).toHaveCount(1)
    await expect(table).toContainText("English version only")
    await expect(table).toContainText("Uncategorized")
  })

  test("a parsed row shows its badge and opens to the rows read", async ({
    page,
  }) => {
    const [change = "", report = "", early = "", other = ""] = keysOf(
      "2024-03-04",
      "LF",
      4
    )
    seedListedDisclosures([
      {
        key: early,
        stockCode: "E2LF",
        title: "Laporan Bulanan Registrasi Pemegang Efek",
        category: "register-report",
      },
      // Filed under another title, and its file proved no register report.
      {
        key: other,
        stockCode: "E2LF",
        title: "Penyampaian Laporan Bulanan Lainnya",
        category: "periodic-report",
      },
      {
        key: change,
        stockCode: "E2LF",
        title: "Laporan Kepemilikan Saham",
        category: "ownership-change",
      },
      // A register report filed under another title, proven by its file.
      {
        key: report,
        stockCode: "E2LF",
        title: "Penyampaian Laporan Bulanan",
        category: "periodic-report",
      },
    ])
    seedParsedDisclosures([
      { key: early, stock: "E2LF", outcome: "early", period: "2024-02" },
      { key: other, stock: "E2LF", outcome: "other", period: null },
      {
        key: change,
        stock: "E2LF",
        holders: [
          {
            holder: "PT Induk Lestari",
            sharesBefore: 1_000_000,
            sharesAfter: 1_500_000,
            percentBefore: 10,
            percentAfter: 15,
            addsUp: true,
            purpose: "Investasi",
          },
          {
            holder: "Budi Santoso",
            sharesBefore: 2_000,
            sharesAfter: 1_000,
            percentBefore: 0.02,
            percentAfter: 0.01,
            addsUp: false,
            shares: 10,
            purpose: "Kebutuhan pribadi",
          },
        ],
      },
      {
        key: report,
        stock: "E2LF",
        period: "2024-02",
        owners: [
          { name: "Siti Rahayu", route: null, percentage: "51,20" },
          {
            name: "Andi Wijaya",
            route: "PT Induk Lestari",
            percentage: "12,5",
          },
        ],
      },
    ])
    await page.goto(`${LIST}?stockCode=E2LF`)
    const table = page.getByRole("table", { name: "Disclosures" })
    const rowOf = (key: string) =>
      table.getByRole("rowgroup").filter({
        has: page.getByRole("button", { name: `Attachments of ${key}` }),
      })
    await expect(rowOf(change)).toContainText("Not adding up")
    await expect(rowOf(report)).toContainText("Parsed")
    await expect(rowOf(early)).toContainText("No owner table")
    await expect(table).not.toContainText("Parse failed")
    await expect(rowOf(other)).not.toContainText(/Parse|Parsed|No owner table/)

    const open = async (key: string) => {
      const toggle = page.getByRole("button", { name: `Attachments of ${key}` })
      // A click before the page hydrates opens nothing: clicked until it opens.
      await expect(async () => {
        if ((await toggle.getAttribute("aria-expanded")) !== "true")
          await toggle.click()
        await expect(toggle).toHaveAttribute("aria-expanded", "true", {
          timeout: 1000,
        })
      }).toPass()
    }

    await open(change)
    await expect(
      page.getByRole("list", { name: `Parse reads of ${change}` })
    ).toContainText("Ownership change read: Parsed, not adding up")
    const holders = page.getByRole("list", {
      name: `Holders read from ${change}`,
    })
    const induk = holders.getByRole("listitem").filter({
      hasText: "PT Induk Lestari",
    })
    await expect(induk).toContainText("1,000,000 → 1,500,000")
    await expect(induk).toContainText("10% → 15%")
    await expect(
      page.getByRole("list", { name: "Transactions of PT Induk Lestari" })
    ).toContainText(
      "Buy · direct · 500,000 shares · at Rp1,000 · 2024-03-04 · Investasi"
    )
    const budi = holders
      .getByRole("listitem")
      .filter({ hasText: "Budi Santoso" })
      .first()
    await expect(budi).toContainText("Not adding up")
    await expect(budi).toContainText(
      "Holding falls 1,000; 10 sold, 100 times less"
    )
    await expect(induk).not.toContainText("Holding rises")

    await open(report)
    const read = page.getByRole("region", {
      name: `Register report read from ${report}`,
    })
    await expect(read).toContainText("Period February 2024")
    const owners = read.getByRole("list", {
      name: "Ultimate beneficial owners",
    })
    await expect(owners.getByRole("listitem")).toHaveCount(2)
    await expect(owners.getByRole("listitem").first()).toContainText(
      "Siti Rahayu"
    )
    await expect(owners.getByRole("listitem").last()).toContainText(
      "through PT Induk Lestari"
    )
    await expect(
      read.getByRole("link", { name: "Investor Harbor of E2LF" })
    ).toHaveAttribute("href", "/investor-harbor?stock=E2LF")

    // No badge, but opened it says the run read it.
    await open(other)
    await expect(
      page.getByRole("list", { name: `Parse reads of ${other}` })
    ).toContainText("Register report read: Other")
  })

  test("opens a stored attachment from the archive, IDX's copy beside it", async ({
    page,
  }) => {
    const key = keysOf("2024-02-21", "LF", 1)[0] ?? ""
    const path = "/StaticData/e2e/LF/Laporan 1 (final).txt"
    const body = "Laporan e2e LF, served from the archive"
    seedListedDisclosures([
      {
        key,
        stockCode: "E2LF",
        title: "Laporan Keterbukaan Informasi",
        category: "company-info-and-press",
        attachments: [{ path, main: true, stored: true }],
      },
    ])
    await seedAttachmentFile(key, path, body, "text/plain")
    await page.goto(`${LIST}?stockCode=E2LF`)
    const table = page.getByRole("table", { name: "Disclosures" })
    await expect(
      table.getByRole("link", {
        name: "Laporan 1 (final).txt on IDX (opens in a new tab)",
      })
    ).toHaveAttribute(
      "href",
      "https://www.idx.id/StaticData/e2e/LF/Laporan 1 (final).txt"
    )

    const opened = page.waitForEvent("popup")
    await table
      .getByRole("link", { name: "Laporan 1 (final).txt (opens in a new tab)" })
      .click()
    const file = await opened
    await expect(file).toHaveURL(/\/admin\/disclosures\/file\?key=/)
    await expect(file.locator("body")).toHaveText(body)
  })

  for (const { width, height } of [
    { width: 390, height: 844 },
    { width: 5120, height: 1440 },
  ])
    test(`nothing scrolls sideways at ${width}px`, async ({ page }) => {
      seedListedDisclosures([
        {
          key: keysOf("2024-02-26", "LE", 1)[0] ?? "",
          stockCode: "E2LE",
          title:
            "Penyampaian Laporan Kepemilikan atau Setiap Perubahan Kepemilikan Saham Perusahaan Terbuka yang judulnya panjang sekali",
          category: "ownership-change",
          attachments: [
            {
              path: "/StaticData/NewsAndAnnouncement/ANNOUNCEMENTSTOCK/From_EREP/202402/a_very_long_attachment_file_name_that_goes_on.pdf",
              main: true,
              stored: true,
            },
          ],
        },
      ])
      await page.setViewportSize({ width, height })
      await page.goto(`${LIST}?stockCode=E2LE`)
      await expect(opener(page)).toHaveCount(1)
      const sideways = await page.evaluate(() => {
        const root = document.scrollingElement ?? document.documentElement
        return root.scrollWidth - root.clientWidth
      })
      expect(sideways).toBeLessThanOrEqual(0)
      const table = await page
        .getByRole("table", { name: "Disclosures" })
        .boundingBox()
      // The table takes the page's width, a phone's too.
      expect(table?.width ?? 0).toBeGreaterThan(
        width * (width > 1000 ? 0.6 : 0.85)
      )
    })
})
