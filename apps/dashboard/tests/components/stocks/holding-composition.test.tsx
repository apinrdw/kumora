// @vitest-environment happy-dom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, test, vi } from "vitest"

import { HoldingComposition } from "@/components/stocks/holding-composition"
import { Month } from "@/domain/holdings"
import type { MonthPick } from "@/lib/holdings-month"
import type { ChartView, OriginShown } from "@/lib/stock-search"
import type { SeriesMonth } from "@/server/holdings/stock-page"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const HELD = {
  ID: 60,
  CP: 20,
  MF: 10,
  IB: 5,
  IS: 5,
  SC: 0,
  PF: 0,
  FD: 0,
  OT: 0,
}
const SERIES: ReadonlyArray<SeriesMonth> = [
  {
    month: Month.make("2026-10"),
    holdings: { periodEnd: "2026-10-30", local: HELD, foreign: HELD },
  },
]

const container = document.createElement("div")
document.body.append(container)
const root = createRoot(container)
afterEach(() => act(() => root.render(null)))

const render = (
  origin: OriginShown,
  series = SERIES,
  view: ChartView = "table",
  holdingsMonth = Month.make("2099-12"),
  pick: MonthPick = { months: [], onMonth: () => {} }
) =>
  act<void>(() =>
    root.render(
      <HoldingComposition
        series={series}
        holdingsMonth={holdingsMonth}
        origin={origin}
        view={view}
        pick={pick}
        onView={() => {}}
      />
    )
  )

const legend = (label: string) =>
  [...container.querySelectorAll('[aria-label="Legend"] button')].find(
    (button) => button.textContent === label
  )

const pressed = () =>
  [...container.querySelectorAll('[aria-label="Legend"] button')].flatMap(
    (button) =>
      button.getAttribute("aria-pressed") === "true" ? [button.textContent] : []
  )

const allSeries = () =>
  [...container.querySelectorAll('[aria-label="Legend"] button')].map(
    (button) => button.textContent
  )

test.each([{ foreignLegend: false }, { foreignLegend: true }])(
  "switching origin away and back shows every series (Foreign legend used: $foreignLegend)",
  async ({ foreignLegend }) => {
    await render("local")
    // A keyboard press hides at once; a click waits out a double-click.
    await act<void>(() => (legend("Individual") as HTMLButtonElement).click())
    expect(legend("Individual")?.getAttribute("aria-pressed")).toBe("false")
    await render("foreign")
    expect(pressed()).toEqual(allSeries())
    if (foreignLegend)
      await act<void>(() => (legend("Corporate") as HTMLButtonElement).click())
    await render("local")
    expect(pressed()).toEqual(allSeries())
  }
)

// Fires a mouse click, `detail` its click count.
const click = (label: string, detail: number) =>
  act<void>(() => {
    legend(label)?.dispatchEvent(
      new MouseEvent("click", { bubbles: true, detail })
    )
  })

// A browser's double-click: two clicks `gap` ms apart, then a dblclick.
const doubleClick = async (label: string, gap: number) => {
  await click(label, 1)
  await act(() => vi.advanceTimersByTime(gap))
  await click(label, 2)
  await act<void>(() => {
    legend(label)?.dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true, detail: 2 })
    )
  })
}

// Fires a keyboard press: a click with no click count.
const press = (label: string) =>
  act<void>(() => (legend(label) as HTMLButtonElement).click())

const hiddenOf = () => allSeries().filter((label) => !pressed().includes(label))

test("clicks on two legend entries in quick succession hide both at once", async () => {
  await render("local")
  await click("Individual", 1)
  await click("Corporate", 1)
  expect(hiddenOf()).toEqual(["Individual", "Corporate"])
})

for (const gap of [0, 300])
  test(`a double-click ${gap} ms apart shows only that entry, and another shows all`, async () => {
    vi.useFakeTimers()
    try {
      await render("local")
      await doubleClick("Individual", gap)
      expect(pressed()).toEqual(["Individual"])
      await doubleClick("Individual", gap)
      expect(pressed()).toEqual(allSeries())
    } finally {
      vi.useRealTimers()
    }
  })

