import type { Locator, Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { ADMIN, DASHBOARD, MEMBER } from "../support/accounts"
import {
  seedAbove1ParseRun,
  seedLatestRun,
  seedReport,
  seedReportFixture,
  seedRun,
  type SeededRun,
} from "../support/shareholding"

const SHAREHOLDING = `${DASHBOARD}/admin/shareholding`

const COMPLETE: SeededRun = {
  id: "cron-2026-11-14T13",
  trigger: "cron",
  startedAt: "2026-11-14T13:00:00.000Z",
  finishedAt: "2026-11-14T13:01:12.000Z",
  outcome: "complete",
  reportsAdded: 2,
  newVersions: 1,
  reportsChecked: 147,
  notStored: [],
  other: [],
  error: null,
}

const NOT_STORED =
  "https://www.idx.co.id/Media/x7qp21ab/peng-2026-11-13-00117-lima-persen.xlsx"
const OTHER = "https://www.idx.co.id/Media/k2m9/pengumuman-lain.xlsx"
const PARTIAL: SeededRun = {
  ...COMPLETE,
  id: "admin-1763025544000",
  trigger: "admin",
  finishedAt: "2026-11-14T13:06:40.000Z",
  outcome: "partial",
  reportsAdded: 1,
  newVersions: 0,
  notStored: [NOT_STORED],
  other: [{ sourceUrl: OTHER, description: "Laporan Kepemilikan Lainnya" }],
}

const FAILED: SeededRun = {
  ...COMPLETE,
  id: "cron-2026-11-13T06",
  startedAt: "2026-11-13T06:00:00.000Z",
  finishedAt: "2026-11-13T06:00:34.000Z",
  outcome: "failed",
  reportsAdded: 0,
  newVersions: 0,
  reportsChecked: 0,
  error: "www.idx.id answered 403 for the shareholding report list",
}

const DAY = 86_400_000

// A run that started `ago` ms before now, named like Run now's runs.
const runAgo = (ago: number, run: Partial<SeededRun>): SeededRun => {
  const started = Math.floor((Date.now() - ago) / 1000) * 1000
  return {
    ...COMPLETE,
    id: `admin-${started}`,
    trigger: "admin",
    startedAt: new Date(started).toISOString(),
    finishedAt: new Date(started + 60_000).toISOString(),
    ...run,
  }
}

const lastRunCard = (page: Page) =>
  page.getByRole("region", { name: /Last archive run/ })

const classificationParseCard = (page: Page) =>
  page.getByRole("region", { name: /Last classification parse run/ })

const investorTypeParseCard = (page: Page) =>
  page.getByRole("region", { name: /Last investor-type parse run/ })

const above1ParseCard = (page: Page) =>
  page.getByRole("region", { name: /Last above-1% parse run/ })

const above5ParseCard = (page: Page) =>
  page.getByRole("region", { name: /Last above-5% parse run/ })

// A month's (or a daily kind's day's) mark in one parsed kind's grid on the
// Parse coverage card, by its name: the month or day, then the mark's label.
const parseCoverageMark = (page: Page, kind: string, name: RegExp) =>
  page
    .getByRole("region", { name: "Parse coverage", exact: true })
    .getByRole("table", { name: `${kind} parse coverage` })
    .getByRole("button", { name })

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

  test("gets no Shareholding archive entry and the not-found page", async ({
    page,
  }) => {
    const response = await page.goto(SHAREHOLDING)
    expect(response?.status()).toBe(404)
    await expect(
      page.getByRole("heading", { name: "Halaman tidak ditemukan" })
    ).toBeVisible()
    await expect(
      page.getByRole("link", { name: "Shareholding archive" })
    ).toHaveCount(0)
  })
})

