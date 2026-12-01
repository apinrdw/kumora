import type { Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { ADMIN, DASHBOARD } from "../support/accounts"
import { seedRegisterReportReads } from "../support/holdings"
import { seedRunRow } from "../support/runs"

const DISCLOSURES = `${DASHBOARD}/admin/disclosures`

const PARTIAL = {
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

const runCard = (page: Page) =>
  page.getByRole("region", { name: /Last register-report parse run/ })

// A count on the card, by its label: the dt and dd pair in the counts' dl.
const stat = (page: Page, label: string) =>
  runCard(page)
    .locator("dl > div")
    .filter({ has: page.getByRole("term").getByText(label, { exact: true }) })
    .getByRole("definition")

// Serial, since each test makes its own run the Test stage's one last
// register-report parse run.
test.describe.serial("an admin's register reports", () => {
  test.use({ storageState: ADMIN.storageState })

  test("a partial run shows its counts and each failure's stock and reason", async ({
    page,
  }) => {
    seedRunRow("disclosure", "parse-register-report", PARTIAL, { latest: true })
    await page.goto(DISCLOSURES)
    const card = runCard(page)
    await expect(card).toContainText("Partial")
    await expect(card).toContainText("Started Nov 13, 21:00 WIB")
    await expect(card).toContainText("took 6 min 30 s")
    await expect(stat(page, "Register reports parsed")).toHaveText("940")
    await expect(stat(page, "Register reports failed")).toHaveText("2")
    await expect(stat(page, "Passed over")).toHaveText("3")
    await expect(
      card.getByRole("list", { name: "Reports not parsed" })
    ).toHaveText(
      "The register report has no ultimate-beneficial-owner table: BTEL, TYRE"
    )
    await expect(card).toContainText(
      /Production runs every day at 21:00 WIB\. Next: \w{3} \d{2}, 21:00 WIB\./
    )
    await expect(card.getByRole("button", { name: "Parse now" })).toBeEnabled()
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
    const card = runCard(page)
    await card.getByRole("button", { name: "Parse now" }).click()
    await expect(card).toContainText(/Started admin-\d+\./)
    // The run ends on its own; the page shows it once reloaded. Other specs'
    // archive may hold reports it can't parse, so it ends either way.
    await expect(async () => {
      await page.reload()
      await expect(runCard(page)).toContainText(/Complete|Partial/, {
        timeout: 1000,
      })
    }).toPass({ timeout: 25_000 })
    await expect(
      runCard(page).getByRole("button", { name: "Parse now" })
    ).toBeEnabled()
  })

  test("Parse now is disabled while the latest run is running", async ({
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
      failures: [],
    } as const
    seedRunRow("disclosure", "parse-register-report", running, { latest: true })
    await page.goto(DISCLOSURES)
    const card = runCard(page)
    await expect(card).toContainText("Running")
    await expect(card).toContainText("A run is in progress")
    await expect(card.getByRole("button", { name: "Parse now" })).toBeDisabled()
  })
})
