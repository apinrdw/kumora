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

const ABOVE_5 = "Holders above 5%"
const ABOVE_1 = "Holders above 1%"
const INVESTOR_TYPE = "Holdings by investor type"
const CLASSIFICATION = "Holdings by investor classification"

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

// A job's row, its notes and its opened detail, by the job's name.
const jobRow = (page: Page, name: string) =>
  page.getByRole("rowgroup", { name, exact: true })

const archiveRunRow = (page: Page) => jobRow(page, "Archive run")

// The item of Needs attention whose title matches.
const attention = (page: Page, title: string | RegExp) =>
  page
    .getByRole("region", { name: "Needs attention" })
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: title, level: 3 }) })

// Any item of the last archive run.
const ARCHIVE_ITEM =
  /^The archive run|reports? could not be stored|of an unknown kind$/

// The line that opens the page: the status, then why.
const status = (page: Page) =>
  page
    .getByRole("paragraph")
    .filter({ hasText: /^(Current|Waiting|Needs attention|Nothing archived)$/ })

// The status while a problem is listed: no report is archived until the report
// kinds' tests store theirs.
const PROBLEM_STATUS = /^(Needs attention|Nothing archived)$/

// Opens a kind's row, unless it's open.
const openKind = async (page: Page, kind: string) => {
  const trigger = jobRow(page, kind).getByRole("button", {
    name: kind,
    exact: true,
  })
  // A press before the page hydrates does nothing.
  await expect(async () => {
    if ((await trigger.getAttribute("aria-expanded")) !== "true")
      await trigger.click()
    await expect(trigger).toHaveAttribute("aria-expanded", "true", {
      timeout: 500,
    })
  }).toPass()
}

// A month's (or a daily kind's day's) mark in an opened kind's grid, by its
// name: the month or day, then the mark's label.
const parseCoverageMark = (page: Page, kind: string, name: RegExp) =>
  jobRow(page, kind)
    .getByRole("table", { name: `${kind} parse coverage` })
    .getByRole("button", { name })

// The page's own width its three panes start at, px: PANES in
// apps/dashboard/src/components/admin/archive/panes.tsx, 180rem.
const PANES_FROM = 2880

// The page's three panes, at 5120 px.
const openPanes = async (page: Page) => {
  await page.setViewportSize({ width: 5120, height: 1440 })
  await page.goto(SHAREHOLDING)
  const kinds = page.getByRole("region", { name: "Report kinds" })
  // No row opens once the hydrated page has measured itself.
  await expect(kinds.locator("button[aria-expanded]")).toHaveCount(0)
  return {
    kinds,
    parseCoverage: page.getByRole("region", { name: "Parse coverage" }),
    log: page.getByRole("region", { name: "Day log" }),
    grid: (kind: string) =>
      page.getByRole("table", { name: `${kind} parse coverage` }),
    footer: page.getByText(/^The archive holds \d+ reports/),
  }
}

const boxOf = async (locator: Locator) => {
  const box = await locator.boundingBox()
  if (box === null) throw new Error(`${locator.toString()} isn't shown`)
  return box
}

// What scrolls sideways: the page, or any part of it that can.
const sidewaysScrollers = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("*")]
      .filter(
        (element) =>
          element.scrollWidth > element.clientWidth + 1 &&
          (element === document.documentElement ||
            /auto|scroll/.test(getComputedStyle(element).overflowX))
      )
      .map((element) => element.outerHTML.slice(0, 120))
  )

// Presses the kind's Parse now, the first on this stage, and waits for the
// run to end Complete.
const parseFirst = async (page: Page, kind: string) => {
  const row = jobRow(page, kind)
  await expect(row).toContainText("Never")
  await row.getByRole("button", { name: "Parse now" }).click()
  await expect(row).toContainText(/Started admin-\d+\./)
  // The run ends on its own, and the page follows it there.
  await expect(row).toContainText("Complete", { timeout: 30_000 })
  await expect(row.getByRole("button", { name: "Parse now" })).toBeEnabled()
  await expect(attention(page, new RegExp(`^${kind}: `))).toHaveCount(0)
}

