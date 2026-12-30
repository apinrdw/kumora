// @vitest-environment happy-dom
// The page in one column and in three panes (apinrdw/kumora#870). The width
// that three start at is the container query's, which e2e checks.
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"
import { act, useRef, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { DayLog } from "@/components/admin/archive/day-log"
import { useKindGrids } from "@/components/admin/archive/kind-grids"
import { Panes, usePanes } from "@/components/admin/archive/panes"
import { ParseCoveragePane } from "@/components/admin/archive/parse-coverage-pane"
import {
  ReportKindsTable,
  type ReportKindRowProps,
} from "@/components/admin/archive/report-kinds-table"
import type { DayLogFilter } from "@/lib/day-log"
import { RunId } from "@/server/archive/run"
import type { ParseCoverageMonth } from "@/server/holdings/parse-coverage"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
// What happy-dom lacks of the panel's exit.
Element.prototype.getAnimations = () => []

const cell = (date: string): ParseCoverageMonth => ({
  date,
  state: "parsed",
  newestSha256: "a".repeat(64),
  parsed: null,
  staleCauses: [],
  failure: null,
})

const kind = (grid: ReportKindRowProps["grid"]): ReportKindRowProps => ({
  kind: grid.title,
  grid,
  held: { dates: 8, newest: "2026-08-03" },
  nextDeadline: null,
  lastParseRun: undefined,
  parseNow: () => Promise.resolve({ id: RunId.make("admin-1763125032000") }),
})

const DAILY = "Holders above 5%"
const MONTHLY = "Holders above 1%"
const EMPTY = "Holdings by investor type"

const countStocks = () => Effect.succeed(7)

const KINDS = [
  kind({
    title: DAILY,
    countStocks,
    layout: "day",
    parseCoverage: Array.from({ length: 8 }, (_, i) => ({
      month: `2026-0${i + 1}`,
      days: [null, null, cell(`2026-0${i + 1}-03`)],
    })),
  }),
  kind({
    title: MONTHLY,
    countStocks,
    layout: "month",
    newestFirst: true,
    parseCoverage: [{ year: 2026, months: [cell("2026-01-30")] }],
  }),
  kind({ title: EMPTY, countStocks, layout: "month", parseCoverage: [] }),
]

const TODAY = Schema.decodeUnknownSync(WibDate)("2026-11-14")

const RUN = {
  kind: "archive",
  id: RunId.make("cron-2026-11-14T13"),
  name: "Archive run",
  startedAt: "2026-11-14T13:00:00.000Z",
  outcome: "partial",
  result: "1 not stored",
  didSomething: true,
} as const

function Page() {
  const heading = useRef<HTMLHeadingElement>(null)
  const panes = usePanes(heading)
  const three = panes.three === true
  const grids = useKindGrids<string>()
  const [filter, setFilter] = useState<DayLogFilter>("all")
  return (
    <>
      <h1 ref={heading} tabIndex={-1}>
        Archive
      </h1>
      <Panes
        panes={panes}
        summary={
          <ReportKindsTable
            kinds={KINDS}
            now="2026-11-14T14:00:48.000Z"
            grids={grids}
            three={three}
          />
        }
        parseCoverage={
          <ParseCoveragePane kinds={KINDS} grids={grids} three={three} />
        }
        log={
          <DayLog
            runs={[RUN]}
            scheduled={[]}
            today={TODAY}
            filter={filter}
            onFilter={setFilter}
            detail={() => <p>The run in full</p>}
          />
        }
        footer={<p>The archive holds</p>}
      />
    </>
  )
}

let root: Root
let container: HTMLElement
let resized: () => void

// Lays the page out in three panes or one column, as the container query
// does, and resizes it.
const layOut = (three: boolean) => {
  const panes = container.querySelector<HTMLElement>("h1 + div")
  if (panes === null) throw new Error("no panes")
  panes.style.display = three ? "grid" : "flex"
  return act(async () => resized())
}

const page = async () => {
  const router = createRouter({
    routeTree: createRootRoute({ component: Page }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  await act(() => router.load())
  return <RouterProvider router={router} />
}

beforeEach(async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback
      }
      observe() {}
      disconnect() {}
    }
  )
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  const loaded = await page()
  await act(async () => root.render(loaded))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const section = (title: string) =>
  [...container.querySelectorAll("section")].find(
    (each) =>
      document.getElementById(each.getAttribute("aria-labelledby") ?? "")
        ?.textContent === title
  ) ?? null

const button = (name: string) => {
  const found = [...container.querySelectorAll("button")].find((each) =>
    (each.getAttribute("aria-label") ?? each.textContent ?? "").startsWith(name)
  )
  if (found === undefined) throw new Error(`no ${name} button`)
  return found
}

const press = (name: string) => act(async () => button(name).click())

const tables = (title: string) => [
  ...container.querySelectorAll(`[aria-label="${title} parse coverage"]`),
]

const footers = () =>
  [...container.querySelectorAll("p")].filter(
    (each) => each.textContent === "The archive holds"
  )

// Whether the elements are on the page, in this order.
const inOrder = (...elements: ReadonlyArray<Element | null | undefined>) =>
  elements.every((each, i) => {
    const before = elements[i - 1]
    return (
      each != null &&
      (before == null ||
        (before.compareDocumentPosition(each) &
          Node.DOCUMENT_POSITION_FOLLOWING) !==
          0)
    )
  })

test("three panes show every grid open once, under one legend, and no row opens", async () => {
  await layOut(true)
  const pane = section("Parse coverage")
  for (const title of [DAILY, MONTHLY]) {
    expect(tables(title)).toHaveLength(1)
    expect(pane?.contains(tables(title)[0] ?? null)).toBe(true)
  }
  expect(pane?.textContent).toContain(`No ${EMPTY} report is archived yet.`)
  expect(container.querySelectorAll('[aria-label="Legend"]')).toHaveLength(1)
  const kinds = section("Report kinds")
  expect(kinds?.querySelectorAll("button[aria-expanded]")).toHaveLength(0)
  expect(kinds?.textContent).not.toContain("Open a kind")
  expect(
    [...(kinds?.querySelectorAll("h3") ?? [])].map((each) => each.textContent)
  ).toEqual([DAILY, MONTHLY, EMPTY])
})

test("the panes read left to right, the footer under the first", async () => {
  await layOut(true)
  expect(footers()).toHaveLength(1)
  expect(
    inOrder(
      section("Report kinds"),
      footers()[0],
      section("Parse coverage"),
      section("Day log")
    )
  ).toBe(true)
})

test("one column has no parse coverage pane, closed rows and the footer last", async () => {
  await layOut(false)
  expect(section("Parse coverage")).toBeNull()
  expect(tables(DAILY)).toHaveLength(0)
  expect(button(DAILY).getAttribute("aria-expanded")).toBe("false")
  expect(footers()).toHaveLength(1)
  expect(
    inOrder(section("Report kinds"), section("Day log"), footers()[0])
  ).toBe(true)
})

test("until it is measured the page has one footer, and no grid", async () => {
  const html = document.createElement("div")
  html.innerHTML = renderToString(await page())
  expect(html.textContent.split("The archive holds")).toHaveLength(2)
  expect(html.querySelector('[aria-label$="parse coverage"]')).toBeNull()
})

test("what a row's grid has selected and unfolded, the open run and the filter cross to three panes and back", async () => {
  await layOut(false)
  await press(MONTHLY)
  await press("January 2026")
  await press(DAILY)
  await press("Show earlier months (2)")
  await press("Not complete")
  await act(async () =>
    container.querySelector<HTMLElement>("li > button")?.click()
  )
  const kept = () => {
    expect(
      container.querySelectorAll(`[aria-label="${MONTHLY} month detail"]`)
    ).toHaveLength(1)
    expect(button("January 2026").getAttribute("aria-pressed")).toBe("true")
    expect(tables(DAILY)).toHaveLength(1)
    expect(tables(DAILY)[0]?.textContent).toContain("Jan 2026")
    expect(button("Not complete").getAttribute("aria-pressed")).toBe("true")
    expect(container.textContent).toContain("The run in full")
  }
  kept()
  await layOut(true)
  kept()
  await layOut(false)
  kept()
  for (const title of [DAILY, MONTHLY])
    expect(button(title).getAttribute("aria-expanded")).toBe("true")
})

test("a cell selected in three panes stays selected in one column, its row open", async () => {
  await layOut(true)
  await press("January 2026")
  await layOut(false)
  expect(button(MONTHLY).getAttribute("aria-expanded")).toBe("true")
  expect(button(DAILY).getAttribute("aria-expanded")).toBe("false")
  expect(
    container.querySelector(`[aria-label="${MONTHLY} month detail"]`)
  ).not.toBeNull()
})

test("a control that a crossing takes away leaves the focus on the heading, and one it keeps holds it", async () => {
  await layOut(false)
  await act(async () => button(DAILY).focus())
  await layOut(true)
  expect(document.activeElement).toBe(container.querySelector("h1"))
  await act(async () => button("Not complete").focus())
  await layOut(false)
  expect(document.activeElement).toBe(button("Not complete"))
})
