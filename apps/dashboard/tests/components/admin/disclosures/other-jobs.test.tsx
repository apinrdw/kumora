import { expect, test } from "vitest"

import { DisclosureOtherJobs } from "@/components/admin/disclosures/other-jobs"
import { RunId } from "@/server/archive/run"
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

const row = async (
  result: RegisterReportResult | undefined,
  nextRun: string | null = null,
  inProgress = false
) =>
  (
    await renderAt("/", () => (
      <DisclosureOtherJobs
        registerReportRun={{
          lastRun:
            result === undefined
              ? undefined
              : { result, inProgress, workflowStatus: null },
          nextRun,
        }}
        now="2026-12-01T14:00:48.000Z"
      />
    ))
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")

test("says no run has happened yet, with Parse now, and no time on a stage that runs no schedule", async () => {
  const text = await row(undefined)
  expect(text).toContain(
    "Last run Never Result \u2014 Parse now Register reports"
  )
  expect(text).not.toContain("Next due")
})

test("says the last run's outcome, start and counts, and when the next is due", async () => {
  const text = await row(COMPLETE, "2026-12-02T14:00:00.000Z")
  expect(text).toContain(
    "Complete Dec 01, 21:00 WIB Next due Dec 02, 21:00 WIB"
  )
  expect(text).toContain("1,940 parsed, 0 failed, 4 passed over")
  expect(text).not.toContain("wait for the next run")
})

test("says reports wait for the next run", async () => {
  expect(await row({ ...COMPLETE, more: true })).toContain(
    "More register reports wait for the next run"
  )
})

test("says how a running run stands, and that it holds off another", async () => {
  const text = await row(
    { ...COMPLETE, finishedAt: null, outcome: "running" },
    null,
    true
  )
  expect(text).toContain("Running Dec 01, 21:00 WIB Running for 48 s")
  expect(text).toContain("A run is in progress")
})