// Serial, since every test makes its own run the Test stage's one last
// archive run.
test.describe.serial("an admin's last archive run", () => {
  test.use({ storageState: ADMIN.storageState })

  test("a complete run shows its pill, times and counts", async ({ page }) => {
    await seedLatestRun(COMPLETE)
    await page.goto(DASHBOARD)
    await page.getByRole("link", { name: "Shareholding archive" }).click()
    await expect(page).toHaveURL(SHAREHOLDING)
    await expect(page).toHaveTitle("Shareholding archive · KUMORA Terminal")
    await expect(
      page.getByRole("heading", { name: "Shareholding archive", level: 1 })
    ).toBeVisible()
    const card = lastRunCard(page)
    await expect(card).toContainText("Complete")
    await expect(card).toContainText("Started Nov 14, 20:00 WIB")
    await expect(card).toContainText("took 1 min 12 s")
    await expect(card).toContainText(COMPLETE.id)
    await expect(stat(card, "Reports added")).toHaveText("2")
    await expect(stat(card, "New versions")).toHaveText("1")
    await expect(stat(card, "Reports checked")).toHaveText("147")
    await expect(stat(card, "Not stored")).toHaveText("0")
    // A classification parse run parses, not the archive run.
    await expect(card.getByText("Months parsed")).toHaveCount(0)
    await expect(card).toContainText(
      /Production runs at 13:00 and 20:00 WIB\. Next: \w{3} \d{2}, (13|20):00 WIB\./
    )
    await expect(card.getByRole("button", { name: "Run now" })).toBeEnabled()
  })

  test("a partial run lists the URLs not stored and the other reports", async ({
    page,
  }) => {
    await seedLatestRun(PARTIAL)
    await page.goto(SHAREHOLDING)
    const card = lastRunCard(page)
    await expect(card).toContainText("Partial")
    await expect(stat(card, "Not stored")).toHaveText("1")
    await expect(card).toContainText(
      "1 report could not be stored. The next run retries it."
    )
    await expect(
      card.getByRole("list", { name: "Not stored" }).getByRole("listitem")
    ).toHaveText([NOT_STORED])
    await expect(
      card.getByRole("list", { name: "Archived under other" })
    ).toContainText(`Laporan Kepemilikan Lainnya ${OTHER}`)
  })

  test("a failed run shows its error", async ({ page }) => {
    await seedLatestRun(FAILED)
    await page.goto(SHAREHOLDING)
    const card = lastRunCard(page)
    await expect(card).toContainText("Failed")
    const alert = card.getByRole("alert")
    await expect(alert).toContainText(`Run failed: ${FAILED.error}`)
    await expect(alert).toContainText("The next run will try again.")
  })

  test("a run recorded while archive runs still parsed shows without its parse counts", async ({
    page,
  }) => {
    await seedLatestRun({
      ...PARTIAL,
      id: "cron-2026-11-12T13",
      monthsParsed: 3,
      parseFailures: [
        { date: "2026-10-30", message: "Header row 4 has no TOTAL SCRIPLESS" },
      ],
    })
    await page.goto(SHAREHOLDING)
    const card = lastRunCard(page)
    await expect(card).toContainText("cron-2026-11-12T13")
    await expect(stat(card, "Reports added")).toHaveText("1")
    await expect(card.getByText("Months parsed")).toHaveCount(0)
    await expect(
      card.getByRole("list", { name: "Parse failures" })
    ).toHaveCount(0)
  })

  test("Run now is disabled while the latest run is running", async ({
    page,
  }) => {
    // Its record says running and the Test stage holds no Workflow instance
    // for it, so it is in progress only while its start is within
    // START_WINDOW_MS (run-view.ts): it starts as it is seeded.
    await seedLatestRun(
      runAgo(0, {
        finishedAt: null,
        outcome: "running",
        reportsAdded: 0,
        newVersions: 0,
        reportsChecked: 0,
      })
    )
    await page.goto(SHAREHOLDING)
    const card = lastRunCard(page)
    await expect(card).toContainText("Running")
    await expect(card).toContainText("A run is in progress")
    await expect(card.getByRole("button", { name: "Run now" })).toBeDisabled()
  })
})

// A run's WIB day as the day log writes it: Fri, Nov 13.
const wibDay = (iso: string) =>
  new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(new Date(iso))

