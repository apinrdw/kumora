import type { Locator, Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { ADMIN, DASHBOARD, MEMBER } from "../support/accounts"
import { wibDate } from "../support/clock"
import {
  seedKseiHoldingsFixture,
  seedKseiReport,
  seedKseiRun,
  seedLatestKseiRun,
  type SeededKseiRun,
} from "../support/ksei"

const KSEI = `${DASHBOARD}/admin/ksei`

const COMPLETE: SeededKseiRun = {
  id: "cron-2026-11-14",
  trigger: "cron",
  startedAt: "2026-11-14T03:00:00.000Z",
  finishedAt: "2026-11-14T03:01:12.000Z",
  outcome: "complete",
  reportsAdded: 2,
  newVersions: 1,
  reportsChecked: 70,
  md5Mismatches: ["BalanceposEfek20260930.zip"],
  listingFailures: [],
  notStored: [],
  error: null,
  deep: null,
}

const LISTING_ERROR =
  "KSEI's Securities holdings listing answered 405 (https://www.ksei.co.id/api/securities_ownerships?page[size]=100)"

const PARTIAL: SeededKseiRun = {
  ...COMPLETE,
  id: "admin-1763089200000",
  trigger: "admin",
  outcome: "partial",
  reportsAdded: 35,
  newVersions: 0,
  md5Mismatches: [],
  listingFailures: [{ kind: "securities-holdings", message: LISTING_ERROR }],
  notStored: ["StatisEfek20261030.txt.zip"],
}

const FAILED: SeededKseiRun = {
  ...COMPLETE,
  id: "cron-2026-11-13",
  startedAt: "2026-11-13T03:00:00.000Z",
  finishedAt: "2026-11-13T03:00:20.000Z",
  outcome: "failed",
  reportsAdded: 0,
  newVersions: 0,
  reportsChecked: 0,
  md5Mismatches: [],
  error: `KSEI's Securities statistics listing answered 405; ${LISTING_ERROR}`,
}

const DEEP: SeededKseiRun = {
  ...COMPLETE,
  id: "deep-1763089200000",
  trigger: "deep",
  startedAt: "2026-11-14T03:00:00.000Z",
  finishedAt: "2026-11-14T03:42:00.000Z",
  reportsAdded: 3,
  newVersions: 0,
  md5Mismatches: [],
  deep: {
    foundFromSeed: ["StatisEfek20230131.txt.zip", "BalanceposEfek20210730.zip"],
    foundByProbing: ["BalanceposEfek20190628.zip"],
    monthsNotFound: {
      "securities-statistics": ["2019-05", "2019-07", "2020-03"],
      "securities-holdings": [],
    },
    probeFailures: [],
  },
}

const DAY = 86_400_000

// A run that started `ago` ms before now, named like Run now's runs.
const runAgo = (ago: number, run: Partial<SeededKseiRun>): SeededKseiRun => {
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
  page.getByRole("region", { name: /Last KSEI archive run/ })

const parseRunCard = (page: Page) =>
  page.getByRole("region", { name: /Last parse run/ })

// A count on the card, by its label: the dt and dd pair in the counts' dl.
const stat = (card: Locator, label: string) =>
  card
    .locator("dl > div")
    .filter({
      has: card.page().getByRole("term").getByText(label, { exact: true }),
    })
    .getByRole("definition")

const NEVER = "Never looked for"

const never = (n: number) => Array.from({ length: n }, () => NEVER)

// Blank cells: the months of 2018 before the archive's first, November.
const BEFORE_FIRST = Array.from({ length: 10 }, () => "")

// One kind's coverage table on the page.
const coverage = (page: Page, kind: string) =>
  page
    .getByRole("region", { name: "Coverage", exact: true })
    .getByRole("table", { name: `${kind} coverage` })

// The month cells of `year` in a kind's coverage table, January first.
const months = (table: Locator, year: number) =>
  table
    .getByRole("row")
    .filter({
      has: table
        .page()
        .getByRole("rowheader", { name: String(year), exact: true }),
    })
    .getByRole("cell")

const cellsIn = (table: Locator, state: string) =>
  table.getByRole("cell", { name: state, exact: true })

test.describe("a member", () => {
  test.use({ storageState: MEMBER.storageState })

  test("gets no KSEI archive entry and the not-found page", async ({
    page,
  }) => {
    const response = await page.goto(KSEI)
    expect(response?.status()).toBe(404)
    await expect(
      page.getByRole("heading", { name: "Halaman tidak ditemukan" })
    ).toBeVisible()
    await expect(page.getByRole("link", { name: "KSEI archive" })).toHaveCount(
      0
    )
  })
})

// Serial, since these tests share the Test stage's KSEI bucket.
// Each last-run test makes its own run the last one, the
// totals count all of reports/, and the coverage reads all of reports/ and
// the newest deep run with finds. So the totals and the coverage before any
// deep backfill come first, DEEP and the coverage's own deep run after.
test.describe.serial("an admin's KSEI archive", () => {
  test.use({ storageState: ADMIN.storageState })

  test("the totals count reports, versions and size per kind", async ({
    page,
  }) => {
    const statistics = "securities-statistics"
    await seedKseiReport(`${statistics}/2026-10-30`, "a".repeat(64), 1_200)
    // A second version of October counts as a version, not a report.
    await seedKseiReport(`${statistics}/2026-10-30`, "b".repeat(64), 1_300)
    await seedKseiReport(`${statistics}/2026-09-30`, "c".repeat(64), 1_400)

    await page.goto(KSEI)
    const totals = page.getByRole("region", { name: "Archive totals" })
    // 3,900 bytes of zips and three 77-byte records: 4,131.
    await expect(totals).toContainText("2 reports · 4.1 KB")
    await expect(
      totals.getByRole("table", { name: "Reports per kind" }).getByRole("row")
    ).toHaveText([
      "KSEI report kindKey prefixReportsVersionsSize",
      "Securities statisticsreports/securities-statistics/234.1 KB",
      "Securities holdingsreports/securities-holdings/000 B",
    ])
  })

  test("with no deep backfill yet, every month without a KSEI report was never looked for", async ({
    page,
  }) => {
    await seedKseiReport("securities-statistics/2018-11-30", "d".repeat(64), 10)
    await seedKseiReport("securities-holdings/2019-03-29", "e".repeat(64), 10)

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(KSEI)
    await expect(
      page.getByRole("region", { name: "Coverage", exact: true })
    ).toContainText("No Deep backfill has run yet")
    const statistics = coverage(page, "Securities statistics")
    const holdings = coverage(page, "Securities holdings")
    await expect(months(statistics, 2018)).toHaveText([
      ...BEFORE_FIRST,
      "Held",
      NEVER,
    ])
    await expect(months(holdings, 2018)).toHaveText([
      ...BEFORE_FIRST,
      ...never(2),
    ])
    await expect(months(holdings, 2019)).toHaveText([
      ...never(2),
      "Held",
      ...never(9),
    ])
    // The totals' September and October.
    await expect(months(statistics, 2026).nth(8)).toHaveText("Held")
    await expect(months(statistics, 2026).nth(9)).toHaveText("Held")
    await expect(cellsIn(statistics, "Held")).toHaveCount(3)
    await expect(cellsIn(holdings, "Held")).toHaveCount(1)
    for (const table of [statistics, holdings])
      await expect(cellsIn(table, "Not found")).toHaveCount(0)
    // From November 2018 to the current month in WIB.
    const today = wibDate(Date.now())
    const thisYear = Number(today.slice(0, 4))
    await expect(statistics.getByRole("rowheader")).toHaveCount(
      thisYear - 2018 + 1
    )
    await expect(
      months(statistics, thisYear).filter({ hasText: /./ })
    ).toHaveCount(Number(today.slice(5, 7)))
    // At phone width the grid scrolls inside its card, never the page.
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true)
  })

  test("a complete run shows its pill, times and counts", async ({ page }) => {
    await seedLatestKseiRun(COMPLETE)
    await page.goto(DASHBOARD)
    await page.getByRole("link", { name: "KSEI archive" }).click()
    await expect(page).toHaveURL(KSEI)
    await expect(page).toHaveTitle("KSEI archive · KUMORA Terminal")
    await expect(
      page.getByRole("heading", { name: "KSEI archive", level: 1 })
    ).toBeVisible()
    const card = lastRunCard(page)
    await expect(card).toContainText("Complete")
    await expect(card).toContainText("Started Nov 14, 10:00 WIB")
    await expect(card).toContainText("took 1 min 12 s")
    await expect(card).toContainText(COMPLETE.id)
    await expect(stat(card, "Reports added")).toHaveText("2")
    await expect(stat(card, "New versions")).toHaveText("1")
    await expect(stat(card, "Reports checked")).toHaveText("70")
    await expect(stat(card, "Not stored")).toHaveText("0")
    await expect(stat(card, "MD5 mismatches")).toHaveText("1")
    await expect(
      card.getByRole("list", { name: "MD5 mismatches" }).getByRole("listitem")
    ).toHaveText(["BalanceposEfek20260930.zip"])
    await expect(card).toContainText(
      /Production runs at 10:00 WIB\. Next: \w{3} \d{2}, 10:00 WIB\./
    )
    await expect(card.getByRole("button", { name: "Run now" })).toBeEnabled()
    await expect(card).not.toContainText("Deep backfill:")
  })

  test("Deep backfill asks before it starts", async ({ page }) => {
    await seedLatestKseiRun(COMPLETE)
    await page.goto(KSEI)
    await lastRunCard(page)
      .getByRole("button", { name: "Deep backfill" })
      .click()
    const dialog = page.getByRole("dialog", { name: "Start a deep backfill?" })
    await expect(dialog).toContainText(
      "Probes ksei.co.id for each month since November 2018 that the archive lacks and KSEI no longer lists."
    )
    await dialog.getByRole("button", { name: "Cancel" }).click()
    await expect(dialog).toBeHidden()
    await expect(lastRunCard(page)).not.toContainText("Started deep-")
  })

  test("a deep run shows what it found and the months not found", async ({
    page,
  }) => {
    await seedLatestKseiRun(DEEP)
    await page.goto(KSEI)
    const card = lastRunCard(page)
    await expect(
      page.getByRole("region", { name: /Last KSEI archive run.*Deep backfill/ })
    ).toBeVisible()
    const summary = card.getByText(
      "Deep backfill: 2 reports from the seed, 1 report by probing, 3 months not found."
    )
    await expect(
      card.getByRole("list", { name: "Found from the seed" })
    ).toBeHidden()
    await summary.click()
    await expect(
      card
        .getByRole("list", { name: "Found from the seed" })
        .getByRole("listitem")
    ).toHaveText(["StatisEfek20230131.txt.zip", "BalanceposEfek20210730.zip"])
    await expect(
      card.getByRole("list", { name: "Found by probing" }).getByRole("listitem")
    ).toHaveText(["BalanceposEfek20190628.zip"])
    await expect(
      card
        .getByRole("list", { name: "Securities statistics months not found" })
        .getByRole("listitem")
    ).toHaveText(["2019: 05, 07", "2020: 03"])
    await expect(card).toContainText("Securities holdings: 0 months not found.")
  })

  test("a partial run names the listing it couldn't read and the files not stored", async ({
    page,
  }) => {
    await seedLatestKseiRun(PARTIAL)
    await page.goto(KSEI)
    const card = lastRunCard(page)
    await expect(card).toContainText("Partial")
    await expect(stat(card, "Not stored")).toHaveText("1")
    await expect(
      card.getByRole("list", { name: "Listings not read" })
    ).toHaveText(`Securities holdings: ${LISTING_ERROR}`)
    await expect(card).toContainText(
      "1 report could not be stored. The next run retries it."
    )
    await expect(
      card.getByRole("list", { name: "Not stored" }).getByRole("listitem")
    ).toHaveText(["StatisEfek20261030.txt.zip"])
  })

  test("a failed run shows its error", async ({ page }) => {
    await seedLatestKseiRun(FAILED)
    await page.goto(KSEI)
    const alert = lastRunCard(page).getByRole("alert")
    await expect(lastRunCard(page)).toContainText("Failed")
    await expect(alert).toContainText(`Run failed: ${FAILED.error}`)
  })

  test("Run now is disabled while the latest run is running", async ({
    page,
  }) => {
    // In progress only while its start is within START_WINDOW_MS: the Test
    // stage holds no Workflow instance for it.
    await seedLatestKseiRun(
      runAgo(0, {
        finishedAt: null,
        outcome: "running",
        reportsAdded: 0,
        newVersions: 0,
        reportsChecked: 0,
        md5Mismatches: [],
      })
    )
    await page.goto(KSEI)
    const card = lastRunCard(page)
    await expect(card).toContainText("Running")
    await expect(card).toContainText("A run is in progress")
    await expect(card.getByRole("button", { name: "Run now" })).toBeDisabled()
    await expect(
      card.getByRole("button", { name: "Deep backfill" })
    ).toBeDisabled()
  })

  test("the coverage shows held, not found and never looked for per kind", async ({
    page,
  }) => {
    // Newer than DEEP, so the coverage reads this run's months not found.
    const started = Math.floor(Date.now() / 1000) * 1000
    const id = `deep-${started}`
    await seedKseiRun({
      ...DEEP,
      id,
      startedAt: new Date(started).toISOString(),
      finishedAt: new Date(started + 60_000).toISOString(),
      deep: {
        foundFromSeed: [],
        foundByProbing: [],
        monthsNotFound: {
          "securities-statistics": ["2018-12", "2019-01"],
          "securities-holdings": ["2019-01", "2020-12"],
        },
        // Its months are neither found nor not found.
        probeFailures: [
          { kind: "securities-holdings", year: 2021, message: "timed out" },
        ],
      },
    })

    await page.goto(KSEI)
    await expect(
      page.getByRole("region", { name: "Coverage", exact: true })
    ).toContainText(`Not found by the latest Deep backfill, ${id}, finished`)
    const statistics = coverage(page, "Securities statistics")
    const holdings = coverage(page, "Securities holdings")
    await expect(months(statistics, 2018)).toHaveText([
      ...BEFORE_FIRST,
      "Held",
      "Not found",
    ])
    await expect(months(statistics, 2019)).toHaveText([
      "Not found",
      ...never(11),
    ])
    await expect(months(holdings, 2019)).toHaveText([
      "Not found",
      NEVER,
      "Held",
      ...never(9),
    ])
    await expect(months(holdings, 2020)).toHaveText([...never(11), "Not found"])
    await expect(months(holdings, 2021)).toHaveText(never(12))
    await expect(cellsIn(statistics, "Not found")).toHaveCount(2)
    await expect(cellsIn(holdings, "Not found")).toHaveCount(2)
    await expect(cellsIn(statistics, "Held")).toHaveCount(3)
    await expect(cellsIn(holdings, "Held")).toHaveCount(1)
  })

  // Last: its Securities holdings reports would change the totals and
  // coverage above.
  // Its parse writes the Test stage's one HoldingsDb, which
  // stocks.spec.ts seeds and reads, unserialized: it replaces only KSEI's
  // 2026-09-30 and 2026-10-30, whose BBCA rows equal that spec's seed, and
  // its Parse coverage check accepts the mark that seed leaves after it.
  test("Parse now parses the held Securities holdings reports", async ({
    page,
  }) => {
    await seedKseiHoldingsFixture("BalanceposEfek20260930.zip")
    await seedKseiHoldingsFixture("BalanceposEfek20261030.zip")

    await page.goto(KSEI)
    const card = parseRunCard(page)
    await expect(card).toContainText("No KSEI parse run has happened yet.")
    await expect(card).toContainText(
      /Production runs at 11:00 WIB\. Next: \w{3} \d{2}, 11:00 WIB\./
    )
    await card.getByRole("button", { name: "Parse now" }).click()
    await expect(card).toContainText(/Started admin-\d+\./)

    // The run ends on its own; the page shows it once reloaded.
    await expect(async () => {
      await page.reload()
      await expect(parseRunCard(page)).toContainText("Complete", {
        timeout: 1000,
      })
    }).toPass({ timeout: 30_000 })
    await expect(stat(parseRunCard(page), "Months parsed")).toHaveText("2")
    await expect(stat(parseRunCard(page), "Parse failures")).toHaveText("0")
    await expect(
      parseRunCard(page).getByRole("button", { name: "Parse now" })
    ).toBeEnabled()

    // Stale when stocks.spec.ts's seed, which holds both months under its own
    // SHA-256, lands after the parse.
    const parseCoverage = page
      .getByRole("region", { name: "Parse coverage", exact: true })
      .getByRole("table", { name: "Securities holdings parse coverage" })
    await expect(
      parseCoverage.getByRole("button", {
        name: /^September 2026: (Parsed|Stale) /,
      })
    ).toBeVisible()
    await expect(
      parseCoverage.getByRole("button", {
        name: /^October 2026: (Parsed|Stale) /,
      })
    ).toBeVisible()
  })
})

// This seeds runs without changing the last run, and
// no deep finds, so it runs beside the serial tests above.
test.describe("an admin's KSEI archive history", () => {
  test.use({ storageState: ADMIN.storageState })

  test("the day log lists the past 30 days' runs by day, quiet days folded together, and opens any of them", async ({
    page,
  }) => {
    const stored = { reportsAdded: 4, newVersions: 0 }
    const nothing = { reportsAdded: 0, newVersions: 0, md5Mismatches: [] }
    // Its plan failed, so it has no finds for the coverage to read.
    const deepStart = runAgo(1 * DAY, {}).startedAt
    const deep = runAgo(1 * DAY, {
      id: `deep-${Date.parse(deepStart)}`,
      trigger: "deep",
      startedAt: deepStart,
      outcome: "failed",
      ...nothing,
      error: "Neither KSEI listing could be read.",
    })
    // No longer the last run: the serial tests above each claim it.
    const partial = runAgo(2 * DAY, {
      ...PARTIAL,
      ...stored,
      id: `admin-${Date.parse(deepStart) - DAY}`,
      startedAt: new Date(Date.parse(deepStart) - DAY).toISOString(),
      finishedAt: new Date(Date.parse(deepStart) - DAY + 60_000).toISOString(),
    })
    const differs = runAgo(3 * DAY, { ...stored, md5Mismatches: ["A.zip"] })
    // Days no other test seeds a run in.
    const quiet = [10, 11, 12].map((days) => runAgo(days * DAY, nothing))
    const old = runAgo(40 * DAY, {})
    for (const run of [old, ...quiet, differs, partial, deep])
      await seedKseiRun(run)

    await page.goto(KSEI)
    const log = page.getByRole("region", { name: "Day log" })
    const row = ({ startedAt }: { readonly startedAt: string }) =>
      log.getByRole("listitem").filter({
        has: page.locator(`time[datetime="${startedAt}"]`),
      })
    await expect(row(deep)).toContainText(/Deep backfill\s*Failed/)
    await expect(row(partial)).toContainText(
      /Archive run\s*Partial\s*Stored 4 reports, 1 not stored, 1 listing not read/
    )
    await expect(row(differs)).toContainText(
      /Complete\s*Stored 4 reports, 1 MD5 differs/
    )
    await expect(row(old)).toHaveCount(0)
    await expect(log.getByRole("button", { name: /Show all/ })).toHaveCount(0)

    // Three quiet days are one line.
    const fold = log.getByRole("button", {
      name: /^3 days, 3 runs, nothing new from/,
    })
    await expect(fold).toBeEnabled()
    await expect(fold).toHaveAttribute("aria-expanded", "false")
    for (const run of quiet) await expect(row(run)).toHaveCount(0)
    await fold.press("Enter")
    await expect(fold).toHaveAttribute("aria-expanded", "true")
    for (const run of quiet) await expect(row(run)).toContainText("Nothing new")

    const open = async (run: SeededKseiRun) => {
      const opener = row(run).getByRole("button").first()
      await opener.press("Enter")
      await expect(opener).toHaveAttribute("aria-expanded", "true")
      await expect(opener).toBeFocused()
    }
    await open(partial)
    const detail = log.getByRole("region", {
      name: `Archive run ${partial.id} detail`,
    })
    await expect(detail).toContainText(/Started by\s*An admin/)
    await expect(detail).toContainText(/Reports added\s*4/)
    await expect(
      detail.getByRole("list", { name: "Not stored" }).getByRole("listitem")
    ).toHaveText(["StatisEfek20261030.txt.zip"])
    await expect(
      detail.getByRole("list", { name: "Listings not read" })
    ).toHaveText(`Securities holdings: ${LISTING_ERROR}`)
    await open(differs)
    await expect(
      log
        .getByRole("region", { name: `Archive run ${differs.id} detail` })
        .getByRole("list", { name: "MD5 differs" })
    ).toHaveText("A.zip")
    await open(deep)
    await expect(
      log.getByRole("region", { name: `Deep backfill ${deep.id} detail` })
    ).toContainText("Neither KSEI listing could be read.")

    await log.getByRole("button", { name: "Not complete" }).click()
    await expect(row(deep)).toBeVisible()
    await expect(detail).toBeVisible()
    await expect(row(differs)).toHaveCount(0)
    await log.getByRole("button", { name: "Parse", exact: true }).click()
    await expect(row(partial)).toHaveCount(0)
    await log.getByRole("button", { name: "Archive", exact: true }).click()
    for (const run of [deep, partial, differs, ...quiet])
      await expect(row(run)).toBeVisible()

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(detail).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(390)
  })
})
