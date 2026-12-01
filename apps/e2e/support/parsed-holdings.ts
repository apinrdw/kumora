// The parsed holdings the Holder moves and Holder map specs read: the
// dashboard's trimmed report fixtures, archived as an archive run would and
// parsed by the admin's Parse now (tests/holdings.setup.ts).
import type { Page } from "@playwright/test"
import * as Effect from "effect/Effect"

import type { RegisterReportResult } from "../../dashboard/src/server/register-reports/run-result.ts"
import { editPdf } from "../../dashboard/tests/server/holdings/pdf-of.ts"
import { expect } from "./test"

import { DASHBOARD } from "./accounts"
import { registerReportFixture, seedRegisterReport } from "./disclosures"
import { seedAbove1Months, seedAbove5Days } from "./holdings"
import { seedRunRow } from "./runs"
import { seedReportFixture } from "./shareholding"

const SHAREHOLDING = `${DASHBOARD}/admin/shareholding`
const DISCLOSURES = `${DASHBOARD}/admin/disclosures`

// Later than the shareholding admin spec's fixtures, so each day's newest
// version is these: its 20 Nov 2026 is BIKE alone.
const FETCHED_AT = "2026-11-25T13:00:00.000Z"

// The trimmed above-5% fixtures, and the investor-type reports MAMIP's
// single-account counts resolve against.
const ABOVE_5_DAYS = [
  "2026-06-11",
  "2026-06-12",
  "2026-06-24",
  "2026-06-25",
  "2026-11-19",
  "2026-11-20",
]
const INVESTOR_TYPE_MONTHS = ["2026-05-29", "2026-10-30"]

// The trimmed above-1% fixtures.
const ABOVE_1_MONTHS = [
  "2026-02-27",
  "2026-04-30",
  "2026-08-31",
  "2026-09-30",
  "2026-10-30",
]

/**
 * Empties the parsed above-1% months and above-5% days, then archives every
 * fixture the parse runs read, so they parse into these alone.
 */
export async function seedHoldingsFixtures() {
  // The stocks spec seeds parsed periods no archive holds, which a parse
  // keeps: its Jul 2026, with no TRUE rows, made TRUE's Aug a gap after
  // Apr, so no move, Djoni's Off list among them, was derived for it.
  seedAbove1Months({})
  seedAbove5Days({})
  for (const month of INVESTOR_TYPE_MONTHS)
    await seedReportFixture(
      "investor-type",
      `investor-type-${month}.xlsx`,
      month,
      FETCHED_AT
    )
  for (const day of ABOVE_5_DAYS)
    await seedReportFixture("above-5", `above-5-${day}.xlsx`, day, FETCHED_AT)
  for (const month of ABOVE_1_MONTHS)
    await seedReportFixture(
      "above-1",
      `above-1-${month}.xlsx`,
      month,
      FETCHED_AT
    )
}

// BYAN's report, its one direct owner named `name` instead.
const naming = (name: string) =>
  Effect.runPromise(
    editPdf(registerReportFixture("byan-2026-10"), (content) =>
      content.replaceAll("(Dato' DR. Low Tuck Kwong)", `(${name})`)
    )
  )

// When each is published, of the as-of days: before both of Nov's, and on
// the later.
const NOV_10 = "20261110101500"
const NOV_20 = "20261120090000"

const ENDED: typeof RegisterReportResult.Encoded = {
  id: "cron-2026-11-12",
  trigger: "cron",
  startedAt: "2026-11-12T14:00:00.000Z",
  finishedAt: "2026-11-12T14:01:00.000Z",
  outcome: "complete",
  reportsParsed: 0,
  reportsPassedOver: 0,
  reportsFailed: 0,
  failures: [],
  more: false,
  error: null,
}

/**
 * Archives the register reports the Holder map spec reads, of stocks whose
 * maps no other test counts on: real ones, two that name a one-word owner, and
 * one that isn't a register report's file, so their parse run ends Partial.
 */
export async function seedRegisterReportFixtures() {
  // The register-report admin spec leaves a run in progress.
  seedRunRow("disclosure", "parse-register-report", ENDED, { latest: true })
  for (const stock of ["AADI", "AMMN", "BTEL", "EMAS", "NRCA"])
    await seedRegisterReport(
      stock,
      NOV_10,
      registerReportFixture(`${stock.toLowerCase()}-2026-10`)
    )
  await seedRegisterReport("CPGT", NOV_10, await naming("Rudy"))
  await seedRegisterReport("NSSS", NOV_10, await naming("Rudy"))
  // NSSS's correction.
  await seedRegisterReport("NSSS", NOV_20, await naming("Budi Contoh"))
  await seedRegisterReport(
    "RALS",
    NOV_10,
    registerReportFixture("bipi-structure")
  )
}

const KIND_ROW = {
  "investor-type": "Holdings by investor type",
  "above-1%": "Holders above 1%",
  "above-5%": "Holders above 5%",
} as const

type Parsed = keyof typeof KIND_ROW | "register-report"

// The kind's row of the Shareholding archive, or the register-report card of
// Disclosures.
const parseOf = (page: Page, kind: Parsed) =>
  kind === "register-report"
    ? page.getByRole("region", { name: /Last register-report parse run/ })
    : page.getByRole("rowgroup", { name: KIND_ROW[kind], exact: true })

/** Presses the kind's Parse now and waits for that run to end. */
export async function parseNow(
  page: Page,
  kind: Parsed,
  outcome: "Complete" | "Partial" = "Complete"
) {
  await page.goto(kind === "register-report" ? DISCLOSURES : SHAREHOLDING)
  const parse = parseOf(page, kind)
  await parse.getByRole("button", { name: "Parse now" }).click()
  await expect(parse).toContainText(/Started admin-\d+\./)
  // The run ends on its own; the page shows it once reloaded.
  await expect(async () => {
    await page.reload()
    await expect(parse).toContainText(outcome, {
      timeout: 1000,
    })
  }).toPass({ timeout: 25_000 })
  // Outside the reload loop: the button stays disabled until the page
  // hydrates, which under load takes longer than one retry's second.
  await expect(parse.getByRole("button", { name: "Parse now" })).toBeEnabled()
}