test.describe("a member", () => {
  test.use({ storageState: MEMBER.storageState })

  test("gets no Shareholding archive entry and the not-found page", async ({
    page,
  }) => {
    const response = await page.goto(SHAREHOLDING)
    expect(response?.status()).toBe(404)
    await expect(
      page.getByRole("heading", { name: "Page not found" })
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

  test("a complete run shows its outcome, start and result", async ({
    page,
  }) => {
    await seedLatestRun(COMPLETE)
    await page.goto(`${DASHBOARD}/account`)
    await page.getByRole("link", { name: "Shareholding archive" }).click()
    await expect(page).toHaveURL(SHAREHOLDING)
    await expect(page).toHaveTitle("Shareholding archive · KUMORA Terminal")
    await expect(
      page.getByRole("heading", { name: "Shareholding archive", level: 1 })
    ).toBeVisible()
    const row = archiveRunRow(page)
    await expect(row).toContainText("Complete")
    await expect(row).toContainText("Nov 14, 20:00 WIB")
    await expect(row).toContainText(
      "2 added, 1 new version, 147 checked, 0 not stored"
    )
    // A classification parse run parses, not the archive run.
    await expect(row).not.toContainText("parsed")
    // The Test stage runs no schedule, so none of its runs is to come or
    // missed.
    await expect(page.getByText(/This stage runs no schedule\.$/)).toBeVisible()
    await expect(page.getByRole("list", { name: "Still to come" })).toHaveCount(
      0
    )
    await expect(attention(page, /scheduled .* run/)).toHaveCount(0)
    await expect(row.getByRole("button", { name: "Run now" })).toBeEnabled()
    // Another spec's parse run or the sector run may ask for attention
    // meanwhile; this run doesn't.
    await expect(status(page)).toBeVisible()
    await expect(attention(page, ARCHIVE_ITEM)).toHaveCount(0)
  })

  test("a partial run lists the URLs not stored and the other reports", async ({
    page,
  }) => {
    await seedLatestRun(PARTIAL)
    await page.goto(SHAREHOLDING)
    const row = archiveRunRow(page)
    await expect(row).toContainText("Partial")
    await expect(row).toContainText("1 not stored")
    await expect(status(page)).toHaveText(PROBLEM_STATUS)
    const notStored = attention(page, "1 report could not be stored")
    await expect(notStored).toContainText(
      "Archive run, Nov 14, 20:00 WIB. The next run retries it."
    )
    await expect(
      notStored.getByRole("list", { name: "Not stored" }).getByRole("listitem")
    ).toHaveText([NOT_STORED])
    await expect(
      notStored.getByRole("button", { name: "Run now Archive run" })
    ).toBeEnabled()
    await expect(row.getByRole("button", { name: "Run now" })).toBeEnabled()
    const unknown = attention(page, "IDX listed 1 report of an unknown kind")
    await expect(
      unknown.getByRole("list", { name: "Archived under other" })
    ).toContainText(`Laporan Kepemilikan Lainnya ${OTHER}`)
    await expect(unknown.getByRole("button")).toHaveCount(0)

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(notStored.getByRole("button")).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(390)
  })

  test("a failed run shows its error", async ({ page }) => {
    await seedLatestRun(FAILED)
    await page.goto(SHAREHOLDING)
    const row = archiveRunRow(page)
    await expect(row).toContainText("Failed")
    await expect(status(page)).toHaveText(PROBLEM_STATUS)
    const item = attention(page, "The archive run failed")
    await expect(item).toContainText(`${FAILED.error}`)
    await expect(item).toContainText("The next run will try again.")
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
    const row = archiveRunRow(page)
    await expect(row).toContainText("1 added")
    await expect(row).not.toContainText("parsed")
    await expect(
      attention(page, "1 report could not be stored")
    ).not.toContainText("parsed")
  })

  test("a failed run stays listed while its rerun runs, and Run now is disabled in both places", async ({
    page,
  }) => {
    // Newer than any run another spec seeds beside these, so the last
    // finished one.
    await seedRun(
      runAgo(120_000, {
        outcome: "failed",
        reportsAdded: 0,
        newVersions: 0,
        error: FAILED.error,
      })
    )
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
    const row = archiveRunRow(page)
    await expect(row).toContainText("Running")
    await expect(row).toContainText("A run is in progress")
    await expect(row.getByRole("button", { name: "Run now" })).toBeDisabled()
    await expect(status(page)).toHaveText(PROBLEM_STATUS)
    await expect(
      page.getByText(/An archive run\b.* in progress\./)
    ).toBeVisible()
    const item = attention(page, "The archive run failed")
    await expect(item).toContainText(`${FAILED.error}`)
    await expect(item.getByRole("button", { name: "Run now" })).toBeDisabled()
    await expect(item).toContainText("A run is in progress")
  })

  test("the page follows a running run to its end, with what is open left open", async ({
    page,
  }) => {
    const running = runAgo(0, {
      finishedAt: null,
      outcome: "running",
      reportsAdded: 0,
      newVersions: 0,
      reportsChecked: 0,
    })
    await seedLatestRun(running)
    await page.goto(SHAREHOLDING)
    const row = archiveRunRow(page)
    await expect(row).toContainText("Running")
    await openKind(page, ABOVE_1)
    const log = page.getByRole("region", { name: "Day log" })
    await log.getByRole("button", { name: "Not complete" }).click()
    const logged = log
      .getByRole("button")
      .filter({ has: page.locator(`time[datetime="${running.startedAt}"]`) })
    await logged.press("Enter")
    const detail = log.getByRole("region", {
      name: `Archive run ${running.id} detail`,
    })
    await expect(detail).toContainText(/Counts\s*Recorded when it ends/)
    // Its time so far goes up as the page refreshes.
    const took = detail.getByText(/^Running for/)
    const before = await took.textContent()
    await expect(took).not.toHaveText(before ?? "", { timeout: 15_000 })
    const runNow = row.getByRole("button", { name: "Run now" })
    await expect(runNow).toBeDisabled()
    await expect(logged).toBeFocused()

    await seedLatestRun({
      ...COMPLETE,
      id: running.id,
      trigger: "admin",
      startedAt: running.startedAt,
      finishedAt: new Date(
        Date.parse(running.startedAt) + 72_000
      ).toISOString(),
    })
    await expect(row).toContainText("Complete", { timeout: 15_000 })
    await expect(runNow).toBeEnabled()
    await expect(
      page.getByRole("status").filter({
        hasText:
          "Archive run ended, complete: Stored 2 reports and 1 new version.",
      })
    ).toHaveCount(1)
    await expect(detail).toContainText(/Took\s*1 min 12 s/)
    await expect(detail).toContainText(/Reports added\s*2/)
    await expect(logged).toBeFocused()
    await expect(
      log.getByRole("button", { name: "Not complete" })
    ).toHaveAttribute("aria-pressed", "true")
    await expect(page).toHaveURL(`${SHAREHOLDING}?runs=not-complete`)
    await expect(
      jobRow(page, ABOVE_1).getByRole("button", { name: ABOVE_1, exact: true })
    ).toHaveAttribute("aria-expanded", "true")
    await expect(logged).toBeInViewport()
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
    // Starts are whole seconds of a clock that moves between these, so runs
    // of one day stand seconds apart.
    const partial = runAgo(1 * DAY, {
      outcome: "partial",
      reportsAdded: 4,
      newVersions: 0,
      notStored: [NOT_STORED],
    })
    const complete = runAgo(2 * DAY, { reportsAdded: 3, newVersions: 2 })
    const quiet = runAgo(2 * DAY + 5000, { reportsAdded: 0, newVersions: 0 })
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
      1 * DAY + 5000,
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
    await fold.press("Enter")
    await expect(fold).toHaveAttribute("aria-expanded", "true")
    await expect(row(quiet)).toContainText("Nothing new")

    const notComplete = log.getByRole("button", { name: "Not complete" })
    await notComplete.click()
    await expect(page).toHaveURL(`${SHAREHOLDING}?runs=not-complete`)
    await expect(row(partial)).toBeVisible()
    await expect(row(failed)).toBeVisible()
    await expect(row(complete)).toHaveCount(0)
    // Its URL opens on the same filter.
    await page.reload()
    await expect(notComplete).toHaveAttribute("aria-pressed", "true")
    await expect(notComplete).toBeEnabled()
    await expect(row(partial)).toBeVisible()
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

test.describe("an admin's opened run", () => {
  test.use({ storageState: ADMIN.storageState })

  test("a partial run that is no longer the last opens by keyboard to its full result, beside a parse run", async ({
    page,
  }) => {
    const partial = runAgo(5 * DAY, {
      outcome: "partial",
      reportsAdded: 4,
      newVersions: 0,
      notStored: [NOT_STORED],
      other: PARTIAL.other,
    })
    const { id, trigger, startedAt, finishedAt, error } = runAgo(
      5 * DAY - 2000,
      {}
    )
    const parse = {
      id,
      trigger,
      startedAt,
      finishedAt,
      outcome: "partial" as const,
      error,
      monthsParsed: 2,
      parseFailures: [{ date: "2026-10-30", message: "No header row" }],
    }
    await seedRun(partial)
    await seedRun(runAgo(5 * DAY - 4000, { reportsAdded: 1 }))
    await seedAbove1ParseRun(parse)

    await page.goto(SHAREHOLDING)
    const log = page.getByRole("region", { name: "Day log" })
    const open = async ({ startedAt: start }: { startedAt: string }) => {
      const run = log
        .getByRole("button")
        .filter({ has: page.locator(`time[datetime="${start}"]`) })
      await expect(run).toBeEnabled()
      await expect(run).toHaveAttribute("aria-expanded", "false")
      await run.press("Enter")
      await expect(run).toHaveAttribute("aria-expanded", "true")
      await expect(run).toBeFocused()
    }
    await open(partial)
    const detail = log.getByRole("region", {
      name: `Archive run ${partial.id} detail`,
    })
    await expect(detail).toContainText(/Started by\s*An admin/)
    await expect(detail).toContainText(/Took\s*1 min 0 s/)
    await expect(detail).toContainText(/Reports added\s*4/)
    await expect(
      detail.getByRole("list", { name: "Not stored" }).getByRole("listitem")
    ).toHaveText([NOT_STORED])
    await expect(
      detail.getByRole("list", { name: "Under other" })
    ).toContainText(`Laporan Kepemilikan Lainnya ${OTHER}`)

    await open(parse)
    const parseDetail = log.getByRole("region", {
      name: `Above-1% parse run ${parse.id} detail`,
    })
    await expect(parseDetail).toContainText(/Months parsed\s*2/)
    await expect(
      parseDetail.getByRole("list", { name: "Parse failures" })
    ).toContainText("2026-10-30: No header row")

    // Both stay open over a filter that keeps them.
    await log.getByRole("button", { name: "Not complete" }).click()
    await expect(detail).toBeVisible()
    await expect(parseDetail).toBeVisible()

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(detail).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(390)
  })
})

// Serial, and the only spec writing reports/, so the totals are
// exact before the parse runs store reports into stocks-holdings.spec.ts's
// HoldingsDb, unserialized: classification as Dec 2025, before its months, from a file
// without BBCA, whose first month that spec checks; investor-type's AADI as
// seeded there, TRUE never opened; Parse coverage taking that seed's mark
// (apinrdw/kumora#404, #405); above-1%'s unseeded Feb and Apr 2026; above-5%'s
// 20 Nov 2026, which no other spec reads.
test.describe.serial("an admin's report kinds and parse runs", () => {
  test.use({ storageState: ADMIN.storageState })

  test("each kind's row gives its newest date and held dates, and the footer the total", async ({
    page,
  }) => {
    await seedReport("above-5/2026-11-13", "a".repeat(64), 1_200)
    // A second version of a report is the same date held.
    await seedReport("above-5/2026-11-13", "b".repeat(64), 1_300)
    // Of no kind a parse run below reads: its bytes would fail to parse.
    await seedReport("other/2026-10-31", "c".repeat(64), 2_400)

    await page.goto(SHAREHOLDING)
    // Nothing has parsed the stored day, whatever another spec's run asks.
    await expect(status(page)).toHaveText(/^(Waiting|Needs attention)$/)
    await expect(
      page.getByText(
        /1 day of Holders above 5% is stale or not parsed yet\. Parse now takes it\. This stage runs no schedule\./
      )
    ).toBeVisible()
    const held = jobRow(page, ABOVE_5).getByRole("cell")
    await expect(held.nth(0)).toHaveText(/2026-11-13$/)
    await expect(held.nth(1)).toHaveText(/1 day$/)
    for (const kind of [ABOVE_1, INVESTOR_TYPE, CLASSIFICATION]) {
      const none = jobRow(page, kind).getByRole("cell")
      for (const cell of [0, 1, 2])
        await expect(none.nth(cell)).toHaveText(/—$/)
      await expect(none.nth(3)).toHaveText(/Never$/)
    }
    await openKind(page, ABOVE_1)
    await expect(jobRow(page, ABOVE_1)).toContainText(
      `No ${ABOVE_1} report is archived yet.`
    )
    // 4,900 bytes of files and three 77-byte records.
    await expect(
      page.getByText(
        "The archive holds 3 reports, 5.1 KB. 1 report is under Other."
      )
    ).toBeVisible()
  })

  test("Parse now parses the held classification reports", async ({ page }) => {
    await seedReportFixture(
      "investor-classification",
      "classification-2026-03-31-no-bbca.xlsx",
      "2025-12-31"
    )

    await page.goto(SHAREHOLDING)
    await parseFirst(page, CLASSIFICATION)
    // Not parsed yet when a seed of the stocks-*.spec.ts files, which all lack
    // the month, lands after the parse.
    await openKind(page, CLASSIFICATION)
    await expect(
      parseCoverageMark(
        page,
        CLASSIFICATION,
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
    await parseFirst(page, INVESTOR_TYPE)
    // Stale when stocks-holdings.spec.ts's seed, which holds the month under its
    // own SHA-256, lands after the parse.
    await openKind(page, INVESTOR_TYPE)
    await expect(
      parseCoverageMark(page, INVESTOR_TYPE, /^November 2025: (Parsed|Stale) /)
    ).toBeVisible()
  })

  test("Parse now parses the held above-1% reports, and their months show", async ({
    page,
  }) => {
    await seedReportFixture("above-1", "above-1-2026-02-27.xlsx", "2026-02-27")
    await seedReportFixture("above-1", "above-1-2026-04-30.xlsx", "2026-04-30")

    await page.goto(SHAREHOLDING)
    await parseFirst(page, ABOVE_1)
    const held = jobRow(page, ABOVE_1).getByRole("cell")
    await expect(held.nth(0)).toHaveText(/2026-04-30$/)
    await expect(held.nth(1)).toHaveText(/2 months$/)
    await openKind(page, ABOVE_1)
    for (const month of ["February", "April"])
      await expect(
        parseCoverageMark(page, ABOVE_1, new RegExp(`^${month} 2026: `))
      ).toBeVisible()
    // The month between them, which the archive lacks.
    await parseCoverageMark(page, ABOVE_1, /^March 2026: Missing$/).click()
    await expect(
      page.getByRole("region", { name: `${ABOVE_1} month detail` })
    ).toContainText(/Deadline\s*Apr 07, 20:00 WIB archive run/)
    await expect(
      parseCoverageMark(page, ABOVE_1, /^January 2026: /)
    ).toHaveCount(0)
  })

  test("Parse now parses the held above-5% reports by the day", async ({
    page,
  }) => {
    // 20 Nov 2026 trimmed to BIKE, whose counts its accounts resolve without
    // listed shares.
    await seedReportFixture("above-5", "above-5-republished.xlsx", "2026-11-20")

    await page.goto(SHAREHOLDING)
    await parseFirst(page, ABOVE_5)
    // The day is a square in November's row; selecting it shows its detail.
    await openKind(page, ABOVE_5)
    await parseCoverageMark(page, ABOVE_5, /^20 November 2026: Parsed /).click()
    await expect(
      page.getByRole("region", { name: `${ABOVE_5} day detail` })
    ).toContainText(/Stocks\s*1/)
  })

  test("the keyboard opens a row and reaches its grid, and leaves another open", async ({
    page,
  }) => {
    await page.goto(SHAREHOLDING)
    await openKind(page, ABOVE_1)
    const trigger = jobRow(page, ABOVE_5).getByRole("button", {
      name: ABOVE_5,
      exact: true,
    })
    await trigger.press("Enter")
    await expect(trigger).toHaveAttribute("aria-expanded", "true")
    await expect(trigger).toBeFocused()
    // Past the row's Parse now, into its grid.
    await page.keyboard.press("Tab")
    await page.keyboard.press("Tab")
    await expect(
      jobRow(page, ABOVE_5)
        .getByRole("button", { name: /^\d+ November 2026: / })
        .first()
    ).toBeFocused()
    await trigger.press("Space")
    await expect(trigger).toHaveAttribute("aria-expanded", "false")
    await expect(
      jobRow(page, ABOVE_1).getByRole("table", {
        name: `${ABOVE_1} parse coverage`,
      })
    ).toBeVisible()
  })

  test("a 5120 px window has three panes, tabbed through in order", async ({
    page,
  }) => {
    const { kinds, parseCoverage, log, grid, footer } = await openPanes(page)

    // Side by side, every grid open in the middle one.
    const lefts: Array<number> = []
    for (const pane of [kinds, parseCoverage, log]) {
      const { x, width } = await boxOf(pane)
      lefts.push(x)
      expect(width).toBeGreaterThan(1200)
    }
    expect(lefts).toEqual([...lefts].sort((a, b) => a - b))
    expect(new Set(lefts).size).toBe(3)
    for (const kind of [ABOVE_5, ABOVE_1, INVESTOR_TYPE, CLASSIFICATION]) {
      await expect(grid(kind)).toHaveCount(1)
      await expect(parseCoverage.locator(grid(kind))).toBeVisible()
      await expect(kinds.getByRole("heading", { name: kind })).toBeVisible()
    }
    await expect(page.getByRole("list", { name: "Legend" })).toHaveCount(1)
    expect((await boxOf(footer)).x).toBe(lefts[0])
    expect(await sidewaysScrollers(page)).toEqual([])

    // The tab order follows the panes.
    await jobRow(page, "Sectors").getByRole("button").last().focus()
    await page.keyboard.press("Tab")
    await expect(grid(ABOVE_5).getByRole("button").first()).toBeFocused()
    await grid(CLASSIFICATION).getByRole("button").last().focus()
    await page.keyboard.press("Tab")
    await expect(
      log.getByRole("button", { name: "All", exact: true })
    ).toBeFocused()
  })

  test("a 5120 px window keeps what is open when it narrows to one column", async ({
    page,
  }) => {
    const failed = runAgo(2000, {
      outcome: "failed",
      reportsAdded: 0,
      newVersions: 0,
      error: FAILED.error,
    })
    await seedRun(failed)
    const { parseCoverage, log, grid, footer } = await openPanes(page)

    // An opened cell and an opened run.
    await grid(ABOVE_1)
      .getByRole("button", { name: /^April 2026: / })
      .click()
    const cellDetail = page.getByRole("region", {
      name: `${ABOVE_1} month detail`,
    })
    await expect(parseCoverage.locator(cellDetail)).toBeVisible()
    await log.getByRole("button", { name: "Not complete" }).click()
    await log
      .getByRole("button")
      .filter({ has: page.locator(`time[datetime="${failed.startedAt}"]`) })
      .press("Enter")
    const runDetail = log.getByRole("region", {
      name: `Archive run ${failed.id} detail`,
    })
    await expect(runDetail).toContainText(`${FAILED.error}`)
    expect(await sidewaysScrollers(page)).toEqual([])

    // What the window is wider than the page by.
    const outside = await page
      .getByRole("main")
      .evaluate(
        (main) =>
          window.innerWidth -
          main.clientWidth +
          parseFloat(getComputedStyle(main).paddingLeft) * 2
      )
    const keepsWhatIsOpen = async () => {
      await expect(cellDetail).toHaveCount(1)
      await expect(cellDetail).toBeVisible()
      await expect(runDetail).toBeVisible()
      await expect(
        log.getByRole("button", { name: "Not complete" })
      ).toHaveAttribute("aria-pressed", "true")
      await expect(page).toHaveURL(`${SHAREHOLDING}?runs=not-complete`)
    }
    await page.setViewportSize({ width: PANES_FROM + outside, height: 1440 })
    await expect(parseCoverage).toBeVisible()
    expect(await sidewaysScrollers(page)).toEqual([])
    await keepsWhatIsOpen()
    for (const width of [PANES_FROM - 1 + outside, 2560, 1440, 1024]) {
      await page.setViewportSize({ width, height: 1440 })
      await expect(parseCoverage).toHaveCount(0)
      await keepsWhatIsOpen()
      await expect(jobRow(page, ABOVE_1).locator(cellDetail)).toBeVisible()
      await expect(
        jobRow(page, ABOVE_1).getByRole("button", {
          name: ABOVE_1,
          exact: true,
        })
      ).toHaveAttribute("aria-expanded", "true")
      await expect(grid(ABOVE_5)).toHaveCount(0)
      const above = await boxOf(log)
      expect((await boxOf(footer)).y).toBeGreaterThan(above.y + above.height)
      expect(await sidewaysScrollers(page)).toEqual([])
    }
    await page.setViewportSize({ width: 5120, height: 1440 })
    await expect(parseCoverage.locator(cellDetail)).toBeVisible()
    await keepsWhatIsOpen()
  })

  test("a phone stacks each row under its labels with no sideways scroll", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(SHAREHOLDING)
    for (const kind of [ABOVE_5, ABOVE_1, INVESTOR_TYPE, CLASSIFICATION])
      await openKind(page, kind)
    for (const label of ["Newest report", "Held", "Last parse run"])
      await expect(
        jobRow(page, ABOVE_5).getByText(label, { exact: true })
      ).toBeVisible()
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth
      )
    ).toBe(0)
    // The day grid scrolls inside its panel.
    expect(
      await jobRow(page, ABOVE_5)
        .getByRole("table", { name: `${ABOVE_5} parse coverage` })
        .evaluate((table) => {
          const scroller = table.parentElement
          return scroller === null
            ? 0
            : scroller.scrollWidth - scroller.clientWidth
        })
    ).toBeGreaterThan(0)
  })
})
