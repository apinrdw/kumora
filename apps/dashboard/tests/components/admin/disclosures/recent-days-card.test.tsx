// @vitest-environment happy-dom
import { WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import type { ReadDisclosureDay } from "@/components/admin/disclosures/day-detail"
import { DisclosureRecentDaysCard } from "@/components/admin/disclosures/recent-days-card"
import { RunId, type RunOutcome } from "@/server/archive/run"
import type {
  DisclosureCoverage,
  DisclosureCoverageState,
} from "@/server/disclosures/coverage"
import type { DisclosureDayDetail } from "@/server/disclosures/day-detail"
import type { RecentDayCounts } from "@/server/disclosures/recent-days"
import type { DisclosureRunSummary } from "@/server/disclosures/run-result"

import { renderAt } from "../../../support/render-at.tsx"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const day = (
  date: string,
  state: DisclosureCoverageState,
  waiting = 0,
  stuck = 0
) => ({
  date: WibDate.make(date),
  state,
  waiting,
  stuckAttachments: stuck,
})

// 1 December 2026 in WIB, the recent days from 25 November.
const COVERAGE: DisclosureCoverage = {
  earliestDay: WibDate.make("2026-11-24"),
  recentFrom: WibDate.make("2026-11-25"),
  recentWaiting: 0,
  complete: 0,
  recent: 5,
  incomplete: 1,
  stuck: 0,
  notListed: 2,
  backfillLeft: 1,
  months: [
    {
      month: "2026-11",
      days: [
        ...Array.from({ length: 23 }, () => null),
        day("2026-11-24", "incomplete", 9),
        day("2026-11-25", "recent"),
        day("2026-11-26", "recent"),
        day("2026-11-27", "recent", 1),
        day("2026-11-28", "recent"),
        day("2026-11-29", "not-listed"),
        day("2026-11-30", "recent"),
      ],
    },
    { month: "2026-12", days: [day("2026-12-01", "recent", 3)] },
  ],
}

const DAYS: ReadonlyArray<RecentDayCounts> = [
  { date: WibDate.make("2026-11-27"), disclosures: 1, stored: 1 },
  { date: WibDate.make("2026-11-30"), disclosures: 1204, stored: 2410 },
  { date: WibDate.make("2026-12-01"), disclosures: 120, stored: 240 },
]

const run = (
  startedAt: string,
  outcome: RunOutcome,
  attachmentsStored: number
): DisclosureRunSummary => ({
  id: RunId.make(`cron-${startedAt}`),
  trigger: "cron",
  startedAt,
  finishedAt: outcome === "running" ? null : startedAt,
  outcome,
  versionsAdded: 0,
  revisionsAdded: 0,
  entriesSkipped: 0,
  attachmentsStored,
  notStoredCount: 0,
  unlistedCount: 0,
})

// Newest first, as the page reads them.
const RUNS = [
  // 10:15 to 10:29 WIB on 1 December: a firing, and an admin's run.
  run("2026-12-01T03:20:00.000Z", "running", 0),
  run("2026-12-01T03:15:02.000Z", "complete", 4),
  // 00:00 WIB.
  run("2026-11-30T17:00:00.000Z", "complete", 0),
  // 23:45 and 12:00 WIB on 30 November.
  run("2026-11-30T16:59:59.999Z", "failed", 0),
  run("2026-11-30T05:00:00.000Z", "partial", 40),
  run("2026-11-27T05:00:00.000Z", "complete", 1),
]

const DETAIL: DisclosureDayDetail = {
  date: WibDate.make("2026-11-30"),
  state: "recent",
  disclosures: 1204,
  stored: 2410,
  waiting: 0,
  stuckAttachments: 0,
  unlisted: null,
  unavailable: 0,
  listedAt: "2026-12-01T03:15:00.000Z",
  completeAt: null,
  waitingAttachments: [],
  unavailableAttachments: [],
}

const answer: ReadDisclosureDay = (date) => Effect.succeed({ ...DETAIL, date })

const READ_AT = "2026-12-01T03:21:00.000Z"

const card = (
  readDay: ReadDisclosureDay = answer,
  {
    days = DAYS,
    runs = RUNS,
    readAt = READ_AT,
    coverage = COVERAGE,
    runsSchedule = true,
  }: {
    readonly runsSchedule?: boolean
    readonly coverage?: DisclosureCoverage
    readonly days?: ReadonlyArray<RecentDayCounts>
    readonly runs?: ReadonlyArray<DisclosureRunSummary>
    readonly readAt?: string
  } = {}
) => (
  <DisclosureRecentDaysCard
    coverage={coverage}
    days={days}
    runs={runs}
    runsSchedule={runsSchedule}
    readAt={readAt}
    readDay={readDay}
  />
)

let container: HTMLElement
let root: Root

beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

const mount = (...args: Parameters<typeof card>) =>
  act(async () => root.render(card(...args)))

const rows = () => [...container.querySelectorAll("h3 button")]
const row = (name: RegExp) => {
  const found = rows().find((each) =>
    name.test(each.getAttribute("aria-label") ?? "")
  )
  if (!(found instanceof HTMLElement)) throw new Error(`No row ${String(name)}`)
  return found
}
const press = (name: RegExp) => act(async () => row(name).click())

// A row's bars: each slot's, whether a run of it failed, and its height.
const bars = (name: RegExp) =>
  [...row(name).querySelectorAll("[data-slot-of-day]")].map((bar) => ({
    slot: Number(bar.getAttribute("data-slot-of-day")),
    failed: bar.getAttribute("data-outcome") === "failed",
    height: Number(bar.getAttribute("height")),
  }))

describe("the last 7 days", () => {
  test("have a row each, newest first, named with its counts and runs", async () => {
    await mount()
    expect(rows().map((each) => each.getAttribute("aria-label"))).toEqual([
      "Today, 1 December 2026: Recent, 120 disclosures, 240 attachments stored, 3 waiting. 3 runs stored 4 attachments, 1 running",
      "Mon, Nov 30, 30 November 2026: Recent, 1,204 disclosures, 2,410 attachments stored, none waiting. 2 runs stored 40 attachments, 1 failed",
      "Sun, Nov 29, 29 November 2026: Not yet listed. No runs",
      "Sat, Nov 28, 28 November 2026: Recent, 0 disclosures, 0 attachments stored, none waiting. No runs",
      "Fri, Nov 27, 27 November 2026: Recent, 1 disclosure, 1 attachment stored, 1 waiting. 1 run stored 1 attachment",
      "Thu, Nov 26, 26 November 2026: Recent, 0 disclosures, 0 attachments stored, none waiting. No runs",
      "Wed, Nov 25, 25 November 2026: Recent, 0 disclosures, 0 attachments stored, none waiting. No runs",
    ])
  })

  test("say how many of a day's attachments are stuck", async () => {
    await mount(answer, {
      coverage: {
        ...COVERAGE,
        months: [
          { month: "2026-12", days: [day("2026-12-01", "stuck", 3, 2)] },
        ],
      },
    })
    const today = row(/^Today/)
    expect(today.getAttribute("aria-label")).toContain(
      "Stuck, 120 disclosures, 240 attachments stored, 3 waiting, 2 stuck."
    )
    expect(today.textContent).toContain("2 stuck")
    expect(
      today.querySelector("[data-state]")?.getAttribute("data-state")
    ).toBe("stuck")
  })

  test("show a dash, not 0, for a day no run has listed", async () => {
    await mount()
    expect(row(/Nov 29/).textContent.match(/—/g)).toHaveLength(3)
    expect(row(/Nov 28/).textContent).not.toContain("—")
  })

  test("draw a bar per 15 minutes of the WIB day with a run, as high as it stored", async () => {
    await mount()
    const monday = bars(/Nov 30/)
    expect(monday.map(({ slot, failed }) => [slot, failed])).toEqual([
      [48, false],
      [95, true],
    ])
    const today = bars(/^Today/)
    // Two runs of one slot are one bar.
    expect(today.map(({ slot }) => slot)).toEqual([0, 41])
    // One scale for all seven days: 4 is a tenth of the 40 of the 30th.
    expect((today[1]?.height ?? 0) / (monday[0]?.height ?? 0)).toBeCloseTo(
      0.1,
      1
    )
    // A run that stored nothing still shows.
    expect(today[0]?.height).toBeGreaterThan(0)
    expect(bars(/Nov 28/)).toEqual([])
  })

  test("color red only what a failed run stored, of a slot with others", async () => {
    await mount(answer, {
      runs: [
        run("2026-12-01T03:20:00.000Z", "failed", 10),
        run("2026-12-01T03:15:00.000Z", "complete", 30),
      ],
    })
    const [bar] = bars(/^Today/)
    expect(bar).toMatchObject({ slot: 41, failed: true, height: 24 })
    const red = row(/^Today/).querySelector("[data-failed-part]")
    expect(red?.getAttribute("height")).toBe("6")
  })

  test("say what the tallest bar stored, and how often Production's runs start", async () => {
    await mount()
    expect(container.textContent).toContain(
      "A bar is 15 minutes of the WIB day in which a run started"
    )
    expect(container.textContent).toContain("The tallest stored 40 attachments")
    expect(container.textContent).toContain("A run starts every 15 minutes.")
    expect(container.textContent).not.toContain("an admin starts it")
  })

  test("say that a run of a stage without a schedule is an admin's", async () => {
    await mount(answer, { runsSchedule: false })
    expect(container.textContent).toContain(
      "This stage runs no schedule: a run starts only when an admin starts it."
    )
    expect(container.textContent).not.toContain("every 15 minutes")
  })

  test("say no run started, as on a Preview", async () => {
    await mount(answer, { runs: [], days: [] })
    expect(container.textContent).toContain("No run started in these 7 days.")
    expect(container.textContent).not.toContain("tallest")
    expect(rows()).toHaveLength(7)
  })

  test("say nothing of a tallest bar when no run stored an attachment", async () => {
    await mount(answer, {
      runs: [run("2026-12-01T03:15:00.000Z", "complete", 0)],
    })
    expect(container.textContent).not.toContain("tallest")
    expect(row(/^Today/).getAttribute("aria-label")).toContain(
      "1 run stored no attachment"
    )
  })

  test("are read without JavaScript", async () => {
    const html = await renderAt("/", () => card())
    expect(html).toContain("Today, 1 December 2026: Recent, 120 disclosures")
    expect(html).toContain('data-slot-of-day="48"')
  })

  test("open a day to the detail the months open, several at once", async () => {
    const readDay = vi.fn<ReadDisclosureDay>(answer)
    await mount(readDay)
    expect(readDay).not.toHaveBeenCalled()
    await press(/Nov 30/)
    expect(readDay).toHaveBeenCalledExactlyOnceWith("2026-11-30")
    expect(row(/Nov 30/).getAttribute("aria-expanded")).toBe("true")
    expect(container.querySelector("h4")?.textContent).toBe("30 November 2026")
    expect(container.querySelector("dl")?.textContent).toContain(
      "Attachments stored2,410"
    )
    await press(/^Today/)
    expect(
      [...container.querySelectorAll("h4")].map((each) => each.textContent)
    ).toEqual(["1 December 2026", "30 November 2026"])
    await press(/Nov 30/)
    expect(container.querySelectorAll("h4")).toHaveLength(1)
  })

  test("keep an open day when the page is read again, and read it again", async () => {
    const readDay = vi.fn<ReadDisclosureDay>(answer)
    await mount(readDay)
    await press(/Nov 30/)
    await mount(readDay, { readAt: "2026-12-01T03:36:00.000Z" })
    expect(row(/Nov 30/).getAttribute("aria-expanded")).toBe("true")
    expect(readDay).toHaveBeenCalledTimes(2)
  })
})
