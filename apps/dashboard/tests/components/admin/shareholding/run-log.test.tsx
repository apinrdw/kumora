// @vitest-environment happy-dom
import { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test } from "vitest"

import { ShareholdingDayLog } from "@/components/admin/shareholding/run-log"
import { ROWS_SHOWN } from "@/components/k/bounded-rows"
import { RunId } from "@/server/archive/run"
import type { LoggedRun } from "@/server/shareholding/logged-runs"

import { mountAt, renderAt } from "../../../support/render-at.tsx"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

// 22:00 WIB on Dec 1.
const NOW = "2026-12-01T15:00:00.000Z"

type Kind = LoggedRun["kind"]

const shared = (startedAt: string) => ({
  id: RunId.make(`cron-${startedAt.slice(0, 13)}`),
  trigger: "cron" as const,
  startedAt,
  finishedAt: startedAt as string | null,
  outcome: "complete" as LoggedRun["outcome"],
})

const archiveRun = (
  startedAt: string,
  run: Partial<Extract<LoggedRun, { kind: "archive" }>> = {}
): LoggedRun => ({
  ...shared(startedAt),
  kind: "archive",
  reportsAdded: 0,
  newVersions: 0,
  notStoredCount: 0,
  ...run,
})

const parseRun = (
  kind: Exclude<Kind, "archive">,
  startedAt: string,
  run: Partial<Exclude<LoggedRun, { kind: "archive" }>> = {}
): LoggedRun => ({
  ...shared(startedAt),
  kind,
  monthsParsed: 0,
  parseFailureCount: 0,
  ...run,
})

// Two archive runs and the four parse runs of a quiet day, newest first.
const quietDay = (date: string): ReadonlyArray<LoggedRun> => [
  parseRun("parse-investor-classification", `${date}T14:00:00.000Z`),
  parseRun("parse-investor-type", `${date}T14:00:00.000Z`),
  parseRun("parse-above-1", `${date}T14:00:00.000Z`),
  parseRun("parse-above-5", `${date}T14:00:00.000Z`),
  archiveRun(`${date}T13:00:00.000Z`),
  archiveRun(`${date}T06:00:00.000Z`),
]

let root: Root
let container: HTMLElement
beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

let runs: ReadonlyArray<LoggedRun> = []
const show = async (shown: ReadonlyArray<LoggedRun>) => {
  runs = shown
  await mountAt(root, "/", () => <ShareholdingDayLog runs={runs} now={NOW} />)
}

const rowText = (row: Element) =>
  [...row.children].map((cell) => cell.textContent.trim()).join(" | ")

// Each day's heading, then each of its rows, then its fold's button.
const log = () =>
  [...container.querySelectorAll("h3, li, button[aria-expanded]")].map(
    (element) =>
      element.tagName === "LI" ? rowText(element) : element.textContent.trim()
  )

const button = (name: string | RegExp) => {
  const found = [...container.querySelectorAll("button")].find((element) =>
    typeof name === "string"
      ? element.textContent.trim() === name
      : name.test(element.textContent)
  )
  if (found === undefined) throw new Error(`no button ${name}`)
  return found
}
const click = (name: string | RegExp) => act(async () => button(name).click())