test("a double-click on a hidden entry shows only that one", async () => {
  vi.useFakeTimers()
  try {
    await render("local")
    await click("Corporate", 1)
    await doubleClick("Corporate", 300)
    expect(pressed()).toEqual(["Corporate"])
  } finally {
    vi.useRealTimers()
  }
})

test("two keyboard presses hide an entry and show it again", async () => {
  await render("local")
  await press("Individual")
  expect(hiddenOf()).toEqual(["Individual"])
  await press("Individual")
  expect(pressed()).toEqual(allSeries())
})

const row = (month: string) =>
  [...container.querySelectorAll("tbody tr")].find(
    (tr) => tr.querySelector("th")?.textContent === month
  )

test("the Table points each share up or down from the month before, and not after a gap", async () => {
  const moved = { ...HELD, ID: 50, CP: 30 }
  await render("local", [
    {
      month: Month.make("2026-08"),
      holdings: { periodEnd: "2026-08-31", local: HELD, foreign: HELD },
    },
    {
      month: Month.make("2026-09"),
      holdings: { periodEnd: "2026-09-30", local: moved, foreign: moved },
    },
    { month: Month.make("2026-10"), holdings: undefined },
    {
      month: Month.make("2026-11"),
      holdings: { periodEnd: "2026-11-30", local: HELD, foreign: HELD },
    },
  ])
  // Individual 60% → 50%, Corporate 20% → 30%, Mutual fund unchanged.
  expect(row("Sep 2026")?.textContent).toContain(
    "▼ 50.00%, down from 60.00%▲ 30.00%, up from 20.00%10.00%"
  )
  expect(row("Sep 2026")?.querySelector(".text-down")?.textContent).toContain(
    "50.00%"
  )
  expect(row("Sep 2026")?.querySelector(".text-up")?.textContent).toContain(
    "30.00%"
  )
  expect(row("Nov 2026")?.textContent).not.toMatch(/[▲▼]|from/)
  expect(row("Aug 2026")?.textContent).not.toMatch(/[▲▼]|from/)
})

test("the origin summary is unavailable when the newest month holds no shares", async () => {
  const none = Object.fromEntries(Object.keys(HELD).map((type) => [type, 0]))
  await render("all", [
    {
      month: Month.make("2026-10"),
      holdings: {
        periodEnd: "2026-10-30",
        local: none as typeof HELD,
        foreign: none as typeof HELD,
      },
    },
  ])
  expect(container.querySelector('[aria-label="Foreign share"]')).toBeNull()
  expect(container.textContent).toContain(
    "Unavailable: KSEI lists no scripless shares for Oct 2026."
  )
})

// Local holds 40 of 100 in August, 30 in October and 25 in November;
// September is a gap.
const held = (local: number, foreign: number) => ({
  ...Object.fromEntries(Object.keys(HELD).map((type) => [type, 0])),
  ID: local,
  CP: foreign,
})
const BARS: ReadonlyArray<SeriesMonth> = [
  {
    month: Month.make("2026-08"),
    holdings: {
      periodEnd: "2026-08-29",
      local: held(40, 0) as typeof HELD,
      foreign: held(0, 60) as typeof HELD,
    },
  },
  { month: Month.make("2026-09"), holdings: undefined },
  {
    month: Month.make("2026-10"),
    holdings: {
      periodEnd: "2026-10-30",
      local: held(30, 0) as typeof HELD,
      foreign: held(0, 70) as typeof HELD,
    },
  },
  {
    month: Month.make("2026-11"),
    holdings: {
      periodEnd: "2026-11-30",
      local: held(25, 0) as typeof HELD,
      foreign: held(0, 75) as typeof HELD,
    },
  },
]

const barsChart = () =>
  container.querySelector<SVGElement>('svg[role="img"]') as SVGElement

