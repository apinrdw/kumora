// @vitest-environment happy-dom
import { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { HolderMapGraph } from "@/components/holder-map/holder-map-graph"
import { mapDefinition } from "@/components/holder-map/map-definition"
import { HolderKey } from "@/domain/holdings"
import { holderMapView } from "@/lib/holder-map"
import type { MapNode } from "@/lib/holder-map-graph"
import { fitExtent, type Layout } from "@/lib/holder-map-layout"

// The layout the worker would give, set below: the focus at the centre,
// each other node further out to the right.
const mocks = vi.hoisted((): { layout: Layout } => ({
  layout: { positions: {} },
}))

vi.mock("@/components/holder-map/use-holder-map-layout", () => ({
  useHolderMapLayout: () => mocks.layout,
}))
vi.mock("@/components/holder-map/map-definition", { spy: true })
// The chart draws to a canvas, which happy-dom has none of.
vi.mock("@tanstack/charts/react", () => ({ Chart: () => <svg /> }))

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

// A holder with one stock held and one it left, on the Off list.
const focus = Effect.runSync(
  holderMapView({
    day: WibDate.make("2026-11-20"),
    month: WibDate.make("2026-10-30"),
    refused: undefined,
    days: [WibDate.make("2026-11-20")],
    focus: { kind: "holder", key: HolderKey.make("DJONI"), name: "DJONI" },
    links: [
      {
        code: StockCode.make("BSDE"),
        band: "1%",
        holder: HolderKey.make("DJONI"),
        name: "DJONI",
        percentageHundredths: 200,
        shares: 1_000,
        origin: "local",
        investorType: "ID",
        move: undefined,
        crossing: undefined,
        gap: false,
      },
    ],
    hops: [],
    custodians: [],
    issuers: [],
    offList: [
      {
        code: StockCode.make("TRUE"),
        band: "5%",
        holder: HolderKey.make("DJONI"),
        name: "DJONI",
        since: WibDate.make("2026-11-19"),
        percentageHundredths: 600,
      },
    ],
    offListCut: false,
    mostHeld: [],
  })
).focus

const nodes = focus?.graph.nodes ?? []
const LAYOUT: Layout = {
  positions: Object.fromEntries(
    nodes.map((node, at) => [node.id, { x: node.focus ? 0 : 100 * at, y: 0 }])
  ),
}

// The frame's width, and the observer that tells the map of it.
let width = 800
const observers = new Set<() => void>()
vi.stubGlobal(
  "ResizeObserver",
  class {
    private readonly notify: () => void
    constructor(callback: (entries: ReadonlyArray<object>) => void) {
      this.notify = () => callback([{ contentRect: { width } }])
    }
    observe() {
      observers.add(this.notify)
      this.notify()
    }
    disconnect() {
      observers.delete(this.notify)
    }
  }
)
const HEIGHT = 480

const resize = (to: number) =>
  act(async () => {
    width = to
    for (const notify of observers) notify()
  })

// The viewport the map was last drawn at.
const drawn = () => vi.mocked(mapDefinition).mock.calls.at(-1)?.[0].view

// What of the layout the map last showed, side to side or top to bottom.
const fits = (shown: ReadonlyArray<MapNode>) => {
  const extent = Effect.runSync(fitExtent(mocks.layout, shown))
  const zoom = Math.min(
    width / (extent.right - extent.left),
    HEIGHT / (extent.bottom - extent.top)
  )
  return {
    x: expect.closeTo(width / 2 - ((extent.left + extent.right) / 2) * zoom),
    y: expect.closeTo(HEIGHT / 2 - ((extent.top + extent.bottom) / 2) * zoom),
    zoom: expect.closeTo(zoom),
  }
}
const listed = nodes.filter(({ offList }) => !offList)

let root: Root
let host: HTMLElement
beforeEach(() => {
  mocks.layout = LAYOUT
  width = 800
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 0, width, HEIGHT)
  )
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.mocked(mapDefinition).mockClear()
})

// Rendered again into the same map when called again.
const render = (showOffList: boolean, graphFocus: typeof focus = focus) =>
  act(async () =>
    root.render(
      graphFocus && (
        <HolderMapGraph
          focus={graphFocus}
          showOffList={showOffList}
          onRefocus={() => undefined}
          searched={undefined}
          onClearSearched={() => undefined}
        />
      )
    )
  )

const press = (name: string) =>
  act(async () => {
    const button = [...host.querySelectorAll("button")].find(
      (each) => (each.getAttribute("aria-label") ?? each.textContent) === name
    )
    button?.click()
  })

describe("HolderMapGraph's viewport", () => {
  test("fits the nodes shown, the Off list's left out while it is hidden", async () => {
    await render(false)
    expect(listed.length).toBeLessThan(nodes.length)
    expect(drawn()).toEqual(fits(listed))
  })

  test("fits every node while the Off list is shown", async () => {
    await render(true)
    expect(drawn()).toEqual(fits(nodes))
  })

  test("zooms round the centre with its buttons, and fits again with Fit to view", async () => {
    await render(true)
    const before = drawn()
    await press("Zoom in")
    expect(drawn()?.zoom).toBeCloseTo((before?.zoom ?? NaN) * 1.5)
    await press("Zoom out")
    expect(drawn()).toEqual(fits(nodes))
    await press("Zoom in")
    await press("Fit to view")
    expect(drawn()).toEqual(fits(nodes))
  })

  test("refits on a resize", async () => {
    await render(true)
    await press("Zoom in")
    await resize(300)
    expect(drawn()).toEqual(fits(nodes))
  })

  test("refits when the Off list is toggled", async () => {
    await render(true)
    await press("Zoom in")
    await render(false)
    expect(drawn()).toEqual(fits(listed))
    await press("Zoom in")
    await render(true)
    expect(drawn()).toEqual(fits(nodes))
  })

  test("refits on the toggle, though the Off list lies inside the rest", async () => {
    mocks.layout = {
      positions: Object.fromEntries(
        nodes.map(({ id, focus: centre, offList }) => [
          id,
          { x: centre ? -100 : offList ? 0 : 100, y: 0 },
        ])
      ),
    }
    const span = (shown: ReadonlyArray<MapNode>) =>
      Effect.runSync(fitExtent(mocks.layout, shown))
    expect(span(listed)).toEqual(span(nodes))
    await render(true)
    await press("Zoom in")
    await render(false)
    expect(drawn()).toEqual(fits(listed))
  })

  test("refits a new layout, though it spans the same", async () => {
    await render(true)
    await press("Zoom in")
    mocks.layout = { positions: { ...LAYOUT.positions } }
    await render(true)
    expect(drawn()).toEqual(fits(nodes))
  })

  test("keeps the viewport when the same picture is read again", async () => {
    await render(true)
    await press("Zoom in")
    const zoomed = drawn()
    await render(true, structuredClone(focus))
    expect(drawn()).toEqual(zoomed)
    expect(drawn()).not.toEqual(fits(nodes))
  })
})
