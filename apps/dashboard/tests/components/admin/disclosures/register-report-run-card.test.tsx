import { StockCode } from "@workspace/relay"
import { describe, expect, test } from "vitest"

import { RegisterReportRunCard } from "@/components/admin/disclosures/register-report-run-card"
import { RunId } from "@/server/archive/run"
import { DisclosureKey } from "@/server/disclosures/key"
import type { RegisterReportResult } from "@/server/register-reports/run-result"

import { renderAt } from "../../../support/render-at.tsx"

const COMPLETE: RegisterReportResult = {
  id: RunId.make("cron-2026-12-01"),
  trigger: "cron",
  startedAt: "2026-12-01T14:00:00.000Z",
  finishedAt: "2026-12-01T14:06:30.000Z",
  outcome: "complete",
  reportsParsed: 1940,
  reportsPassedOver: 4,
  reportsFailed: 0,
  failures: [],
  more: false,
  error: null,
}

const text = (html: string) =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")

const render = (result: RegisterReportResult | undefined, inProgress = false) =>
  renderAt("/", () => (
    <RegisterReportRunCard
      lastRun={
        result === undefined
          ? undefined
          : { result, inProgress, workflowStatus: null }
      }
      nextRun="2026-12-02T14:00:00.000Z"
      now="2026-12-01T15:00:00.000Z"
    />
  ))

const card = async (...args: Parameters<typeof render>) =>
  text(await render(...args))

describe("the register-report parse run card", () => {
  test("says no run has happened yet, and when the next starts", async () => {
    const html = await card(undefined)
    expect(html).toContain("No register-report parse run has happened yet.")
    expect(html).toContain(
      "Production runs every day at 21:00 WIB. Next: Dec 02, 21:00 WIB."
    )
    expect(html).toContain("Parse now")
  })

  test("shows a complete run's outcome and counts, with no notes", async () => {
    const html = await card(COMPLETE)
    expect(html).toContain("Complete")
    expect(html).toContain("took 6 min 30 s")
    expect(html).toContain("Register reports parsed 1940")
    expect(html).toContain("Register reports failed 0")
    expect(html).toContain("Passed over 4")
    expect(html).not.toContain("could not be parsed")
    expect(html).not.toContain("wait for the next run")
  })

  test("lists each failure's reason with its stocks, by disclosure when it has none", async () => {
    const failure = (stockCode: string | null, message: string) => ({
      disclosure: DisclosureKey.make(
        `20261110101500-E009/${stockCode ?? "NONE"}`
      ),
      stockCode: stockCode === null ? null : StockCode.make(stockCode),
      message,
    })
    const html = await card({
      ...COMPLETE,
      outcome: "partial",
      reportsFailed: 4,
      failures: [
        failure(
          "BTEL",
          "The register report has no ultimate-beneficial-owner table"
        ),
        failure("TYRE", "The PDF has over 100 pages"),
        failure(
          "AADI",
          "The register report has no ultimate-beneficial-owner table"
        ),
        failure(null, "HoldingsDb couldn't be reached"),
      ],
    })
    expect(html).toContain("Partial")
    expect(html).toContain("Register reports failed 4")
    expect(html).toContain("4 register reports could not be parsed.")
    expect(html).toContain(
      "The register report has no ultimate-beneficial-owner table: BTEL, AADI"
    )
    expect(html).toContain("The PDF has over 100 pages: TYRE")
    expect(html).toContain(
      "HoldingsDb couldn't be reached: 20261110101500-E009/NONE"
    )
    expect(html).not.toContain("The first")
  })

  test("says which failures it lists when the run kept fewer than it counts", async () => {
    const html = await card({
      ...COMPLETE,
      outcome: "partial",
      reportsFailed: 1200,
      failures: [
        {
          disclosure: DisclosureKey.make("20261110101500-E009/BTEL"),
          stockCode: StockCode.make("BTEL"),
          message: "It broke",
        },
      ],
    })
    expect(html).toContain("The first 1: It broke: BTEL")
  })

  test("says reports wait for the next run", async () => {
    const html = await card({ ...COMPLETE, more: true })
    expect(html).toContain("More register reports wait for the next run.")
    expect(html).not.toContain("could not be parsed")
  })

  test("shows why a failed run ended", async () => {
    const html = await card({
      ...COMPLETE,
      outcome: "failed",
      error: "ArchiveDb couldn't be reached",
    })
    expect(html).toContain("Run failed: ArchiveDb couldn't be reached")
  })

  test("starts no run while one is in progress", async () => {
    const running = {
      ...COMPLETE,
      finishedAt: null,
      outcome: "running",
    } as const
    const button = (html: string) => /<button[^>]*>/.exec(html)?.[0] ?? ""
    const html = await render(running, true)
    expect(text(html)).toContain("A run is in progress")
    expect(button(html)).toContain("A run is in progress")
    expect(button(await render(COMPLETE))).not.toContain("A run is in progress")
  })
})
