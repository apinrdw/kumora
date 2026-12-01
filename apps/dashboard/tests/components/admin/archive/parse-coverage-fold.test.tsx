// @vitest-environment happy-dom
import { WibDate } from "@workspace/relay"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test } from "vitest"

import { DisclosureCoverageCard } from "@/components/admin/disclosures/coverage-card"
import { ParseCoverageCard } from "@/components/admin/archive/parse-coverage-card"
import type {
  DailyParseCoverage,
  ParseCoverage,
  ParseCoverageCell,
} from "@/server/holdings/parse-coverage"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const cell = (
  date: string,
  state: ParseCoverageCell["state"]
): ParseCoverageCell =>
  state === "missing"
    ? { date, state, deadline: null, late: false }
    : {
        date,
        state,
        newestSha256: "0".repeat(64),
        parsed: null,
        staleCauses: [],
        failure: null,
      }

// A month whose 1st is the only archived day.
const month = (
  name: string,
  state: ParseCoverageCell["state"] = "parsed"
): DailyParseCoverage[number] => ({
  month: name,
  days: [cell(`${name}-01`, state)],
})

// Eight months: the last six are June to November.
const EIGHT = [
  month("2026-04"),
  month("2026-05"),
  month("2026-06"),
  month("2026-07"),
  month("2026-08"),
  month("2026-09"),
  month("2026-10"),
  month("2026-11"),
]
const LAST_SIX = [
  "Nov 2026",
  "Oct 2026",
  "Sep 2026",
  "Aug 2026",
  "Jul 2026",
  "Jun 2026",
]

const container = document.createElement("div")
document.body.append(container)
let root = createRoot(container)
beforeEach(() => {
  root = createRoot(container)
})
afterEach(() => act(() => root.unmount()))

const renderDays = (parseCoverage: DailyParseCoverage) =>
  act<void>(() =>
    root.render(
      <ParseCoverageCard
        grids={[{ title: "Above 5%", layout: "day", parseCoverage }]}
      />
    )
  )

const rows = () =>
  [...container.querySelectorAll("tbody th")].map((th) => th.textContent)

const button = (name: string) =>
  [...container.querySelectorAll("button")].find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent) === name
  )

const press = (name: string) =>
  act<void>(() => {
    const found = button(name)
    if (found === undefined) throw new Error(`no ${name} button`)
    found.focus()
    found.click()
  })

const detail = () =>
  container.querySelector('[aria-label="Above 5% day detail"] h4')?.textContent

describe("a daily kind's older months", () => {
  test("fold behind the last 6 months, newest first", async () => {
    await renderDays(EIGHT)
    expect(rows()).toEqual(LAST_SIX)
    expect(button("Show earlier months (2)")).toBeDefined()
  })

  test("show when asked for, and fold again", async () => {
    await renderDays(EIGHT)
    await press("Show earlier months (2)")
    expect(rows()).toEqual([...LAST_SIX, "May 2026", "Apr 2026"])
    await press("Show the last 6 months")
    expect(rows()).toEqual(LAST_SIX)
    expect(document.activeElement?.textContent).toBe("Show earlier months (2)")
  })

  test("have no button when there are none", async () => {
    await renderDays(EIGHT.slice(2))
    expect(rows()).toEqual(LAST_SIX)
    expect(button("Show the last 6 months")).toBeUndefined()
    expect(container.textContent).not.toContain("Show earlier months")
  })

  test("count months without a report among the last 6", async () => {
    await renderDays([...EIGHT.slice(0, 7), { month: "2026-11", days: [] }])
    expect(rows()).toEqual(LAST_SIX)
    expect(button("Show earlier months (2)")).toBeDefined()
  })

  test.each(["failed", "stale", "not-parsed", "missing"] as const)(
    "stay when one holds a %s day",
    async (state) => {
      await renderDays(
        [month("2026-03"), month("2026-04", state)].concat(EIGHT.slice(1))
      )
      expect(rows()).toEqual([...LAST_SIX, "Apr 2026"])
      expect(button("Show earlier months (2)")).toBeDefined()
    }
  )

  test("have no button when none can fold", async () => {
    await renderDays([month("2026-05", "failed"), ...EIGHT.slice(2)])
    expect(rows()).toEqual([...LAST_SIX, "May 2026"])
    expect(container.textContent).not.toContain("Show")
  })
})

describe("a selected day", () => {
  test("keeps its detail when months unfold, and when they fold again", async () => {
    await renderDays(EIGHT)
    await press("1 October 2026: Parsed (2026-10-01)")
    await press("Show earlier months (2)")
    expect(detail()).toContain("1 October 2026")
    await press("Show the last 6 months")
    expect(detail()).toContain("1 October 2026")
  })

  test("folds with its month, and is back when the month is", async () => {
    await renderDays(EIGHT)
    await press("Show earlier months (2)")
    await press("1 April 2026: Parsed (2026-04-01)")
    await press("Show the last 6 months")
    expect(rows()).toEqual(LAST_SIX)
    expect(detail()).toBeUndefined()
    await press("Show earlier months (2)")
    expect(detail()).toContain("1 April 2026")
  })

  test("keeps its month and focus when a reload shows it parsed", async () => {
    const failed = [month("2026-04", "failed"), ...EIGHT.slice(1)]
    await renderDays(failed)
    await press("1 April 2026: Failed (2026-04-01)")
    // Folding the others leaves it.
    await press("Show earlier months (1)")
    await press("Show the last 6 months")
    await renderDays(EIGHT)
    expect(rows()).toEqual([...LAST_SIX, "Apr 2026"])
    expect(detail()).toContain("1 April 2026")
    // Pressing it again clears the selection, not the row under its focus.
    await press("1 April 2026: Parsed (2026-04-01)")
    expect(detail()).toBeUndefined()
    expect(document.activeElement).toBe(
      button("1 April 2026: Parsed (2026-04-01)")
    )
  })
})

describe("grid order", () => {
  const YEARS: ParseCoverage = [
    { year: 2025, months: [cell("2025-01-31", "parsed")] },
    { year: 2026, months: [cell("2026-01-30", "parsed")] },
  ]

  const renderMonths = (newestFirst?: boolean) =>
    act<void>(() =>
      root.render(
        <ParseCoverageCard
          grids={[
            {
              title: "Investor type",
              layout: "month",
              parseCoverage: YEARS,
              newestFirst,
            },
          ]}
        />
      )
    )

  test("lists the newest year first where the page asks for it", async () => {
    await renderMonths(true)
    expect(rows()).toEqual(["2026", "2025"])
  })

  test("lists the oldest year first otherwise, as on the KSEI archive page", async () => {
    await renderMonths()
    expect(rows()).toEqual(["2025", "2026"])
  })

  test("lists every month of disclosure days, oldest first", async () => {
    await act<void>(() =>
      root.render(
        <DisclosureCoverageCard
          coverage={{
            earliestDay: WibDate.make("2026-04-01"),
            complete: 8,
            incomplete: 0,
            notListed: 0,
            months: EIGHT.map(({ month: name }) => ({
              month: name,
              days: [
                {
                  date: WibDate.make(`${name}-01`),
                  state: "complete" as const,
                  waiting: 0,
                },
              ],
            })),
          }}
        />
      )
    )
    expect(rows()).toEqual(["Apr 2026", "May 2026", ...[...LAST_SIX].reverse()])
    expect(container.querySelector("button")).toBeNull()
  })
})
