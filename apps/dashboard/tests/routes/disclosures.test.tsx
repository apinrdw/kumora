// @vitest-environment happy-dom
// The Disclosures route's own wiring, its read faked: which pages it reads
// again by itself, and what it keeps in its URL.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { WibDate } from "@workspace/relay"
import type { Effect } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest"

import { AWAITED_READS } from "@/components/admin/archive/use-live-page"
import { Route } from "@/routes/_app/admin/disclosures"
import { RunId, type RunOutcome } from "@/server/archive/run"
import type { disclosureArchivePage } from "@/server/admin/disclosures"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const { read } = vi.hoisted(() => ({ read: vi.fn<() => Promise<unknown>>() }))
// The server functions, which a browser calls over HTTP.
vi.mock("@/server/admin/disclosures.functions", () => ({
  disclosureArchiveFn: read,
  runDisclosuresNowFn: () => undefined,
}))
vi.mock("@/server/admin/disclosure-days.functions", () => ({
  disclosureDayFn: () => undefined,
}))
vi.mock("@/server/admin/disclosure-runs.functions", () => ({
  disclosureRunFn: () => undefined,
  olderDisclosureRunsFn: () => Promise.resolve([]),
}))
vi.mock("@/server/admin/register-reports.functions", () => ({
  parseRegisterReportsNowFn: () => undefined,
  registerReportRunFn: () => undefined,
  registerReportsFn: () => Promise.resolve({ coverage: [] }),
}))
vi.mock("@/server/admin/ownership-changes.functions", () => ({
  ownershipChangeRunFn: () => undefined,
  ownershipChangesFn: () =>
    Promise.resolve({
      coverage: {
        parserVersion: "rules/1+gpt-oss-120b/1",
        parsed: 0,
        notAddingUp: [],
        notAddingUpCount: 0,
        failed: [],
        failedCount: 0,
        waiting: 0,
      },
    }),
  parseOwnershipChangesNowFn: () => undefined,
}))
vi.mock("@/server/admin/attachment-migration.functions", () => ({
  attachmentMigrationRunFn: () => undefined,
  migrateAttachmentsNowFn: () => undefined,
}))
vi.mock("@/server/admin/disclosure-retry.functions", () => ({
  retryUnavailableAttachmentFn: () => undefined,
}))

type Page = Effect.Success<ReturnType<typeof disclosureArchivePage>>

const NOW = "2026-12-01T09:31:00.000Z"

// The page of a stage with no schedule whose last recorded run says `outcome`,
// `inProgress` as its Workflow says.
const pageOf = (outcome: RunOutcome, inProgress: boolean): Page => ({
  status: {
    state: "current",
    attention: [],
    newlyUnavailable: 0,
    waiting: { attachments: 0, backfillLeft: 0, olderRules: 0, failed: false },
    runs: { running: inProgress ? NOW : null, last: null },
    schedule: null,
  },
  coverage: {
    earliestDay: null,
    recentFrom: WibDate.make("2026-11-25"),
    recentWaiting: 0,
    complete: 0,
    recent: 0,
    incomplete: 0,
    stuck: 0,
    notListed: 0,
    backfillLeft: 0,
    months: [],
  },
  categories: { categories: [], olderRules: 0 },
  parsing: [{ category: "register-report", parsing: true }],
  now: NOW,
  recentDays: [],
  recentRuns: [
    {
      id: RunId.make("admin-1"),
      trigger: "admin",
      startedAt: NOW,
      finishedAt: outcome === "running" ? null : NOW,
      outcome,
      versionsAdded: 0,
      revisionsAdded: 0,
      entriesSkipped: 0,
      attachmentsStored: 0,
      notStoredCount: 0,
      unlistedCount: 0,
    },
  ],
  unavailable: { total: 0, newly: 0, attachments: [] },
  registerReportRun: { lastRun: undefined, nextRun: null, parsing: true },
  recentRegisterReportRuns: [],
  ownershipChangeRun: {
    lastRun: undefined,
    nextRun: null,
    parsing: false,
    spentToday: 0,
    capTicks: 1_100_000_000,
  },
  recentOwnershipChangeRuns: [],
  attachmentMigrationRun: { lastRun: undefined },
  recentAttachmentMigrationRuns: [],
})

// The route under the app's pathless layout, as routeTree.gen.ts nests it,
// each read answering a page 5 seconds newer than the last.
const open = async (page: Page, url = "/admin/disclosures") => {
  let reads = 0
  read.mockImplementation(() => {
    const now = new Date(Date.parse(NOW) + 5_000 * reads).toISOString()
    reads += 1
    return Promise.resolve({ ...page, now })
  })
  const root = createRootRoute({ component: Outlet })
  const app = createRoute({
    getParentRoute: () => root,
    id: "_app",
    component: Outlet,
  })
  const disclosures = Route.update({
    id: "/admin/disclosures",
    path: "/admin/disclosures",
    getParentRoute: () => app,
  } as Parameters<typeof Route.update>[0])
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([disclosures])]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  const container = document.body.appendChild(document.createElement("div"))
  const dom = createRoot(container)
  onTestFinished(async () => {
    await act(async () => dom.unmount())
    container.remove()
  })
  await act(() => router.load())
  await act(async () => dom.render(<RouterProvider router={router} />))
  expect(container.querySelector("h1")?.textContent).toBe("Disclosures")
  expect(reads).toBe(1)
  const button = (name: string) =>
    [...container.querySelectorAll("button")].find(
      (each) => each.textContent === name
    )
  return {
    search: () => router.state.location.searchStr,
    press: (name: string) => act(async () => button(name)?.click()),
    // The run filter that is picked.
    filter: () =>
      container.querySelector('button[aria-pressed="true"]')?.textContent,
    // The reads a minute later. Each interval alone: React renders only as an
    // act ends.
    later: async () => {
      for (let i = 0; i < 12; i++)
        await act(() => vi.advanceTimersByTimeAsync(5_100))
      return reads
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  read.mockReset()
})

test("reads a page again a few times whose run ended, while its record says running", async () => {
  const { later } = await open(pageOf("running", false))
  expect(await later()).toBe(1 + AWAITED_READS)
})

test("doesn't read a page again whose runs' ends are recorded", async () => {
  const { later } = await open(pageOf("failed", false))
  expect(await later()).toBe(1)
})

test("reads a page again as long as a run is in progress", async () => {
  const { later } = await open(pageOf("running", true))
  expect(await later()).toBe(13)
})

test("opens its run log under the filter its URL names, and All under one it doesn't know", async () => {
  const named = await open(
    pageOf("failed", false),
    "/admin/disclosures?runs=not-complete"
  )
  expect(named.filter()).toBe("Not complete")
  // Shareholding's, which this log has not.
  const unknown = await open(
    pageOf("failed", false),
    "/admin/disclosures?runs=parse"
  )
  expect(unknown.filter()).toBe("All")
  expect(unknown.search()).toBe("")
})

test("keeps the run log's filter in its URL, through a refresh and Show 30 days", async () => {
  const { search, press, filter, later } = await open(pageOf("running", true))
  expect(search()).toBe("")
  await press("Not complete")
  expect(search()).toBe("?runs=not-complete")
  expect(await later()).toBe(13)
  await press("Show 30 days")
  expect(filter()).toBe("Not complete")
  expect(search()).toBe("?runs=not-complete")
  await press("All")
  expect(search()).toBe("")
})
