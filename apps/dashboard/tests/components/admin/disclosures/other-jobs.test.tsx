import { expect, test } from "vitest"

import { DisclosureOtherJobs } from "@/components/admin/disclosures/other-jobs"
import { RunId } from "@/server/archive/run"
import type { AttachmentMigrationResult } from "@/server/attachment-migration/run-result"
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
  inProgress = false,
  migration?: AttachmentMigrationResult,
  parsing = true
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
          parsing,
        }}
        ownershipChangeRun={{
          lastRun: undefined,
          nextRun: null,
          parsing: false,
          spentToday: 0,
          capTicks: 1_100_000_000,
        }}
        attachmentMigrationRun={{
          lastRun:
            migration === undefined
              ? undefined
              : { result: migration, inProgress: false, workflowStatus: null },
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

test("has the attachment migration run, with Migrate now and no schedule", async () => {
  expect(await row(undefined)).toContain(
    "Last run Never Result \u2014 Migrate now Attachment migration"
  )
  const text = await row(COMPLETE, null, false, {
    id: RunId.make("admin-1796137200000"),
    trigger: "admin",
    startedAt: "2026-12-01T13:00:00.000Z",
    finishedAt: "2026-12-01T14:00:00.000Z",
    outcome: "partial",
    attachmentsMoved: 100_000,
    attachmentsFailed: 2,
    failures: [],
    more: true,
    error: null,
  })
  expect(text).toContain("Partial Dec 01, 20:00 WIB")
  expect(text).toContain("100,000 moved, 2 failed")
  expect(text).toContain("More attachments wait for the next run")
})

test("disables Parse now while parsing register reports is off, and says so", async () => {
  const html = await renderAt("/", () => (
    <DisclosureOtherJobs
      registerReportRun={{
        lastRun: { result: COMPLETE, inProgress: false, workflowStatus: null },
        nextRun: null,
        parsing: false,
      }}
      ownershipChangeRun={{
        lastRun: undefined,
        nextRun: null,
        parsing: false,
        spentToday: 0,
        capTicks: 1_100_000_000,
      }}
      attachmentMigrationRun={{ lastRun: undefined }}
      now="2026-12-01T14:00:48.000Z"
    />
  ))
  // Before hydration every button is disabled: the title says why this one is.
  expect(html).toMatch(
    /<button[^>]*title="Parsing register reports is off\."[^>]*>[^<]*(<[^>]*>[^<]*)*?Parse now/
  )
  expect(html).toContain(">Parsing register reports is off.</p>")
})

test("shows the last ownership-change parse run, its spend against the daily cap, and its Parse now off until parsing is on", async () => {
  const lastRun = {
    result: {
      id: RunId.make("cron-2026-12-01"),
      trigger: "cron" as const,
      startedAt: "2026-12-01T14:00:00.000Z",
      finishedAt: "2026-12-01T14:20:00.000Z",
      outcome: "partial" as const,
      changesParsed: 398,
      changesNotAddingUp: 12,
      changesFailed: 1,
      changesWaiting: 1,
      changesRefused: 0,
      changesOverCap: 2,
      refusalError: null,
      failures: [],
      costTicks: 1_090_000_000,
      more: true,
      error: null,
    },
    inProgress: false,
    workflowStatus: null,
  }
  const render = (parsing: boolean) =>
    renderAt("/", () => (
      <DisclosureOtherJobs
        registerReportRun={{
          lastRun: {
            result: COMPLETE,
            inProgress: false,
            workflowStatus: null,
          },
          nextRun: null,
          parsing: true,
        }}
        ownershipChangeRun={{
          lastRun,
          nextRun: null,
          parsing,
          spentToday: 1_120_000_000,
          capTicks: 1_100_000_000,
        }}
        attachmentMigrationRun={{ lastRun: undefined }}
        now="2026-12-01T14:30:00.000Z"
      />
    ))
  const off = await render(false)
  const text = off.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")
  expect(text).toContain("Ownership changes")
  expect(text).toContain("398 parsed, 12 not adding up, 1 failed, 1 waiting")
  expect(text).toContain("More ownership changes wait for the next run")
  expect(text).toContain("at most 10,000 neurons ($0.1100) of Workers AI a day")
  expect(text).toContain("Workers AI cost $0.1090 this run, and $0.1120 today")
  expect(text).toContain(
    "2 ownership changes wait for tomorrow: Workers AI spend reached the daily cap."
  )
  expect(off).toContain(">Parsing ownership changes is off.</p>")
  expect(await render(true)).not.toContain("Parsing ownership changes is off.")
})
