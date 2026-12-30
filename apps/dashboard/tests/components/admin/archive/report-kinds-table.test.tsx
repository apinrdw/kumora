// @vitest-environment happy-dom
// The Report kinds table (spec apinrdw/kumora#824, "Report kinds table and
// grids"). Its layout at each width is e2e's.
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { Effect } from "effect"
import { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, test } from "vitest"

import { useKindGrids } from "@/components/admin/archive/kind-grids"
import {
  ReportKindsTable,
  type ReportKindRowProps,
} from "@/components/admin/archive/report-kinds-table"
import { RunId } from "@/server/archive/run"
import type {
  ParseCoverageCell,
  ParseCoverageMonth,
  ParseCoverageState,
} from "@/server/holdings/parse-coverage"
import type { ParseRunResult } from "@/server/holdings/parse-run-result"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
// What happy-dom lacks of the panel's exit.
Element.prototype.getAnimations = () => []

const cell = (
  date: string,
  state: ParseCoverageState = "parsed"
): ParseCoverageMonth => ({
  date,
  state,
  newestSha256: "a".repeat(64),
  parsed: null,
  staleCauses: [],
  failure: null,
})

const missing = (
  date: string,
  deadline: string | null,
  late = false
): ParseCoverageCell => ({ date, state: "missing", deadline, late })

const COMPLETE: ParseRunResult = {
  id: RunId.make("cron-2026-11-14"),
  trigger: "cron",
  startedAt: "2026-11-14T14:00:00.000Z",
  finishedAt: "2026-11-14T14:00:40.000Z",
  outcome: "complete",
  monthsParsed: 1,
  parseFailures: [],
  error: null,
}

const ran = (
  result: Partial<ParseRunResult>,
  inProgress = false
): ReportKindRowProps["lastParseRun"] => ({
  result: { ...COMPLETE, ...result },
  inProgress,
  workflowStatus: inProgress ? "running" : null,
})

const parseNow = () =>
  Promise.resolve({ id: RunId.make("admin-1763125032000") })

const countStocks = () => Effect.succeed(7)

const DAILY: ReportKindRowProps = {
  kind: "daily",
  grid: {
    title: "Holders above 5%",
    countStocks,
    layout: "day",
    parseCoverage: [
      {
        month: "2026-11",
        days: Array.from({ length: 13 }, (_, i) =>
          i === 10
            ? cell("2026-11-11", "failed")
            : i === 11
              ? missing("2026-11-12", "2026-11-16T13:00:00.000Z")
              : i === 12
                ? cell("2026-11-13")
                : null
        ),
      },
    ],
  },
  held: { dates: 2, newest: "2026-11-13" },
  nextDeadline: null,
  lastParseRun: ran({
    outcome: "partial",
    parseFailures: [{ date: "2026-11-11", message: "No sheet" }],
  }),
  parseNow,
}

const MONTHLY: ReportKindRowProps = {
  kind: "monthly",
  grid: {
    title: "Holders above 1%",
    countStocks,
    layout: "month",
    parseCoverage: [
      {
        year: 2026,
        months: [
          ...Array.from({ length: 6 }, () => null),
          cell("2026-07-31"),
          missing("2026-08", null),
          cell("2026-09-30", "stale"),
          cell("2026-10-30", "not-parsed"),
        ],
      },
    ],
  },
  held: { dates: 2, newest: "2026-10-30" },
  nextDeadline: null,
  lastParseRun: ran({ outcome: "running", finishedAt: null }, true),
  parseNow,
}

const LATE: ReportKindRowProps = {
  kind: "late",
  grid: {
    title: "Late",
    countStocks,
    layout: "day",
    parseCoverage: [
      {
        month: "2026-11",
        days: [
          ...Array.from({ length: 10 }, () => null),
          cell("2026-11-11"),
          missing("2026-11-12", "2026-11-16T13:00:00.000Z", true),
          missing("2026-11-13", "2026-11-17T13:00:00.000Z"),
        ],
      },
    ],
  },
  held: { dates: 1, newest: "2026-11-11" },
  nextDeadline: "2026-11-18T13:00:00.000Z",
  lastParseRun: undefined,
  parseNow,
}

