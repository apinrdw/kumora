import { describe, expect, test } from "vitest"

import { RecentRunsCard } from "@/components/admin/shareholding/archive-history"
import { RunId } from "@/server/archive/run"

import { renderAt } from "../../../support/render-at.tsx"

const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

describe("the recent runs", () => {
  test("say no run happened in the past 30 days before any run", async () => {
    const html = text(await renderAt("/", () => <RecentRunsCard runs={[]} />))
    expect(html).toContain("Recent runs")
    expect(html).toContain("No archive run in the past 30 days.")
  })

  test("list each run's start in WIB, id, outcome and counts", async () => {
    const html = text(
      await renderAt("/", () => (
        <RecentRunsCard
          runs={[
            {
              id: RunId.make("cron-2026-11-13T06"),
              trigger: "cron",
              startedAt: "2026-11-13T06:00:00.000Z",
              outcome: "partial",
              reportsAdded: 3,
              newVersions: 2,
            },
          ]}
        />
      ))
    )
    expect(html).toContain("Nov 13, 13:00 WIB cron-2026-11-13T06 Partial 3 2")
  })
})
