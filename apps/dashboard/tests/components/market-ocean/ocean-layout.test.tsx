// @vitest-environment happy-dom
// Market Ocean's Code bar: the tabs it offers, in order, the one a link
// opens, where the arrow keys move, and a pick made before the last one shows.
import { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, expect, test } from "vitest"

import {
  OceanLayout,
  type BarTabs,
} from "@/components/market-ocean/ocean-layout"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let root: Root | undefined

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.innerHTML = ""
})

// The layout with a stock's panes, or an index's (no Sweeps, no All codes),
// its picks written back to the URL's tabs as the route does.
function Layout({
  initial,
  index,
  onPick,
}: {
  initial: BarTabs
  index: boolean
  // In place of the write back: the URL's tabs stay as they are.
  onPick?: (picked: BarTabs) => void
}) {
  const [tabs, setTabs] = useState(initial)
  return (
    <OceanLayout
      panes={{
        strip: null,
        charts: null,
        watchlistBooks: null,
        book: null,
        readout: null,
        map: null,
        events: null,
        breadth: null,
        sweeps: index ? undefined : "sweeps",
        allCodes: index ? undefined : "all codes",
        watchlistSweeps: () => "watchlist sweeps",
        sonar: () => null,
        feed: undefined,
      }}
      tabs={tabs}
      event={false}
      onPick={onPick ?? ((picked) => setTabs({ ...tabs, ...picked }))}
    />
  )
}

const mount = (
  tabs: BarTabs,
  {
    index = false,
    onPick,
  }: { index?: boolean; onPick?: (picked: BarTabs) => void } = {}
) => {
  const container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  act(() =>
    root!.render(<Layout initial={tabs} index={index} onPick={onPick} />)
  )
  const bar = container.querySelector('[role="tablist"][aria-label="Code"]')!
  const names = () =>
    [...bar.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)
  const selected = () =>
    bar.querySelector('[role="tab"][aria-selected="true"]')?.textContent
  return { bar, names, selected }
}

test("the Code bar reads Sweeps, Watchlist sweeps, All codes", () => {
  expect(mount({}).names()).toEqual(["Sweeps", "Watchlist sweeps", "All codes"])
})

test("each pane in a link opens its own tab, and none opens Sweeps", () => {
  expect(mount({}).selected()).toBe("Sweeps")
  for (const [pane, name] of [
    ["sweeps", "Sweeps"],
    ["watchlistSweeps", "Watchlist sweeps"],
    ["allCodes", "All codes"],
  ] as const) {
    act(() => root?.unmount())
    expect(mount({ pane }).selected()).toBe(name)
  }
})

test("the arrow keys move along the Code bar in its order", () => {
  const { bar, selected } = mount({})
  const press = (key: string) => {
    const focused = bar.querySelector<HTMLElement>(
      '[role="tab"][aria-selected="true"]'
    )!
    act(() => {
      focused.focus()
      focused.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
      )
    })
  }
  press("ArrowRight")
  expect(selected()).toBe("Watchlist sweeps")
  press("ArrowRight")
  expect(selected()).toBe("All codes")
  press("ArrowLeft")
  expect(selected()).toBe("Watchlist sweeps")
})

test("an index's Code bar offers Watchlist sweeps alone", () => {
  const { names, selected } = mount({ pane: "allCodes" }, { index: true })
  expect(names()).toEqual(["Watchlist sweeps"])
  expect(selected()).toBe("Watchlist sweeps")
})

// The router shows a pick a moment after it is made: until then the bar
// still has the old tab, and a pick of that tab is a switch back.
const pickedWhilePending = (switches: (bar: Element) => void) => {
  const picks: Array<BarTabs> = []
  const { bar } = mount(
    { pane: "watchlistSweeps" },
    { onPick: (picked) => picks.push(picked) }
  )
  act(() => switches(bar))
  return picks
}

test("a click back to the tab still shown is picked", () => {
  expect(
    pickedWhilePending((bar) => {
      const [, watchlist, all] = bar.querySelectorAll<HTMLElement>("[role=tab]")
      all!.click()
      watchlist!.click()
    })
  ).toEqual([{ pane: "allCodes" }, { pane: "watchlistSweeps" }])
})

test("an arrow key back to the tab still shown is picked", () => {
  expect(
    pickedWhilePending((bar) => {
      bar.querySelectorAll<HTMLElement>("[role=tab]")[1]!.focus()
      for (const key of ["ArrowRight", "ArrowLeft"])
        document.activeElement!.dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
        )
    })
  ).toEqual([{ pane: "allCodes" }, { pane: "watchlistSweeps" }])
})