const EMPTY: ReportKindRowProps = {
  kind: "empty",
  grid: {
    title: "Holdings by investor type",
    countStocks,
    layout: "month",
    parseCoverage: [],
  },
  held: { dates: 0, newest: null },
  nextDeadline: null,
  lastParseRun: undefined,
  parseNow,
}

const FAILED: ReportKindRowProps = {
  kind: "failed",
  grid: {
    title: "Holdings by investor classification",
    countStocks,
    layout: "month",
    parseCoverage: [],
  },
  held: { dates: 1, newest: "2026-10-30" },
  nextDeadline: null,
  lastParseRun: ran({ outcome: "failed", error: "ArchiveDb is down" }),
  parseNow,
}

// The kinds once the above-1% run has ended and parsed September.
const RELOADED: ReadonlyArray<ReportKindRowProps> = [
  DAILY,
  {
    ...MONTHLY,
    grid: {
      title: "Holders above 1%",
      countStocks,
      layout: "month",
      parseCoverage: [
        {
          year: 2026,
          months: [
            ...Array.from({ length: 8 }, () => null),
            cell("2026-09-30", "parsed"),
          ],
        },
      ],
    },
    nextDeadline: null,
    lastParseRun: ran({}),
  },
]

// A daily kind of 8 months, each parsed but its first, which failed.
const LONG: ReportKindRowProps = {
  kind: "long",
  grid: {
    title: "Holders of 8 months",
    countStocks,
    layout: "day",
    parseCoverage: Array.from({ length: 8 }, (_, i) => ({
      month: `2026-0${i + 1}`,
      days: [cell(`2026-0${i + 1}-01`, i === 0 ? "failed" : "parsed")],
    })),
  },
  held: { dates: 8, newest: "2026-08-01" },
  nextDeadline: null,
  lastParseRun: ran({}),
  parseNow,
}

// A monthly kind's two years, newest first as the page gives them.
const YEARS: ReportKindRowProps = {
  kind: "years",
  grid: {
    title: "Holders of 2 years",
    countStocks,
    layout: "month",
    newestFirst: true,
    parseCoverage: [
      { year: 2025, months: [cell("2025-01-31")] },
      { year: 2026, months: [cell("2026-01-30")] },
    ],
  },
  held: { dates: 2, newest: "2026-01-30" },
  nextDeadline: null,
  lastParseRun: ran({}),
  parseNow,
}

let root: Root
let container: HTMLElement

// The table, and a button that gives it RELOADED, as a reload of the page's
// data does.
function Page() {
  const [kinds, setKinds] = useState<ReadonlyArray<ReportKindRowProps>>([
    DAILY,
    MONTHLY,
    EMPTY,
    FAILED,
    LONG,
    YEARS,
    LATE,
  ])
  const grids = useKindGrids<string>()
  return (
    <>
      <button type="button" onClick={() => setKinds(RELOADED)}>
        Reload
      </button>
      <ReportKindsTable
        kinds={kinds}
        now="2026-11-14T14:00:48.000Z"
        grids={grids}
        three={false}
      />
    </>
  )
}