// These seed runs without changing the last run, so
// they run beside the serial last-run tests above.
test.describe("an admin's archive history", () => {
  test.use({ storageState: ADMIN.storageState })

  test("the day log lists the past 30 days' archive and parse runs by day, quiet runs folded", async ({
    page,
  }) => {
    const partial = runAgo(1 * DAY, {
      outcome: "partial",
      reportsAdded: 4,
      newVersions: 0,
      notStored: [NOT_STORED],
    })
    const complete = runAgo(2 * DAY, { reportsAdded: 3, newVersions: 2 })
    const quiet = runAgo(2 * DAY + 1000, { reportsAdded: 0, newVersions: 0 })
    const failed = runAgo(3 * DAY, {
      outcome: "failed",
      reportsAdded: 0,
      newVersions: 0,
      error: "www.idx.id answered 403 for the shareholding report list",
    })
    const old = runAgo(40 * DAY, {})
    for (const run of [old, failed, quiet, complete, partial])
      await seedRun(run)
    const { id, trigger, startedAt, finishedAt, outcome, error } = runAgo(
      1 * DAY + 1000,
      {}
    )
    const parse = {
      id,
      trigger,
      startedAt,
      finishedAt,
      outcome,
      error,
      monthsParsed: 2,
      parseFailures: [],
    }
    await seedAbove1ParseRun(parse)

    await page.goto(SHAREHOLDING)
    const log = page.getByRole("region", { name: "Day log" })
    const row = ({ startedAt: start }: { readonly startedAt: string }) =>
      log.getByRole("listitem").filter({
        has: page.locator(`time[datetime="${start}"]`),
      })
    await expect(row(partial)).toContainText(
      /Archive run\s*Partial\s*Stored 4 reports, 1 not stored/
    )
    await expect(row(parse)).toContainText(
      /Above-1% parse run\s*Complete\s*Parsed 2 months/
    )
    await expect(row(complete)).toContainText(
      /Complete\s*Stored 3 reports and 2 new versions/
    )
    await expect(row(failed)).toContainText(/Failed\s*Nothing stored/)
    const starts = await log
      .locator("time")
      .evaluateAll((times) =>
        times.map((time) => time.getAttribute("datetime"))
      )
    expect(
      starts.filter((start) =>
        [partial, parse, complete, failed].some(
          (run) => run.startedAt === start
        )
      )
    ).toEqual([partial, parse, complete, failed].map((run) => run.startedAt))
    await expect(row(old)).toHaveCount(0)

    await expect(row(quiet)).toHaveCount(0)
    const fold = log.getByRole("button", {
      name: new RegExp(`nothing new on ${wibDay(quiet.startedAt)}$`),
    })
    await expect(fold).toBeEnabled()
    await expect(fold).toBeEnabled()
    await fold.press("Enter")
    await expect(fold).toHaveAttribute("aria-expanded", "true")
    await expect(row(quiet)).toContainText("Nothing new")

    await log.getByRole("button", { name: "Not complete" }).click()
    await expect(row(partial)).toBeVisible()
    await expect(row(failed)).toBeVisible()
    await expect(row(complete)).toHaveCount(0)
    await log.getByRole("button", { name: "Parse", exact: true }).click()
    await expect(row(parse)).toBeVisible()
    await expect(row(partial)).toHaveCount(0)
    await log.getByRole("button", { name: "Archive", exact: true }).click()
    await expect(row(quiet)).toBeVisible()
    await expect(row(parse)).toHaveCount(0)

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(row(partial)).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(390)
    expect(
      await log.evaluate((panel) =>
        [panel, ...panel.querySelectorAll("*")].some(
          (element) =>
            element.scrollWidth > element.clientWidth + 1 &&
            /auto|scroll/.test(getComputedStyle(element).overflowX)
        )
      )
    ).toBe(false)
  })
})

