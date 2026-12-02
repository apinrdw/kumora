import { StockCode } from "@workspace/relay"
import type { ComponentProps } from "react"
import { describe, expect, test } from "vitest"

import { ArchiveHolds } from "@/components/admin/shareholding/archive-lines"
import { OtherJobs } from "@/components/admin/shareholding/other-jobs"
import { useSectorRun } from "@/components/admin/shareholding/sector-run"
import { RunId } from "@/server/archive/run"
import type { ProfileSnapshotResult } from "@/server/profile-snapshots/run-result"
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

type Sectors = Omit<Jobs["sectors"], "sectorRun">

const NO_SECTORS: Sectors = { rows: 0, fetchedAt: null, lastRun: null }

const SNAPSHOT: ProfileSnapshotResult = {
  id: RunId.make("cron-2026-11-13"),
  trigger: "cron",
  startedAt: "2026-11-13T18:05:00.000Z",
  finishedAt: "2026-11-13T18:22:30.000Z",
  outcome: "complete",
  companies: 950,
  changed: 12,
  unchanged: 938,
  failures: [],
  kept: [],
  error: null,
}

const NO_SNAPSHOTS: Jobs["profileSnapshots"] = {
  lastRun: undefined,
  nextRun: null,
  now: "2026-11-14T13:18:00.000Z",
}

const jobs = async (
  lastRun: Jobs["archiveRun"]["lastRun"],
  sectors: Sectors = NO_SECTORS,
  snapshots: Partial<Jobs["profileSnapshots"]> = {}
) =>
  text(
    await renderAt("/", () => (
      <OtherJobs
        archiveRun={{ lastRun, now: "2026-11-14T13:18:00.000Z" }}
        profileSnapshots={{ ...NO_SNAPSHOTS, ...snapshots }}
        sectors={{ ...sectors, sectorRun: useSectorRun([]) }}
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
    expect(html).toContain("Failed Nov 14, 20:17 WIB")
    expect(html).not.toContain("parsed")
    // Why it failed is its attention item's.
    expect(html).not.toContain("IDX answered 403")
  })
})

describe("the profile snapshot run's row", () => {
  const row = (snapshots: Partial<Jobs["profileSnapshots"]>) =>
    jobs(undefined, NO_SECTORS, snapshots)
  const last = (
    result: Partial<ProfileSnapshotResult>,
    inProgress = false
  ) => ({
    result: { ...SNAPSHOT, ...result },
    inProgress,
    workflowStatus: null,
  })

  test("says no run has happened yet, with Run now, and no time on a stage that runs no schedule", async () => {
    const html = await row({})
    expect(html).toContain("Last run Never Result — Run now Profile snapshots")
    expect(html).not.toContain("Next due")
  })

  test("says the last run's outcome, start and counts, and when the next is due", async () => {
    const html = await row({
      lastRun: last({
        outcome: "partial",
        unchanged: 936,
        failures: [
          { code: StockCode.make("AADI"), message: "IDX answered 500" },
          { code: StockCode.make("BYAN"), message: "IDX answered 500" },
        ],
      }),
      nextRun: "2026-11-20T18:05:00.000Z",
    })
    expect(html).toContain(
      "Partial Nov 14, 01:05 WIB Next due Nov 21, 01:05 WIB"
    )
    expect(html).toContain(
      "948 companies read, 12 changed, 936 unchanged, 2 failed"
    )
    // What failed is its attention item's.
    expect(html).not.toContain("IDX answered 500")
  })

  test("says how a running run stands, and that it holds off another", async () => {
    const html = await row({
      lastRun: last(
        {
          startedAt: "2026-11-14T13:17:12.000Z",
          finishedAt: null,
          outcome: "running",
        },
        true
      ),
    })
    expect(html).toContain("Running Nov 14, 20:17 WIB Running for 48 s")
    expect(html).toContain("A run is in progress")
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

  test("says a run kept the old table, its reason left to its attention item", async () => {
    const html = await sectors({
      run: { _tag: "Kept", reason: "Only 12 of 957 profiles decoded." },
      ranAt: "2026-11-17T15:00:00.000Z",
    })
    expect(html).toContain("Kept the old table Nov 17, 22:00 WIB")
    expect(html).toContain("957 rows, filled Nov 16, 22:00 WIB")
    expect(html).not.toContain("Only 12 of 957")
  })

  test("says a run failed, its error left to its attention item", async () => {
    const html = await sectors({
      run: { _tag: "Failed", message: "IDX answered 503" },
      ranAt: "2026-11-17T15:00:00.000Z",
    })
    expect(html).toContain("Failed Nov 17, 22:00 WIB")
    expect(html).not.toContain("IDX answered 503")
  })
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
