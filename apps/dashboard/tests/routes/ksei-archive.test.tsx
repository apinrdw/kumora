// @vitest-environment happy-dom
// The KSEI archive page following its runs, its server functions faked. The
// refresh's own timing and failures are use-live-page.test.tsx's.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { Route } from "@/routes/_app/admin/ksei"
import { RunId } from "@/server/archive/run"
import type { kseiArchiveFn } from "@/server/admin/ksei.functions"
import type { KseiRunInProgress } from "@/server/ksei/archive-status"
import type { KseiCoverage } from "@/server/ksei/coverage"
import type { KseiLoggedRun } from "@/server/ksei/logged-runs"
import type { KseiRunResult } from "@/server/ksei/run-result"

type Page = Awaited<ReturnType<typeof kseiArchiveFn>>

const server = vi.hoisted(() => ({
  page: vi.fn<() => Promise<unknown>>(),
  run: vi.fn<(call: { data: { id: string } }) => Promise<unknown>>(),
  start: vi.fn<() => Promise<{ readonly id: string }>>(),
}))
vi.mock("@/server/admin/ksei.functions", () => ({
  kseiArchiveFn: server.page,
  kseiRunFn: server.run,
  runKseiNowFn: server.start,
  parseKseiNowFn: server.start,
  deepBackfillKseiFn: server.start,
}))

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
// What happy-dom lacks of the panel's exit.
Element.prototype.getAnimations = () => []

const result = (run: Partial<KseiRunResult>): KseiRunResult => ({
  id: RunId.make("admin-1764601200000"),
  trigger: "admin",
  startedAt: "2026-12-01T15:00:00.000Z",
  finishedAt: "2026-12-01T15:00:30.000Z",
  outcome: "complete",
  reportsAdded: 2,
  newVersions: 0,
  reportsChecked: 72,
  md5Mismatches: [],
  listingFailures: [],
  notStored: [],
  error: null,
  deep: null,
  ...run,
})

const logged = (
  run: Partial<Extract<KseiLoggedRun, { kind: "archive" }>>
): KseiLoggedRun => ({
  kind: "archive",
  id: RunId.make("admin-1764601200000"),
  trigger: "admin",
  startedAt: "2026-12-01T15:00:00.000Z",
  finishedAt: "2026-12-01T15:00:30.000Z",
  outcome: "complete",
  reportsAdded: 2,
  newVersions: 0,
  md5MismatchCount: 0,
  listingFailureCount: 0,
  notStoredCount: 0,
  probeFailureCount: null,
  ...run,
})

// Two quiet days, which fold together.
const QUIET = [20, 19].map((day) =>
  logged({
    id: RunId.make(`cron-2026-11-${day}`),
    trigger: "cron",
    startedAt: `2026-11-${day}T03:00:00.000Z`,
    reportsAdded: 0,
  })
)

const COVERAGE: KseiCoverage = {
  years: [
    {
      year: 2026,
      months: Array.from({ length: 11 }, (_, i) => ({
        month: `2026-${String(i + 1).padStart(2, "0")}`,
        kinds: {
          "securities-statistics": {
            state: "never-looked-for",
            probeFailure: null,
          },
          "securities-holdings": {
            state: "never-looked-for",
            probeFailure: null,
          },
        },
      })),
    },
  ],
  newestEnded: "2026-11",
}

// The page as read `second` seconds into the minute, no run in progress.
const at = (second: number, page: Partial<Page> = {}): Page => ({
  status: {
    state: "current",
    attention: [],
    waiting: { inProgress: [], toParse: [] },
    newest: null,
    due: null,
    schedule: null,
  },
  lastRun: undefined,
  lastParseRun: undefined,
  now: `2026-12-01T15:00:${String(second).padStart(2, "0")}.000Z`,
  recentRuns: QUIET,
  scheduledRuns: [],
  totals: { reports: second, bytes: 4_131 },
  lastDeepRun: undefined,
  lastDeepEnd: undefined,
  coverage: COVERAGE,
  ...page,
})

// `at`, its archive run running, or `run` in its place.
const running = (second: number, run: KseiRunInProgress = "archive-run") => {
  const page = at(second)
  return {
    ...page,
    status: {
      ...page.status,
      state: "waiting" as const,
      waiting: { inProgress: [run], toParse: [] },
    },
    lastRun: {
      result: result({ outcome: "running", finishedAt: null }),
      inProgress: run !== "parse-run",
      workflowStatus: null,
    },
    recentRuns: [logged({ outcome: "running", finishedAt: null }), ...QUIET],
  } satisfies Page
}

// `at`, its archive run ended.
const ended = (second: number) =>
  at(second, {
    lastRun: { result: result({}), inProgress: false, workflowStatus: null },
    recentRuns: [logged({}), ...QUIET],
  })

