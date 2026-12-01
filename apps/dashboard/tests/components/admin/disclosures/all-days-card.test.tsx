import { WibDate } from "@workspace/relay"
import { describe, expect, test } from "vitest"

import { DisclosureCoverageCard } from "@/components/admin/disclosures/coverage-card"
import type { DisclosureCoverage } from "@/server/disclosures/coverage"

import { renderAt } from "../../../support/render-at.tsx"

const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

const COVERAGE: DisclosureCoverage = {
  earliestDay: WibDate.make("2023-07-03"),
  complete: 1,
  incomplete: 1,
  notListed: 1,
  months: [
    {
      month: "2023-07",
      days: [
        null,
        null,
        { date: WibDate.make("2023-07-03"), state: "complete", waiting: 0 },
        { date: WibDate.make("2023-07-04"), state: "incomplete", waiting: 1 },
        { date: WibDate.make("2023-07-05"), state: "not-listed", waiting: 0 },
      ],
    },
  ],
}

const card = (coverage: DisclosureCoverage) =>
  renderAt("/", () => <DisclosureCoverageCard coverage={coverage} />)

// What the coverage card said and did that its replacement must keep.
describe("the disclosure coverage", () => {
  test("says the earliest day it holds and how many days are in each state", async () => {
    expect(text(await card(COVERAGE))).toMatch(
      /Holds disclosures from 2023-07-03 ?\. 1 day complete, 1 incomplete, 1 not yet listed\./
    )
  })

  test("says when it holds no disclosure yet", async () => {
    expect(text(await card({ ...COVERAGE, earliestDay: null }))).toContain(
      "The archive holds no disclosure yet."
    )
  })

  test("says which days a run takes up", async () => {
    expect(text(await card(COVERAGE))).toContain(
      "Each run takes up the newest incomplete days before the last 7."
    )
  })

  test("names each state in its legend, read without JavaScript", async () => {
    const html = await card(COVERAGE)
    const legend = /aria-label="Legend".*?<\/ul>/s.exec(html)?.[0] ?? ""
    for (const state of ["Complete", "Incomplete", "Not yet listed"])
      expect(text(legend)).toContain(state)
  })

  test("names a day with its state and what it waits for", async () => {
    expect(await card(COVERAGE)).toContain(
      'title="4 July 2023: Incomplete (1 attachment waits)"'
    )
  })

  test("leaves the days before IDX's first blank", async () => {
    expect(await card(COVERAGE)).not.toContain("2 July 2023")
  })
})
