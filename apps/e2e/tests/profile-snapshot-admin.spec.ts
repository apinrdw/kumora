import type { Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { ADMIN, DASHBOARD } from "../support/accounts"
import { seedRunRow } from "../support/runs"

const SHAREHOLDING = `${DASHBOARD}/admin/shareholding`

const PARTIAL = {
  id: "cron-2026-11-13",
  trigger: "cron",
  startedAt: "2026-11-13T18:05:00.000Z",
  finishedAt: "2026-11-13T18:22:30.000Z",
  outcome: "partial",
  companies: 950,
  changed: 12,
  unchanged: 936,
  failures: [
    { code: "AADI", message: "IDX answered 500" },
    { code: "BYAN", message: "IDX answered 500" },
  ],
  kept: [{ code: "EMAS", lists: ["directors"] }],
  error: null,
} as const

const snapshotRow = (page: Page) =>
  page.getByRole("rowgroup", { name: "Profile snapshots", exact: true })

const DAY = 86_400_000

// Serial, since each test makes its own run the Test stage's one last
// profile snapshot run. Run now is never clicked here: the run reads IDX's
// company profiles from the Worker, which Playwright can't stub. The unit
// tests (apps/dashboard/tests/server/admin/profile-snapshots.test.ts) start
// it.
test.describe.serial("an admin's last profile snapshot run", () => {
  test.use({ storageState: ADMIN.storageState })

  test("a partial run shows its counts, the failures and the lists kept", async ({
    page,
  }) => {
    seedRunRow("shareholding", "profile-snapshot", PARTIAL, { latest: true })
    await page.goto(SHAREHOLDING)
    const row = snapshotRow(page)
    await expect(row).toContainText("Partial")
    await expect(row).toContainText("Nov 14, 01:05 WIB")
    await expect(row).toContainText(
      "948 companies read, 12 changed, 936 unchanged, 2 failed"
    )
    await expect(row.getByRole("button", { name: "Run now" })).toBeEnabled()
    const item = page
      .getByRole("region", { name: "Needs attention" })
      .getByRole("listitem")
      .filter({
        has: page.getByRole("heading", {
          name: "2 companies could not be read",
        }),
      })
    await expect(
      item.getByRole("list", { name: "Companies not read" })
    ).toHaveText("IDX answered 500: AADI, BYAN")
    await expect(item.getByRole("list", { name: "Lists kept" })).toHaveText(
      "Directors: EMAS"
    )
    await expect(item.getByRole("button", { name: "Run now" })).toBeEnabled()
  })

  test("a run opens in the day log to its whole record", async ({ page }) => {
    const started = Math.floor(Date.now() / 1000) * 1000 - 6 * DAY
    const run = {
      ...PARTIAL,
      id: `admin-${started}`,
      trigger: "admin",
      startedAt: new Date(started).toISOString(),
      finishedAt: new Date(started + 1_050_000).toISOString(),
    } as const
    seedRunRow("shareholding", "profile-snapshot", run, { latest: false })
    await page.goto(SHAREHOLDING)
    const log = page.getByRole("region", { name: "Day log" })
    const logged = log
      .getByRole("button")
      .filter({ has: page.locator(`time[datetime="${run.startedAt}"]`) })
    await expect(logged).toContainText(
      /Profile snapshot run\s*Partial\s*12 companies changed, 2 not read, 1 with a list kept/
    )
    await expect(logged).toBeEnabled()
    await logged.press("Enter")
    const detail = log.getByRole("region", {
      name: `Profile snapshot run ${run.id} detail`,
    })
    await expect(detail).toContainText(/Took\s*17 min 30 s/)
    await expect(detail).toContainText(/Companies read\s*948/)
    await expect(detail).toContainText(/Unchanged\s*936/)
    await expect(
      detail.getByRole("list", { name: "Companies not read" })
    ).toHaveText("IDX answered 500: AADI, BYAN")
    await expect(detail.getByRole("list", { name: "Lists kept" })).toHaveText(
      "Directors: EMAS"
    )
  })

  test("Run now is disabled while the latest run is running", async ({
    page,
  }) => {
    // Its record says running and the Test stage holds no Workflow instance
    // for it, so it is in progress only while its start is within
    // START_WINDOW_MS (run-view.ts): it starts as it is seeded.
    const started = Date.now()
    const running = {
      ...PARTIAL,
      id: `admin-${started}`,
      trigger: "admin",
      startedAt: new Date(started).toISOString(),
      finishedAt: null,
      outcome: "running",
      changed: 0,
      unchanged: 0,
      failures: [],
      kept: [],
    } as const
    seedRunRow("shareholding", "profile-snapshot", running, { latest: true })
    await page.goto(SHAREHOLDING)
    const row = snapshotRow(page)
    await expect(row).toContainText("Running")
    await expect(row).toContainText("A run is in progress")
    await expect(row.getByRole("button", { name: "Run now" })).toBeDisabled()
    await expect(
      page.getByText(/a profile snapshot run\b.* in progress\./i)
    ).toBeVisible()
  })
})
