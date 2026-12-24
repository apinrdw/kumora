// @vitest-environment happy-dom
import { StockCode, WibDate } from "@workspace/relay"
import { loadServerFn, LoaderError } from "@workspace/server/loader"
import { Effect, Schema } from "effect"
import { act, type ComponentProps, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import type {
  ReadDisclosureRun,
  ReadAttachmentMigrationRun,
  ReadRegisterReportRun,
} from "@/components/admin/disclosures/run-detail"
import {
  DisclosureRunLog,
  type ReadOlderRuns,
} from "@/components/admin/disclosures/run-log"
import { ROWS_SHOWN } from "@/components/k/bounded-rows"
import type { RunLogFilter } from "@/lib/disclosure-run-log"
import type { OpenedDisclosureRun } from "@/server/admin/disclosure-runs"
import { RunId, type RunOutcome } from "@/server/archive/run"
import { DisclosureKey } from "@/server/disclosures/key"
import type {
  DisclosureRunResult,
  DisclosureRunSummary,
} from "@/server/disclosures/run-result"
import type { AttachmentMigrationSummary } from "@/server/attachment-migration/run-result"
import type { OwnershipChangeSummary } from "@/server/ownership-changes/run-result"
import type { RegisterReportSummary } from "@/server/register-reports/run-result"

import {
  endedSession,
  sentTo,
  SIGN_IN,
} from "../../../support/ended-session.ts"
import { renderAt } from "../../../support/render-at.tsx"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const run = (
  startedAt: string,
  outcome: RunOutcome = "complete",
  counts: Partial<DisclosureRunSummary> = {}
): DisclosureRunSummary => ({
  id: RunId.make(`cron-${startedAt}`),
  trigger: "cron",
  startedAt,
  finishedAt: outcome === "running" ? null : startedAt,
  outcome,
  versionsAdded: 0,
  revisionsAdded: 0,
  entriesSkipped: 0,
  attachmentsStored: 0,
  notStoredCount: 0,
  unlistedCount: 0,
  ...counts,
})

const RUNS = [
  run("2026-12-01T03:15:00.000Z", "running"),
  run("2026-12-01T03:00:00.000Z", "complete", {
    versionsAdded: 4,
    attachmentsStored: 10,
  }),
  run("2026-11-30T05:00:00.000Z", "failed"),
]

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

const unread: ReadOlderRuns = () => Effect.succeed([])
const unopened = () => Effect.die("not opened")

// 10:20 WIB on 1 December 2026, the recent days from 25 November.
const NOW = "2026-12-01T03:20:00.000Z"

// The log with its filter held as its page holds it.
function Log(
  props: Omit<ComponentProps<typeof DisclosureRunLog>, "filter" | "onFilter">
) {
  const [filter, setFilter] = useState<RunLogFilter>("all")
  return <DisclosureRunLog {...props} filter={filter} onFilter={setFilter} />
}

const log = (
  runs: ReadonlyArray<DisclosureRunSummary>,
  {
    now = NOW,
    recentFrom = "2026-11-25",
    readOlder = unread,
    readRun = unopened,
    registerReportRuns = [],
    readRegisterReportRun = unopened,
    migrationRuns = [],
    readAttachmentMigrationRun = unopened,
    ownershipChangeRuns = [],
  }: {
    readonly now?: string
    readonly recentFrom?: string
    readonly readOlder?: ReadOlderRuns
    readonly readRun?: ReadDisclosureRun
    readonly registerReportRuns?: ReadonlyArray<RegisterReportSummary>
    readonly readRegisterReportRun?: ReadRegisterReportRun
    readonly migrationRuns?: ReadonlyArray<AttachmentMigrationSummary>
    readonly readAttachmentMigrationRun?: ReadAttachmentMigrationRun
    readonly ownershipChangeRuns?: ReadonlyArray<OwnershipChangeSummary>
  } = {}
) => (
  <Log
    runs={runs}
    registerReports={{ runs: registerReportRuns, read: readRegisterReportRun }}
    now={now}
    recentFrom={WibDate.make(recentFrom)}
    readOlder={readOlder}
    readRun={readRun}
    ownershipChanges={{ runs: ownershipChangeRuns, read: unopened }}
    attachmentMigrations={{
      runs: migrationRuns,
      read: readAttachmentMigrationRun,
    }}
  />
)

const show = (ui: React.ReactNode) => act(async () => root.render(ui))

const buttons = () => [...container.querySelectorAll("button")]
const button = (name: RegExp) => {
  const found = buttons().find((each) => name.test(each.textContent ?? ""))
  if (found === undefined) throw new Error(`No button ${name}`)
  return found
}
const press = (name: RegExp) => act(async () => button(name).click())
const rows = () =>
  [...container.querySelectorAll("li")].map((each) =>
    [...each.querySelectorAll("button > :not(svg)")]
      .map((child) => child.textContent)
      .join(" ")
  )
const text = () => container.textContent ?? ""

describe("what the recent runs table showed, in the log", () => {
  test("each run, newest first, with its WIB start, outcome and counts", async () => {
    await act(async () => root.render(log(RUNS)))
    expect(container.textContent).toMatch(
      /10:15.*Running.*10:00.*Complete.*4.*10.*12:00.*Failed/
    )
  })

  test("says when there is none, and how long runs are kept", async () => {
    await act(async () => root.render(log([])))
    expect(container.textContent).toMatch(/No .*run in the past 7 days\./)
    expect(container.textContent).toMatch(/kept 30 days/i)
  })

  test("a run that ends is updated in place", async () => {
    await act(async () => root.render(log(RUNS)))
    await act(async () =>
      root.render(
        log([
          run("2026-12-01T03:15:00.000Z", "complete", { versionsAdded: 1 }),
          ...RUNS.slice(1),
        ])
      )
    )
    expect(container.textContent).toContain("10:15")
    expect(container.textContent).not.toContain("Running")
  })
})

describe("the days", () => {
  // Today's runs: one that stored, one quiet, one failed. Yesterday's: one
  // that stored, one quiet, one failed.
  const TWO_DAYS = [
    run("2026-12-01T03:15:00.000Z", "complete", { attachmentsStored: 1 }),
    run("2026-12-01T03:00:00.000Z"),
    run("2026-11-30T17:00:00.000Z", "failed"),
    run("2026-11-30T16:45:00.000Z", "complete", {
      versionsAdded: 1204,
      attachmentsStored: 9,
    }),
    run("2026-11-30T16:30:00.000Z"),
    run("2026-11-30T16:15:00.000Z", "failed"),
  ]

  test("are WIB days, each with its runs, failures and counts", async () => {
    await show(log(TWO_DAYS))
    expect(
      [...container.querySelectorAll("h3")].map((each) => each.textContent)
    ).toEqual([
      "Today: 3 runs, 1 failed. 1 attachment",
      "Mon, Nov 30: 3 runs, 1 failed. 1,204 versions, 9 attachments",
    ])
  })

  test("today starts open with its quiet runs folded, and a closed day still shows its problems", async () => {
    await show(log(TWO_DAYS))
    expect(button(/^Today/).getAttribute("aria-expanded")).toBe("true")
    expect(button(/^Mon, Nov 30/).getAttribute("aria-expanded")).toBe("false")
    expect(rows()).toEqual([
      "10:15 Complete 1 attachment",
      "00:00 Failed Nothing stored",
      "23:15 Failed Nothing stored",
    ])

    await press(/^1 more, nothing new/)
    expect(rows()).toEqual([
      "10:15 Complete 1 attachment",
      "10:00 Complete Nothing new",
      "00:00 Failed Nothing stored",
      "23:15 Failed Nothing stored",
    ])

    await press(/^Mon, Nov 30/)
    expect(rows().slice(3)).toEqual([
      "23:45 Complete 1,204 versions, 9 attachments",
      "23:15 Failed Nothing stored",
    ])

    await press(/^Today/)
    expect(rows().slice(0, 2)).toEqual([
      "00:00 Failed Nothing stored",
      "23:45 Complete 1,204 versions, 9 attachments",
    ])
  })

  test("a wholly quiet day folds to one line", async () => {
    await show(log([run("2026-12-01T03:15:00.000Z")]))
    expect(rows()).toEqual([])
    await press(/^1 run, nothing new/)
    expect(rows()).toEqual(["10:15 Complete Nothing new"])
  })

  test("keep what is open when the page is read again, past midnight too", async () => {
    await show(log(TWO_DAYS))
    await press(/^1 more, nothing new/)
    await press(/^Mon, Nov 30/)
    await show(
      log(
        [
          run("2026-12-01T17:15:00.000Z", "complete", { versionsAdded: 1 }),
          ...TWO_DAYS,
        ],
        {
          now: "2026-12-01T17:20:00.000Z",
          recentFrom: "2026-11-26",
        }
      )
    )
    expect(rows()).toEqual([
      "00:15 Complete 1 version",
      "10:15 Complete 1 attachment",
      "10:00 Complete Nothing new",
      "00:00 Failed Nothing stored",
      "23:45 Complete 1,204 versions, 9 attachments",
      "23:15 Failed Nothing stored",
    ])
  })
})

describe("a run", () => {
  test.each([
    [
      "a budget partial",
      "partial",
      { attachmentsStored: 1000 },
      "Partial, budget spent 1,000 attachments",
    ],
    [
      "an attachment not stored",
      "partial",
      { attachmentsStored: 2, notStoredCount: 1 },
      "Partial 2 attachments, 1 not stored",
    ],
    [
      "more not stored than its record names",
      "partial",
      { notStoredCount: 50 },
      "Partial 50 or more not stored",
    ],
    [
      "older days not listed",
      "partial",
      { unlistedCount: 2 },
      "Partial 2 days not listed",
    ],
    [
      "an entry skipped",
      "partial",
      { versionsAdded: 1, entriesSkipped: 1 },
      "Partial 1 version, 1 entry skipped",
    ],
    [
      "revisions added",
      "complete",
      { versionsAdded: 1, revisionsAdded: 36 },
      "Complete 1 version, 36 revisions",
    ],
    [
      "only revisions added",
      "complete",
      { revisionsAdded: 1 },
      "Complete 1 revision",
    ],
    ["running", "running", {}, "Running In progress"],
    ["failed", "failed", { versionsAdded: 3 }, "Failed 3 versions"],
    [
      "ended without recording it",
      "failed",
      { finishedAt: null },
      "Failed Ended without recording its result",
    ],
  ] as const)("reads as it ended: %s", async (_, outcome, counts, read) => {
    await show(log([run("2026-12-01T03:15:00.000Z", outcome, counts)]))
    expect(rows()).toEqual([`10:15 ${read}`])
  })

  test("that only spent its budget is neutral, another partial amber", async () => {
    await show(
      log([
        run("2026-12-01T03:15:00.000Z", "partial", { attachmentsStored: 9 }),
        run("2026-12-01T03:00:00.000Z", "partial", { notStoredCount: 1 }),
      ])
    )
    const [budget, other] = [...container.querySelectorAll("li")]
    expect(budget?.querySelector(".text-neutral")?.textContent).toBe(
      "Partial, budget spent"
    )
    expect(budget?.querySelector(".text-warning")).toBeNull()
    expect(other?.querySelector(".text-warning")?.textContent).toBe("Partial")
  })
})

describe("the filter", () => {
  test("Not complete shows every problem of every day, and no budget partial", async () => {
    await show(
      log([
        run("2026-12-01T03:15:00.000Z", "partial", { attachmentsStored: 9 }),
        run("2026-12-01T03:00:00.000Z", "running"),
        run("2026-11-30T03:00:00.000Z"),
        run("2026-11-29T03:00:00.000Z", "partial", { notStoredCount: 1 }),
        run("2026-11-29T02:45:00.000Z", "complete", { attachmentsStored: 1 }),
      ])
    )
    await press(/^Not complete$/)
    expect(button(/^Not complete$/).getAttribute("aria-pressed")).toBe("true")
    expect(rows()).toEqual([
      "10:00 Running In progress",
      "10:00 Partial 1 not stored",
    ])
    expect(container.querySelectorAll("h3")).toHaveLength(2)
    expect(
      buttons().filter(
        (each) => each.hasAttribute("aria-expanded") && !each.closest("li")
      )
    ).toEqual([])

    // Back to All, and not to neither.
    await press(/^All$/)
    await press(/^All$/)
    expect(rows()).toHaveLength(3)
  })

  test("says so when it keeps none", async () => {
    await show(
      log([run("2026-12-01T03:15:00.000Z", "partial", { versionsAdded: 1 })])
    )
    await press(/^Not complete$/)
    expect(text()).toContain(
      "Every run of the past 7 days is complete or only spent its budget."
    )
  })
})

describe("Show 30 days", () => {
  const OLDER = [
    // A run of a recent day, as a read just before midnight answers.
    run("2026-11-25T03:00:00.000Z"),
    run("2026-11-24T03:00:00.000Z", "failed"),
    run("2026-11-02T03:00:00.000Z", "complete", { versionsAdded: 1 }),
  ]
  const RECENT = [run("2026-11-25T03:00:00.000Z")]

  test("reads the older days once asked, and hides them again", async () => {
    const readOlder = vi.fn<ReadOlderRuns>(() => Effect.succeed(OLDER))
    await show(log(RECENT, { readOlder }))
    expect(readOlder).not.toHaveBeenCalled()
    expect(text()).toContain("The past 7 days.")

    await press(/^Show 30 days$/)
    expect(
      [...container.querySelectorAll("h3")].map((each) => each.textContent)
    ).toEqual([
      "Wed, Nov 25: 1 run. Nothing new",
      "Tue, Nov 24: 1 run, 1 failed. Nothing new",
      "Mon, Nov 2: 1 run. 1 version",
    ])
    expect(rows()).toEqual(["10:00 Failed Nothing stored"])
    expect(text()).toContain("The past 30 days.")

    await press(/^Show 7 days$/)
    expect(container.querySelectorAll("h3")).toHaveLength(1)
    await press(/^Show 30 days$/)
    expect(container.querySelectorAll("h3")).toHaveLength(3)
    expect(readOlder).toHaveBeenCalledTimes(1)
  })

  test("says it is reading, and keeps the button focused", async () => {
    await show(log(RECENT, { readOlder: () => Effect.never }))
    button(/^Show 30 days$/).focus()
    await press(/^Show 30 days$/)
    expect(container.querySelector("[role=status]")?.textContent).toBe(
      "Reading the older runs."
    )
    const pending = button(/^Show 30 days$/)
    expect(pending.getAttribute("aria-busy")).toBe("true")
    expect(document.activeElement).toBe(pending)
  })

  test("says when it fails, and reads again", async () => {
    const readOlder = vi
      .fn<ReadOlderRuns>(() => Effect.succeed(OLDER))
      .mockReturnValueOnce(Effect.die("lost"))
    await show(log(RECENT, { readOlder }))
    await press(/^Show 30 days$/)
    expect(container.querySelector("[role=alert]")?.textContent).toBe(
      "Couldn't read the older runs."
    )
    await press(/^Read again$/)
    expect(container.querySelector("[role=alert]")).toBeNull()
    expect(container.querySelectorAll("h3")).toHaveLength(3)
  })

  test("signs in again when the session ended before they were read", async () => {
    const assign = sentTo()
    await show(log(RECENT, { readOlder: () => loadServerFn(endedSession) }))
    await press(/^Show 30 days$/)
    expect(assign).toHaveBeenCalledWith(expect.stringMatching(SIGN_IN))
  })

  test("reads them again once the recent days move on, quietly, not at each refresh", async () => {
    vi.useFakeTimers()
    try {
      const readOlder = vi.fn<ReadOlderRuns>(() => Effect.succeed(OLDER))
      await show(log(RECENT, { readOlder }))
      await press(/^Show 30 days$/)
      const pass = () => act(() => vi.advanceTimersByTimeAsync(5_100))
      await show(log(RECENT, { readOlder, now: "2026-12-01T03:25:00.000Z" }))
      await pass()
      expect(readOlder).toHaveBeenCalledTimes(1)

      // 25 November is an older day now, held by the read before.
      const moved = log([], {
        readOlder,
        now: "2026-12-01T17:20:00.000Z",
        recentFrom: "2026-11-26",
      })
      readOlder.mockReturnValueOnce(Effect.die("lost"))
      await show(moved)
      const calm = () => {
        expect(container.querySelectorAll("h3")).toHaveLength(3)
        expect(container.querySelector("[role=alert]")).toBeNull()
        expect(text()).toContain("The past 30 days.")
        expect(button(/^Show 7 days$/).getAttribute("aria-busy")).toBeNull()
      }
      calm()
      await pass()
      expect(readOlder).toHaveBeenCalledTimes(2)
      calm()
      readOlder.mockReturnValueOnce(
        Effect.succeed([run("2026-11-25T04:00:00.000Z"), ...OLDER])
      )
      await pass()
      expect(text()).toContain("Wed, Nov 25: 2 runs. Nothing new")
      await pass()
      expect(readOlder).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("a run that ends while the page shows", () => {
  const AT = "2026-12-01T03:15:00.000Z"
  const running = run(AT, "running")
  // Records nothing, as an opened run that is still being read.
  const readRun: ReadDisclosureRun = () => Effect.never
  const quiet = run("2026-12-01T03:00:00.000Z")
  const announced = () =>
    [...container.querySelectorAll("[role=status]")]
      .map((each) => each.textContent)
      .filter((each) => /ended/.test(each))

  test("is announced once, politely, and a refresh is not", async () => {
    await show(log([running, quiet]))
    await show(
      log([{ ...running }, quiet], { now: "2026-12-01T03:20:05.000Z" })
    )
    expect(announced()).toEqual([])
    const ended = run(AT, "complete", { attachmentsStored: 10 })
    await show(log([ended, quiet]))
    expect(announced()).toEqual([
      "Disclosure run ended, complete: 10 attachments.",
    ])
    const said = container.querySelector("[role=status] span")
    await show(log([{ ...ended }, quiet]))
    expect(announced()).toHaveLength(1)
    expect(container.querySelector("[role=status] span")).toBe(said)
  })

  test("is announced under a filter that leaves it out, and when it started since", async () => {
    await show(log([quiet]))
    await press(/^Not complete$/)
    await show(log([run(AT), quiet]))
    expect(announced()).toEqual([
      "Disclosure run ended, complete: Nothing new.",
    ])
  })

  test("says that it only spent its budget", async () => {
    await show(log([running]))
    await show(log([run(AT, "partial", { attachmentsStored: 1000 })]))
    expect(announced()).toEqual([
      "Disclosure run ended, partial: Budget spent, 1,000 attachments.",
    ])
  })

  test("keeps its row and its focus when it was open and ends quiet", async () => {
    await show(log([running, quiet], { readRun }))
    await press(/^10:15/)
    const row = button(/^10:15/)
    row.focus()
    await show(log([run(AT), quiet], { readRun }))
    expect(rows()).toEqual(["10:15 Complete Nothing new"])
    expect(button(/^10:15/)).toBe(row)
    expect(document.activeElement).toBe(row)
    expect(row.getAttribute("aria-expanded")).toBe("true")
    expect(text()).toContain("1 more, nothing new")
  })

  test("folds away when it was not open and ends quiet", async () => {
    await show(log([running, quiet]))
    await show(log([run(AT), quiet]))
    expect(rows()).toEqual([])
  })

  test("keeps its row when it was open and ends out of Not complete, until the filter changes", async () => {
    await show(log([running, quiet], { readRun }))
    await press(/^Not complete$/)
    await press(/^10:15/)
    const row = button(/^10:15/)
    await show(log([run(AT), quiet], { readRun }))
    expect(rows()).toEqual(["10:15 Complete Nothing new"])
    expect(button(/^10:15/)).toBe(row)
    await press(/^All$/)
    expect(rows()).toEqual([])
    await press(/^Not complete$/)
    expect(rows()).toEqual([])
  })

  test("keeps its row when it was opened under the other filter", async () => {
    await show(log([running, quiet], { readRun }))
    await press(/^10:15/)
    await press(/^Not complete$/)
    await show(log([run(AT), quiet], { readRun }))
    expect(rows()).toEqual(["10:15 Complete Nothing new"])
  })

  test("keeps its row in a closed day, until the day is opened and closed", async () => {
    await show(log([running, quiet], { readRun }))
    await press(/^Today/)
    await press(/^10:15/)
    await show(log([run(AT), quiet], { readRun }))
    expect(rows()).toEqual(["10:15 Complete Nothing new"])
    await press(/^Today/)
    expect(rows()).toEqual([])
    await press(/^Today/)
    expect(rows()).toEqual([])
  })

  test("a closed day shows no run held while it was open", async () => {
    await show(log([running, quiet], { readRun }))
    await press(/^10:15/)
    await show(log([run(AT), quiet], { readRun }))
    await press(/^Today/)
    expect(rows()).toEqual([])
  })

  test("leaves the rows beside it in place as the day's first quiet run", async () => {
    const stored = run("2026-12-01T03:00:00.000Z", "complete", {
      attachmentsStored: 1,
    })
    await show(log([stored], { readRun }))
    const row = button(/^10:00/)
    row.focus()
    await show(log([run(AT), stored], { readRun }))
    expect(text()).toContain("1 more, nothing new")
    expect(button(/^10:00/)).toBe(row)
    expect(document.activeElement).toBe(row)
  })
})

describe("opening a run", () => {
  const AT = "2026-12-01T03:00:00.000Z"
  const partial = run(AT, "partial", { notStoredCount: 1, unlistedCount: 1 })
  const opened = (
    result: Partial<DisclosureRunResult> = {}
  ): OpenedDisclosureRun => ({
    run: {
      result: {
        id: partial.id,
        trigger: "cron",
        startedAt: AT,
        finishedAt: "2026-12-01T03:01:12.000Z",
        outcome: "partial",
        days: [WibDate.make("2026-12-01"), WibDate.make("2026-11-30")],
        backfillDays: [WibDate.make("2023-07-05")],
        unlistedDays: [
          { day: WibDate.make("2023-07-04"), message: "IDX answered 500" },
        ],
        fieldsFilled: 250,
        versionsAdded: 1204,
        revisionsAdded: 36,
        entriesSkipped: 1,
        skipped: ["An entry with no disclosure key"],
        attachmentsStored: 610,
        attachmentsWaiting: 2,
        notStored: [
          {
            disclosure: DisclosureKey.make("20261126090000-B/3"),
            path: "/StaticData/b3.pdf",
            message: "IDX answered 503",
          },
        ],
        error: null,
        ...result,
      },
      inProgress: false,
      workflowStatus: null,
    },
    now: NOW,
  })
  const row = () => button(/^10:00/)
  const open = () => act(async () => row().click())
  const detail = () => container.querySelector("section section")
  // Each term of the open run, with its value.
  const terms = () =>
    [...container.querySelectorAll("dt")].map(
      (term) =>
        `${term.textContent}: ${term.nextElementSibling?.textContent ?? ""}`
    )

  test("loads its record by id, and shows it in full", async () => {
    const readRun = vi.fn<ReadDisclosureRun>(() => Effect.succeed(opened()))
    await show(log([partial], { readRun }))
    expect(row().getAttribute("aria-expanded")).toBe("false")
    expect(readRun).not.toHaveBeenCalled()
    await open()
    expect(row().getAttribute("aria-expanded")).toBe("true")
    expect(readRun.mock.calls.map(([{ id }]) => id)).toEqual([partial.id])
    expect(detail()?.getAttribute("aria-label")).toBe(
      `Disclosure run ${partial.id} detail`
    )
    expect(terms()).toEqual([
      `Run: ${partial.id}`,
      "Started by: The schedule",
      "Started: Dec 01, 10:00 WIB",
      "Took: 1 min 12 s",
      "Days: 2026-12-01, 2026-11-30",
      "Backfill days: 2023-07-05",
      "Not listed: 12023-07-04: IDX answered 500",
      "Fields filled: 250",
      "Versions added: 1,204",
      "Revisions added: 36",
      "Attachments stored: 610",
      "Attachments waiting: 2",
      "Not stored: 1/StaticData/b3.pdf (20261126090000-B/3): IDX answered 503",
      "Entries skipped: 1An entry with no disclosure key",
    ])
    await open()
    expect(detail()).toBeNull()
  })

  test("says what its record caps, and what it doesn't hold", async () => {
    await show(
      log([partial], {
        readRun: () =>
          Effect.succeed(
            opened({
              backfillDays: [],
              entriesSkipped: 1200,
              // Two entries skipped for the same words.
              skipped: ["No path", "No path"],
              notStored: Array.from({ length: 50 }, (_, n) => ({
                disclosure: DisclosureKey.make("20261126090000-B/3"),
                path: `/${n}.pdf`,
                message: "IDX answered 503",
              })),
            })
          ),
      })
    )
    await open()
    expect(terms()).toContain("Backfill days: None")
    expect(terms()).toContain(
      "Entries skipped: 1,200, the first 2 hereNo pathNo path"
    )
    expect(text()).toContain("Not stored50 or more")
  })

  test("says what a run that ended unrecorded never recorded, with its error", async () => {
    await show(
      log([partial], {
        readRun: () =>
          Effect.succeed(
            opened({
              outcome: "failed",
              finishedAt: null,
              error: "The archive run's Workflow errored.",
            })
          ),
      })
    )
    await open()
    expect(terms().slice(3)).toEqual([
      "Took: Not recorded",
      "Counts: Not recorded",
      "Error: The archive run's Workflow errored.",
    ])
  })

  test("says it loads, and when that fails tries again", async () => {
    const readRun = vi
      .fn<ReadDisclosureRun>(() => Effect.succeed(opened()))
      .mockReturnValueOnce(Effect.never)
    await show(log([partial], { readRun }))
    await open()
    expect(detail()?.querySelector("[role=status]")?.textContent).toBe(
      "Loading the run…"
    )
    await open()
    readRun.mockReturnValueOnce(Effect.die("lost"))
    await open()
    expect(detail()?.querySelector("[role=alert]")?.textContent).toBe(
      "Couldn't load the run."
    )
    await press(/^Try again$/)
    expect(detail()?.querySelector("[role=alert]")).toBeNull()
    expect(terms()).toContain("Attachments stored: 610")
  })

  test("signs in again when the session ended before it was read", async () => {
    const assign = sentTo()
    await show(log([partial], { readRun: () => loadServerFn(endedSession) }))
    await open()
    expect(assign).toHaveBeenCalledWith(expect.stringMatching(SIGN_IN))
    expect(detail()?.querySelector("[role=alert]")?.textContent).toBe(
      "Sign in again to see the run."
    )
  })

  test("says a run is gone, with nothing to try again", async () => {
    const gone = Schema.decodeUnknownSync(LoaderError)({
      _tag: "NotFound",
      message: "This run is no longer recorded.",
    })
    await show(log([partial], { readRun: () => Effect.fail(gone) }))
    await open()
    expect(detail()?.textContent).toBe("This run is no longer recorded.")
  })

  test("stays open over a filter, its day's folds and the page's reload", async () => {
    const readRun = vi.fn<ReadDisclosureRun>(() => Effect.succeed(opened()))
    const quiet = run("2026-12-01T02:45:00.000Z")
    await show(log([partial, quiet], { readRun }))
    await open()
    await press(/^1 more, nothing new/)
    expect(detail()).not.toBeNull()
    await press(/^Today/)
    expect(detail()).not.toBeNull()
    await press(/^Not complete$/)
    expect(detail()).not.toBeNull()
    await press(/^All$/)
    expect(detail()).not.toBeNull()

    // A reload that changes nothing of the run reads nothing.
    readRun.mockClear()
    await show(log([{ ...partial }, quiet], { readRun }))
    expect(detail()).not.toBeNull()
    expect(readRun).not.toHaveBeenCalled()
  })

  test("reads a run whose end is unrecorded a few times, not for ever", async () => {
    vi.useFakeTimers()
    try {
      const readRun = vi.fn<ReadDisclosureRun>(() =>
        Effect.succeed(opened({ outcome: "running", finishedAt: null }))
      )
      await show(log([run(AT, "running")], { readRun }))
      await open()
      for (let i = 0; i < 10; i++)
        await act(() => vi.advanceTimersByTimeAsync(5_100))
      // As it opened, and three since.
      expect(readRun).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
    }
  })

  test("opens no other run", async () => {
    await show(
      log([partial, run("2026-12-01T02:45:00.000Z", "failed")], {
        readRun: () => Effect.succeed(opened()),
      })
    )
    await open()
    expect(button(/^09:45/).getAttribute("aria-expanded")).toBe("false")
  })
})

test("the server renders a bounded number of rows", async () => {
  const runs = Array.from({ length: 670 }, (_, n) =>
    run(
      new Date(
        Date.parse("2026-12-01T03:15:00.000Z") - n * 900_000
      ).toISOString(),
      "failed"
    )
  )
  const html = await renderAt("/admin/disclosures", () => log(runs))
  expect(html.match(/<li/g)).toHaveLength(ROWS_SHOWN)
})

describe("an ownership-change parse run", () => {
  test("is listed among the disclosure runs of its day, and in the day's counts", async () => {
    await show(
      log([run("2026-12-01T03:00:00.000Z", "complete", { versionsAdded: 4 })], {
        ownershipChangeRuns: [
          {
            id: RunId.make("cron-2026-12-01"),
            trigger: "cron",
            startedAt: "2026-12-01T02:00:00.000Z",
            finishedAt: "2026-12-01T02:30:00.000Z",
            outcome: "partial",
            changesParsed: 12,
            changesFailed: 1,
            changesWaiting: 2,
            changesRefused: 2,
            changesOverCap: 3,
          },
        ],
      })
    )
    expect(text()).toContain("2 runs. 4 versions, 12 ownership changes parsed")
    expect(rows()).toEqual([
      "10:00 Complete 4 versions",
      "09:00 Partial Ownership-change parse run: 12 ownership changes parsed, 1 ownership change not parsed, 2 ownership changes left waiting, 3 ownership changes left for tomorrow at the Workers AI cap",
    ])
  })
})

describe("a register-report parse run", () => {
  const reports = (
    startedAt: string,
    fields: Partial<RegisterReportSummary> = {}
  ): RegisterReportSummary => ({
    id: RunId.make(`cron-${startedAt.slice(0, 10)}`),
    trigger: "cron",
    startedAt,
    finishedAt: startedAt,
    outcome: "complete",
    reportsParsed: 0,
    reportsFailed: 0,
    ...fields,
  })

  test("is listed among the disclosure runs of its day, and in the day's counts", async () => {
    await show(
      log([run("2026-12-01T03:00:00.000Z", "complete", { versionsAdded: 4 })], {
        registerReportRuns: [
          reports("2026-12-01T02:00:00.000Z", {
            outcome: "partial",
            reportsParsed: 940,
            reportsFailed: 2,
          }),
        ],
      })
    )
    expect(text()).toContain("2 runs. 4 versions, 940 register reports parsed")
    expect(rows()).toEqual([
      "10:00 Complete 4 versions",
      "09:00 Partial Register-report parse run: 940 register reports parsed, 2 register reports not parsed",
    ])
    await press(/^Not complete/)
    expect(rows()).toHaveLength(1)
  })

  test("that parsed nothing folds, and one that failed doesn't", async () => {
    await show(
      log([], {
        registerReportRuns: [
          reports("2026-12-01T02:00:00.000Z", { outcome: "failed" }),
          reports("2026-12-01T01:00:00.000Z"),
        ],
      })
    )
    expect(rows()).toEqual([
      "09:00 Failed Register-report parse run: Nothing parsed",
    ])
    expect(text()).toContain("1 more, nothing new")
  })

  test("older than the recent days shows with them once asked for", async () => {
    await show(
      log([], {
        registerReportRuns: [
          reports("2026-11-20T14:00:00.000Z", { outcome: "failed" }),
        ],
      })
    )
    expect(text()).toContain("No run in the past 7 days.")
    await press(/^Show 30 days/)
    expect(rows()).toEqual([
      "21:00 Failed Register-report parse run: Nothing parsed",
    ])
  })

  test("opens to its whole record, though a disclosure run has its id", async () => {
    const summary = reports("2026-12-01T02:00:00.000Z", {
      outcome: "partial",
      reportsParsed: 940,
      reportsFailed: 2,
    })
    const read = vi.fn<ReadRegisterReportRun>(() =>
      Effect.succeed({
        run: {
          result: {
            ...summary,
            reportsPassedOver: 3,
            failures: [
              {
                disclosure: DisclosureKey.make("20261110101500-E009/BTEL"),
                stockCode: StockCode.make("BTEL"),
                message: "The PDF has over 100 pages",
              },
            ],
            more: true,
            error: null,
          },
          inProgress: false,
          workflowStatus: null,
        },
        now: NOW,
      })
    )
    await show(
      log(
        [
          {
            ...run("2026-12-01T03:00:00.000Z", "complete", {
              versionsAdded: 4,
            }),
            id: summary.id,
          },
        ],
        { registerReportRuns: [summary], readRegisterReportRun: read }
      )
    )
    await press(/^09:00/)
    expect(read).toHaveBeenCalledOnce()
    expect(button(/^10:00/).getAttribute("aria-expanded")).toBe("false")
    expect(
      [...container.querySelectorAll("dt")]
        .map(
          (term) =>
            `${term.textContent}: ${term.nextElementSibling?.textContent ?? ""}`
        )
        .slice(4)
    ).toEqual([
      "Register reports parsed: 940",
      "Register reports failed: 2The first 1:The PDF has over 100 pages: BTEL",
      "Passed over: 3",
      "Left: More register reports wait for the next run: it read as many as one run reads, the newest first.",
    ])
  })
})

describe("an attachment migration run", () => {
  const migration = (
    startedAt: string,
    fields: Partial<AttachmentMigrationSummary> = {}
  ): AttachmentMigrationSummary => ({
    id: RunId.make(`admin-${Date.parse(startedAt)}`),
    trigger: "admin",
    startedAt,
    finishedAt: startedAt,
    outcome: "complete",
    attachmentsMoved: 0,
    attachmentsFailed: 0,
    more: false,
    error: null,
    ...fields,
  })

  test("is listed among the disclosure runs of its day, and one that only spent its budget is no problem", async () => {
    await show(
      log([run("2026-12-01T03:00:00.000Z", "complete", { versionsAdded: 4 })], {
        migrationRuns: [
          migration("2026-12-01T02:00:00.000Z", {
            outcome: "partial",
            attachmentsMoved: 100_000,
            more: true,
          }),
          migration("2026-12-01T01:00:00.000Z", {
            outcome: "partial",
            attachmentsMoved: 9,
            attachmentsFailed: 1,
          }),
        ],
      })
    )
    expect(text()).toContain("3 runs. 4 versions, 100,009 attachments moved")
    expect(rows()).toEqual([
      "10:00 Complete 4 versions",
      "09:00 Partial, budget spent Attachment migration run: 100,000 attachments moved",
      "08:00 Partial Attachment migration run: 9 attachments moved, 1 attachment not moved",
    ])
    await press(/^Not complete/)
    expect(rows()).toEqual([
      "08:00 Partial Attachment migration run: 9 attachments moved, 1 attachment not moved",
    ])
  })

  test("opens to its whole record", async () => {
    const summary = migration("2026-12-01T02:00:00.000Z", {
      outcome: "partial",
      attachmentsMoved: 9,
      attachmentsFailed: 1,
    })
    const read = vi.fn<ReadAttachmentMigrationRun>(() =>
      Effect.succeed({
        run: {
          result: {
            ...summary,
            failures: [
              {
                disclosure: DisclosureKey.make("20261119090000-A/1"),
                path: "/gone.pdf",
                message: "The bucket has no object at its key",
              },
            ],
          },
          inProgress: false,
          workflowStatus: null,
        },
        now: NOW,
      })
    )
    await show(
      log([], { migrationRuns: [summary], readAttachmentMigrationRun: read })
    )
    await press(/^09:00/)
    expect(read).toHaveBeenCalledOnce()
    expect(
      [...container.querySelectorAll("dt")]
        .map(
          (term) =>
            `${term.textContent}: ${term.nextElementSibling?.textContent ?? ""}`
        )
        .slice(4)
    ).toEqual([
      "Attachments moved: 9",
      "Not moved: 1/gone.pdf (20261119090000-A/1): The bucket has no object at its key",
    ])
  })
})