// Serial, and the only spec writing reports/, so the totals are
// exact before the parse runs store reports into stocks.spec.ts's HoldingsDb,
// unserialized: classification as Dec 2025, before its months; investor-type's
// AADI as seeded there, TRUE never opened; Parse coverage taking that seed's
// mark (apinrdw/kumora#404, #405); above-1%'s unseeded Feb and Apr 2026;
// above-5%'s 20 Nov 2026, which no other spec reads.
test.describe.serial("an admin's archive totals and parse runs", () => {
  test.use({ storageState: ADMIN.storageState })

  test("the archive totals count the reports per kind and the size", async ({
    page,
  }) => {
    await seedReport("above-5/2026-11-13", "a".repeat(64), 1_200)
    // A second version of a report counts too.
    await seedReport("above-5/2026-11-13", "b".repeat(64), 1_300)
    // Of no kind a parse run below reads: its bytes would fail to parse.
    await seedReport("other/2026-10-31", "c".repeat(64), 2_400)

    await page.goto(SHAREHOLDING)
    const totals = page.getByRole("region", { name: "Archive totals" })
    // 4,900 bytes of files and three 77-byte records.
    await expect(totals).toContainText("3 reports · 5.1 KB")
    await expect(
      totals.getByRole("table", { name: "Reports per kind" }).getByRole("row")
    ).toHaveText([
      "Report kindKey prefixReports",
      "Holders above 5%reports/above-5/2",
      "Holders above 1%reports/above-1/0",
      "Holdings by investor typereports/investor-type/0",
      "Holdings by investor classificationreports/investor-classification/0",
      "Otherreports/other/1",
    ])
  })

  test("Parse now parses the held classification reports", async ({ page }) => {
    await seedReportFixture(
      "investor-classification",
      "classification-2026-03-31.xlsx",
      "2025-12-31"
    )

    await page.goto(SHAREHOLDING)
    const card = classificationParseCard(page)
    await expect(card).toContainText(
      "No classification parse run has happened yet."
    )
    await expect(card).toContainText(
      /Production runs at 21:00 WIB\. Next: \w{3} \d{2}, 21:00 WIB\./
    )
    await card.getByRole("button", { name: "Parse now" }).click()
    await expect(card).toContainText(/Started admin-\d+\./)

    // The run ends on its own; the page shows it once reloaded.
    await expect(async () => {
      await page.reload()
      await expect(classificationParseCard(page)).toContainText("Complete", {
        timeout: 1000,
      })
    }).toPass({ timeout: 30_000 })
    await expect(
      stat(classificationParseCard(page), "Months parsed")
    ).toHaveText("1")
    await expect(
      stat(classificationParseCard(page), "Parse failures")
    ).toHaveText("0")
    await expect(
      classificationParseCard(page).getByRole("button", { name: "Parse now" })
    ).toBeEnabled()
    // Not parsed yet when stocks.spec.ts's seed, which lacks the month, lands
    // after the parse.
    await expect(
      parseCoverageMark(
        page,
        "Holdings by investor classification",
        /^December 2025: (Parsed|Not parsed yet) /
      )
    ).toBeVisible()
  })

  test("Parse now parses the held investor-type reports", async ({ page }) => {
    await seedReportFixture(
      "investor-type",
      "investor-type-2025-11-28.xlsx",
      "2025-11-28"
    )

    await page.goto(SHAREHOLDING)
    const card = investorTypeParseCard(page)
    await expect(card).toContainText(
      "No investor-type parse run has happened yet."
    )
    await expect(card).toContainText(
      /Production runs at 21:00 WIB\. Next: \w{3} \d{2}, 21:00 WIB\./
    )
    await card.getByRole("button", { name: "Parse now" }).click()
    await expect(card).toContainText(/Started admin-\d+\./)

    // The run ends on its own; the page shows it once reloaded.
    await expect(async () => {
      await page.reload()
      await expect(investorTypeParseCard(page)).toContainText("Complete", {
        timeout: 1000,
      })
    }).toPass({ timeout: 30_000 })
    await expect(stat(investorTypeParseCard(page), "Months parsed")).toHaveText(
      "1"
    )
    await expect(
      stat(investorTypeParseCard(page), "Parse failures")
    ).toHaveText("0")
    await expect(
      investorTypeParseCard(page).getByRole("button", { name: "Parse now" })
    ).toBeEnabled()
    // Stale when stocks.spec.ts's seed, which holds the month under its own
    // SHA-256, lands after the parse.
    await expect(
      parseCoverageMark(
        page,
        "Holdings by investor type",
        /^November 2025: (Parsed|Stale) /
      )
    ).toBeVisible()
  })

  test("Parse now parses the held above-1% reports", async ({ page }) => {
    await seedReportFixture("above-1", "above-1-2026-02-27.xlsx", "2026-02-27")
    await seedReportFixture("above-1", "above-1-2026-04-30.xlsx", "2026-04-30")

    await page.goto(SHAREHOLDING)
    const card = above1ParseCard(page)
    await expect(card).toContainText("No above-1% parse run has happened yet.")
    await expect(card).toContainText(
      /Production runs at 21:00 WIB\. Next: \w{3} \d{2}, 21:00 WIB\./
    )
    await card.getByRole("button", { name: "Parse now" }).click()
    await expect(card).toContainText(/Started admin-\d+\./)

    // The run ends on its own; the page shows it once reloaded.
    await expect(async () => {
      await page.reload()
      await expect(above1ParseCard(page)).toContainText("Complete", {
        timeout: 1000,
      })
    }).toPass({ timeout: 30_000 })
    await expect(stat(above1ParseCard(page), "Months parsed")).toHaveText("2")
    await expect(stat(above1ParseCard(page), "Parse failures")).toHaveText("0")
    await expect(
      above1ParseCard(page).getByRole("button", { name: "Parse now" })
    ).toBeEnabled()
  })

  test("Parse now parses the held above-5% reports by the day", async ({
    page,
  }) => {
    // 20 Nov 2026 trimmed to BIKE, whose counts its accounts resolve without
    // listed shares.
    await seedReportFixture("above-5", "above-5-republished.xlsx", "2026-11-20")

    await page.goto(SHAREHOLDING)
    const card = above5ParseCard(page)
    await expect(card).toContainText("No above-5% parse run has happened yet.")
    await card.getByRole("button", { name: "Parse now" }).click()
    await expect(card).toContainText(/Started admin-\d+\./)

    // The run ends on its own; the page shows it once reloaded.
    await expect(async () => {
      await page.reload()
      await expect(above5ParseCard(page)).toContainText("Complete", {
        timeout: 1000,
      })
    }).toPass({ timeout: 30_000 })
    await expect(stat(above5ParseCard(page), "Days parsed")).toHaveText("1")
    await expect(stat(above5ParseCard(page), "Parse failures")).toHaveText("0")
    await expect(
      above5ParseCard(page).getByRole("button", { name: "Parse now" })
    ).toBeEnabled()
    // The day is a square in November's row; selecting it shows its detail.
    const day = parseCoverageMark(
      page,
      "Holders above 5%",
      /^20 November 2026: Parsed /
    )
    await day.click()
    await expect(
      page.getByRole("region", { name: "Holders above 5% day detail" })
    ).toContainText(/Stocks\s*1/)
  })
})
