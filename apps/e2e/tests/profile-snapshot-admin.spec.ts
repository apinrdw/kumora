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

const snapshotCard = (page: Page) =>
  page.getByRole("region", { name: /Last profile snapshot run/ })

// A count on the card, by its label: the dt and dd pair in the counts' dl.
const stat = (page: Page, label: string) =>
  snapshotCard(page)
    .locator("dl > div")
    .filter({ has: page.getByRole("term").getByText(label, { exact: true }) })
    .getByRole("definition")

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
    const card = snapshotCard(page)
    await expect(card).toContainText("Partial")
    await expect(card).toContainText("Started Nov 14, 01:05 WIB")
    await expect(card).toContainText("took 17 min 30 s")
    await expect(stat(page, "Companies read")).toHaveText("948")
    await expect(stat(page, "Changed")).toHaveText("12")
    await expect(stat(page, "Unchanged")).toHaveText("936")
    await expect(stat(page, "Failed")).toHaveText("2")
    await expect(
      card.getByRole("list", { name: "Companies not read" })
    ).toHaveText("IDX answered 500: AADI, BYAN")
    await expect(card.getByRole("list", { name: "Lists kept" })).toHaveText(
      "Directors: EMAS"
    )
    await expect(card).toContainText(
      /Production runs every Saturday at 01:05 WIB\. Next: \w{3} \d{2}, 01:05 WIB\./
    )
    await expect(card.getByRole("button", { name: "Run now" })).toBeEnabled()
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
    const card = snapshotCard(page)
    await expect(card).toContainText("Running")
    await expect(card).toContainText("A run is in progress")
    await expect(card.getByRole("button", { name: "Run now" })).toBeDisabled()
  })
})