const announced = () =>
  document.querySelector('[role="status"]')?.getAttribute("aria-label")

const key = (name: string) =>
  act<void>(() => {
    barsChart().dispatchEvent(
      new KeyboardEvent("keydown", { key: name, bubbles: true })
    )
  })

test("the Bars chart announces the month a keyboard user steps to, with its changes", async () => {
  await render("all", BARS, "bars")
  await act<void>(() => barsChart().focus())
  await key("End")
  expect(announced()).toBe(
    "Nov 2026\nForeign 75.00%, up from 70.00%\nLocal 25.00%, down from 30.00%\nShare of scripless shares."
  )
  const body = document.querySelector(".holding-tooltip")
  expect(body?.textContent).toContain("70.00% → ▲ 75.00%")
  expect(body?.textContent).toMatch(/Share of scripless shares\.$/)
  expect(body?.querySelector(".text-up")?.textContent).toBe("▲ 75.00%")
  expect(body?.querySelector(".text-down")?.textContent).toBe("▼ 25.00%")
  await key("ArrowLeft")
  expect(announced()).toBe(
    "Oct 2026\nForeign 70.00%\nLocal 30.00%\nShare of scripless shares.\nSep 2026 has no data, so no change is shown."
  )
  expect(document.querySelector(".holding-tooltip")?.textContent).not.toContain(
    "→"
  )
  await key("ArrowLeft")
  expect(announced()).toBe(
    "Sep 2026: No data, KSEI's report has no row for this month."
  )
  await key("Home")
  expect(announced()).toBe(
    "Aug 2026\nForeign 60.00%\nLocal 40.00%\nShare of scripless shares.\nThis is the first month KSEI has for this stock."
  )
})

test("the Bars tooltip shows no change for a share that prints the same as last month's", async () => {
  await render(
    "all",
    [
      ...BARS,
      {
        month: Month.make("2026-12"),
        holdings: {
          periodEnd: "2026-12-31",
          local: held(25.001, 0) as typeof HELD,
          foreign: held(0, 74.999) as typeof HELD,
        },
      },
    ],
    "bars"
  )
  await act<void>(() => barsChart().focus())
  await key("End")
  expect(announced()).toBe(
    "Dec 2026\nForeign 75.00%\nLocal 25.00%\nShare of scripless shares."
  )
  expect(
    document.querySelector(
      ".holding-tooltip .text-up, .holding-tooltip .text-down"
    )
  ).toBeNull()
})

test("says KSEI's report starts later for a Holdings month before its first month", async () => {
  await render("all", SERIES, "bars", Month.make("2026-03"))
  expect(container.querySelector("[data-no-month]")?.textContent).toBe(
    "KSEI's Securities holdings report has no month at or before Mar 2026. It starts in Oct 2026."
  )
})

test.each([
  { gapIsHoldingsMonth: false, picked: ["2026-10"] },
  { gapIsHoldingsMonth: true, picked: ["2026-10", "2026-09"] },
])(
  "a column sets the Holdings month only when its month is a Holdings month (gap a Holdings month: $gapIsHoldingsMonth)",
  async ({ gapIsHoldingsMonth, picked }) => {
    const set: Array<string> = []
    const months = ["2026-08", "2026-09", "2026-10", "2026-11"]
      .filter((month) => gapIsHoldingsMonth || month !== "2026-09")
      .map((month) => Month.make(month))
    await render("all", BARS, "bars", Month.make("2026-11"), {
      months,
      onMonth: (month) => set.push(month),
    })
    await act<void>(() => barsChart().focus())
    await key("End")
    await key("ArrowLeft")
    await key("Enter")
    // The gap still shows its data to a keyboard user.
    await key("ArrowLeft")
    expect(announced()).toBe(
      "Sep 2026: No data, KSEI's report has no row for this month."
    )
    await key("Enter")
    expect(set).toEqual(picked)
  }
)