describe("the day log", () => {
  test("says no run happened in the past 30 days before any run", async () => {
    await show([])
    expect(container.textContent).toContain("Day log")
    expect(container.textContent).toContain("No run in the past 30 days.")
    expect(container.textContent).toContain("Runs are kept 30 days.")
  })

  test("groups the runs by WIB day, newest first, today in full", async () => {
    await show([
      parseRun("parse-above-5", "2026-12-01T14:00:00.000Z"),
      // Past midnight in WIB, the day before in UTC.
      archiveRun("2026-11-30T17:30:00.000Z"),
      archiveRun("2026-11-30T16:59:00.000Z", { reportsAdded: 1 }),
    ])
    expect(log()).toEqual([
      "Today Tue, Dec 1",
      "21:00 | Above-5% parse run | Complete | Nothing new",
      "00:30 | Archive run | Complete | Nothing new",
      "Mon, Nov 30",
      "23:59 | Archive run | Complete | Stored 1 report",
    ])
  })

  test("words each run by the counts it recorded", async () => {
    const at = "2026-12-01T06:00:00.000Z"
    const result = async (run: LoggedRun) => {
      await show([run])
      return log()[1]?.split(" | ").at(-1)
    }
    expect(
      await result(
        archiveRun(at, {
          outcome: "partial",
          reportsAdded: 2,
          newVersions: 1,
          notStoredCount: 3,
        })
      )
    ).toBe("Stored 2 reports and 1 new version, 3 not stored")
    expect(await result(archiveRun(at, { newVersions: 2 }))).toBe(
      "Stored 2 new versions"
    )
    expect(
      await result(archiveRun(at, { outcome: "partial", notStoredCount: 1 }))
    ).toBe("1 not stored")
    expect(await result(archiveRun(at, { outcome: "failed" }))).toBe(
      "Nothing stored"
    )
    expect(
      await result(archiveRun(at, { outcome: "running", finishedAt: null }))
    ).toBe("In progress")
    // The server shows a run that ended without its summary as failed.
    expect(
      await result(archiveRun(at, { outcome: "failed", finishedAt: null }))
    ).toBe("Ended without recording its result")
    expect(
      await result(parseRun("parse-above-5", at, { monthsParsed: 1 }))
    ).toBe("Parsed 1 day")
    expect(
      await result(
        parseRun("parse-above-1", at, {
          outcome: "partial",
          monthsParsed: 2,
          parseFailureCount: 1,
        })
      )
    ).toBe("Parsed 2 months, 1 parse failure")
    expect(
      await result(parseRun("parse-above-1", at, { outcome: "failed" }))
    ).toBe("Nothing parsed")
  })

  test("folds an earlier day's quiet runs, and opens them in order", async () => {
    const [classification, type, above1, , ...archive] = quietDay("2026-11-30")
    await show([
      ...(classification && type && above1
        ? [classification, type, above1]
        : []),
      parseRun("parse-above-5", "2026-11-30T14:00:00.000Z", {
        monthsParsed: 1,
      }),
      ...archive,
    ])
    const folded = [
      "Mon, Nov 30",
      "21:00 | Above-5% parse run | Complete | Parsed 1 day",
      "5 more, nothing new on Mon, Nov 30",
    ]
    expect(log()).toEqual(folded)
    const fold = button(/^5 more, nothing new/)
    expect(fold.getAttribute("aria-expanded")).toBe("false")
    await act(async () => fold.click())
    expect(fold.getAttribute("aria-expanded")).toBe("true")
    expect(log()).toEqual([
      "Mon, Nov 30",
      "21:00 | Classification parse run | Complete | Nothing new",
      "21:00 | Investor-type parse run | Complete | Nothing new",
      "21:00 | Above-1% parse run | Complete | Nothing new",
      "21:00 | Above-5% parse run | Complete | Parsed 1 day",
      "20:00 | Archive run | Complete | Nothing new",
      "13:00 | Archive run | Complete | Nothing new",
      "5 more, nothing new on Mon, Nov 30",
    ])
    await act(async () => fold.click())
    expect(log()).toEqual(folded)
  })

  test("folds a wholly quiet day to one line", async () => {
    await show([
      ...quietDay("2026-11-30"),
      archiveRun("2026-11-29T06:00:00.000Z"),
    ])
    expect(log()).toEqual([
      "Mon, Nov 30",
      "6 runs, nothing new on Mon, Nov 30",
      "Sun, Nov 29",
      "1 run, nothing new on Sun, Nov 29",
    ])
  })

  test("keeps an earlier day's runs that weren't complete, quiet or not", async () => {
    await show([
      archiveRun("2026-11-30T13:00:00.000Z", {
        outcome: "running",
        finishedAt: null,
      }),
      archiveRun("2026-11-30T06:00:00.000Z", { outcome: "failed" }),
    ])
    expect(log()).toEqual([
      "Mon, Nov 30",
      "20:00 | Archive run | Running | In progress",
      "13:00 | Archive run | Failed | Nothing stored",
    ])
  })

  test("a filter shows every matching run unfolded, past 7 days too", async () => {
    const failed = archiveRun("2026-11-05T06:00:00.000Z", { outcome: "failed" })
    await show([
      ...Array.from({ length: 10 }, (_, day) =>
        quietDay(`2026-11-${30 - day}`)
      ).flat(),
      failed,
    ])
    await click("Archive")
    expect(button("Archive").getAttribute("aria-pressed")).toBe("true")
    expect(container.querySelectorAll("h3")).toHaveLength(11)
    expect(container.querySelectorAll("li")).toHaveLength(21)
    expect(container.querySelectorAll("[aria-expanded]")).toHaveLength(0)
    await click("Parse")
    expect(container.querySelectorAll("li")).toHaveLength(40)
    await click("Not complete")
    expect(log()).toEqual([
      "Thu, Nov 5",
      "13:00 | Archive run | Failed | Nothing stored",
    ])
    // Pressing the picked filter keeps it.
    await click("Not complete")
    expect(button("Not complete").getAttribute("aria-pressed")).toBe("true")
  })

  test("an empty filter says so", async () => {
    await show([archiveRun("2026-11-30T06:00:00.000Z")])
    await click("Parse")
    expect(container.textContent).toContain("No parse run in the past 30 days.")
    await click("Not complete")
    expect(container.textContent).toContain(
      "Every run of the past 30 days is complete."
    )
    await show([parseRun("parse-above-1", "2026-11-30T14:00:00.000Z")])
    await click("Archive")
    expect(container.textContent).toContain(
      "No archive run in the past 30 days."
    )
  })

  test("shows 7 days first, then all 30 on request", async () => {
    await show(
      Array.from({ length: 10 }, (_, day) =>
        quietDay(`2026-11-${30 - day}`)
      ).flat()
    )
    expect(container.querySelectorAll("h3")).toHaveLength(7)
    await click("Show all 30 days")
    expect(container.querySelectorAll("h3")).toHaveLength(10)
    expect(container.querySelectorAll("h3")[9]?.textContent).toBe("Sat, Nov 21")
    await click("Show 7 days")
    expect(container.querySelectorAll("h3")).toHaveLength(7)
  })

  test("offers no more days when 7 or fewer have runs", async () => {
    await show(
      Array.from({ length: 7 }, (_, day) =>
        quietDay(`2026-11-${30 - day}`)
      ).flat()
    )
    expect(log()).not.toContain("Show all 30 days")
  })

  test("keeps its filter, open days and days shown when the page reloads its runs", async () => {
    let update = () => {}
    const days = Array.from({ length: 10 }, (_, day) =>
      quietDay(`2026-11-${30 - day}`)
    ).flat()
    runs = days
    const Page = () => {
      const [, set] = useState(0)
      update = () => set((n) => n + 1)
      return <ShareholdingDayLog runs={runs} now={NOW} />
    }
    await mountAt(root, "/", () => <Page />)
    await click("Show all 30 days")
    await click(/on Sat, Nov 21/)
    runs = [
      archiveRun("2026-12-01T06:00:00.000Z"),
      ...days.map((run) => ({ ...run })),
    ]
    await act(async () => update())
    expect(container.querySelectorAll("h3")).toHaveLength(11)
    // Today's run and the open day's six.
    expect(container.querySelectorAll("li")).toHaveLength(7)
    await click("Archive")
    await act(async () => update())
    expect(button("Archive").getAttribute("aria-pressed")).toBe("true")
    await click("All")
    expect(container.querySelectorAll("li")).toHaveLength(7)
  })

  test("server-renders at most the bound of rows over all its days", async () => {
    const html = await renderAt("/", () => (
      <ShareholdingDayLog
        runs={["2026-12-01", "2026-11-30", "2026-11-29"].flatMap((date) =>
          Array.from({ length: 150 }, (_, at) =>
            archiveRun(
              new Date(
                Date.parse(`${date}T12:00:00Z`) - at * 1000
              ).toISOString(),
              {
                id: RunId.make(`admin-${date}-${at}`),
                reportsAdded: 1,
              }
            )
          )
        )}
        now={NOW}
      />
    ))
    expect(html.match(/<li /g)).toHaveLength(ROWS_SHOWN)
  })
})
