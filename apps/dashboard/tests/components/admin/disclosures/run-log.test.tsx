// @vitest-environment happy-dom
import { WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import {
  DisclosureRunLog,
  type ReadOlderRuns,
} from "@/components/admin/disclosures/run-log"
import { ROWS_SHOWN } from "@/components/k/bounded-rows"
import { RunId, type RunOutcome } from "@/server/archive/run"
import type { DisclosureRunSummary } from "@/server/disclosures/run-result"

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

// 10:20 WIB on 1 December 2026, the recent days from 25 November.
const NOW = "2026-12-01T03:20:00.000Z"

const log = (
  runs: ReadonlyArray<DisclosureRunSummary>,
  {
    now = NOW,
    recentFrom = "2026-11-25",
    readOlder = unread,
  }: {
    readonly now?: string
    readonly recentFrom?: string
    readonly readOlder?: ReadOlderRuns
  } = {}
) => (
  <DisclosureRunLog
    runs={runs}
    now={now}
    recentFrom={WibDate.make(recentFrom)}
    readOlder={readOlder}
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
    [...each.children].map((child) => child.textContent).join(" ")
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
      buttons().filter((each) => each.hasAttribute("aria-expanded"))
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

  test("reads them again once the recent days move on, not at each refresh", async () => {
    const readOlder = vi.fn<ReadOlderRuns>(() => Effect.succeed(OLDER))
    await show(log(RECENT, { readOlder }))
    await press(/^Show 30 days$/)
    await show(log(RECENT, { readOlder, now: "2026-12-01T03:25:00.000Z" }))
    expect(readOlder).toHaveBeenCalledTimes(1)
    await show(
      log([], {
        readOlder,
        now: "2026-12-01T17:20:00.000Z",
        recentFrom: "2026-11-26",
      })
    )
    expect(readOlder).toHaveBeenCalledTimes(2)
    // 25 November is an older day now.
    expect(container.querySelectorAll("h3")).toHaveLength(3)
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
