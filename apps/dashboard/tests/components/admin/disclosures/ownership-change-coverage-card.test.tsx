import { StockCode } from "@workspace/relay"
import { describe, expect, test } from "vitest"

import { OwnershipChangeCoverageCard } from "@/components/admin/disclosures/ownership-change-coverage-card"
import { DisclosureKey } from "@/server/disclosures/key"
import type { OwnershipChangeCoverage } from "@/server/ownership-changes/coverage"

import { renderAt } from "../../../support/render-at.tsx"

const text = (html: string) =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .replace(/ (?=[:,.)])/g, "")

const card = async (coverage: OwnershipChangeCoverage) =>
  text(
    await renderAt("/", () => (
      <OwnershipChangeCoverageCard coverage={coverage} />
    ))
  )

const COVERAGE: OwnershipChangeCoverage = {
  parserVersion: "rules/1+gpt-oss-120b/1",
  parsed: 1203,
  notAddingUp: [
    {
      disclosure: DisclosureKey.make("20261124101500-LK/BJTM"),
      stockCode: StockCode.make("BJTM"),
    },
    {
      disclosure: DisclosureKey.make("20261123101500-LK/X"),
      stockCode: null,
    },
  ],
  notAddingUpCount: 2,
  failed: [
    {
      disclosure: DisclosureKey.make("20261124101500-LK/HMSP"),
      stockCode: StockCode.make("HMSP"),
      message: "No figures found in its files",
    },
  ],
  failedCount: 1,
  waiting: 9260,
}

describe("the ownership-change coverage card", () => {
  test("counts those parsed, failed and waiting, and names the troubled", async () => {
    const html = await card(COVERAGE)
    expect(html).toContain("Ownership changes")
    expect(html).toContain("1,203 parsed")
    expect(html).toContain("2 not adding up")
    expect(html).toContain("1 failed")
    expect(html).toContain("9,260 waiting")
    expect(html).toContain("rules/1+gpt-oss-120b/1")
    expect(html).toContain("BJTM")
    expect(html).toContain("20261123101500-LK/X")
    expect(html).toContain("HMSP: No figures found in its files")
  })

  test("counts every one that doesn't add up, past those listed", async () => {
    const html = await card({
      ...COVERAGE,
      notAddingUp: Array.from({ length: 50 }, (_, at) => ({
        disclosure: DisclosureKey.make(
          `20261124${String(at).padStart(6, "0")}-LK/BJTM`
        ),
        stockCode: StockCode.make("BJTM"),
      })),
      notAddingUpCount: 51,
    })
    expect(html).toContain("51 not adding up")
    expect(html).toContain("Not adding up (51)")
  })

  test("says none when nothing is troubled", async () => {
    const html = await card({
      ...COVERAGE,
      notAddingUp: [],
      notAddingUpCount: 0,
      failed: [],
      failedCount: 0,
    })
    expect(html).toContain("0 failed")
    expect(html).toContain("Not adding up (0) None.")
  })
})
