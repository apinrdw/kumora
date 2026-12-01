import { StockCode } from "@workspace/relay"
import { describe, expect, test } from "vitest"

import { RegisterReportCoverageCard } from "@/components/admin/disclosures/register-report-coverage-card"
import { Month } from "@/domain/holdings"
import type { CoveredPeriod } from "@/server/register-reports/coverage"

import { renderAt } from "../../../support/render-at.tsx"

const text = (html: string) =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .replace(/ (?=[:,.)])/g, "")

const card = async (...coverage: ReadonlyArray<CoveredPeriod>) =>
  text(
    await renderAt("/", () => (
      <RegisterReportCoverageCard coverage={coverage} />
    ))
  )

const codes = (...each: ReadonlyArray<string>) =>
  each.map((code) => StockCode.make(code))

const OCTOBER: CoveredPeriod = {
  period: Month.make("2026-10"),
  listed: 6,
  parsed: codes("AADI", "BISI"),
  failed: [
    {
      message: "The register report has no ultimate-beneficial-owner table",
      periodUnread: false,
      companies: codes("BTEL", "EPMT"),
    },
    {
      message: "The file isn't headed as a register report",
      periodUnread: true,
      companies: codes("TYRE"),
    },
  ],
  missing: codes("BBCA"),
}

describe("the register-report coverage card", () => {
  test("counts each period's companies, and names them", async () => {
    const html = await card(
      {
        period: Month.make("2026-11"),
        listed: 1,
        parsed: [],
        failed: [],
        missing: codes("AADI"),
      },
      OCTOBER
    )
    expect(html).toContain("November 2026 0 parsed 0 failed 1 missing")
    expect(html).toContain("October 2026 2 parsed 3 failed 1 missing")
    expect(html).toContain("Failed (3)")
    expect(html).toContain(
      "The register report has no ultimate-beneficial-owner table: BTEL, EPMT"
    )
    expect(html).toContain(
      "The file isn't headed as a register report (the month wasn't read, so it counts in the one before its publish day's): TYRE"
    )
    expect(html).toContain("Missing (1 of 6 listed) BBCA")
    expect(html).toContain("Parsed (2) AADI, BISI")
  })

  test("says the missing aren't known without the period's listed stocks", async () => {
    const html = await card({ ...OCTOBER, listed: null, missing: null })
    expect(html).toContain("2 parsed 3 failed ? missing")
    expect(html).toContain(
      "The stocks listed in October 2026 aren't known until its investor-classification report is parsed."
    )
  })
})