let root: Root
let container: HTMLElement
let visibility: DocumentVisibilityState
beforeEach(() => {
  vi.useFakeTimers()
  visibility = "visible"
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility
  )
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.restoreAllMocks()
  for (const mock of Object.values(server)) mock.mockReset()
  vi.useRealTimers()
})

// Opens the page, as its loader reads it first.
const open = async (first: Page, url = "/admin/ksei") => {
  server.page.mockResolvedValueOnce(first)
  const top = createRootRoute({ component: Outlet })
  const app = createRoute({
    getParentRoute: () => top,
    id: "_app",
    component: Outlet,
  })
  const ksei = Route.update({
    id: "/admin/ksei",
    path: "/admin/ksei",
    getParentRoute: () => app,
  } as Parameters<typeof Route.update>[0])
  const router = createRouter({
    routeTree: top.addChildren([app.addChildren([ksei])]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  await act(() => router.load())
  await act(async () => root.render(<RouterProvider router={router} />))
  server.page.mockClear()
  return router
}

// Just past the 5 seconds, as a refresh takes some of the time itself.
const pass = (ms = 5_100) => act(() => vi.advanceTimersByTimeAsync(ms))
const turn = (state: DocumentVisibilityState) =>
  act(async () => {
    visibility = state
    document.dispatchEvent(new Event("visibilitychange"))
    await vi.advanceTimersByTimeAsync(0)
  })

const button = (name: RegExp) => {
  const found = [...container.querySelectorAll("button")].find((each) =>
    name.test(each.getAttribute("aria-label") ?? each.textContent)
  )
  if (found === undefined) throw new Error(`no button ${name}`)
  return found
}
const press = (name: RegExp) => act(async () => button(name).click())
const reports = () => /holds (\d+) reports?/.exec(container.textContent)?.[1]
const announced = () =>
  [...container.querySelectorAll('[role="status"]')]
    .map(({ textContent }) => textContent)
    .filter((text) => text !== "")

describe("the KSEI archive page", () => {
  test.each(["archive-run", "deep-backfill", "parse-run"] as const)(
    "follows a running %s to its end, and reads no more",
    async (run) => {
      await open(running(1, run))
      server.page.mockResolvedValueOnce(running(6, run))
      await pass()
      expect(reports()).toBe("6")
      server.page.mockResolvedValueOnce(ended(11))
      await pass()
      expect(reports()).toBe("11")
      await pass(60_000)
      expect(server.page).toHaveBeenCalledTimes(2)
    }
  )

  test("reads nothing while no run is in progress", async () => {
    await open(ended(2))
    await turn("hidden")
    await turn("visible")
    await pass(60_000)
    expect(server.page).not.toHaveBeenCalled()
  })

  test("waits while the tab is hidden, and reads at once when it shows", async () => {
    await open(running(1))
    await turn("hidden")
    await pass(60_000)
    expect(server.page).not.toHaveBeenCalled()
    server.page.mockResolvedValueOnce(running(40))
    await turn("visible")
    expect(reports()).toBe("40")
  })

  test("follows a run that Run now starts", async () => {
    await open(ended(2))
    server.start.mockResolvedValueOnce({ id: "admin-1764601203000" })
    server.page.mockResolvedValueOnce(running(3))
    await press(/^Run now/)
    await pass(100)
    expect(container.textContent).toContain("Started admin-1764601203000.")
    expect(reports()).toBe("3")
    server.page.mockResolvedValueOnce(ended(8))
    await pass()
    expect(reports()).toBe("8")
  })

  test("a failed refresh keeps the last data and tries again", async () => {
    await open(running(1))
    server.page.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    await pass()
    expect(reports()).toBe("1")
    server.page.mockResolvedValueOnce(running(11))
    await pass()
    expect(reports()).toBe("11")
  })

  test("says a run's end once", async () => {
    await open(running(1))
    server.page.mockResolvedValue(running(6))
    await pass()
    expect(announced()).toEqual([])
    server.page.mockResolvedValue(ended(11))
    await pass()
    expect(announced()).toEqual([
      "Archive run ended, complete: Stored 2 reports.",
    ])
  })

  test("a refresh keeps the month, the runs and folds that are open, the filter and the focus", async () => {
    server.run.mockImplementation(({ data: { id } }) =>
      Promise.resolve({
        kind: "archive",
        run: {
          result: result({ id: RunId.make(id) }),
          inProgress: false,
          workflowStatus: null,
        },
        now: "2026-12-01T15:00:02.000Z",
      })
    )
    await open(running(1))
    await press(/^March 2026\./)
    await press(/^2 days, 2 runs, nothing new/)
    await press(/^22:00/)
    expect(container.querySelector('[aria-label$=" detail"]')).not.toBeNull()
    await press(/^Archive$/)
    button(/^March 2026\./).focus()
    const focused = document.activeElement
    const detail = container.querySelector('[aria-label$=" detail"]')

    for (const page of [running(6), running(11), ended(16)]) {
      server.page.mockResolvedValueOnce(page)
      await pass()
      expect(reports()).toBe(String(page.totals.reports))
      expect(button(/^March 2026\./).getAttribute("aria-pressed")).toBe("true")
      expect(button(/^Archive$/).getAttribute("aria-pressed")).toBe("true")
      expect(container.querySelector('[aria-label$=" detail"]')).toBe(detail)
      expect(document.activeElement).toBe(focused)
    }
    await press(/^All$/)
    expect(
      button(/^2 days, 2 runs, nothing new/).getAttribute("aria-expanded")
    ).toBe("true")
  })

  test("holds the day log's filter in its URL, with no read of the page", async () => {
    const router = await open(ended(2))
    await press(/^Not complete$/)
    expect(router.state.location.href).toBe("/admin/ksei?runs=not-complete")
    expect(container.textContent).toContain(
      "Every run of the past 30 days is complete."
    )
    await press(/^All$/)
    expect(router.state.location.href).toBe("/admin/ksei")
    expect(server.page).not.toHaveBeenCalled()
  })

  test("opens on its URL's filter, and keeps it across a run's start and refreshes", async () => {
    const router = await open(ended(2), "/admin/ksei?runs=parse")
    const kept = () => {
      expect(router.state.location.href).toBe("/admin/ksei?runs=parse")
      expect(button(/^Parse$/).getAttribute("aria-pressed")).toBe("true")
    }
    kept()
    server.start.mockResolvedValueOnce({ id: "admin-1764601203000" })
    server.page.mockResolvedValueOnce(running(3))
    await press(/^Run now/)
    await pass(100)
    expect(reports()).toBe("3")
    kept()
    server.page.mockResolvedValueOnce(ended(8))
    await pass()
    expect(reports()).toBe("8")
    kept()
  })

  test("a run started from a missed run's item keeps the page saying so, and the focus on the heading", async () => {
    const page = ended(2)
    await open({
      ...page,
      status: {
        ...page.status,
        state: "needs-attention",
        attention: [
          {
            _tag: "MissedRun",
            job: "archive",
            at: "2026-12-01T03:00:00.000Z",
            next: "2026-12-02T03:00:00.000Z",
          },
        ],
      },
    })
    const id = "admin-1764601203000"
    server.start.mockResolvedValueOnce({ id })
    server.page.mockResolvedValueOnce(running(3))
    button(/^Run now/).focus()
    await press(/^Run now/)
    await pass(100)
    expect(container.textContent).not.toContain("didn't start")
    expect(announced()).toContain(`Archive run: started ${id}.`)
    expect(document.activeElement).toBe(container.querySelector("h1"))
  })

  test("a job's button keeps the focus while the run it started is in progress", async () => {
    await open(ended(2))
    server.start.mockResolvedValueOnce({ id: "admin-1764601203000" })
    server.page.mockResolvedValueOnce(running(3))
    const run = button(/^Run now/)
    run.focus()
    await press(/^Run now/)
    await pass(100)
    expect(run.getAttribute("aria-disabled")).toBe("true")
    expect(document.activeElement).toBe(run)
  })

  test("awaits the record of a run that has ended, and not for ever", async () => {
    const unrecorded = at(2, {
      lastRun: {
        result: result({ outcome: "running", finishedAt: null }),
        inProgress: false,
        workflowStatus: null,
      },
      recentRuns: [logged({ outcome: "running", finishedAt: null })],
    })
    await open(unrecorded)
    server.page.mockImplementation(() =>
      Promise.resolve({
        ...unrecorded,
        now: new Date(Date.parse(unrecorded.now) + 60_000).toISOString(),
      })
    )
    for (let read = 0; read < 10; read++) await pass()
    expect(server.page).toHaveBeenCalledTimes(3)
  })

  test("gives the focus to the heading when a refresh takes its element", async () => {
    const page = running(1)
    await open({
      ...page,
      status: {
        ...page.status,
        state: "needs-attention",
        attention: [
          {
            _tag: "ArchiveRun",
            run: result({ outcome: "failed", error: "KSEI 405" }),
            rerunning: true,
          },
        ],
      },
    })
    button(/^Run now/).focus()
    expect(document.activeElement?.textContent).toContain("Run now")
    server.page.mockResolvedValueOnce(ended(6))
    await pass()
    expect(container.textContent).not.toContain("KSEI 405")
    expect(document.activeElement).toBe(container.querySelector("h1"))
  })

  test("has the status and what needs attention, the jobs, the wall, the log and the archive's size in order", async () => {
    await open(ended(2))
    expect(
      [...container.querySelectorAll("h1, h2, p.num")]
        .map(({ textContent }) => textContent)
        .filter((text) => /archive|Jobs|Months|log/i.test(text))
    ).toEqual([
      "KSEI archive",
      "Jobs",
      "Months since November 2018",
      "Day log",
      "The archive holds 2 reports, 4.1 KB.",
    ])
  })
})