beforeEach(async () => {
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  const router = createRouter({
    routeTree: createRootRoute({ component: Page }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  await act(() => router.load())
  await act(async () => root.render(<RouterProvider router={router} />))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

// A kind's row group, by the name its row header gives it.
const row = (name: string) => {
  const group = [...container.querySelectorAll("tbody[aria-labelledby]")].find(
    (each) =>
      document.getElementById(each.getAttribute("aria-labelledby") ?? "")
        ?.textContent === name
  )
  if (group === undefined) throw new Error(`no ${name} row`)
  return group
}

const button = (within: Element, name: string) => {
  const found = [...within.querySelectorAll("button")].find((each) =>
    (each.getAttribute("aria-label") ?? each.textContent ?? "").startsWith(name)
  )
  if (found === undefined) throw new Error(`no ${name} button`)
  return found
}

const trigger = (name: string) => button(row(name), name)

const press = (target: HTMLElement) => act(async () => target.click())

// A row's cells after its name, each without its stacked label.
const cells = (name: string) =>
  [...row(name).querySelectorAll("tr:first-child > td > div")].map((each) =>
    each.textContent?.replace(/\s+/g, " ").trim()
  )

test("a kind's row says what it holds, its parse coverage and its last parse run", () => {
  expect(cells("Holders above 5%").slice(0, 4)).toEqual([
    "2026-11-13",
    "2 days",
    "Last 3 trading days: 1 parsed, 1 failed, 1 missing",
    "PartialNov 14, 21:00 WIB",
  ])
  expect(cells("Holders above 1%").slice(0, 3)).toEqual([
    "2026-10-30",
    "2 months",
    "Last 4 months: 1 parsed, 1 stale, 1 not parsed yet, 1 missing",
  ])
  expect(cells("Holdings by investor classification")[1]).toBe("1 month")
})

test("a kind with nothing held shows a dash, never a 0, and its empty state", async () => {
  const name = "Holdings by investor type"
  expect(cells(name).slice(0, 4)).toEqual(["—", "—", "—", "Never"])
  await press(trigger(name))
  expect(row(name).textContent).toContain(
    "No Holdings by investor type report is archived yet."
  )
})

test("what a last parse run couldn't do is its attention item's, not its row's", () => {
  expect(cells("Holders above 5%")[3]).toBe("PartialNov 14, 21:00 WIB")
  expect(cells("Holdings by investor classification")[3]).toBe(
    "FailedNov 14, 21:00 WIB"
  )
  expect(container.textContent).not.toContain("No sheet")
  expect(container.textContent).not.toContain("ArchiveDb is down")
  expect(container.querySelectorAll('[role="alert"]')).toHaveLength(0)
})

test("every row has its own quiet Parse now, disabled and said so while a run is in progress", () => {
  const daily = button(row("Holders above 5%"), "Parse now")
  expect(daily.textContent).toBe("Parse now Holders above 5%")
  expect(daily.getAttribute("aria-disabled")).not.toBe("true")
  const monthly = button(row("Holders above 1%"), "Parse now")
  expect(monthly.getAttribute("aria-disabled")).toBe("true")
  expect(row("Holders above 1%").textContent).toContain("A run is in progress")
  expect(row("Holders above 5%").textContent).not.toContain(
    "A run is in progress"
  )
  // How the run in progress stands.
  expect(cells("Holders above 1%")[3]).toBe(
    "RunningNov 14, 21:00 WIBRunning for 48 s, Workflow running"
  )
})

test("a row opens its grid, legend and cell detail, and leaves the others as they are", async () => {
  expect(container.querySelector('[aria-label="Legend"]')).toBeNull()
  await press(trigger("Holders above 5%"))
  await press(trigger("Holders above 1%"))
  for (const name of ["Holders above 5%", "Holders above 1%"]) {
    expect(trigger(name).getAttribute("aria-expanded")).toBe("true")
    expect(
      row(name).querySelector(`[aria-label="${name} parse coverage"]`)
    ).not.toBeNull()
    expect(row(name).querySelector('[aria-label="Legend"]')).not.toBeNull()
  }
  expect(
    trigger("Holdings by investor type").getAttribute("aria-expanded")
  ).toBe("false")

  await press(button(row("Holders above 1%"), "September 2026"))
  expect(
    row("Holders above 1%").querySelector(
      '[aria-label="Holders above 1% month detail"]'
    )?.textContent
  ).toContain("2026-09-30 Stale")

  await press(trigger("Holders above 5%"))
  expect(trigger("Holders above 5%").getAttribute("aria-expanded")).toBe(
    "false"
  )
  expect(trigger("Holders above 1%").getAttribute("aria-expanded")).toBe("true")
})

test("a missing report's mark is named, in the legend, and has a detail", async () => {
  await press(trigger("Holders above 5%"))
  expect(
    [
      ...row("Holders above 5%").querySelectorAll('[aria-label="Legend"] li'),
    ].map((each) => each.textContent)
  ).toEqual([
    "Parsed",
    "Stale",
    "Failed",
    "Not parsed yet",
    "Missing, red when late",
  ])
  await press(button(row("Holders above 5%"), "12 November 2026: Missing"))
  const detail = row("Holders above 5%").querySelector(
    '[aria-label="Holders above 5% day detail"]'
  )
  expect(detail?.querySelector("h4")?.textContent).toBe(
    "12 November 2026 Missing"
  )
  expect(detail?.querySelector("dl")?.textContent).toBe(
    "ArchivedNo reportDeadlineNov 16, 20:00 WIB archive run"
  )

  // A month's, its deadline past the trading calendar.
  await press(trigger("Holders above 1%"))
  await press(button(row("Holders above 1%"), "August 2026: Missing"))
  expect(
    row("Holders above 1%").querySelector(
      '[aria-label="Holders above 1% month detail"]'
    )?.textContent
  ).toBe("August 2026 MissingArchivedNo reportDeadline—")
})

test("a late report's mark is Missing's in red, named, with its deadline", async () => {
  const name = LATE.grid.title
  expect(cells(name)[2]).toBe(
    "Last 3 trading days: 1 parsed, 1 missing, 1 missing and late"
  )
  expect(
    [...row(name).querySelectorAll("[title]")].map((bar) => [
      bar.getAttribute("title"),
      bar.className.includes("text-down"),
    ])
  ).toEqual([
    ["2026-11-11: Parsed", false],
    ["2026-11-12: Missing, late", true],
    ["2026-11-13: Missing", false],
  ])
  await press(trigger(name))
  const mark = button(row(name), "12 November 2026: Missing, late")
  expect(mark.querySelector("[aria-hidden]")?.className).toContain("text-down")
  expect(mark.querySelector(".sr-only")?.textContent).toBe("Missing, late")
  expect(
    button(row(name), "13 November 2026: Missing").querySelector(
      "[aria-hidden]"
    )?.className
  ).not.toContain("text-down")
  await press(mark)
  const detail = row(name).querySelector(`[aria-label="${name} day detail"]`)
  expect(detail?.querySelector("h4")?.textContent).toBe(
    "12 November 2026 Missing, late"
  )
  expect(detail?.querySelector("dl")?.textContent).toBe(
    "ArchivedNo reportDeadlineNov 16, 20:00 WIB archive run"
  )
})

test("a row says when its kind's next report is due, where it is known", () => {
  expect(cells(LATE.grid.title)[0]).toBe("2026-11-11Next due Nov 18, 20:00 WIB")
  expect(cells("Holders above 5%")[0]).toBe("2026-11-13")
})

test("an open row and its selected cell survive a reload of the page's data", async () => {
  await press(trigger("Holders above 1%"))
  await press(button(row("Holders above 1%"), "September 2026"))
  await press(button(container, "Reload"))
  expect(trigger("Holders above 1%").getAttribute("aria-expanded")).toBe("true")
  expect(
    row("Holders above 1%").querySelector(
      '[aria-label="Holders above 1% month detail"]'
    )?.textContent
  ).toContain("2026-09-30 Parsed")
})

test("a row's grid starts with the newest, and a daily one folds old parsed months", async () => {
  const headers = (name: string) =>
    [
      ...row(name).querySelectorAll(
        `[aria-label="${name} parse coverage"] tbody th`
      ),
    ].map((each) => each.textContent)
  await press(trigger(LONG.grid.title))
  await press(trigger(YEARS.grid.title))
  expect(headers(YEARS.grid.title)).toEqual(["2026", "2025"])
  expect(headers(LONG.grid.title)).toEqual(
    ["Aug", "Jul", "Jun", "May", "Apr", "Mar", "Jan"].map((m) => `${m} 2026`)
  )
  await press(button(row(LONG.grid.title), "Show earlier months (1)"))
  expect(headers(LONG.grid.title)).toContain("Feb 2026")
})

test("closing a row forgets its selected cell", async () => {
  await press(trigger("Holders above 1%"))
  await press(button(row("Holders above 1%"), "September 2026"))
  await press(trigger("Holders above 1%"))
  await press(trigger("Holders above 1%"))
  expect(
    row("Holders above 1%").querySelector('[aria-label$="month detail"]')
  ).toBeNull()
})
