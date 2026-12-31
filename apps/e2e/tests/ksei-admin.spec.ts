import type { Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { ADMIN, DASHBOARD, MEMBER } from "../support/accounts"
import { wibDate } from "../support/clock"
import {
  seedKseiHoldingsFixture,
  seedKseiReport,
  seedKseiRun,
  seedLatestKseiRun,
  seedRejectedKseiHoldings,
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

const DEEP = {
  ...COMPLETE,
  id: "deep-1763089200000",
  trigger: "deep",
  startedAt: "2026-11-14T03:00:00.000Z",
  finishedAt: "2026-11-14T03:42:00.000Z",
  outcome: "partial",
  reportsAdded: 3,
  newVersions: 0,
  md5Mismatches: [],
  deep: {
    foundByProbing: ["BalanceposEfek20190628.zip"],
    monthsNotFound: {
      "securities-statistics": ["2019-05", "2019-07", "2020-03"],
      "securities-holdings": [],
    },
    probeFailures: [
      { kind: "securities-holdings", year: 2021, message: "timed out" },
    ],
  },
} satisfies SeededKseiRun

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

const archiveJob = (page: Page) =>
  page.getByRole("region", { name: "Archive run", exact: true })

const dayLog = (page: Page) => page.getByRole("region", { name: "Day log" })

const parseJob = (page: Page) =>
  page.getByRole("region", { name: "Parse run", exact: true })

const needsAttention = (page: Page) =>
  page.getByRole("region", { name: "Needs attention" })

const status = (page: Page, state: string) =>
  page.getByRole("main").getByText(state, { exact: true })

const wall = (page: Page) =>
  page.getByRole("region", { name: "Months since November 2018" })

const deepBackfill = (page: Page) =>
  wall(page).getByRole("button", { name: "Deep backfill" })

// A month on the wall, as `October 2026`.
const month = (page: Page, name: string) =>
  wall(page).getByRole("button", { name: new RegExp(`^${name}\\.`) })

// Expects the month's button to name both kinds' states.
const expectStates = (
  page: Page,
  name: string,
  statistics: string,
  holdings: string
) =>
  expect(month(page, name)).toHaveAccessibleName(
    `${name}. Securities statistics: ${statistics}. Securities holdings: ${holdings}.`
  )

const NEVER = "Never looked for"

// The last month to end in WIB, as `October 2026`.
const lastEnded = () => {
  const [year, running] = wibDate(Date.now()).split("-").map(Number)
  return new Date(Date.UTC(year ?? 0, (running ?? 0) - 2, 1)).toLocaleString(
    "en-US",
    { month: "long", year: "numeric", timeZone: "UTC" }
  )
}

test.describe("a member", () => {
  test.use({ storageState: MEMBER.storageState })

  test("gets no KSEI archive entry and the not-found page", async ({
    page,
  }) => {
    const response = await page.goto(KSEI)
    expect(response?.status()).toBe(404)
    await expect(
      page.getByRole("heading", { name: "Page not found" })
    ).toBeVisible()
    await expect(page.getByRole("link", { name: "KSEI archive" })).toHaveCount(
      0
    )
  })
})

// Serial, since these tests share the Test stage's KSEI bucket.
// Each last-run test makes its own run the last one, the
// footer line counts all of reports/, and the wall reads all of reports/ and
// the newest Deep backfill with finds. So the footer line and the wall before
// any Deep backfill come first, DEEP and the wall's own Deep backfill after.
test.describe.serial("an admin's KSEI archive", () => {
  test.use({ storageState: ADMIN.storageState })

  test("an empty archive shows Nothing archived with Run now", async ({
    page,
  }) => {
    await page.goto(KSEI)
    await expect(status(page, "Nothing archived")).toBeVisible()
    const main = page.getByRole("main")
    await expect(main).toContainText("Run now stores the reports KSEI lists.")
    await expect(main).toContainText("No KSEI report is archived yet.")
    const runNow = main.getByRole("button", { name: "Run now Archive run" })
    await expect(runNow).toHaveCount(2)
    await expect(runNow.first()).toBeEnabled()
  })

  test("the footer line gives the reports and their size", async ({ page }) => {
    const statistics = "securities-statistics"
    await seedKseiReport(`${statistics}/2026-10-30`, "a".repeat(64), 1_200)
    // A second version of October is no second report.
    await seedKseiReport(`${statistics}/2026-10-30`, "b".repeat(64), 1_300)
    await seedKseiReport(`${statistics}/2026-09-30`, "c".repeat(64), 1_400)

    await page.goto(KSEI)
    // 3,900 bytes of zips and three 77-byte records: 4,131.
    await expect(page.getByRole("main")).toContainText(
      "The archive holds 2 reports, 4.1 KB."
    )
  })

  test("a phone's wall has every month since November 2018, held or never looked for before a deep backfill", async ({
    page,
  }) => {
    await seedKseiReport("securities-statistics/2018-11-30", "d".repeat(64), 10)
    await seedKseiReport("securities-holdings/2019-03-29", "e".repeat(64), 10)

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(KSEI)
    await expect(
      wall(page).getByRole("list", { name: "Months per kind" })
    ).toContainText(/Securities statistics: 3 held, \d+ never looked for\./)
    await expectStates(page, "November 2018", "Held", NEVER)
    await expectStates(page, "December 2018", NEVER, NEVER)
    await expect(month(page, "October 2018")).toHaveCount(0)
    await expectStates(page, "March 2019", NEVER, "Held, not parsed yet")

    // From November 2018's year to the last ended month's, which is selected.
    const last = lastEnded()
    await expect(wall(page).getByRole("rowheader")).toHaveCount(
      Number(last.slice(-4)) - 2018 + 1
    )
    await expect(month(page, last)).toHaveAttribute("aria-pressed", "true")
    await expect(
      wall(page).getByRole("region", { name: last, exact: true })
    ).toBeVisible()

    // Twelve months fit: each a 24px target, and no sideways scroll.
    const months = await wall(page).getByRole("grid").getByRole("button").all()
    for (const button of months) {
      const box = await button.boundingBox()
      expect(box?.width).toBeGreaterThanOrEqual(24)
      expect(box?.height).toBeGreaterThanOrEqual(24)
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true)
  })

  test("a month's panel lists its versions, and the arrow keys move between months", async ({
    page,
  }) => {
    await page.goto(KSEI)
    const october = month(page, "October 2026")
    // Hydrated once a press selects it.
    await expect(async () => {
      await october.click()
      await expect(october).toHaveAttribute("aria-pressed", "true", {
        timeout: 500,
      })
    }).toPass()
    const panel = wall(page).getByRole("region", {
      name: "October 2026",
      exact: true,
    })
    await expect(panel).toContainText("Period end 2026-10-30")
    // Fetched at once, so in the order a parse run picks by.
    await expect(
      panel
        .getByRole("list", { name: "Securities statistics versions" })
        .getByRole("listitem")
    ).toHaveText([
      "Nov 14, 2026, 10:00 WIBaaaaaaaaaaaa1.2 KB",
      "Nov 14, 2026, 10:00 WIBbbbbbbbbbbbb1.3 KB",
    ])
    await expect(panel).toContainText(
      `reports/securities-statistics/2026-10-30/${"a".repeat(64)}.zip`
    )
    await expect(
      panel.getByRole("region", { name: /^Securities holdings/ })
    ).toContainText(
      "This stage runs no schedule. Run now stores it if KSEI lists it."
    )

    await page.keyboard.press("ArrowLeft")
    await expect(month(page, "September 2026")).toBeFocused()
    await page.keyboard.press("ArrowDown")
    await expect(month(page, "September 2025")).toBeFocused()
    await expect(october).toHaveAttribute("aria-pressed", "true")
    await page.keyboard.press("Enter")
    await expect(month(page, "September 2025")).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    // One tab stop.
    await page.keyboard.press("Tab")
    await expect(deepBackfill(page)).toBeFocused()
  })

  test("a wide screen has the wall and the panel side by side, and from 3200px both kinds too", async ({
    page,
  }) => {
    const kinds = wall(page).getByRole("region", { name: /^Securities / })
    const mark = month(page, "November 2018").locator("span").first()
    const boxes = async () => {
      const at = await Promise.all(
        [month(page, "December 2018"), kinds.nth(0), kinds.nth(1), mark].map(
          (each) => each.boundingBox()
        )
      )
      const [last, statistics, holdings, height] = at
      if (!last || !statistics || !holdings || !height)
        throw new Error("the wall is not shown")
      return { last, statistics, holdings, height: height.height }
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(KSEI)
    const desktop = await boxes()
    expect(desktop.statistics.x).toBeGreaterThan(
      desktop.last.x + desktop.last.width
    )
    expect(desktop.holdings.x).toBe(desktop.statistics.x)
    await page.setViewportSize({ width: 5120, height: 1440 })
    const wide = await boxes()
    expect(wide.holdings.x).toBeGreaterThan(
      wide.statistics.x + wide.statistics.width
    )
    expect(wide.holdings.y).toBe(wide.statistics.y)
    expect(wide.height).toBeGreaterThan(desktop.height)
  })

  test("from 2000px the day log is beside the jobs and the wall, 2:1 from 3200px", async ({
    page,
  }) => {
    const footer = page.getByText(/^The archive holds \d+ reports/)
    const boxes = async () => {
      const [job, months, log, end] = await Promise.all(
        [
          page.getByRole("region", { name: "Jobs" }),
          wall(page),
          dayLog(page),
          footer,
        ].map((each) => each.boundingBox())
      )
      if (!job || !months || !log || !end)
        throw new Error("the page is not shown")
      return { job, months, log, end }
    }
    const under = (
      above: { y: number; height: number },
      below: { y: number }
    ) => expect(below.y).toBeGreaterThanOrEqual(above.y + above.height)
    // The log's own height is the page's to scroll, and nothing scrolls
    // sideways.
    const scrollsAsOne = async () => {
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth
        )
      ).toBe(true)
      expect(
        await dayLog(page).evaluate(
          (log) =>
            [log, ...log.querySelectorAll("*")].filter((each) =>
              /auto|scroll/.test(getComputedStyle(each).overflowY)
            ).length
        )
      ).toBe(0)
    }
    const keepsTabOrder = async () => {
      await parseJob(page)
        .getByRole("button", { name: "Parse now Parse run" })
        .focus()
      await page.keyboard.press("Tab")
      await expect(month(page, lastEnded())).toBeFocused()
      await page.keyboard.press("Tab")
      await expect(deepBackfill(page)).toBeFocused()
      await page.keyboard.press("Tab")
      await expect(
        dayLog(page).getByRole("button", { name: "All", exact: true })
      ).toBeFocused()
    }

    await page.setViewportSize({ width: 1999, height: 1200 })
    await page.goto(KSEI)
    await expect(
      dayLog(page).getByRole("button", { name: "All", exact: true })
    ).toBeEnabled()
    for (const width of [390, 1024, 1440, 1999]) {
      await page.setViewportSize({ width, height: 1200 })
      const { job, months, log, end } = await boxes()
      under(job, months)
      under(months, log)
      under(log, end)
      expect(log.x).toBe(months.x)
      expect(log.width).toBe(months.width)
      await scrollsAsOne()
    }
    await keepsTabOrder()

    for (const [width, ratio] of [
      [2000, 1.5],
      [2560, 1.5],
      [3199, 1.5],
      [3200, 2],
      [5120, 2],
    ] as const) {
      await page.setViewportSize({ width, height: 1200 })
      const { job, months, log, end } = await boxes()
      under(job, months)
      expect(months.x).toBe(job.x)
      // From the jobs' top edge, to the window's right edge.
      expect(log.y).toBe(job.y)
      expect(log.x).toBeGreaterThan(months.x + months.width)
      expect(log.x + log.width).toBeGreaterThan(width - 40)
      expect(months.width / log.width).toBeCloseTo(ratio, 1)
      under(months, end)
      under(log, end)
      expect(end.x).toBe(job.x)
      await scrollsAsOne()
    }
    await keepsTabOrder()
  })

  test("a complete run shows in its job, and needs no attention for an MD5 that differs", async ({
    page,
  }) => {
    await seedLatestKseiRun(COMPLETE)
    await page.goto(`${DASHBOARD}/account`)
    await page.getByRole("link", { name: "KSEI archive" }).click()
    await expect(page).toHaveURL(KSEI)
    await expect(page).toHaveTitle("KSEI archive · KUMORA Terminal")
    await expect(
      page.getByRole("heading", { name: "KSEI archive", level: 1 })
    ).toBeVisible()
    // March 2019's seeded holdings aren't parsed yet.
    await expect(status(page, "Waiting")).toBeVisible()
    await expect(page.getByRole("main")).toContainText(
      "March 2019's holdings are stale or not parsed yet. Parse now takes them. This stage runs no schedule."
    )
    // The Test stage has no missed run or late report, whatever the day.
    await expect(needsAttention(page)).toHaveCount(0)
    await expect(page.getByRole("list", { name: "Still to come" })).toHaveCount(
      0
    )
    const job = archiveJob(page)
    await expect(job).toContainText(/Complete\s*Nov 14, 10:00 WIB\s*70 checked/)
    await expect(
      job.getByRole("button", { name: "Run now Archive run" })
    ).toBeEnabled()
    await expect(parseJob(page)).toContainText("Never")
    // The two jobs are side by side.
    const [archive, parse] = await Promise.all([
      job.boundingBox(),
      parseJob(page).boundingBox(),
    ])
    expect(archive?.y).toBe(parse?.y)
  })

  test("Deep backfill asks before it starts", async ({ page }) => {
    await seedLatestKseiRun(COMPLETE)
    await page.goto(KSEI)
    await deepBackfill(page).click()
    const dialog = page.getByRole("dialog", { name: "Start a deep backfill?" })
    await expect(dialog).toContainText(
      "Probes ksei.co.id for each month since November 2018 that the archive lacks and KSEI no longer lists."
    )
    await dialog.getByRole("button", { name: "Cancel" }).click()
    await expect(dialog).toBeHidden()
    await expect(wall(page)).not.toContainText("Started deep-")
  })

  test("a partial Deep backfill lists its failed probe and offers Deep backfill", async ({
    page,
  }) => {
    await seedLatestKseiRun(DEEP)
    await page.goto(KSEI)
    await expect(archiveJob(page)).toContainText(
      /Partial\s*Nov 14, 10:00 WIB\s*Deep backfill/
    )
    const item = needsAttention(page).getByRole("listitem").first()
    await expect(item).toContainText("The Deep backfill was partial")
    await expect(item.getByRole("list", { name: "Probes failed" })).toHaveText(
      "Securities holdings 2021: timed out"
    )
    await item.getByRole("button", { name: "Deep backfill" }).click()
    const dialog = page.getByRole("dialog", { name: "Start a deep backfill?" })
    await dialog.getByRole("button", { name: "Cancel" }).click()
    await expect(item).not.toContainText("Started deep-")
  })

  test("a partial run lists the listing it couldn't read and the files not stored", async ({
    page,
  }) => {
    await seedLatestKseiRun(PARTIAL)
    await page.goto(KSEI)
    await expect(status(page, "Needs attention").first()).toBeVisible()
    await expect(page.getByRole("main")).toContainText("1 thing to look at.")
    await expect(archiveJob(page)).toContainText("Partial")
    const item = needsAttention(page).getByRole("listitem").first()
    await expect(item).toContainText("The archive run was partial")
    await expect(
      item.getByRole("list", { name: "Listings not read" })
    ).toHaveText(`Securities holdings: ${LISTING_ERROR}`)
    await expect(item).toContainText(
      "1 report could not be stored. The next run retries it."
    )
    await expect(
      item.getByRole("list", { name: "Not stored" }).getByRole("listitem")
    ).toHaveText(["StatisEfek20261030.txt.zip"])
    await expect(
      item.getByRole("button", { name: "Run now Archive run" })
    ).toBeEnabled()

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(item).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(390)
  })

  test("a failed run shows its error", async ({ page }) => {
    await seedLatestKseiRun(FAILED)
    await page.goto(KSEI)
    await expect(archiveJob(page)).toContainText("Failed")
    const item = needsAttention(page).getByRole("listitem").first()
    await expect(item).toContainText("The archive run failed")
    await expect(item).toContainText(FAILED.error ?? "")
  })

  test("a problem stays listed and Run now is disabled while a rerun is running", async ({
    page,
  }) => {
    await seedKseiRun(runAgo(120_000, { outcome: "failed", error: "KSEI 405" }))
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
    await expect(page.getByRole("main")).toContainText(
      "1 thing to look at. An archive run is in progress."
    )
    const item = needsAttention(page).getByRole("listitem").first()
    await expect(item).toContainText("KSEI 405")
    const job = archiveJob(page)
    await expect(job).toContainText(/Running.*Running for/)
    for (const place of [job, item]) {
      await expect(place).toContainText("A run is in progress")
      await expect(
        place.getByRole("button", { name: "Run now Archive run" })
      ).toBeDisabled()
    }
    await expect(deepBackfill(page)).toBeDisabled()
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
      md5Mismatches: [],
    })
    await seedLatestKseiRun(running)
    await page.goto(KSEI)
    const job = archiveJob(page)
    await expect(job).toContainText("Running")
    const september = month(page, "September 2025")
    await expect(async () => {
      await september.click()
      await expect(september).toHaveAttribute("aria-pressed", "true", {
        timeout: 500,
      })
    }).toPass()
    const log = dayLog(page)
    const notComplete = log.getByRole("button", { name: "Not complete" })
    await notComplete.click()
    const logged = log
      .getByRole("button")
      .filter({ has: page.locator(`time[datetime="${running.startedAt}"]`) })
    await logged.press("Enter")
    const detail = log.getByRole("region", {
      name: `Archive run ${running.id} detail`,
    })
    await expect(detail).toContainText(/Counts\s*Recorded when it ends/)
    // Its time so far goes up as the page refreshes.
    const took = job.getByText(/^Running for/)
    const before = await took.textContent()
    await expect(took).not.toHaveText(before ?? "", { timeout: 15_000 })
    await expect(logged).toBeFocused()

    await seedLatestKseiRun({
      ...running,
      finishedAt: new Date(
        Date.parse(running.startedAt) + 72_000
      ).toISOString(),
      outcome: "complete",
      reportsAdded: 2,
      reportsChecked: 70,
    })
    await expect(job).toContainText(/Complete.*70 checked/, {
      timeout: 15_000,
    })
    await expect(
      job.getByRole("button", { name: "Run now Archive run" })
    ).toBeEnabled()
    await expect(
      page.getByRole("status").filter({
        hasText: "Archive run ended, complete: Stored 2 reports.",
      })
    ).toHaveCount(1)
    await expect(detail).toContainText(/Took\s*1 min 12 s/)
    await expect(detail).toContainText(/Reports added\s*2/)
    await expect(logged).toBeFocused()
    await expect(logged).toBeInViewport()
    await expect(notComplete).toHaveAttribute("aria-pressed", "true")
    await expect(page).toHaveURL(`${KSEI}?runs=not-complete`)
    await expect(september).toHaveAttribute("aria-pressed", "true")
  })

  test("the wall shows what the latest deep backfill looked for", async ({
    page,
  }) => {
    // Newer than DEEP, so the wall reads this run's months not found.
    const started = Math.floor(Date.now() / 1000) * 1000
    const id = `deep-${started}`
    await seedKseiRun({
      ...DEEP,
      id,
      startedAt: new Date(started).toISOString(),
      finishedAt: new Date(started + 60_000).toISOString(),
      deep: {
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
    await expect(wall(page)).toContainText(
      /Last Deep backfill ended .* WIB\s*Partial/
    )
    await expectStates(page, "November 2018", "Held", NEVER)
    await expectStates(page, "December 2018", "Not found", NEVER)
    await expectStates(page, "January 2019", "Not found", "Not found")
    await expectStates(page, "March 2019", NEVER, "Held, not parsed yet")
    await expectStates(page, "December 2020", NEVER, "Not found")
    await expectStates(page, "June 2021", NEVER, NEVER)
    await expect(
      wall(page).getByRole("list", { name: "Months per kind" })
    ).toContainText(
      /Securities statistics: 3 held, 2 not found, \d+ never looked for\.Securities holdings: 1 held, 2 not found/
    )
    // The panel says why each is absent.
    const pick = (name: string) =>
      expect(async () => {
        await month(page, name).click()
        await expect(
          wall(page).getByRole("region", { name, exact: true })
        ).toBeVisible({ timeout: 500 })
      }).toPass()
    await pick("June 2021")
    await expect(
      wall(page).getByRole("region", { name: /^Securities holdings/ })
    ).toContainText("timed out")
    await pick("December 2020")
    await expect(
      wall(page).getByRole("region", { name: /^Securities holdings/ })
    ).toContainText("looked for it, and KSEI had no file.")
  })

  test("an opened Deep backfill lists what it found by probing, and the files from the seed only when its record has them", async ({
    page,
  }) => {
    // Older than the wall's run above, whose months not found it reads.
    const deepAgo = (ago: number, deep: SeededKseiRun["deep"]) => {
      const run = runAgo(ago, { trigger: "deep", outcome: "partial", deep })
      return { ...run, id: `deep-${Date.parse(run.startedAt)}` }
    }
    const recent = deepAgo(3_600_000, DEEP.deep)
    const old = deepAgo(7_200_000, {
      ...DEEP.deep,
      foundFromSeed: ["StatisEfek20230131.txt.zip"],
    })
    for (const run of [old, recent]) await seedKseiRun(run)

    await page.goto(KSEI)
    const open = async ({ id, startedAt }: SeededKseiRun) => {
      const opener = dayLog(page)
        .getByRole("listitem")
        .filter({ has: page.locator(`time[datetime="${startedAt}"]`) })
        .getByRole("button")
        .first()
      await expect(opener).toBeEnabled()
      await opener.press("Enter")
      const detail = dayLog(page).getByRole("region", {
        name: `Deep backfill ${id} detail`,
      })
      await expect(
        detail.getByRole("list", { name: "Found by probing" })
      ).toHaveText("BalanceposEfek20190628.zip")
      return detail
    }
    await expect(await open(recent)).not.toContainText("Found from the seed")
    await expect(
      (await open(old)).getByRole("list", { name: "Found from the seed" })
    ).toHaveText("StatisEfek20230131.txt.zip")
  })

  // Near the end: its Securities holdings reports would change the footer
  // line and the wall above, and its last parse run the jobs.
  // Its parse writes the Test stage's one HoldingsDb, which
  // stocks-holdings.spec.ts seeds and reads, unserialized: it replaces only KSEI's
  // 2026-09-30 and 2026-10-30, whose BBCA rows equal that spec's seed, and
  // its check of the wall accepts the mark that seed leaves after it.
  test("Parse now parses the held Securities holdings reports, one the parser rejected before included", async ({
    page,
  }) => {
    const reason = "Line 5 has no Code"
    seedRejectedKseiHoldings(
      await seedKseiHoldingsFixture("BalanceposEfek20260930.zip"),
      reason
    )
    await seedKseiHoldingsFixture("BalanceposEfek20261030.zip")

    await page.goto(KSEI)
    const job = parseJob(page)
    await expect(job).toContainText("Partial")
    await expect(month(page, "September 2026")).toHaveAccessibleName(
      /Securities holdings: Parse failed\./
    )
    const item = needsAttention(page)
      .getByRole("listitem")
      .filter({ hasText: "The parse run was partial" })
    await expect(item).toContainText(
      "A report the parser rejected waits for Parse now, or for a new version of it or of the parser"
    )
    await expect(item.getByRole("list", { name: "Parse failures" })).toHaveText(
      `2026-09-30: ${reason}`
    )
    await item.getByRole("button", { name: "Parse now Parse run" }).click()

    // The run ends on its own, and the page follows it there.
    await expect(job).toContainText("Complete", { timeout: 30_000 })
    await expect(dayLog(page)).toContainText("Parsed 2 months")
    await expect(item).toHaveCount(0)
    await expect(
      job.getByRole("button", { name: "Parse now Parse run" })
    ).toBeEnabled()

    // Stale when stocks-holdings.spec.ts's seed, which holds both months under
    // its own SHA-256, lands after the parse.
    for (const name of ["September 2026", "October 2026"])
      await expect(month(page, name)).toHaveAccessibleName(
        /Securities holdings: (Parsed|Stale)\./
      )
  })

  // After Parse now, whose run it doesn't count in, and last: its empty
  // month needs attention, which the tests above would see.
  test("a month whose every holdings report is empty shows Empty, and asks for a Deep backfill", async ({
    page,
  }) => {
    // KSEI's 31 December 2021 holiday file holds only government bonds.
    await seedKseiHoldingsFixture(
      "broken/BalanceposEfek20261030-no-equity.zip",
      "BalanceposEfek20211231.zip"
    )

    await page.goto(KSEI)
    const job = parseJob(page)
    await job.getByRole("button", { name: "Parse now Parse run" }).click()
    await expect(job).toContainText(/Started admin-\d+\./)
    // The page follows the run to its end, which reads the report empty.
    await expect(month(page, "December 2021")).toHaveAccessibleName(
      `December 2021. Securities statistics: ${NEVER}. Securities holdings: Empty.`,
      { timeout: 30_000 }
    )
    await expect(job).toContainText("Complete")
    await expect(async () => {
      await month(page, "December 2021").click()
      await expect(
        wall(page).getByRole("region", { name: "December 2021", exact: true })
      ).toBeVisible({ timeout: 500 })
    }).toPass()
    const holdings = wall(page).getByRole("region", {
      name: /^Securities holdings/,
    })
    await expect(holdings).toContainText(
      "Each report the archive holds of it has no equity in it. The next Deep backfill looks for its report on earlier days."
    )
    await expect(holdings).toContainText("Nothing: it holds no equity")

    const item = needsAttention(page)
      .getByRole("listitem")
      .filter({ hasText: "empty month" })
    await expect(item).toContainText("Securities holdings: 1 empty month")
    await expect(item.getByRole("list", { name: "Empty months" })).toHaveText(
      "December 2021"
    )
    await item.getByRole("button", { name: "Deep backfill" }).click()
    const dialog = page.getByRole("dialog", { name: "Start a deep backfill?" })
    await dialog.getByRole("button", { name: "Cancel" }).click()
    await expect(dialog).toBeHidden()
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
    const log = dayLog(page)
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

    const notComplete = log.getByRole("button", { name: "Not complete" })
    await notComplete.click()
    await expect(page).toHaveURL(`${KSEI}?runs=not-complete`)
    await expect(row(deep)).toBeVisible()
    await expect(detail).toBeVisible()
    await expect(row(differs)).toHaveCount(0)
    // Its URL opens on the same filter.
    await page.reload()
    await expect(notComplete).toHaveAttribute("aria-pressed", "true")
    await expect(notComplete).toBeEnabled()
    await expect(row(deep)).toBeVisible()
    await expect(row(differs)).toHaveCount(0)
    await open(partial)
    await expect(detail).toBeVisible()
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
