import type { ComponentProps } from "react"
import { describe, expect, test } from "vitest"

import {
  ArchiveHolds,
  NextRuns,
} from "@/components/admin/shareholding/archive-lines"
import { OtherJobs } from "@/components/admin/shareholding/other-jobs"
import { RunId } from "@/server/archive/run"
import type { ArchiveRunResult } from "@/server/shareholding/run-result"

import { renderAt } from "../../../support/render-at.tsx"

const COMPLETE: ArchiveRunResult = {
  id: RunId.make("cron-2026-11-14T13"),
  trigger: "cron",
  startedAt: "2026-11-14T13:17:12.000Z",
  finishedAt: "2026-11-14T13:18:24.000Z",
  outcome: "complete",
  reportsAdded: 2,
  newVersions: 1,
  reportsChecked: 147,
  notStored: [],
  other: [],
  error: null,
}

const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

type Jobs = ComponentProps<typeof OtherJobs>

const NO_SECTORS: Jobs["sectors"] = { rows: 0, fetchedAt: null, lastRun: null }

const jobs = async (
  lastRun: Jobs["archiveRun"]["lastRun"],
  sectors: Jobs["sectors"] = NO_SECTORS
) =>
  text(
    await renderAt("/", () => (
      <OtherJobs
        archiveRun={{ lastRun, now: "2026-11-14T13:18:00.000Z" }}
        sectors={sectors}
      />
    ))
  )

const ended = (result: Partial<ArchiveRunResult>) => ({
  result: { ...COMPLETE, ...result },
  inProgress: false,
  workflowStatus: null,
})

describe("the archive run's row", () => {
  test("says no run has happened yet, with Run now", async () => {
    const html = await jobs(undefined)
    expect(html).toContain("Last run Never Result — Run now Archive run")
  })

  test("says the last run's outcome, start and result", async () => {
    const html = await jobs(ended({}))
    expect(html).toContain("Complete Nov 14, 20:17 WIB")
    expect(html).toContain("2 added, 1 new version, 147 checked, 0 not stored")
  })

  test("says how a running run stands, and that it holds off another", async () => {
    const html = await jobs({
      result: { ...COMPLETE, finishedAt: null, outcome: "running" },
      inProgress: true,
      workflowStatus: "paused",
    })
    expect(html).toContain(
      "Running Nov 14, 20:17 WIB Running for 48 s, Workflow paused"
    )
    expect(html).toContain("A run is in progress")
  })

  test("lists what a partial run couldn't store, and its reports under other", async () => {
    const html = await jobs(
      ended({
        outcome: "partial",
        notStored: ["https://www.idx.co.id/Media/a.xlsx"],
        other: [
          {
            sourceUrl: "https://www.idx.co.id/Media/b.xlsx",
            description: "Laporan Lainnya",
          },
        ],
      })
    )
    expect(html).toContain(
      "1 report could not be stored. The next run retries it. https://www.idx.co.id/Media/a.xlsx"
    )
    expect(html).toContain(
      "1 report of an unknown kind was archived under other . Laporan Lainnya https://www.idx.co.id/Media/b.xlsx"
    )
  })

  test("shows no parse counts of a run recorded while archive runs parsed", async () => {
    const html = await jobs(
      ended({
        outcome: "failed",
        monthsParsed: 2,
        parseFailures: [
          { date: "2026-05-29", message: "The report has no stocks" },
        ],
        error: "IDX answered 403",
      })
    )
    expect(html).toContain("Run failed: IDX answered 403")
    expect(html).toContain("The next run will try again.")
    expect(html).not.toContain("could not be parsed")
  })
})

describe("the Sectors row", () => {
  const sectors = (lastRun: Jobs["sectors"]["lastRun"]) =>
    jobs(undefined, {
      rows: 957,
      fetchedAt: "2026-11-16T15:00:00.000Z",
      lastRun,
    })

  test("says the table was never filled", async () => {
    expect(await jobs(undefined)).toContain(
      "Last run Never Result — Run now Sectors"
    )
  })

  test("says the last run's outcome, the rows and the last fill", async () => {
    const html = await sectors({
      run: {
        _tag: "Replaced",
        rows: 957,
        skipped: Array.from({ length: 12 }, (_, i) => `S${i}`),
      },
      ranAt: "2026-11-16T15:00:00.000Z",
    })
    expect(html).toContain("Replaced Nov 16, 22:00 WIB")
    expect(html).toContain("957 rows, filled Nov 16, 22:00 WIB")
    expect(html).toContain(
      "Skipped S0, S1, S2, S3, S4, S5, S6, S7, S8, S9 and 2 more"
    )
  })

  test("says why a run kept the old table", async () => {
    const html = await sectors({
      run: { _tag: "Kept", reason: "Only 12 of 957 profiles decoded." },
      ranAt: "2026-11-17T15:00:00.000Z",
    })
    expect(html).toContain("Kept the old table Nov 17, 22:00 WIB")
    expect(html).toContain("957 rows, filled Nov 16, 22:00 WIB")
    expect(html).toContain("Kept the table: Only 12 of 957 profiles decoded.")
  })

  test("says why a run failed", async () => {
    const html = await sectors({
      run: { _tag: "Failed", message: "IDX answered 503" },
      ranAt: "2026-11-17T15:00:00.000Z",
    })
    expect(html).toContain("Failed Nov 17, 22:00 WIB")
    expect(html).toContain("Run failed: IDX answered 503")
  })
})

test("one line names each job's next run", async () => {
  const html = text(
    await renderAt("/", () => (
      <NextRuns
        nextRun="2026-11-15T06:00:00.000Z"
        nextParseRun="2026-11-14T14:00:00.000Z"
        nextSectorRun="2026-11-14T15:00:00.000Z"
      />
    ))
  )
  expect(html).toContain(
    "Production runs next: archive run Nov 15, 13:00 WIB, parse runs Nov 14, 21:00 WIB, sectors Nov 14, 22:00 WIB."
  )
})

describe("the footer line", () => {
  const kind = { dates: 0, newest: null }
  const holds = async (reports: number, other: number, bytes: number) =>
    text(
      await renderAt("/", () => (
        <ArchiveHolds
          totals={{
            kinds: {
              "above-5": kind,
              "above-1": kind,
              "investor-type": kind,
              "investor-classification": kind,
            },
            reports,
            other,
            bytes,
          }}
        />
      ))
    )

  test("says nothing is archived yet before any report", async () => {
    expect(await holds(0, 0, 0)).toContain(
      "No shareholding report is archived yet."
    )
  })

  test("gives the reports and size, and no Other when it has none", async () => {
    const html = await holds(147, 0, 56_900_000)
    expect(html).toContain("The archive holds 147 reports, 56.9 MB.")
    expect(html).not.toContain("Other")
  })

  test("counts the reports under Other", async () => {
    expect(await holds(147, 1, 56_900_000)).toContain(
      "1 report is under Other."
    )
  })
})
