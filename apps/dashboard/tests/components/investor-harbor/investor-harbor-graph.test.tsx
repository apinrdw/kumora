// @vitest-environment happy-dom
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { InvestorHarborGraph } from "@/components/investor-harbor/investor-harbor-graph"
import { CustodianId, HolderKey } from "@/domain/holdings"
import { investorHarborView } from "@/lib/investor-harbor"
import type { Filter } from "@/lib/investor-harbor-filters"
import type { MapNode, Refocus } from "@/lib/investor-harbor-graph"
import { fitExtent, type Layout } from "@/lib/investor-harbor-layout"

import {
  holdFrames,
  passes,
  prefersReducedMotion,
  releaseFrames,
} from "./motion"

// The layout the worker would give, set below: the focus at the centre,
// each other node further out to the right.
const mocks = vi.hoisted((): { layout: Layout | undefined } => ({
  layout: { positions: {}, rings: [], orbits: [] },
}))

vi.mock("@/components/investor-harbor/use-investor-harbor-layout", () => ({
  useInvestorHarborLayout: () => mocks.layout,
}))

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

// A holder with one stock held and one it left, on the Off list.
const focus = Effect.runSync(
  investorHarborView({
    day: WibDate.make("2026-11-20"),
    month: WibDate.make("2026-10-30"),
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
      },
    ],
    hops: [],
    custodians: [],
    issuers: [],
    closes: [],
    splits: [],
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
    registerReport: undefined,
    owners: [],
    reported: [],
    reportedCut: false,
    undrawnRows: [],
    unreadReport: undefined,
  })
).focus

const nodes = focus?.graph.nodes ?? []
const LAYOUT: Layout = {
  rings: [
    { ring: "1%", radius: 100 },
    { ring: "off list", radius: 200 },
  ],
  orbits: [],
  positions: Object.fromEntries(
    nodes.map((node, at) => [node.id, { x: node.focus ? 0 : 100 * at, y: 0 }])
  ),
}

// The frame's size, and the observer that tells the map of it.
let width = 800
let height = 480
const observers = new Set<() => void>()
vi.stubGlobal(
  "ResizeObserver",
  class {
    private readonly notify: () => void
    constructor(callback: (entries: ReadonlyArray<object>) => void) {
      this.notify = () => callback([{ contentRect: { width, height } }])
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

const resize = (to: number, tall = height) =>
  act(async () => {
    width = to
    height = tall
    for (const notify of observers) notify()
  })

// The viewport the map is drawn at, as its world's transform.
const drawn = () => {
  const style = host
    .querySelector('[data-slot="investor-harbor-canvas-world"]')
    ?.getAttribute("style")
  const [x, y, zoom] = [
    ...(style?.matchAll(/(?:translate\(|px,\s*|scale\()(-?[\d.e-]+)/g) ?? []),
  ].map(([, value]) => Number(value))
  return { x, y, zoom }
}

// What of the layout the map last showed, side to side or top to bottom, below
// the 60 px that a search's note takes.
const fitted = (shown: ReadonlyArray<MapNode>) => {
  const extent = Effect.runSync(fitExtent(mocks.layout ?? LAYOUT, shown))
  const zoom = Math.min(
    width / (extent.right - extent.left),
    (height - 60) / (extent.bottom - extent.top)
  )
  return {
    x: width / 2 - ((extent.left + extent.right) / 2) * zoom,
    y: 60 + (height - 60) / 2 - ((extent.top + extent.bottom) / 2) * zoom,
    zoom,
  }
}
const fits = (shown: ReadonlyArray<MapNode>) => {
  const { x, y, zoom } = fitted(shown)
  return {
    x: expect.closeTo(x),
    y: expect.closeTo(y),
    zoom: expect.closeTo(zoom),
  }
}
const listed = nodes.filter(({ offList }) => !offList)

let root: Root
let host: HTMLElement
beforeEach(() => {
  // Every ease at its end, but where a test lets its frames pass.
  prefersReducedMotion(true)
  mocks.layout = LAYOUT
  width = 800
  height = 480
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 0, width, height)
  )
})
afterEach(async () => {
  onRefocus.mockClear()
  onSelect.mockClear()
  await act(async () => root.unmount())
  host.remove()
  releaseFrames()
})

const onRefocus = vi.fn<(refocus: Refocus) => void>()
const onSelect = vi.fn<(id: string | undefined) => void>()
const onHide = vi.fn<(filter: Filter, hide: boolean) => void>()

const NONE: ReadonlySet<Filter> = new Set()
const OFF_LIST: ReadonlySet<Filter> = new Set(["off list"])

// Rendered again into the same map when called again.
const render = async (
  showOffList: boolean,
  graphFocus: typeof focus = focus,
  searched?: string
) => {
  const opens = host.childElementCount === 0
  await renderOpening(showOffList, graphFocus, searched)
  // Grown in, where frames are held.
  if (opens && vi.isFakeTimers())
    await act(async () => {
      passes(1_000)
    })
}
// The same, the map it opens yet to grow in.
const renderOpening = (
  showOffList: boolean,
  graphFocus: typeof focus = focus,
  searched?: string
) => renderHiding(showOffList ? NONE : OFF_LIST, graphFocus, searched)
const renderHiding = (
  hidden: ReadonlySet<Filter>,
  graphFocus: typeof focus = focus,
  searched?: string,
  selected?: string
) =>
  act(async () =>
    root.render(
      graphFocus && (
        <InvestorHarborGraph
          focus={graphFocus}
          hidden={hidden}
          onHide={onHide}
          onRefocus={onRefocus}
          onSelect={onSelect}
          searched={searched}
          onClearSearched={() => undefined}
          selected={selected}
        />
      )
    )
  )

// Rendered again with `selected` the node selected.
const renderSelected = (selected: string | undefined) =>
  act(async () =>
    root.render(
      focus && (
        <InvestorHarborGraph
          focus={focus}
          hidden={NONE}
          onHide={onHide}
          onRefocus={onRefocus}
          onSelect={onSelect}
          selected={selected}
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

describe("InvestorHarborGraph's viewport", () => {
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

  test("refits on a resize until it is moved, and once fitted again", async () => {
    await render(true)
    await resize(300)
    expect(drawn()).toEqual(fits(nodes))
    await press("Zoom in")
    await press("Fit to view")
    await resize(500)
    expect(drawn()).toEqual(fits(nodes))
    await tabIn()
    await key("+")
    await key("0")
    await resize(600)
    expect(drawn()).toEqual(fits(nodes))
    // A node revealed where it is moves nothing.
    await key("ArrowRight")
    await resize(700)
    expect(drawn()).toEqual(fits(nodes))
  })

  test("refits on a change of height until it is moved, then keeps its centre", async () => {
    await render(true)
    await resize(800, 900)
    expect(drawn()).toEqual(fits(nodes))
    await press("Zoom in")
    const { x, y, zoom } = drawn()
    await resize(800, 600)
    expect(drawn()).toEqual({ x, y: expect.closeTo(y - 150), zoom })
  })

  // A mouse's pointer event at `x`.
  const pan = (type: "pointerdown" | "pointermove" | "pointerup", x: number) =>
    act(async () => {
      const on = host.querySelector('svg[role="group"]')
      if (on?.parentElement)
        Object.assign(on.parentElement, { setPointerCapture: () => undefined })
      on?.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 1,
          isPrimary: true,
          button: type === "pointermove" ? -1 : 0,
          buttons: type === "pointerup" ? 0 : 1,
          clientX: x,
          clientY: 100,
        })
      )
    })
  const MOVES: Record<string, () => Promise<void>> = {
    "zoom button": () => press("Zoom in"),
    "zoom key": async () => {
      await tabIn()
      await key("+")
    },
    wheel: () =>
      act(async () => {
        host.querySelector('svg[role="group"]')?.dispatchEvent(
          // happy-dom's WheelEvent leaves out its pointer.
          Object.assign(
            new MouseEvent("wheel", {
              bubbles: true,
              cancelable: true,
              clientX: 100,
              clientY: 100,
            }),
            { deltaX: 0, deltaY: -100, deltaMode: 0 }
          )
        )
      }),
    pan: async () => {
      await pan("pointerdown", 100)
      await pan("pointermove", 150)
      await pan("pointerup", 150)
    },
    reveal: async () => {
      await tabIn()
      for (let zoom = 0; zoom < 4; zoom++) await key("+")
      await key("ArrowRight")
      await key("ArrowRight")
    },
  }

  test.for(Object.keys(MOVES))(
    "keeps its centre and its scale on a resize after a %s",
    async (by) => {
      await render(true)
      const fit = drawn()
      await MOVES[by]?.()
      const before = drawn()
      expect(before).not.toEqual(fit)
      await resize(300)
      expect(drawn()).toEqual({ ...before, x: before.x - 250 })
      await resize(900)
      expect(drawn()).toEqual({ ...before, x: before.x + 50 })
      // A new extent refits it, and it is untouched again.
      await render(false)
      expect(drawn()).toEqual(fits(listed))
      await resize(400)
      expect(drawn()).toEqual(fits(listed))
    }
  )

  test("goes on with a drag from where a resize put it", async () => {
    await render(true)
    await pan("pointerdown", 100)
    await pan("pointermove", 150)
    const dragged = drawn()
    await resize(300)
    await pan("pointermove", 160)
    expect(drawn()).toEqual({ ...dragged, x: dragged.x - 240 })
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
      rings: [],
      orbits: [],
      positions: Object.fromEntries(
        nodes.map(({ id, focus: centre, offList }) => [
          id,
          { x: centre ? -100 : offList ? 0 : 100, y: 0 },
        ])
      ),
    }
    const span = (shown: ReadonlyArray<MapNode>) =>
      Effect.runSync(fitExtent(mocks.layout ?? LAYOUT, shown))
    expect(span(listed)).toEqual(span(nodes))
    await render(true)
    await press("Zoom in")
    await render(false)
    expect(drawn()).toEqual(fits(listed))
  })

  test("refits a new layout, though it spans the same", async () => {
    await render(true)
    await press("Zoom in")
    mocks.layout = { ...LAYOUT }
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

const DJONI = "holder:DJONI"
const BSDE = "stock:BSDE"
const TRUE = "stock:TRUE"

// BSDE in the bottom left corner of a map as wide as the frame, and TRUE by
// its top edge.
const CORNERED: Layout = {
  rings: [],
  orbits: [],
  positions: {
    [DJONI]: { x: 0, y: 0 },
    [BSDE]: { x: -300, y: 90 },
    [TRUE]: { x: 300, y: -180 },
  },
}

const nodeOf = (id: string) => {
  const el = host.querySelector<SVGElement>(`[data-node="${id}"]`)
  if (el === null) throw new Error(`no node ${id}`)
  return el
}
// Where an element is drawn in its world, in layout units, how wide its own
// unit is there: what its SVG's viewBox says of its 100 by 100.
// Off the last digits a viewBox rounds off, and of no -0.
const rounded = (value: number) => Math.round(value * 1e6) / 1e6 + 0
const viewBoxOf = (el: Element | null) => {
  const box = el?.hasAttribute("viewBox") ? el : el?.querySelector("svg")
  const [x, y, size] = (box?.getAttribute("viewBox") ?? "")
    .split(" ")
    .map(Number)
  const unit = 100 / (size ?? NaN)
  return { x: -(x ?? NaN) * unit, y: -(y ?? NaN) * unit, unit }
}
// In the frame, in px, and at what scale: under the world's transform.
const onScreen = (el: Element | null) => {
  const { x: left, y: top, zoom } = drawn()
  const { x, y, unit } = viewBoxOf(el)
  return { x: left + x * zoom, y: top + y * zoom, scale: unit * zoom }
}
// A label's, under the texts' transform, which isn't zoomed.
const textAt = (id: string) => {
  const el = host.querySelector(`[data-label="${id}"] > svg`)
  const layer = host.querySelector('[data-slot="investor-harbor-canvas-texts"]')
  expect(layer?.getAttribute("style")).not.toContain("scale")
  const { x: left, y: top } = drawn()
  // Placed by its viewBox, its first line's middle at its (0, 0), and scaled
  // by it: its 100 by 100 drawn in so many of its own units.
  const [x, y, size] = (el?.getAttribute("viewBox") ?? "")
    .split(" ")
    .map(Number)
  const scale = 100 / (size ?? NaN)
  return { x: left - (x ?? NaN) * scale, y: top - (y ?? NaN) * scale }
}
// A label's lines as drawn, its stake last.
const linesOf = (id: string) =>
  [...host.querySelectorAll(`[data-label="${id}"] tspan`)]
    .filter((line) => line.getAttribute("display") !== "none")
    .map((line) => line.textContent)
// A dot's radius on screen: a circle's, or how far a polygon's corners
// reach, a rounded square's 1.0485 of it.
const radiusOf = (id: string) => {
  const dot = nodeOf(id).querySelector("svg > *")
  if (dot?.tagName === "circle")
    return onScreen(nodeOf(id)).scale * Number(dot.getAttribute("r"))
  const corners = (dot?.getAttribute("points") ?? "").split(" ")
  const reach = Math.max(
    ...corners.map((corner) => Math.hypot(...corner.split(",").map(Number)))
  )
  return (
    (onScreen(nodeOf(id)).scale * reach) / (corners.length === 20 ? 1.0485 : 1)
  )
}
const linkEnds = (el: Element | null | undefined) =>
  ["x1", "y1", "x2", "y2"].map((name) => Number(el?.getAttribute(name)))
// The codes or labels shown, by node.
const shownTexts = (kind: "code" | "label") =>
  [...host.querySelectorAll<SVGElement>(`[data-${kind}]`)]
    .filter((el) => el.getAttribute("display") !== "none")
    .map((el) => el.dataset[kind])
// A pointer or click at (x, y) in the frame, which is at the page's origin.
const at = (
  type: "pointermove" | "click" | "dblclick",
  { x, y }: { x: number; y: number }
) =>
  act(async () => {
    const init = { bubbles: true, clientX: x, clientY: y, detail: 1 }
    host
      .querySelector('svg[role="group"]')
      ?.dispatchEvent(
        type !== "pointermove"
          ? new MouseEvent(type, init)
          : new PointerEvent(type, { ...init, pointerType: "mouse" })
      )
  })
const key = (name: string) =>
  act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: name,
        bubbles: true,
        cancelable: true,
      })
    )
  })
const focusedNode = () =>
  document.activeElement instanceof SVGElement
    ? document.activeElement.dataset["node"]
    : undefined
// The tab stop, focused as a Tab into the map would.
const tabIn = () =>
  act(async () => {
    const [stop] = host.querySelectorAll<SVGElement>(
      '[data-node][tabindex="0"]'
    )
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true })
    )
    stop?.focus()
  })
const tooltip = () => {
  const el = document.querySelector('[role="tooltip"]')
  return el === null || el.hasAttribute("hidden") ? undefined : el.textContent
}

// Among a crowd of BSDE's band far out to the right, on its ring as seen from
// the focus and behind it, so that none of it is labelled at rest.
const crowded = (graphFocus: typeof focus) => {
  const [, held] = nodes
  if (!graphFocus || !held) return undefined
  const crowd = Array.from({ length: 301 }, (_, index): MapNode => ({
    ...held,
    id: `stock:CROWD${index}`,
    labelled: false,
    inside: undefined,
  }))
  mocks.layout = {
    ...LAYOUT,
    positions: {
      ...LAYOUT.positions,
      ...Object.fromEntries(crowd.map(({ id }) => [id, { x: 400, y: 0 }])),
    },
  }
  return {
    ...graphFocus,
    graph: {
      ...graphFocus.graph,
      nodes: [...graphFocus.graph.nodes, ...crowd],
    },
  }
}

describe("InvestorHarborGraph's drawing", () => {
  test("is one group named by what it draws, its nodes named by their tooltips", async () => {
    await render(true)
    const svg = host.querySelector('svg[role="group"]')
    expect(svg?.getAttribute("aria-label")).toBe(
      "Investor Harbor of DJONI: 1 stock and 1 Off list. The side panel lists each."
    )
    expect(nodeOf(BSDE).getAttribute("role")).toBe("button")
    expect(nodeOf(BSDE).getAttribute("aria-label")).toBe(
      "BSDE, 2.00% held by DJONI · —, Unchanged"
    )
  })

  test("keeps the dots' smallest sizes, texts and links in px as the map zooms", async () => {
    await render(true)
    for (let zoom = 0; zoom < 12; zoom++) await press("Zoom out")
    expect(drawn().zoom).toBeLessThan(0.1)
    // A stake's dot by its value, none here: small, and smaller zoomed out,
    // as the focus's own aren't kept the size of their codes.
    expect(radiusOf(BSDE)).toBeCloseTo(6 * drawn().zoom, 2)
    expect(textAt(DJONI).x).toBeCloseTo(onScreen(nodeOf(DJONI)).x)
    const widths = [...host.querySelectorAll("[data-link]")].map((el) => [
      el.getAttribute("stroke-width"),
      el.getAttribute("vector-effect"),
    ])
    expect(widths).toEqual([
      ["1", "non-scaling-stroke"],
      ["0.5", "non-scaling-stroke"],
    ])
    // Too small for their codes, which their labels name beside them.
    expect(shownTexts("code")).toEqual([])
    expect(shownTexts("label")).toEqual([TRUE, BSDE, DJONI])
  })

  test("draws a name anew as its stake changes", async () => {
    if (!focus) throw new Error("no focus")
    await render(true)
    for (let zoom = 0; zoom < 12; zoom++) await press("Zoom out")
    expect(linesOf(BSDE)).toEqual(["BSDE", "2.00%"])
    await render(true, {
      ...focus,
      graph: {
        ...focus.graph,
        nodes: nodes.map((node) =>
          node.id === BSDE ? { ...node, stakeHundredths: 300 } : node
        ),
      },
    })
    expect(shownTexts("label")).toContain(BSDE)
    expect(linesOf(BSDE)).toEqual(["BSDE", "3.00%"])
  })

  // A chip's colours ease as it is pressed: painted with the rest of the page,
  // the map's every dot would be gone over again each frame of it.
  test("paints its frame apart from the page", async () => {
    await render(true)
    const frame = host.querySelector('[data-slot="investor-harbor-canvas"]')
    expect(frame?.classList.contains("contain-paint")).toBe(true)
  })

  test("draws an Off list dot's ring in 12 dashes, whatever its size", async () => {
    await render(true)
    const ring = () => nodeOf(TRUE).querySelector("polygon")
    for (const zoom of ["Zoom in", "Zoom in", "Zoom out"]) {
      await press(zoom)
      expect(ring()?.getAttribute("pathLength")).toBe("24")
      expect(ring()?.getAttribute("stroke-dasharray")).toBe("1 1")
      // Its stroke scales with it: one that doesn't is dashed in px.
      expect(ring()?.getAttribute("vector-effect")).toBeNull()
      expect(onScreen(nodeOf(TRUE)).scale).toBeCloseTo(1)
    }
  })

  test("draws each kind in its shape, an Off list one's outline in px", async () => {
    const [centre, , left] = nodes
    if (!focus || !centre || !left) throw new Error("no nodes")
    const bank: MapNode = { ...centre, id: "bank", kind: "custodian" }
    const gone: MapNode = { ...left, id: "gone", radius: 20 }
    mocks.layout = {
      rings: [],
      orbits: [],
      positions: Object.fromEntries(
        [...nodes, bank, gone].map(({ id }, n) => [id, { x: 100 * n, y: 0 }])
      ),
    }
    await render(true, {
      ...focus,
      graph: { ...focus.graph, nodes: [...nodes, bank, gone] },
    })
    const shapeOf = (id: string) => nodeOf(id).querySelector("svg > *")
    const cornersOf = (id: string) =>
      shapeOf(id)?.getAttribute("points")?.split(" ").length
    // A holder a circle, a stock a rounded square, a custodian a diamond.
    expect(shapeOf(DJONI)?.tagName).toBe("circle")
    expect([BSDE, "bank", "gone"].map(cornersOf)).toEqual([20, 4, 20])
    const written = new Set<string | null>()
    const observer = new MutationObserver((records) => {
      for (const { attributeName } of records) written.add(attributeName)
    })
    observer.observe(nodeOf("gone"), { attributes: true, subtree: true })
    for (const zoom of ["Zoom in", "Zoom out", "Zoom out"]) {
      await press(zoom)
      expect(onScreen(nodeOf("gone")).scale).toBeCloseTo(1)
      const [, y] = (
        shapeOf("gone")?.getAttribute("points")?.split(" ")[0] ?? ""
      ).split(",")
      // Its top side, 0.8 of its radius up.
      expect(Number(y)).toBeCloseTo(-16 * drawn().zoom, 2)
    }
    observer.disconnect()
    // No CSS property among them.
    expect(written).toEqual(new Set(["viewBox", "points"]))
  })

  // A browser matches every style rule of the app again for an element whose
  // `transform`, `r` or CSS variable changes, and for all under it for a
  // variable, as `--canvas-zoom` on the world: 46 ms a frame for 1,000 nodes.
  test("writes no attribute a browser styles by as the map zooms, but its layers' transforms", async () => {
    await render(true)
    for (let zoom = 0; zoom < 12; zoom++) await press("Zoom out")
    const written = new Set<string | null>()
    const observer = new MutationObserver((records) => {
      for (const { target, attributeName } of records)
        written.add(
          attributeName === "style" && target instanceof Element
            ? target.getAttribute("style")
            : attributeName
        )
    })
    observer.observe(host, { attributes: true, subtree: true })
    await press("Zoom in")
    observer.disconnect()
    const styles = [...written].filter((each) => each?.includes(":"))
    // The world's and the texts'.
    expect(styles).toHaveLength(2)
    expect(styles.join()).not.toContain("--")
    // An Off list dot's own outline's `points` among them, a ring's name's
    // and a move's mark placed by their `viewBox`es.
    expect(
      new Set([...written].filter((each) => !each?.includes(":")))
    ).toEqual(new Set(["viewBox", "points"]))
  })

  test("draws the same picture when it is drawn again", async () => {
    await render(true)
    const before = host.querySelector('svg[role="group"]')?.outerHTML
    await act(async () => root.unmount())
    root = createRoot(host)
    await render(true)
    const ids = /(id|aria-[a-z]+)="[^"]*"/g
    expect(
      host.querySelector('svg[role="group"]')?.outerHTML.replace(ids, "")
    ).toBe(before?.replace(ids, ""))
  })

  test("draws a dotted circle for each ring with a node shown over its band's annulus, its name on its top", async () => {
    const circles = () =>
      [...host.querySelectorAll<SVGElement>("[data-circle]")].map((el) => [
        el.dataset["circle"],
        Number(el.getAttribute("r")),
        el.getAttribute("fill"),
        el.getAttribute("stroke-dasharray"),
      ])
    // Each ring's name, and where it is in px, under the texts' transform.
    const captions = () =>
      [...host.querySelectorAll<SVGElement>("[data-caption]")].map((el) => [
        el.textContent,
        viewBoxOf(el).y,
      ])
    await render(true)
    expect(circles()).toEqual([
      ["band off list", 260, "var(--harbor-band-off)", null],
      ["band 1%", 150, "var(--harbor-band-1)", null],
      ["band hole", 42, "var(--bg-canvas)", null],
      ["ring 1%", 100, null, "1 5"],
      ["ring off list", 200, null, "1 5"],
    ])
    expect(captions()).toEqual([
      ["1% TO 5% · 1", -100 * drawn().zoom],
      ["OFF LIST · 1", -200 * drawn().zoom],
    ])
    const circle = host.querySelector("[data-circle]")
    expect(circle?.closest("[aria-hidden]")).not.toBeNull()
    await render(false)
    expect(captions()).toEqual([["1% TO 5% · 1", -100 * drawn().zoom]])
    // On its ring at any zoom, the size of its text.
    await press("Zoom in")
    expect(captions()).toEqual([["1% TO 5% · 1", -100 * drawn().zoom]])
  })

  test("links each node from end to end", async () => {
    await render(true)
    const { x } = LAYOUT.positions[BSDE] ?? {}
    expect(
      linkEnds(host.querySelector(`[data-link="${DJONI}->${BSDE}"]`))
    ).toEqual([0, 0, x, 0])
  })
})

describe("InvestorHarborGraph under the mouse", () => {
  test("shows the nearest node's tooltip within 48 px of its dot", async () => {
    await render(true)
    const { x, y } = onScreen(nodeOf(TRUE))
    // A square's side, 0.8 of its radius out.
    const edge = { x, y: y + 0.8 * radiusOf(TRUE) }
    await at("pointermove", { ...edge, y: edge.y + 47 })
    expect(tooltip()).toContain("TRUE")
    await at("pointermove", { ...edge, y: edge.y + 49 })
    expect(tooltip()).toBeUndefined()
  })

  test("picks by the edges of the dots' shapes", async () => {
    mocks.layout = {
      rings: [],
      orbits: [],
      positions: {
        [DJONI]: { x: 0, y: 0 },
        [BSDE]: { x: 75, y: 0 },
        [TRUE]: { x: 300, y: 0 },
      },
    }
    // Both 34 in radius.
    await render(true, {
      ...focus!,
      graph: {
        ...focus!.graph,
        nodes: nodes.map((node) =>
          node.id === BSDE ? { ...node, radius: 34 } : node
        ),
      },
    })
    const { x, y } = onScreen(nodeOf(DJONI))
    const { zoom } = drawn()
    // 5 off DJONI's circle, and nearer BSDE's than a circle of its size
    // would be, but its square's side is 8.8 off.
    await at("pointermove", { x: x + 39 * zoom, y })
    expect(tooltip()).toContain("DJONI")
    // Inside the square.
    await at("pointermove", { x: x + 50 * zoom, y })
    expect(tooltip()).toContain("BSDE")
  })

  test("labels and rings a node with no code while it is hovered", async () => {
    await render(true, crowded(focus))
    const ring = () => host.querySelector("[data-ring]")
    // The focus, the largest stake of a ring and every one that moved; the
    // crowd, behind BSDE, none.
    const rest = [TRUE, BSDE, DJONI]
    expect(shownTexts("label")).toEqual(rest)
    expect(ring()?.getAttribute("display")).toBe("none")
    // The topmost of the crowd.
    await at("pointermove", onScreen(nodeOf("stock:CROWD300")))
    expect(shownTexts("label")).toEqual(["stock:CROWD300", ...rest])
    expect(ring()?.getAttribute("transform")).toBe(
      `translate(400 0) scale(${1 / drawn().zoom})`
    )
    await at("pointermove", { x: 1, y: 1 })
    expect(shownTexts("label")).toEqual(rest)
    expect(ring()?.getAttribute("display")).toBe("none")
  })

  test("selects a node clicked, and none on the focus or empty space", async () => {
    await render(true)
    await at("click", onScreen(nodeOf(BSDE)))
    await at("click", onScreen(nodeOf(DJONI)))
    await at("click", { x: 1, y: 1 })
    expect(onSelect.mock.calls).toEqual([[BSDE], [undefined], [undefined]])
    expect(onRefocus).not.toHaveBeenCalled()
  })

  test("refocuses on a node double-clicked, and not on the focus or empty space", async () => {
    await render(true)
    await at("dblclick", onScreen(nodeOf(DJONI)))
    await at("dblclick", { x: 1, y: 1 })
    expect(onRefocus).not.toHaveBeenCalled()
    await at("dblclick", onScreen(nodeOf(BSDE)))
    expect(onRefocus.mock.calls).toEqual([[{ stock: "BSDE" }]])
  })

  test("rings the node selected outside its hover's ring, and names it current", async () => {
    await renderSelected(BSDE)
    const selection = host.querySelector("[data-selection]")
    expect(selection?.hasAttribute("display")).toBe(false)
    expect(nodeOf(BSDE).getAttribute("aria-current")).toBe("true")
    await renderSelected(undefined)
    expect(selection?.getAttribute("display")).toBe("none")
    expect(nodeOf(BSDE).hasAttribute("aria-current")).toBe(false)
  })

  test("labels the node a search picked, whatever it prints", async () => {
    const many = crowded(focus)
    await render(true, many, "stock:CROWD5")
    expect(shownTexts("label")).toContain("stock:CROWD5")
    await render(true, many)
    expect(shownTexts("label")).not.toContain("stock:CROWD5")
  })
})

describe("InvestorHarborGraph under a finger", () => {
  // As a browser sends a tap: its pointer's events, the finger gone, then the
  // click.
  const tap = async ({ x, y }: { x: number; y: number }) => {
    const on = host.querySelector('svg[role="group"]')
    const pointer = (type: string, buttons: number) =>
      on?.dispatchEvent(
        new PointerEvent(type, {
          bubbles: type !== "pointerleave",
          pointerId: 2,
          pointerType: "touch",
          isPrimary: true,
          buttons,
          clientX: x,
          clientY: y,
        })
      )
    await act(async () => {
      pointer("pointerdown", 1)
      pointer("pointerup", 0)
      on?.parentElement?.dispatchEvent(
        new PointerEvent("pointerleave", { pointerId: 2, pointerType: "touch" })
      )
    })
    await at("click", { x, y })
  }

  test("shows a node's tooltip on a tap that refocuses nothing, until one on empty map", async () => {
    await render(true)
    await tap(onScreen(nodeOf(DJONI)))
    expect(onRefocus).not.toHaveBeenCalled()
    expect(tooltip()).toContain("DJONI")
    // Again on the same node: still up.
    await tap(onScreen(nodeOf(DJONI)))
    expect(tooltip()).toContain("DJONI")
    await tap({ x: 1, y: 1 })
    expect(tooltip()).toBeUndefined()
    expect(host.querySelector("[data-ring]")?.getAttribute("display")).toBe(
      "none"
    )
  })

  test("shows it though the keyboard left its node the active one", async () => {
    await render(true)
    await tabIn()
    expect(tooltip()).toContain("DJONI")
    await tap(onScreen(nodeOf(DJONI)))
    expect(tooltip()).toContain("DJONI")
  })

  test("keeps its node the active one as the map zooms under it", async () => {
    await render(true)
    await tap(onScreen(nodeOf(DJONI)))
    await press("Zoom in")
    await press("Zoom in")
    expect(host.querySelector("[data-ring]")?.hasAttribute("display")).toBe(
      false
    )
    expect(tooltip()).toContain("DJONI")
  })

  test("selects a node tapped, and shows its tooltip, which no hover can", async () => {
    await render(true)
    await tap(onScreen(nodeOf(BSDE)))
    expect(onSelect.mock.calls).toEqual([[BSDE]])
    expect(onRefocus).not.toHaveBeenCalled()
    expect(tooltip()).toContain("BSDE")
  })
})

describe("InvestorHarborGraph's custodians", () => {
  const YP = "custodian:YP"
  const through = Effect.runSync(
    investorHarborView({
      day: WibDate.make("2026-11-20"),
      month: WibDate.make("2026-10-30"),
      focus: {
        kind: "stock",
        code: StockCode.make("TRUE"),
        issuerName: "TRINITI",
      },
      links: [
        {
          code: StockCode.make("TRUE"),
          band: "5%",
          holder: HolderKey.make("DJONI"),
          name: "DJONI",
          percentageHundredths: 600,
          shares: 600_000,
          origin: "local",
          investorType: "ID",
          move: undefined,
          crossing: undefined,
        },
      ],
      hops: [],
      custodians: [
        {
          code: StockCode.make("TRUE"),
          holder: HolderKey.make("DJONI"),
          custodian: CustodianId.make("YP"),
          broker: BrokerCode.make("YP"),
          name: "MIRAE",
          shares: 600_000,
        },
      ],
      issuers: [],
      closes: [],
      splits: [],
      offList: [],
      offListCut: false,
      registerReport: undefined,
      owners: [],
      reported: [],
      reportedCut: false,
      undrawnRows: [],
      unreadReport: undefined,
    })
  ).focus
  beforeEach(() => {
    mocks.layout = {
      rings: [],
      orbits: [],
      positions: {
        "stock:TRUE": { x: 0, y: 0 },
        "holder:DJONI": { x: -100, y: 0 },
        [YP]: { x: 100, y: 0 },
      },
    }
  })

  test("take no click", async () => {
    await render(true, through)
    await at("click", onScreen(nodeOf(YP)))
    await at("dblclick", onScreen(nodeOf(YP)))
    expect(onSelect).not.toHaveBeenCalled()
    expect(onRefocus).not.toHaveBeenCalled()
    await at("click", onScreen(nodeOf("holder:DJONI")))
    expect(onSelect.mock.calls).toEqual([["holder:DJONI"]])
  })

  test("take the focus and show their tooltip, but no Enter", async () => {
    await render(true, through)
    await tabIn()
    await key("ArrowRight")
    expect(focusedNode()).toBe(YP)
    expect(tooltip()).toContain("MIRAE · YP")
    await key("Enter")
    expect(onSelect).not.toHaveBeenCalled()
    expect(onRefocus).not.toHaveBeenCalled()
  })

  test("are no buttons, and show no pointer cursor", async () => {
    await render(true, through)
    const look = (id: string) => [
      nodeOf(id).getAttribute("role"),
      nodeOf(id).classList.contains("cursor-pointer"),
    ]
    expect(look(YP)).toEqual(["img", false])
    expect(look("holder:DJONI")).toEqual(["button", true])
  })
})

describe("InvestorHarborGraph's chip bar", () => {
  const chips = () => [
    ...host.querySelectorAll<HTMLElement>('[aria-label="Filters"] button'),
  ]
  const entries = () =>
    chips().map((el) => [el.textContent, el.getAttribute("aria-pressed")])
  const entry = (label: string) =>
    chips().find((el) => el.textContent?.startsWith(label))
  const says = () => host.querySelector('[role="status"]')?.textContent
  const shownIds = () =>
    [...host.querySelectorAll<SVGElement>("[data-node]")].map(
      (el) => el.dataset["node"]
    )
  beforeEach(() => onHide.mockClear())

  test("has a chip for each filter, pressed while it shows", async () => {
    await renderHiding(new Set(["1%"]))
    expect(entries()).toEqual([
      ["1% to 5%", "false"],
      ["Off list 1", "true"],
    ])
  })

  test("hides and shows by a click", async () => {
    await render(true)
    await act(async () => entry("1% to 5%")?.click())
    expect(onHide.mock.calls).toEqual([["1%", true]])
    onHide.mockClear()
    await renderHiding(new Set(["1%"]))
    await act(async () => entry("1% to 5%")?.click())
    expect(onHide.mock.calls).toEqual([["1%", false]])
  })

  test("leaves out what is hidden: its node, link and ring, and the map's name", async () => {
    await renderHiding(new Set(["1%"]))
    expect(shownIds()).toEqual([DJONI, TRUE])
    expect(host.querySelectorAll("[data-link]")).toHaveLength(1)
    expect(
      [...host.querySelectorAll("[data-caption]")].map((el) => el.textContent)
    ).toEqual(["OFF LIST · 1"])
    expect(
      host.querySelector('svg[role="group"]')?.getAttribute("aria-label")
    ).toBe(
      "Investor Harbor of DJONI: 0 stocks and 1 Off list. The side panel lists each."
    )
    expect(drawn()).toEqual(fits(nodes.filter(({ band }) => band !== "1%")))
  })

  test("refits as a filter changes", async () => {
    await render(true)
    await press("Zoom in")
    await renderHiding(new Set(["off list"]))
    expect(drawn()).toEqual(fits(listed))
  })

  test("says when all but the focus is hidden", async () => {
    await renderHiding(new Set(["1%"]))
    expect(says()).toBe("")
    await renderHiding(new Set(["1%", "off list"]))
    expect(says()).toBe("The filters hide every node but DJONI.")
    expect(shownIds()).toEqual([DJONI])
  })

  test("a fade takes no pointer, focus or name, and reverses", async () => {
    holdFrames()
    await render(true)
    await renderHiding(new Set(["1%"]))
    await act(async () => {
      passes(100)
    })
    const copy = host.querySelector('[data-leaving="node"] > *')
    expect(Number(copy?.getAttribute("opacity"))).toBeLessThan(1)
    for (const name of ["role", "tabindex", "aria-label", "data-node"])
      expect(copy?.hasAttribute(name)).toBe(false)
    await render(true)
    expect(Number(nodeOf(BSDE).getAttribute("opacity"))).toBeGreaterThan(0)
  })

  test("lies over none of the map: a fit spans its bottom left corner too", async () => {
    mocks.layout = CORNERED
    await render(true)
    expect(drawn()).toEqual(fits(nodes))
  })
})

describe("InvestorHarborGraph's keyboard", () => {
  test("is one tab stop, the focus's node first", async () => {
    await render(true)
    const stops = host.querySelectorAll('[data-node][tabindex="0"]')
    expect(stops).toHaveLength(1)
    await tabIn()
    expect(focusedNode()).toBe(DJONI)
  })

  test("moves by where the nodes are, with the tooltip on the one focused", async () => {
    mocks.layout = {
      rings: [],
      orbits: [],
      positions: {
        [DJONI]: { x: 0, y: 0 },
        [BSDE]: { x: -100, y: 0 },
        [TRUE]: { x: 0, y: 100 },
      },
    }
    await render(true)
    await tabIn()
    expect(tooltip()).toContain("DJONI")
    await key("ArrowLeft")
    expect(focusedNode()).toBe(BSDE)
    expect(tooltip()).toContain("BSDE")
    await key("ArrowRight")
    expect(focusedNode()).toBe(DJONI)
    await key("ArrowDown")
    expect(focusedNode()).toBe(TRUE)
    expect(host.querySelectorAll('[data-node][tabindex="0"]')).toHaveLength(1)
    await act(async () => nodeOf(TRUE).blur())
    expect(tooltip()).toBeUndefined()
  })

  test("selects the node focused with Enter or Space, and none on the focus", async () => {
    await render(true)
    await tabIn()
    await key("Enter")
    expect(onSelect.mock.calls).toEqual([[undefined]])
    await key("ArrowRight")
    await key("Enter")
    await key(" ")
    expect(onSelect.mock.calls).toEqual([[undefined], [BSDE], [BSDE]])
    expect(onRefocus).not.toHaveBeenCalled()
  })

  test("reveals the node focused, and zooms and fits from it", async () => {
    await render(true)
    await tabIn()
    for (let zoom = 0; zoom < 6; zoom++) await key("+")
    const inView = () => {
      const { x } = onScreen(nodeOf(TRUE))
      return x > 0 && x < width
    }
    expect(inView()).toBe(false)
    await key("ArrowRight")
    await key("ArrowRight")
    expect(focusedNode()).toBe(TRUE)
    expect(inView()).toBe(true)
    await key("0")
    expect(drawn()).toEqual(fits(nodes))
  })

  describe("reveals the node focused inside", () => {
    beforeEach(async () => {
      mocks.layout = CORNERED
      await render(true)
      await tabIn()
    })
    const box = (id: string) => {
      const { x, y } = onScreen(nodeOf(id))
      const radius = radiusOf(id)
      return {
        left: x - radius,
        right: x + radius,
        top: y - radius,
        bottom: y + radius,
      }
    }
    const reveal = async (id: string) => {
      for (let zoom = 0; zoom < 4; zoom++) await key("+")
      await act(async () => nodeOf(id).focus())
      expect(focusedNode()).toBe(id)
    }
    const inFrame = ({ left, right, top, bottom }: ReturnType<typeof box>) =>
      left > 0 && right < 800 && top > 0 && bottom < 480

    test("the map's bottom left corner", async () => {
      await reveal(BSDE)
      expect(inFrame(box(BSDE))).toBe(true)
    })

    test("the map, clear of a search's note along its top", async () => {
      await reveal(TRUE)
      const dot = box(TRUE)
      expect(inFrame(dot)).toBe(true)
      expect(dot.top).toBeGreaterThan(60)
    })
  })

  test("leaves a node where a fit shows it", async () => {
    mocks.layout = CORNERED
    await render(true)
    const fit = drawn()
    await tabIn()
    for (const id of [BSDE, TRUE, DJONI]) {
      await act(async () => nodeOf(id).focus())
      expect(drawn()).toEqual(fit)
    }
  })
})

describe("InvestorHarborGraph's eases", () => {
  beforeEach(() => {
    holdFrames()
  })

  // The zoom drawn, frame by frame, until the map is at rest.
  const zooms = async () => {
    const seen: Array<number> = []
    for (let frame = 0; frame < 30; frame++) {
      await act(async () => {
        passes(16)
      })
      seen.push(drawn().zoom)
    }
    return seen
  }
  // That they glide from one to another: neither end at once.
  const glides = (seen: ReadonlyArray<number>, from: number, to: number) => {
    const between = new Set(
      seen.filter((zoom) => (zoom - from) * (zoom - to) < 0)
    )
    expect(between.size).toBeGreaterThan(5)
  }

  test("starts fitted, and eases to a new layout's fit", async () => {
    await render(true)
    expect(drawn()).toEqual(fits(nodes))
    await press("Zoom in")
    await zooms()
    const { zoom } = drawn()
    mocks.layout = { ...LAYOUT }
    await render(true)
    expect(drawn().zoom).toBe(zoom)
    glides(await zooms(), zoom, zoom / 1.5)
    expect(drawn()).toEqual(fits(nodes))
  })

  test("eases the zoom buttons and Fit to view", async () => {
    await render(true)
    const { zoom } = drawn()
    await press("Zoom in")
    expect(drawn().zoom).toBe(zoom)
    glides(await zooms(), zoom, zoom * 1.5)
    expect(drawn().zoom).toBeCloseTo(zoom * 1.5)
    await press("Fit to view")
    glides(await zooms(), zoom * 1.5, zoom)
    expect(drawn()).toEqual(fits(nodes))
  })

  test("eases the refit on a resize, and on the Off list toggle", async () => {
    await render(true)
    const wide = drawn()
    await resize(300)
    expect(drawn()).toEqual(wide)
    glides(await zooms(), wide.zoom, (wide.zoom * 300) / 800)
    expect(drawn()).toEqual(fits(nodes))
    const all = drawn()
    await render(false)
    expect(drawn()).toEqual(all)
    const seen = await zooms()
    expect(drawn()).toEqual(fits(listed))
    glides(seen, all.zoom, drawn().zoom)
  })

  test("keeps its centre through a resize while a zoom eases, and goes on with it", async () => {
    await render(true)
    const from = drawn()
    const centre = () => {
      const { x, y, zoom } = drawn()
      return [(width / 2 - x) / zoom, (height / 2 - y) / zoom].map(rounded)
    }
    const middle = centre()
    await press("Zoom in")
    await act(async () => {
      passes(100)
    })
    const { zoom } = drawn()
    expect(zoom).toBeGreaterThan(from.zoom)
    await resize(300)
    expect(drawn().zoom).toBe(zoom)
    expect(centre()).toEqual(middle)
    const seen = await zooms()
    expect(drawn().zoom).toBeCloseTo(from.zoom * 1.5)
    expect(centre()).toEqual(middle)
    glides(seen, zoom, from.zoom * 1.5)
  })

  test("eases the reveal of a node focused", async () => {
    await render(true)
    await tabIn()
    for (let zoom = 0; zoom < 4; zoom++) await key("+")
    await zooms()
    await key("ArrowRight")
    await zooms()
    await key("ArrowRight")
    const { x } = drawn()
    const seen = new Set<number | undefined>()
    for (let frame = 0; frame < 30; frame++) {
      await act(async () => {
        passes(16)
      })
      seen.add(drawn().x)
    }
    expect(seen.size).toBeGreaterThan(5)
    expect(drawn().x).not.toBe(x)
    const centre = onScreen(nodeOf(focusedNode() ?? "")).x
    expect(centre).toBeGreaterThan(0)
    expect(centre).toBeLessThan(width)
  })

  test("keeps the dots, labels and links their sizes on screen throughout", async () => {
    await render(true)
    for (let zoom = 0; zoom < 12; zoom++) await press("Zoom out")
    for (let frame = 0; frame < 30; frame++) {
      await act(async () => {
        passes(16)
      })
      const { zoom } = drawn()
      expect(textAt(DJONI).x).toBeCloseTo(onScreen(nodeOf(DJONI)).x)
      expect(textAt(DJONI).y).toBeGreaterThan(onScreen(nodeOf(DJONI)).y)
      const node = nodes.find(({ id }) => id === BSDE)
      // The focus's own have no least size: their labels name them.
      expect(radiusOf(BSDE)).toBeCloseTo((node?.radius ?? NaN) * zoom)
      const link = focus?.graph.links.find(({ target }) => target === BSDE)
      expect(
        Number(
          host
            .querySelector(`[data-link="${DJONI}->${BSDE}"]`)
            ?.getAttribute("stroke-width")
        )
      ).toBeCloseTo(Math.max(0.5, (link?.width ?? NaN) * zoom))
    }
    expect(drawn().zoom).toBeLessThan(0.1)
  })
})

const ANI = "holder:ANI"
// DJONI's BSDE as the focus, with another holder of it: a refocus of the map
// above, which TRUE leaves and Ani joins.
const bsdeHolder = (name: string) => ({
  code: StockCode.make("BSDE"),
  band: "1%" as const,
  holder: HolderKey.make(name),
  name,
  percentageHundredths: 200,
  shares: 1_000,
  origin: "local" as const,
  investorType: "ID" as const,
  move: undefined,
  crossing: undefined,
})
const bsde = Effect.runSync(
  investorHarborView({
    day: WibDate.make("2026-11-20"),
    month: WibDate.make("2026-10-30"),
    focus: {
      kind: "stock",
      code: StockCode.make("BSDE"),
      issuerName: "BSDE",
    },
    links: ["DJONI", "ANI"].map(bsdeHolder),
    hops: [],
    custodians: [],
    issuers: [],
    closes: [],
    splits: [],
    offList: [],
    offListCut: false,
    registerReport: undefined,
    owners: [],
    reported: [],
    reportedCut: false,
    undrawnRows: [],
    unreadReport: undefined,
  })
).focus
const BSDE_LAYOUT: Layout = {
  rings: [{ ring: "1%", radius: 200 }],
  orbits: [],
  positions: {
    [BSDE]: { x: 0, y: 0 },
    [DJONI]: { x: 0, y: 200 },
    [ANI]: { x: 0, y: -200 },
  },
}

describe("InvestorHarborGraph's morph", () => {
  beforeEach(() => {
    holdFrames()
  })

  const pass = (ms: number) =>
    act(async () => {
      passes(ms)
    })
  // The refocus on BSDE, as its data arrives and as it is laid out.
  const refocus = async () => {
    mocks.layout = undefined
    await render(true, bsde)
  }
  const laidOut = async () => {
    mocks.layout = BSDE_LAYOUT
    await render(true, bsde)
  }
  // Where a node is drawn, in layout units, and how far in it is.
  const placeOf = (id: string) => {
    const { x, y } = viewBoxOf(nodeOf(id))
    return { x: rounded(x), y: rounded(y) }
  }
  const opacityOf = (el: Element | null | undefined) =>
    el ? Number(el.getAttribute("opacity") ?? 1) : undefined
  const linkEl = (id: string) => host.querySelector(`[data-link="${id}"]`)
  const leaving = (kind: "node" | "code" | "label" | "link") => [
    ...host.querySelectorAll(`[data-leaving="${kind}"] > *`),
  ]
  const labelOf = () =>
    host.querySelector('svg[role="group"]')?.getAttribute("aria-label")

  test("keeps the old map up, taking no click or Enter, until the new one is laid out", async () => {
    await render(true)
    const before = drawn()
    await tabIn()
    await key("ArrowRight")
    expect(focusedNode()).toBe(BSDE)
    await refocus()
    expect(labelOf()).toContain("Investor Harbor of DJONI")
    expect(
      host.querySelector('svg[role="group"]')?.getAttribute("aria-busy")
    ).toBe("true")
    expect(drawn()).toEqual(before)
    await key("Enter")
    await key(" ")
    await at("click", onScreen(nodeOf(TRUE)))
    await at("dblclick", onScreen(nodeOf(TRUE)))
    expect(onSelect).not.toHaveBeenCalled()
    expect(onRefocus).not.toHaveBeenCalled()
    // It can still be moved round.
    await press("Zoom in")
    await pass(1_000)
    expect(drawn().zoom).toBeCloseTo(before.zoom * 1.5)
    await key("ArrowRight")
    expect(focusedNode()).toBe(TRUE)

    await laidOut()
    expect(labelOf()).toContain("Investor Harbor of BSDE")
    expect(
      host.querySelector('svg[role="group"]')?.hasAttribute("aria-busy")
    ).toBe(false)
    await pass(1_000)
    await at("click", onScreen(nodeOf(ANI)))
    expect(onSelect.mock.calls).toEqual([[ANI]])
    await at("dblclick", onScreen(nodeOf(ANI)))
    expect(onRefocus.mock.calls).toEqual([[{ holder: "ANI" }]])
  })

  test("glides the nodes of both with their link, fading the rest out and in", async () => {
    // Tall enough for BSDE's names and stakes under its dots, fitted by its
    // extent alone.
    height = 560
    await render(true)
    const x = LAYOUT.positions[BSDE]?.x ?? NaN
    const bsdeEl = nodeOf(BSDE)
    await refocus()
    await laidOut()
    // As it was, to begin with.
    expect(nodeOf(BSDE)).toBe(bsdeEl)
    expect(placeOf(BSDE)).toEqual({ x, y: 0 })
    expect(placeOf(DJONI)).toEqual({ x: 0, y: 0 })
    expect(opacityOf(nodeOf(BSDE))).toBe(1)
    expect(opacityOf(nodeOf(ANI))).toBe(0)
    // It grows out of BSDE.
    expect(placeOf(ANI)).toEqual({ x, y: 0 })
    expect(opacityOf(linkEl(`${BSDE}->${DJONI}`))).toBe(1)
    expect(opacityOf(linkEl(`${BSDE}->${ANI}`))).toBe(0)
    // TRUE is a node no longer, only drawn.
    expect(host.querySelector(`[data-node="${TRUE}"]`)).toBeNull()
    expect(leaving("node")).toHaveLength(1)
    expect(leaving("link")).toHaveLength(1)
    const gone = LAYOUT.positions[TRUE]?.x ?? NaN

    for (let frame = 0; frame < 4; frame++) {
      await pass(32)
      const [from, to] = [placeOf(BSDE), placeOf(DJONI)]
      expect(from.x).toBeGreaterThan(0)
      expect(from.x).toBeLessThan(x)
      expect(to.y).toBeGreaterThan(0)
      expect(to.y).toBeLessThan(200)
      expect(linkEnds(linkEl(`${BSDE}->${DJONI}`))).toEqual(
        [from.x, from.y, to.x, to.y].map((each) => expect.closeTo(each))
      )
      expect(opacityOf(linkEl(`${BSDE}->${DJONI}`))).toBe(1)
      const grown = placeOf(ANI)
      expect(grown.x).toBeCloseTo(from.x)
      expect(grown.y).toBeLessThan(0)
      expect(grown.y).toBeGreaterThan(-200)
      const inBy = opacityOf(nodeOf(ANI)) ?? NaN
      expect(inBy).toBeGreaterThan(0)
      expect(inBy).toBeLessThan(1)
      expect(opacityOf(linkEl(`${BSDE}->${ANI}`))).toBe(inBy)
      const [dot] = leaving("node")
      expect(viewBoxOf(dot ?? null).x).toBeCloseTo(gone)
      for (const kind of ["node", "code", "label", "link"] as const)
        expect(opacityOf(leaving(kind)[0])).toBeCloseTo(1 - inBy)
      // Too small for its code, which its label names beside it throughout.
      expect(leaving("code")[0]?.getAttribute("display")).toBe("none")
      expect(leaving("label")[0]?.getAttribute("display")).toBeNull()
      // Its link stays on the node it is drawn to.
      expect(linkEnds(leaving("link")[0])).toEqual(
        [to.x, to.y, gone, 0].map((each) => expect.closeTo(each))
      )
    }
    await pass(1_000)
    for (const id of [BSDE, DJONI, ANI])
      expect(placeOf(id)).toEqual(BSDE_LAYOUT.positions[id])
    for (const kind of ["node", "code", "label", "link"] as const)
      expect(leaving(kind)).toEqual([])
    expect(host.querySelectorAll("[opacity]")).toHaveLength(0)
    expect(drawn()).toEqual(fits(bsde?.graph.nodes ?? []))
  })

  test("grows a ring of both to its new place, fading the rest out", async () => {
    const radius = () =>
      Number(host.querySelector('[data-circle="ring 1%"]')?.getAttribute("r"))
    await render(true)
    await refocus()
    await laidOut()
    expect(radius()).toBe(100)
    await pass(32)
    await pass(64)
    expect(radius()).toBeGreaterThan(100)
    expect(radius()).toBeLessThan(200)
    // The Off list's ring, and its band's annulus.
    const gone = [...host.querySelectorAll('[data-leaving="circle"] > *')]
    expect(gone.map((el) => el.getAttribute("r"))).toEqual(["260", "200"])
    for (const el of gone) expect(opacityOf(el)).toBeLessThan(1)
    await pass(1_000)
    expect(radius()).toBe(200)
    expect(host.querySelector('[data-leaving="circle"] > *')).toBeNull()
  })

  // Measured between React's changes and the painter's, the frame would have
  // the browser style and lay out the whole map twice.
  test("doesn't measure the frame as it takes up a new layout", async () => {
    await render(true)
    await refocus()
    const measured = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
    measured.mockClear()
    await laidOut()
    expect(measured).not.toHaveBeenCalled()
  })

  test("starts a second change mid-morph from what is shown", async () => {
    await render(true)
    const x = LAYOUT.positions[BSDE]?.x ?? NaN
    await laidOut()
    await pass(16)
    await pass(64)
    const shown = { at: placeOf(BSDE), djoni: placeOf(DJONI), view: drawn() }
    const ani = opacityOf(nodeOf(ANI))
    const out = opacityOf(leaving("node")[0])
    expect(shown.at.x).toBeLessThan(x)
    mocks.layout = LAYOUT
    await render(true)
    expect(placeOf(BSDE)).toEqual(shown.at)
    expect(placeOf(DJONI)).toEqual(shown.djoni)
    expect(drawn()).toEqual(shown.view)
    expect(opacityOf(nodeOf(TRUE))).toBe(out)
    expect(leaving("node")).toHaveLength(1)
    expect(opacityOf(leaving("node")[0])).toBe(ani)
    await pass(32)
    expect(placeOf(BSDE).x).toBeGreaterThan(shown.at.x)
    expect(placeOf(BSDE).x).toBeLessThan(x)
    await pass(1_000)
    for (const id of [DJONI, BSDE, TRUE])
      expect(placeOf(id)).toEqual(LAYOUT.positions[id])
    expect(drawn()).toEqual(fits(nodes))
  })

  test("goes on while a wheel takes the viewport", async () => {
    await render(true)
    await laidOut()
    await pass(16)
    await pass(64)
    const before = drawn()
    await act(async () => {
      host.querySelector('svg[role="group"]')?.dispatchEvent(
        Object.assign(new MouseEvent("wheel", { bubbles: true }), {
          deltaX: 0,
          deltaY: -100,
          deltaMode: 0,
        })
      )
    })
    const zoomed = drawn()
    expect(zoomed.zoom).toBeCloseTo(before.zoom * Math.exp(0.15))
    await pass(1_000)
    expect(drawn()).toEqual(zoomed)
    expect(placeOf(BSDE)).toEqual(BSDE_LAYOUT.positions[BSDE])
  })

  test("goes on through a search picked meanwhile", async () => {
    await render(true)
    await laidOut()
    await pass(16)
    await pass(64)
    const { x } = placeOf(BSDE)
    await render(true, bsde, ANI)
    expect(placeOf(BSDE).x).toBe(x)
    expect(shownTexts("label")).toContain(ANI)
    await pass(32)
    expect(placeOf(BSDE).x).toBeLessThan(x)
    await pass(1_000)
    expect(placeOf(BSDE)).toEqual(BSDE_LAYOUT.positions[BSDE])
  })

  test("jumps under reduced motion", async () => {
    prefersReducedMotion(true)
    // As the glide's.
    height = 560
    await render(true)
    await laidOut()
    for (const id of [BSDE, DJONI, ANI])
      expect(placeOf(id)).toEqual(BSDE_LAYOUT.positions[id])
    expect(leaving("node")).toEqual([])
    expect(host.querySelectorAll("[opacity]")).toHaveLength(0)
    expect(drawn()).toEqual(fits(bsde?.graph.nodes ?? []))
  })

  describe("on the Off list toggle", () => {
    const TRUE_LINK = `${DJONI}->${TRUE}`
    const KINDS = ["node", "code", "label", "link"] as const
    const left = () => KINDS.map((kind) => leaving(kind).length)

    test("fades its nodes, rings and links out, then in, as the map refits", async () => {
      await render(true)
      const all = drawn()
      const ring = nodeOf(TRUE).innerHTML
      expect(ring).toContain("stroke-dasharray")
      await render(false)
      expect(drawn()).toEqual(all)
      expect(left()).toEqual([1, 1, 1, 1])
      expect(leaving("node")[0]?.innerHTML).toBe(ring)
      expect(leaving("link")[0]?.getAttribute("stroke-dasharray")).toBe("3 3")
      let last = 1
      for (let frame = 0; frame < 4; frame++) {
        await pass(32)
        const shown = opacityOf(leaving("node")[0]) ?? NaN
        expect(shown).toBeLessThan(last)
        expect(shown).toBeGreaterThan(0)
        for (const kind of ["node", "code", "label", "link"] as const)
          expect(opacityOf(leaving(kind)[0])).toBe(shown)
        // Too small for its code, which its label names.
        expect(leaving("code")[0]?.getAttribute("display")).toBe("none")
        // The rest neither moves nor fades.
        expect(placeOf(BSDE)).toEqual(LAYOUT.positions[BSDE])
        expect(opacityOf(nodeOf(BSDE))).toBe(1)
        last = shown
      }
      expect(drawn().zoom).toBeGreaterThan(all.zoom)
      await pass(1_000)
      expect(left()).toEqual([0, 0, 0, 0])
      expect(drawn()).toEqual(fits(listed))

      await render(true)
      expect(opacityOf(nodeOf(TRUE))).toBe(0)
      expect(opacityOf(linkEl(TRUE_LINK))).toBe(0)
      await pass(32)
      const shown = opacityOf(nodeOf(TRUE)) ?? NaN
      expect(shown).toBeGreaterThan(0)
      expect(shown).toBeLessThan(1)
      expect(opacityOf(linkEl(TRUE_LINK))).toBe(shown)
      expect(placeOf(TRUE)).toEqual(LAYOUT.positions[TRUE])
      await pass(1_000)
      expect(host.querySelectorAll("[opacity]")).toHaveLength(0)
      expect(drawn()).toEqual(fits(nodes))
    })

    test("fades the Off list's ring and its label with its nodes", async () => {
      const ringEls = () =>
        ["circle", "caption"].map((part) =>
          host.querySelector(`[data-${part}="ring off list"]`)
        )
      await render(true)
      expect(ringEls().map(opacityOf)).toEqual([1, 1])
      await render(false)
      await pass(32)
      // Its band's annulus, its ring, and its name.
      const fading = [
        ...host.querySelectorAll('[data-leaving="circle"] > *'),
        ...host.querySelectorAll('[data-leaving="caption"] > *'),
      ]
      const shown = opacityOf(leaving("node")[0])
      expect(shown).toBeLessThan(1)
      expect(fading.map(opacityOf)).toEqual([shown, shown, shown])
      expect(fading.map((el) => el.getAttribute("r"))).toEqual([
        "260",
        "200",
        null,
      ])
      expect(fading[2]?.textContent).toBe("OFF LIST · 1")
      await pass(1_000)
      expect(ringEls()).toEqual([null, null])
      await render(true)
      expect(ringEls().map(opacityOf)).toEqual([0, 0])
      await pass(1_000)
      expect(ringEls().map(opacityOf)).toEqual([1, 1])
      // Toggled again mid-fade, it comes back from what is shown.
      await render(false)
      await pass(32)
      const part = opacityOf(host.querySelector('[data-leaving="circle"] > *'))
      expect(part).toBeLessThan(1)
      await render(true)
      expect(ringEls().map(opacityOf)).toEqual([part, part])
      expect(part).toBeGreaterThan(0)
    })

    test("reverses from what is shown, toggled again mid-fade", async () => {
      await render(true)
      await render(false)
      await pass(32)
      await pass(64)
      const view = drawn()
      const out = opacityOf(leaving("node")[0]) ?? NaN
      expect(out).toBeGreaterThan(0)
      expect(out).toBeLessThan(1)
      await render(true)
      expect(left()).toEqual([0, 0, 0, 0])
      expect(drawn()).toEqual(view)
      expect(opacityOf(nodeOf(TRUE))).toBe(out)
      expect(opacityOf(linkEl(TRUE_LINK))).toBe(out)
      await pass(32)
      const back = opacityOf(nodeOf(TRUE)) ?? NaN
      expect(back).toBeGreaterThan(out)
      // And again, the other way.
      await render(false)
      expect(opacityOf(leaving("node")[0])).toBe(back)
      await pass(32)
      expect(opacityOf(leaving("node")[0])).toBeLessThan(back)
      await pass(1_000)
      expect(left()).toEqual([0, 0, 0, 0])
      expect(drawn()).toEqual(fits(listed))
    })

    test("shows nothing of what it hides again before a frame", async () => {
      await render(false)
      await render(true)
      await render(false)
      for (const kind of KINDS)
        for (const el of leaving(kind)) expect(opacityOf(el)).toBe(0)
      await pass(1_000)
      expect(left()).toEqual([0, 0, 0, 0])
    })

    test("gives no pointer or focus to a node fading out", async () => {
      await render(true)
      await tabIn()
      await key("ArrowRight")
      await key("ArrowRight")
      expect(focusedNode()).toBe(TRUE)
      await render(false)
      // The focus it had goes to the map's focus.
      expect(focusedNode()).toBe(DJONI)
      await pass(32)
      const [dot] = leaving("node")
      const on = onScreen(dot ?? null)
      expect(dot?.hasAttribute("tabindex")).toBe(false)
      expect(dot?.hasAttribute("role")).toBe(false)
      expect(dot?.closest(".pointer-events-none")).not.toBeNull()
      await at("pointermove", on)
      expect(tooltip() ?? "").not.toContain("TRUE")
      await at("click", on)
      expect(onRefocus).not.toHaveBeenCalledWith({ stock: "TRUE" })
      await key("ArrowRight")
      await key("ArrowRight")
      expect(focusedNode()).toBe(BSDE)
    })

    test("keeps the tooltip of a node that stays", async () => {
      await render(true)
      await at("pointermove", onScreen(nodeOf(DJONI)))
      expect(tooltip()).toContain("DJONI")
      await render(false)
      await pass(16)
      await at("pointermove", onScreen(nodeOf(BSDE)))
      expect(tooltip()).toContain("BSDE")
    })

    test("fades what the emphasis raises and lowers as any other", async () => {
      await render(true, focus, TRUE)
      await at("pointermove", onScreen(nodeOf(BSDE)))
      await pass(16)
      await pass(1_000)
      const lowered = (el: Element | null | undefined) =>
        Number(el?.getAttribute("stroke-opacity"))
      const link = lowered(linkEl(TRUE_LINK))
      expect(link).toBeLessThan(0.5)
      expect(shownTexts("label")).toContain(TRUE)
      const label = opacityOf(host.querySelector(`[data-label="${TRUE}"]`))

      // Out, each by its presence, the emphasis it had easing off.
      await render(false, focus, TRUE)
      await pass(32)
      await pass(32)
      const out = opacityOf(leaving("node")[0]) ?? NaN
      expect(out).toBeGreaterThan(0)
      expect(out).toBeLessThan(1)
      expect(opacityOf(leaving("link")[0])).toBe(out)
      const faded = opacityOf(leaving("label")[0]) ?? NaN
      expect(faded).toBeGreaterThan(0)
      expect(faded).toBeLessThanOrEqual(out * (label ?? NaN))
      await pass(1_000)

      // In, its link to the same lowered weight.
      await at("pointermove", onScreen(nodeOf(BSDE)))
      await pass(16)
      await pass(1_000)
      await render(true, focus, TRUE)
      expect(opacityOf(linkEl(TRUE_LINK))).toBe(0)
      await pass(32)
      const shown = opacityOf(linkEl(TRUE_LINK)) ?? NaN
      expect(shown).toBeGreaterThan(0)
      expect(shown).toBeLessThan(1)
      await at("pointermove", onScreen(nodeOf(BSDE)))
      await pass(1_000)
      await at("pointermove", onScreen(nodeOf(BSDE)))
      await pass(1_000)
      expect(opacityOf(linkEl(TRUE_LINK))).toBe(1)
      expect(lowered(linkEl(TRUE_LINK))).toBeCloseTo(link)
    })

    test("jumps under reduced motion, its refit too", async () => {
      prefersReducedMotion(true)
      await render(true)
      await render(false)
      expect(left()).toEqual([0, 0, 0, 0])
      expect(drawn()).toEqual(fits(listed))
      await render(true)
      expect(host.querySelectorAll("[opacity]")).toHaveLength(0)
      expect(drawn()).toEqual(fits(nodes))
    })
  })

  test("leaves the mouse its node on a reload of the same picture", async () => {
    await render(true)
    await at("pointermove", onScreen(nodeOf(BSDE)))
    expect(tooltip()).toContain("BSDE")
    await render(true, focus && { ...focus, graph: { ...focus.graph } })
    expect(tooltip()).toContain("BSDE")
    await at("pointermove", onScreen(nodeOf(DJONI)))
    expect(tooltip()).toContain("DJONI")
  })

  test("shows no tooltip of what glides under the mouse, and one once it stops", async () => {
    await render(true)
    await at("pointermove", onScreen(nodeOf(BSDE)))
    expect(tooltip()).toContain("BSDE")
    await laidOut()
    expect(tooltip()).toBeUndefined()
    await pass(16)
    await at("pointermove", onScreen(nodeOf(BSDE)))
    expect(tooltip()).toBeUndefined()
    // Where DJONI comes to rest.
    const end = fitted(bsde?.graph.nodes ?? [])
    await at("pointermove", { x: end.x, y: end.y + 200 * end.zoom })
    await pass(1_000)
    expect(tooltip()).toContain("DJONI")
  })

  describe("under the keyboard", () => {
    test("keeps the focus on a node of both, its tooltip the new one's", async () => {
      await render(true)
      await tabIn()
      await key("ArrowRight")
      await key("Enter")
      expect(onSelect.mock.calls).toEqual([[BSDE]])
      await refocus()
      expect(focusedNode()).toBe(BSDE)
      expect(tooltip()).toContain("2.00% held by DJONI")
      await laidOut()
      expect(focusedNode()).toBe(BSDE)
      expect(tooltip()).toBe("BSDE · focus stock")
      await pass(1_000)
      expect(focusedNode()).toBe(BSDE)
      expect(tooltip()).toBe("BSDE · focus stock")
    })

    test("puts the focus on the new focus when its node leaves", async () => {
      await render(true)
      await tabIn()
      await key("ArrowRight")
      await key("ArrowRight")
      expect(focusedNode()).toBe(TRUE)
      await refocus()
      expect(focusedNode()).toBe(TRUE)
      await laidOut()
      expect(focusedNode()).toBe(BSDE)
      expect(host.querySelectorAll('[data-node][tabindex="0"]')).toHaveLength(1)
      await pass(1_000)
      expect(focusedNode()).toBe(BSDE)
      expect(tooltip()).toBe("BSDE · focus stock")
    })

    test("takes no focus that wasn't on the map", async () => {
      await render(true)
      await tabIn()
      await key("ArrowRight")
      await key("ArrowRight")
      await act(async () => nodeOf(TRUE).blur())
      await laidOut()
      await pass(1_000)
      expect(focusedNode()).toBeUndefined()
    })
  })
})

describe("InvestorHarborGraph's opening", () => {
  beforeEach(() => {
    holdFrames()
  })

  const pass = (ms: number) =>
    act(async () => {
      passes(ms)
    })
  const opacityOf = (id: string) => Number(nodeOf(id).getAttribute("opacity"))

  test("grows its nodes out of the focus, at the viewport it keeps", async () => {
    await renderOpening(true)
    expect(drawn()).toEqual(fits(nodes))
    const link = host.querySelector(`[data-link="${DJONI}->${BSDE}"]`)
    for (const id of [BSDE, TRUE]) {
      expect(viewBoxOf(nodeOf(id)).x).toBeCloseTo(0)
      expect(opacityOf(id)).toBe(0)
    }
    await pass(32)
    await pass(64)
    const { x } = viewBoxOf(nodeOf(BSDE))
    expect(x).toBeGreaterThan(0)
    expect(x).toBeLessThan(100)
    expect(opacityOf(BSDE)).toBeGreaterThan(0)
    expect(linkEnds(link)[2]).toBeCloseTo(x)
    // The arrows go by where they are to be.
    await tabIn()
    await key("ArrowRight")
    expect(focusedNode()).toBe(BSDE)
    await pass(1_000)
    expect(viewBoxOf(nodeOf(BSDE)).x).toBeCloseTo(100)
    // Grown in: what is lowered round BSDE focused is all that is faint.
    expect(host.querySelectorAll("[data-node][opacity]")).toHaveLength(0)
    expect(drawn()).toEqual(fits(nodes))
  })

  test.for([
    ["reduced motion", 100],
    ["more than 300 nodes", 400],
  ] as const)("opens at once under %s", async ([why, x]) => {
    if (why === "reduced motion") prefersReducedMotion(true)
    await renderOpening(true, why === "reduced motion" ? focus : crowded(focus))
    expect(host.querySelectorAll("[opacity]")).toHaveLength(0)
    const last = [...host.querySelectorAll<SVGElement>("[data-node]")].map(
      (el) => rounded(viewBoxOf(el).x)
    )
    expect(last).toContain(x)
  })
})

describe("InvestorHarborGraph's dragged nodes", () => {
  const CUSTODIAN = "custodian:YP"
  // BSDE with Djoni and Ani, Djoni's TLKM a hop beyond, and Ani's custodian.
  const held = Effect.runSync(
    investorHarborView({
      day: WibDate.make("2026-11-20"),
      month: WibDate.make("2026-10-30"),
      focus: {
        kind: "stock",
        code: StockCode.make("BSDE"),
        issuerName: "BSDE",
      },
      links: ["DJONI", "ANI"].map(bsdeHolder),
      hops: [{ ...bsdeHolder("DJONI"), code: StockCode.make("TLKM") }],
      custodians: [],
      issuers: [],
      closes: [],
      splits: [],
      offList: [
        {
          code: StockCode.make("BSDE"),
          band: "5%",
          holder: HolderKey.make("LEFT"),
          name: "LEFT",
          since: WibDate.make("2026-11-19"),
          percentageHundredths: 600,
        },
      ],
      offListCut: false,
      registerReport: undefined,
      owners: [],
      reported: [],
      reportedCut: false,
      undrawnRows: [],
      unreadReport: undefined,
    })
  ).focus
  const TLKM = "stock:TLKM"
  const LEFT = "holder:LEFT"
  const HELD_LAYOUT: Layout = {
    rings: [{ ring: "1%", radius: 200 }],
    orbits: [],
    positions: {
      [BSDE]: { x: 0, y: 0 },
      [DJONI]: { x: 0, y: -200 },
      [ANI]: { x: 200, y: 0 },
      [TLKM]: { x: 0, y: -400 },
      [LEFT]: { x: -300, y: 0 },
    },
  }

  beforeEach(async () => {
    holdFrames()
    mocks.layout = HELD_LAYOUT
    await render(true, held)
  })

  const pass = (ms: number) =>
    act(async () => {
      passes(ms)
    })
  type Point = { readonly x: number; readonly y: number }
  const pointer = (type: string, on: Point, init: PointerEventInit = {}) =>
    act(async () => {
      const moves = type === "pointerdown" || type === "pointermove"
      host.querySelector('svg[role="group"]')?.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
          buttons: moves ? 1 : 0,
          clientX: on.x,
          clientY: on.y,
          ...init,
        })
      )
    })
  const by = ({ x, y }: Point, dx: number, dy = 0) => ({ x: x + dx, y: y + dy })
  const hold = async (id: string, dx: number, dy = 0) => {
    const from = onScreen(nodeOf(id))
    await pointer("pointerdown", from)
    await pointer("pointermove", by(from, dx, dy))
    await pass(16)
    return by(from, dx, dy)
  }
  const drag = async (id: string, dx: number, dy = 0) => {
    const to = await hold(id, dx, dy)
    await pointer("pointerup", to)
    await at("click", to)
    await pass(2_000)
    return to
  }
  const placeOf = (id: string) => {
    const { x, y } = viewBoxOf(nodeOf(id))
    return { x: rounded(x), y: rounded(y) }
  }
  const home = (id: string) => HELD_LAYOUT.positions[id]
  const isAt = async (id: string, to: Point) => {
    const { x, y } = onScreen(nodeOf(id))
    expect({ x, y }).toEqual({
      x: expect.closeTo(to.x),
      y: expect.closeTo(to.y),
    })
  }
  const all = [BSDE, DJONI, ANI, TLKM, LEFT]
  const emphasised = () => ({
    lowered: all.filter((id) => nodeOf(id).style.getPropertyValue("--lowered")),
    ring: host.querySelector("[data-ring]")?.getAttribute("display") ?? "shown",
  })

  test("follow the pointer, stay where dropped, and select nothing", async () => {
    const view = drawn()
    await isAt(ANI, await drag(ANI, 60, 40))
    expect(drawn()).toEqual(view)
    expect(onSelect).not.toHaveBeenCalled()
    expect(onRefocus).not.toHaveBeenCalled()
    for (const id of [BSDE, DJONI, TLKM, LEFT])
      expect(placeOf(id)).toEqual(home(id))
  })

  test("take their fan along on springs, and the focus goes alone", async () => {
    await hold(DJONI, 80)
    const behind = onScreen(nodeOf(TLKM)).x
    await pass(2_000)
    expect(onScreen(nodeOf(TLKM)).x).toBeGreaterThan(behind + 20)
    expect(placeOf(TLKM).x).toBeCloseTo(placeOf(DJONI).x)
    expect(placeOf(TLKM).y).toBeCloseTo(-400)
    expect(vi.getTimerCount()).toBe(0)
    await pointer("pointerup", onScreen(nodeOf(DJONI)))
    const before = [DJONI, ANI, TLKM, LEFT].map(placeOf)
    await drag(BSDE, 30, 30)
    expect([DJONI, ANI, TLKM, LEFT].map(placeOf)).toEqual(before)
    expect(placeOf(BSDE).x).toBeGreaterThan(0)
  })

  test("carry their links, name, ring, tooltip and hit testing", async () => {
    const to = await drag(LEFT, -20, 60)
    await at("pointermove", { x: 799, y: 479 })
    expect(tooltip()).toBeUndefined()
    await at("pointermove", { x: to.x + 1, y: to.y })
    await pass(1_000)
    expect(tooltip()).toContain("LEFT")
    const { x, y } = placeOf(LEFT)
    const [ring] = host.querySelectorAll("[data-ring]")
    const [ringX, ringY] = (
      ring?.getAttribute("transform")?.match(/-?[\d.]+/g) ?? []
    ).map(Number)
    expect([ringX, ringY]).toEqual([expect.closeTo(x), expect.closeTo(y)])
    expect(textAt(LEFT).x).toBeCloseTo(to.x)
    expect(textAt(LEFT).y).toBeGreaterThan(to.y)
    const link = host.querySelector(`[data-link*="${LEFT}"]`)
    expect(linkEnds(link)).toEqual(
      expect.arrayContaining([expect.closeTo(x), expect.closeTo(y)])
    )
    await drag(ANI, -100, -100)
    await at("click", onScreen(nodeOf(ANI)))
    expect(onSelect.mock.calls).toEqual([[ANI]])
  })

  test("are where the arrows go and what a focus reveals", async () => {
    // Ani, to the right, now to the left and out of the frame.
    await drag(LEFT, 0, 200)
    await drag(ANI, -700)
    await pointer("pointermove", { x: 799, y: 479 }, { buttons: 0 })
    expect(onScreen(nodeOf(ANI)).x).toBeLessThan(0)
    await tabIn()
    await key("ArrowRight")
    expect(focusedNode()).not.toBe(ANI)
    await act(async () => nodeOf(BSDE).focus())
    await key("ArrowLeft")
    expect(focusedNode()).toBe(ANI)
    await pass(1_000)
    expect(onScreen(nodeOf(ANI)).x).toBeGreaterThan(0)
  })

  test("keep one emphasis and no tooltip through a drag, whatever they pass", async () => {
    const from = onScreen(nodeOf(ANI))
    await pointer("pointermove", from, { buttons: 0 })
    await pass(1_000)
    const before = emphasised()
    expect(before).toEqual({ lowered: [DJONI, TLKM, LEFT], ring: "shown" })
    expect(tooltip()).toContain("ANI")
    await pointer("pointerdown", from)
    const to = onScreen(nodeOf(BSDE))
    for (let part = 1; part <= 10; part++) {
      const along = (part / 10) * (to.x - from.x)
      await pointer("pointermove", by(from, along))
      await pass(16)
      expect(emphasised()).toEqual(before)
      expect(tooltip()).toBeUndefined()
    }
    await pointer("pointerup", to)
    await pass(2_000)
    // The press closed it.
    expect(tooltip()).toContain("ANI")
  })

  test("are picked up only by a press on the node itself", async () => {
    const view = drawn()
    const { x, y } = onScreen(nodeOf(ANI))
    await pointer("pointerdown", { x: x + 40, y })
    await pointer("pointermove", { x: x + 70, y })
    await pointer("pointerup", { x: x + 70, y })
    expect(drawn()).toEqual({ ...view, x: expect.closeTo((view.x ?? 0) + 30) })
    expect(placeOf(ANI)).toEqual(home(ANI))
  })

  test("go nowhere within the click slop, which selects", async () => {
    const { x, y } = onScreen(nodeOf(ANI))
    await pointer("pointerdown", { x, y })
    await pointer("pointermove", { x: x + 2, y: y + 2 })
    await pointer("pointerup", { x: x + 2, y: y + 2 })
    await at("click", { x: x + 2, y: y + 2 })
    expect(placeOf(ANI)).toEqual(home(ANI))
    expect(onSelect.mock.calls).toEqual([[ANI]])
  })

  test("stay under the pointer through a wheel, a key's zoom and a resize", async () => {
    const to = await hold(ANI, 50, 10)
    const zoom = drawn().zoom ?? NaN
    await act(async () => {
      host.querySelector('svg[role="group"]')?.dispatchEvent(
        Object.assign(
          new MouseEvent("wheel", {
            bubbles: true,
            cancelable: true,
            clientX: to.x,
            clientY: to.y,
          }),
          { deltaX: 0, deltaY: -300, deltaMode: 0 }
        )
      )
    })
    await pass(16)
    expect(drawn().zoom).toBeGreaterThan(zoom)
    await isAt(ANI, to)
    await press("Zoom out")
    for (let frame = 0; frame < 30; frame++) {
      await pass(16)
      await isAt(ANI, to)
    }
    await resize(700)
    await pass(1_000)
    await isAt(ANI, to)
    await pointer("pointermove", by(to, 20))
    await pass(16)
    await isAt(ANI, by(to, 20))
  })

  const finger = { pointerType: "touch", pointerId: 1 }
  const second = { pointerType: "touch", pointerId: 2, isPrimary: false }

  test("are left by a second finger, which pinches", async () => {
    const from = onScreen(nodeOf(ANI))
    await pointer("pointerdown", from, finger)
    await pointer("pointermove", by(from, -50), finger)
    await pass(16)
    const left = placeOf(ANI)
    expect(left).not.toEqual(home(ANI))
    const zoom = drawn().zoom ?? NaN
    await pointer("pointerdown", by(from, -150), second)
    await pointer("pointermove", by(from, -250), second)
    expect(drawn().zoom).toBeCloseTo(zoom * 2)
    expect(placeOf(ANI)).toEqual(left)
    await pass(1_000)
    expect(emphasised()).toEqual({ lowered: [], ring: "none" })
  })

  test.for(["pointercancel", "lostpointercapture", "no button"])(
    "are dropped on a pointer lost: %s",
    async (how) => {
      const to = await hold(ANI, -50)
      if (how === "no button") await pointer("pointermove", to, { buttons: 0 })
      else
        await act(async () => {
          host
            .querySelector('[data-slot="investor-harbor-canvas"]')
            ?.dispatchEvent(new PointerEvent(how, { pointerId: 1 }))
        })
      await pointer("pointermove", by(to, -80))
      await pass(1_000)
      await isAt(ANI, to)
      // No drag's click to swallow.
      await at("click", to)
      expect(onSelect.mock.calls).toEqual([[ANI]])
    }
  )

  test("keep a finger's drag when its press's own capture is lost", async () => {
    const from = onScreen(nodeOf(ANI))
    await pointer("pointerdown", from, finger)
    await pointer("pointermove", by(from, -50), finger)
    await pointer("lostpointercapture", by(from, -50), finger)
    await pointer("pointermove", by(from, -90), finger)
    await pass(16)
    await isAt(ANI, by(from, -90))
    await pointer("pointerup", by(from, -90), finger)
    await pass(1_000)
    expect(emphasised()).toEqual({ lowered: [], ring: "none" })
    expect(tooltip()).toBeUndefined()
  })

  test("keep their places through the Off list toggle, a resize and the same picture read again", async () => {
    await drag(ANI, 40, 40)
    await drag(LEFT, -20, 60)
    const places = () => all.map(placeOf)
    const before = places()
    await render(false, held)
    await pass(16)
    const [, , ...ani] = before
    expect(placeOf(ANI)).toEqual(ani[0])
    await pass(1_000)
    expect(placeOf(ANI)).toEqual(ani[0])
    await render(true, held)
    await pass(1_000)
    expect(places()).toEqual(before)
    await resize(600)
    await pass(1_000)
    expect(places()).toEqual(before)
    await render(true, held && { ...held, graph: { ...held.graph } })
    await pass(1_000)
    expect(places()).toEqual(before)
  })

  test("are within what the Off list toggle refits, and a resize", async () => {
    await drag(ANI, 350)
    expect(onScreen(nodeOf(ANI)).x).toBeGreaterThan(width)
    await render(false, held)
    await pass(1_000)
    expect(onScreen(nodeOf(ANI)).x).toBeLessThan(width)
    const { x } = placeOf(ANI)
    const extent = Effect.runSync(
      fitExtent(
        HELD_LAYOUT,
        (held?.graph.nodes ?? []).filter(({ offList }) => !offList)
      )
    )
    expect(onScreen(nodeOf(ANI)).x).toBeGreaterThan(width / 2)
    expect(drawn().zoom).toBeLessThan(width / (x - extent.left))
    await resize(500)
    await pass(1_000)
    expect(onScreen(nodeOf(ANI)).x).toBeLessThan(500)
  })

  test.for(["Fit to view", "0"])("go home on %s, gliding", async (how) => {
    const { x, y, zoom } = drawn()
    await drag(DJONI, 60, 30)
    const left = placeOf(DJONI)
    if (how === "0") {
      await act(async () => nodeOf(DJONI).focus())
      await key("0")
    } else await press(how)
    expect(placeOf(DJONI)).toEqual(left)
    await pass(32)
    await pass(64)
    expect(placeOf(DJONI).x).toBeGreaterThan(0)
    expect(placeOf(DJONI).x).toBeLessThan(left.x)
    await pass(1_000)
    for (const id of all) expect(placeOf(id)).toEqual(home(id))
    expect(drawn()).toEqual({
      x: expect.closeTo(x ?? NaN),
      y: expect.closeTo(y ?? NaN),
      zoom: expect.closeTo(zoom ?? NaN),
    })
    expect(vi.getTimerCount()).toBe(0)
  })

  test("go home at once on Fit to view under reduced motion", async () => {
    prefersReducedMotion(true)
    await drag(DJONI, 60, 30)
    expect(placeOf(TLKM).x).toBeCloseTo(placeOf(DJONI).x)
    await press("Fit to view")
    for (const id of all) expect(placeOf(id)).toEqual(home(id))
  })

  test("go home on another trading day, though laid out the same", async () => {
    await drag(DJONI, 60, 30)
    const left = placeOf(DJONI)
    const next = held && {
      ...held,
      graph: { ...held.graph, key: "stock:BSDE@2026-11-21" },
    }
    await render(true, next)
    expect(placeOf(DJONI)).toEqual(left)
    await pass(1_000)
    for (const id of all) expect(placeOf(id)).toEqual(home(id))
  })

  test("are refitted as another trading day, laid out the same, takes them home", async () => {
    await render(false, held)
    await pass(1_000)
    const { x, y, zoom } = drawn()
    await drag(ANI, 350)
    await render(true, held)
    await pass(1_000)
    await render(false, held)
    await pass(1_000)
    expect(drawn().x).not.toBeCloseTo(x ?? NaN)
    await render(
      false,
      held && {
        ...held,
        graph: { ...held.graph, key: "stock:BSDE@2026-11-21" },
      }
    )
    await pass(1_000)
    expect(placeOf(ANI)).toEqual(home(ANI))
    expect(drawn()).toEqual({
      x: expect.closeTo(x ?? NaN),
      y: expect.closeTo(y ?? NaN),
      zoom: expect.closeTo(zoom ?? NaN),
    })
  })

  test("glide from where they were left on a refocus, held or not", async () => {
    await drag(ANI, 60, 30)
    const left = placeOf(ANI)
    const to = await hold(DJONI, 40)
    const carried = placeOf(DJONI)
    mocks.layout = BSDE_LAYOUT
    await render(true, bsde)
    expect(placeOf(ANI)).toEqual(left)
    expect(placeOf(DJONI)).toEqual(carried)
    await pass(1_000)
    // The pointer still down, its drag is over, and its click.
    await pointer("pointermove", by(to, 30))
    await pointer("pointerup", by(to, 30))
    await at("click", by(to, 30))
    await pass(1_000)
    for (const id of [BSDE, DJONI, ANI])
      expect(placeOf(id)).toEqual(BSDE_LAYOUT.positions[id])
    expect(onRefocus).not.toHaveBeenCalled()
  })

  test("include a custodian, which opens nothing", async () => {
    const custodian = held?.graph.nodes.find(({ id }) => id === ANI)
    const through = held &&
      custodian && {
        ...held,
        graph: {
          ...held.graph,
          key: "other",
          nodes: [
            ...held.graph.nodes,
            {
              ...custodian,
              id: CUSTODIAN,
              kind: "custodian" as const,
              hop: 3 as const,
              refocus: undefined,
            },
          ],
        },
      }
    mocks.layout = {
      ...HELD_LAYOUT,
      positions: { ...HELD_LAYOUT.positions, [CUSTODIAN]: { x: 300, y: 200 } },
    }
    await render(true, through)
    await pass(1_000)
    const to = await drag(CUSTODIAN, -60, -20)
    await isAt(CUSTODIAN, to)
    await at("click", to)
    expect(onRefocus).not.toHaveBeenCalled()
  })
})

describe("InvestorHarborGraph's morph of a hub", () => {
  beforeEach(() => {
    holdFrames()
  })

  // DJONI's map with `size` nodes in all, in a line, nameless: a fit keeps
  // names in the frame, which this line's would run out of.
  const hub = (size: number) =>
    focus && {
      ...focus,
      graph: {
        ...focus.graph,
        links: [],
        nodes: Array.from({ length: size }, (_, n) => {
          const node = nodes[n] ?? nodes[1]
          if (node === undefined) throw new Error("no nodes")
          const nameless = { ...node, name: "", issuerName: undefined }
          return n < nodes.length ? nameless : { ...nameless, id: `stock:${n}` }
        }),
      },
    }
  const layoutOf = (of: typeof focus, y: number): Layout => ({
    rings: [],
    orbits: [],
    positions: Object.fromEntries(
      (of?.graph.nodes ?? []).map(({ id }, n) => [id, { x: 10 * n, y }])
    ),
  })
  const y = () => rounded(viewBoxOf(nodeOf(DJONI)).y)

  test.for([
    [300, 3, 0],
    [301, 3, 500],
    [3, 301, 500],
  ] as const)(
    "from %i nodes to %i starts at %i",
    { timeout: 20_000 },
    async ([from, to, start]) => {
      const old = hub(from)
      mocks.layout = layoutOf(old, 0)
      await render(true, old)
      const next = hub(to)
      mocks.layout = layoutOf(next, 500)
      await render(true, next)
      expect(y()).toBe(start)
      // A jump is fitted at once too.
      const fit = fitted(next?.graph.nodes ?? [])
      expect(Math.abs(drawn().zoom - fit.zoom) < 1e-6).toBe(start === 500)
    }
  )

  test("counts the nodes drawn, not the Off list's while it is hidden", async () => {
    const old = hub(301)
    mocks.layout = layoutOf(old, 0)
    await render(false, old)
    expect(host.querySelectorAll("[data-node]")).toHaveLength(300)
    mocks.layout = layoutOf(old, 500)
    await render(false, old)
    expect(y()).toBe(0)
    // Shown, it makes one too many.
    await act(async () => {
      passes(1_000)
    })
    await render(true, old)
    mocks.layout = layoutOf(old, 0)
    await render(true, old)
    expect(y()).toBe(0)
    expect(drawn().zoom).toBeCloseTo(fitted(old?.graph.nodes ?? []).zoom)
    expect(host.querySelectorAll("[opacity]")).toHaveLength(0)
  })

  // A new layout's change is a refocus's, though none of its nodes move.
  test.for([
    [300, 0],
    [301, 1],
  ] as const)(
    "a new layout of %i nodes that only fades starts at %i",
    async ([size, start]) => {
      const whole = hub(size)
      const [centre] = whole?.graph.nodes ?? []
      const alone = whole && {
        ...whole,
        graph: { ...whole.graph, nodes: centre ? [centre] : [] },
      }
      mocks.layout = layoutOf(alone, 0)
      await render(true, alone)
      mocks.layout = layoutOf(whole, 0)
      await render(true, whole)
      expect(Number(nodeOf(BSDE).getAttribute("opacity") ?? 1)).toBe(start)
    }
  )

  test("a filter after a refocus of 400 nodes fades, as its end is the layout's", async () => {
    const whole = hub(400)
    // 1.7 + (0.1 - 1.7) is not 0.1.
    mocks.layout = layoutOf(whole, 1.7)
    await render(true, whole)
    mocks.layout = layoutOf(whole, 0.1)
    await render(true, whole)
    await render(false, whole)
    expect(host.querySelectorAll('[data-leaving="node"] > *')).toHaveLength(1)
  })

  // DJONI's map with `size` nodes drawn, TRUE on the Off list. A zoom's
  // frame writes every dot: one that jumps takes its fit along, as a new
  // layout's does.
  test.for([
    [700, 0, "eases"],
    [701, 1, "jumps with it"],
  ] as const)(
    "the Off list toggle of %i nodes starts at %i, and its refit %s",
    { timeout: 20_000 },
    async ([size, start]) => {
      const whole = hub(size)
      const hidden = (whole?.graph.nodes ?? []).filter(
        ({ offList }) => !offList
      )
      // Far out, so the toggle refits.
      mocks.layout = {
        rings: [],
        orbits: [],
        positions: {
          ...layoutOf(whole, 0).positions,
          [TRUE]: { x: -5_000, y: 0 },
        },
      }
      await render(false, whole)
      const { zoom } = drawn()
      expect(zoom).toBeCloseTo(fitted(hidden).zoom)
      await render(true, whole)
      expect(Number(nodeOf(TRUE).getAttribute("opacity") ?? 1)).toBe(start)
      const end = fitted(whole?.graph.nodes ?? []).zoom
      expect(end).toBeLessThan(zoom)
      // How far the refit is, from 0 to about 1, as its end keeps a name in
      // too: as far as its nodes are in.
      const refit = () => (zoom - drawn().zoom) / (zoom - end)
      expect(refit()).toBeCloseTo(start, 0)
      await act(async () => {
        passes(16)
      })
      await act(async () => {
        passes(64)
      })
      expect(refit()).toBeGreaterThan(0)
      expect(refit() < 0.9).toBe(start === 0)
      await act(async () => {
        passes(1_000)
      })
      expect(drawn().zoom).toBeCloseTo(end)

      prefersReducedMotion(true)
      await render(false, whole)
      expect(drawn().zoom).toBeCloseTo(zoom)
      expect(host.querySelectorAll('[data-leaving="node"] > *')).toHaveLength(0)
    }
  )
})

describe("InvestorHarborGraph's emphasis", () => {
  const LINK = { [BSDE]: `${DJONI}->${BSDE}`, [TRUE]: `${DJONI}->${TRUE}` }
  const partOf = (kind: "code" | "label" | "link", id: string) => {
    const el = host.querySelector<SVGElement>(`[data-${kind}="${id}"]`)
    if (el === null) throw new Error(`no ${kind} ${id}`)
    return el
  }
  const opacity = (el: Element | null) =>
    Number(el?.getAttribute("opacity") ?? 1)
  // How far it is lowered, in %.
  const loweredOf = (el: SVGElement) =>
    parseFloat(el.style.getPropertyValue("--lowered") || "0")
  const numberOf = (el: Element, name: string) => Number(el.getAttribute(name))
  // What is drawn fainter or stronger, as drawn now.
  const picture = () => ({
    nodes: [DJONI, BSDE, TRUE].map((id) => loweredOf(nodeOf(id))),
    radii: [DJONI, BSDE, TRUE].map(radiusOf),
    links: [LINK[BSDE], LINK[TRUE]].map((id) => [
      numberOf(partOf("link", id), "stroke-opacity"),
      numberOf(partOf("link", id), "stroke-width"),
    ]),
    labels: shownTexts("label"),
    ring: host.querySelector("[data-ring]")?.getAttribute("display"),
  })
  const strength = (id: string) =>
    numberOf(partOf("link", id), "stroke-opacity")
  const pass = (ms: number) =>
    act(async () => {
      passes(ms)
    })
  const settle = () => pass(1_000)
  const NOWHERE = { x: 1, y: 1 }
  const hoverOn = (id: string) => at("pointermove", onScreen(nodeOf(id)))
  // The same graph, its holder of no code, so that it is labelled when active.
  const bare = focus && {
    ...focus,
    graph: {
      ...focus.graph,
      nodes: nodes.map((node) =>
        node.id === TRUE ? { ...node, inside: undefined } : node
      ),
    },
  }

  test("raises the node hovered and its link, keeps its other end, and lowers the rest", async () => {
    await render(true, bare)
    const rest = picture()
    await hoverOn(BSDE)
    expect(loweredOf(nodeOf(BSDE))).toBe(0)
    expect(radiusOf(BSDE)).toBeGreaterThan(rest.radii[1] ?? NaN)
    expect(loweredOf(nodeOf(DJONI))).toBe(0)
    expect(radiusOf(DJONI)).toBe(rest.radii[0])
    expect(loweredOf(nodeOf(TRUE))).toBe(100)
    const [[held, heldWidth] = [], [left, leftWidth] = []] = rest.links
    // No spoke at rest: the hovered node's is drawn, the rest not.
    expect([held, left]).toEqual([0, 0])
    expect(strength(LINK[BSDE])).toBeGreaterThan(held ?? NaN)
    expect(strength(LINK[TRUE])).toBe(0)
    expect(
      numberOf(partOf("link", LINK[BSDE]), "stroke-width")
    ).toBeGreaterThan(heldWidth ?? NaN)
    expect(numberOf(partOf("link", LINK[TRUE]), "stroke-width")).toBe(leftWidth)
    // A lowered dot's label goes with it.
    await hoverOn(TRUE)
    expect(opacity(partOf("label", BSDE))).toBe(0.25)
    await at("pointermove", NOWHERE)
    expect(picture()).toEqual(rest)
  })

  test("stays at rest when the pointer leaves a node before a frame", async () => {
    holdFrames()
    await render(true, bare)
    await settle()
    const rest = picture()
    await hoverOn(BSDE)
    await at("pointermove", NOWHERE)
    await settle()
    expect(picture()).toEqual(rest)
  })

  // A write the same as the last makes a browser style its element again.
  test("writes only what the hover changes", async () => {
    await render(true, bare)
    const written: Array<readonly [Node, string | null]> = []
    const observer = new MutationObserver((records) => {
      for (const { target, attributeName } of records)
        written.push([target, attributeName])
    })
    observer.observe(host, { attributes: true, subtree: true })
    await hoverOn(BSDE)
    observer.disconnect()
    const on = (el: Element) => [
      ...new Set(written.flatMap(([to, name]) => (to === el ? [name] : []))),
    ]
    const { [TRUE]: left, [BSDE]: held } = LINK
    expect(on(nodeOf(TRUE))).toEqual(["style"])
    expect(on(partOf("code", BSDE))).toEqual([])
    // The Off list's spoke, drawn at none, stays so lowered.
    expect(on(partOf("link", left))).toEqual([])
    expect(on(partOf("link", held))).toEqual(["stroke-width", "stroke-opacity"])
    // The link's other end.
    expect(on(nodeOf(DJONI))).toEqual([])
    expect(on(partOf("label", DJONI))).toEqual([])
  })

  test("raises the node focused from the keyboard, until focus leaves the map", async () => {
    await render(true)
    const rest = picture()
    await tabIn()
    await key("ArrowRight")
    expect(focusedNode()).toBe(BSDE)
    expect(loweredOf(nodeOf(BSDE))).toBe(0)
    expect(loweredOf(nodeOf(TRUE))).toBe(100)
    await act(async () => nodeOf(BSDE).blur())
    expect(picture()).toEqual(rest)
  })

  test("raises the searched node until it is cleared, and follows a hover meanwhile", async () => {
    await render(true)
    const rest = picture()
    await render(true, focus, BSDE)
    const found = picture()
    expect(loweredOf(nodeOf(TRUE))).toBe(100)
    expect(found.labels).toContain(BSDE)
    await hoverOn(TRUE)
    expect(loweredOf(nodeOf(TRUE))).toBe(0)
    expect(strength(LINK[TRUE])).toBeGreaterThan(strength(LINK[BSDE]))
    // Still found.
    expect(loweredOf(nodeOf(BSDE))).toBe(0)
    expect(shownTexts("label")).toContain(BSDE)
    await at("pointermove", NOWHERE)
    expect(picture()).toEqual(found)
    await render(true)
    expect(picture()).toEqual(rest)
  })

  test("keeps an Off list link dashed and fainter than any other raised", async () => {
    await render(true)
    await hoverOn(TRUE)
    const left = partOf("link", LINK[TRUE])
    expect(left.getAttribute("stroke-dasharray")).toBe("3 3")
    const raised = strength(LINK[TRUE])
    await hoverOn(BSDE)
    expect(raised).toBeLessThan(strength(LINK[BSDE]))
  })

  test("draws the node's links in their own move's colour throughout", async () => {
    await render(true)
    const colors = () =>
      [LINK[BSDE], LINK[TRUE]].map((id) =>
        partOf("link", id).getAttribute("stroke")
      )
    const rest = colors()
    await hoverOn(TRUE)
    expect(colors()).toEqual(rest)
  })

  // Frame by frame, what `read` gives, until the map is at rest.
  const through = async (read: () => number) => {
    const seen: Array<number> = []
    for (let frame = 0; frame < 30; frame++) {
      await pass(16)
      seen.push(read())
    }
    return seen
  }
  // That they go from one to another, each frame at or past the one before.
  const expectEase = (
    seen: ReadonlyArray<number>,
    from: number,
    to: number
  ) => {
    const between = seen.filter((each) => (each - from) * (each - to) < 0)
    expect(new Set(between).size).toBeGreaterThan(3)
    const sorted = [...seen].sort((a, b) => (to > from ? a - b : b - a))
    expect(sorted).toEqual(seen)
    expect(seen.at(-1)).toBe(to)
  }

  test("eases up, and back", async () => {
    holdFrames()
    await render(true)
    const rest = picture()
    await hoverOn(TRUE)
    expect(picture()).toEqual({ ...rest, ring: expect.anything() })
    expectEase(await through(() => loweredOf(nodeOf(BSDE))), 0, 100)
    const up = picture()
    await at("pointermove", NOWHERE)
    expect(picture()).toEqual(up)
    expectEase(await through(() => loweredOf(nodeOf(BSDE))), 100, 0)
    expect(picture()).toEqual(rest)
  })

  test("fades its label and its ring in, and out", async () => {
    holdFrames()
    await render(true, crowded(bare))
    // The topmost of a crowd none of which is labelled at rest.
    const CROWD = "stock:CROWD300"
    // Its name is a spare one's while it shows, and no element before.
    const label = () => host.querySelector(`[data-label="${CROWD}"]`)
    const ring = host.querySelector("[data-ring]")
    const shownAs = (el: Element | null) =>
      el === null || el.getAttribute("display") === "none" ? 0 : opacity(el)
    expect(label()).toBeNull()
    await hoverOn(CROWD)
    expectEase(await through(() => shownAs(label())), 0, 1)
    expect(shownAs(ring)).toBe(1)
    await at("pointermove", NOWHERE)
    const rings: Array<number> = []
    expectEase(
      await through(() => {
        rings.push(shownAs(ring))
        return shownAs(label())
      }),
      1,
      0
    )
    expectEase(rings, 1, 0)
  })

  test("fades a searched node's label in, and out", async () => {
    holdFrames()
    const many = crowded(focus)
    await render(true, many)
    await render(true, many, "stock:CROWD5")
    // A spare name's while it shows.
    const label = () => host.querySelector('[data-label="stock:CROWD5"]')
    const shownAs = () =>
      label() === null || label()?.getAttribute("display") === "none"
        ? 0
        : opacity(label())
    expectEase(await through(shownAs), 0, 1)
    // Its name, and its stake under it, written as it shows.
    expect(linesOf("stock:CROWD5")).toEqual(["BSDE", "2.00%"])
    await render(true, many)
    expectEase(await through(shownAs), 1, 0)
  })

  test("goes on from where it is shown when another node is hovered", async () => {
    holdFrames()
    await render(true)
    await hoverOn(BSDE)
    await pass(60)
    const shown = loweredOf(nodeOf(TRUE))
    expect(shown).toBeGreaterThan(0)
    await at("pointermove", NOWHERE)
    expect(loweredOf(nodeOf(TRUE))).toBe(shown)
    expectEase(await through(() => loweredOf(nodeOf(TRUE))), shown, 0)
  })

  test("jumps to its end where reduced motion is preferred", async () => {
    await render(true)
    holdFrames()
    prefersReducedMotion(true)
    const rest = picture()
    await hoverOn(BSDE)
    expect(loweredOf(nodeOf(TRUE))).toBe(100)
    const up = picture()
    await settle()
    expect(picture()).toEqual(up)
    await at("pointermove", NOWHERE)
    expect(picture()).toEqual(rest)
  })

  test("stays as it is shown on a zoom and the same picture read again", async () => {
    holdFrames()
    await render(true)
    await hoverOn(BSDE)
    await settle()
    const faint = loweredOf(nodeOf(TRUE))
    expect(faint).toBe(100)
    await render(true, structuredClone(focus))
    expect(loweredOf(nodeOf(TRUE))).toBe(faint)
    await press("Zoom in")
    await pass(16)
    expect(loweredOf(nodeOf(TRUE))).toBe(faint)
  })

  test("stays on the searched node when the Off list is toggled, and eases the new in", async () => {
    holdFrames()
    await render(false, focus, BSDE)
    expect(partOf("label", BSDE).getAttribute("display")).toBeNull()
    const raised = strength(LINK[BSDE])
    await render(true, focus, BSDE)
    expect(strength(LINK[BSDE])).toBe(raised)
    await settle()
    expect(strength(LINK[BSDE])).toBe(raised)
    expect(loweredOf(nodeOf(TRUE))).toBe(100)
  })

  test("stays on the node focused from the keyboard through a morph, over what it fades", async () => {
    holdFrames()
    await render(true)
    await tabIn()
    await settle()
    expect(focusedNode()).toBe(DJONI)
    // Ani's holding isn't DJONI's, so Ani arrives faded and lowered.
    mocks.layout = undefined
    await render(true, bsde)
    mocks.layout = {
      rings: [],
      orbits: [],
      positions: {
        [BSDE]: { x: 0, y: 0 },
        [DJONI]: { x: 100, y: 0 },
        [ANI]: { x: 0, y: 100 },
      },
    }
    await render(true, bsde)
    await pass(64)
    const presence = opacity(nodeOf(ANI))
    const lowered = loweredOf(nodeOf(ANI))
    expect(presence).toBeGreaterThan(0)
    expect(presence).toBeLessThan(1)
    expect(lowered).toBeGreaterThan(0)
    expect(lowered).toBeLessThan(100)
    expect(opacity(partOf("label", ANI))).toBeCloseTo(
      presence * (1 - 0.75 * (lowered / 100))
    )
    await settle()
    expect(nodeOf(ANI).getAttribute("opacity")).toBeNull()
    expect(loweredOf(nodeOf(ANI))).toBe(100)
    expect(opacity(partOf("label", ANI))).toBeCloseTo(0.25)
    expect(loweredOf(nodeOf(DJONI))).toBe(0)
  })

  // A hub, its holders past what is eased.
  const hub = (holders: number) => {
    const [centre, held] = nodes
    if (!focus || !centre || !held) throw new Error("no focus")
    const graph = {
      ...focus.graph,
      nodes: [
        centre,
        ...Array.from({ length: holders }, (_, index) => ({
          ...held,
          id: `holder:${index}`,
        })),
      ],
      links: [],
    }
    mocks.layout = {
      rings: [],
      orbits: [],
      positions: Object.fromEntries(
        graph.nodes.map(({ id }, index) => [id, { x: 100 * index, y: 0 }])
      ),
    }
    return { ...focus, graph }
  }

  // Lowered in between, a hub's every node would be written twice a key.
  test("writes only what an arrow key changes", async () => {
    await render(true, hub(4))
    await tabIn()
    await key("ArrowRight")
    const written = new Set<string | undefined>()
    const observer = new MutationObserver((records) => {
      for (const { target } of records)
        if (target instanceof SVGElement && target.dataset["node"])
          written.add(target.dataset["node"])
    })
    observer.observe(host, {
      attributes: true,
      attributeFilter: ["style"],
      subtree: true,
    })
    await key("ArrowRight")
    observer.disconnect()
    expect(focusedNode()).toBe("holder:1")
    expect(written).toEqual(new Set(["holder:0", "holder:1"]))
  })

  test("ends on the last node of arrow keys pressed in a row", async () => {
    await render(true, hub(6))
    const all = ["holder:0", "holder:1", "holder:2", "holder:3", "holder:4"]
    const lowered = () => all.map((id) => loweredOf(nodeOf(id)))
    await tabIn()
    await act(async () => {
      for (const name of [
        "ArrowRight",
        "ArrowRight",
        "ArrowRight",
        "ArrowRight",
        "ArrowLeft",
      ])
        document.activeElement?.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: name,
            bubbles: true,
            cancelable: true,
          })
        )
    })
    expect(focusedNode()).toBe("holder:2")
    expect(lowered()).toEqual([100, 100, 0, 100, 100])
  })

  test("goes back to rest as a press moves the focus to another node", async () => {
    await render(true)
    const rest = picture()
    await tabIn()
    await key("ArrowRight")
    await act(async () => {
      document.body.dispatchEvent(
        new PointerEvent("pointerdown", { pointerType: "mouse", bubbles: true })
      )
      nodeOf(TRUE).focus()
    })
    expect(focusedNode()).toBe(TRUE)
    expect(picture()).toEqual(rest)
  })

  test("goes back to rest as the focus goes elsewhere on the page", async () => {
    await render(true)
    const rest = picture()
    await tabIn()
    await key("ArrowRight")
    expect(picture()).not.toEqual(rest)
    await act(async () => host.querySelector("button")?.focus())
    expect(document.activeElement).toBeInstanceOf(HTMLButtonElement)
    expect(picture()).toEqual(rest)
  })

  // The node stays the document's active element meanwhile.
  test("goes back to rest as the window loses the focus", async () => {
    await render(true)
    const rest = picture()
    await tabIn()
    await key("ArrowRight")
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false)
    await act(async () => {
      nodeOf(BSDE).dispatchEvent(new FocusEvent("blur"))
      nodeOf(BSDE).dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
    })
    hasFocus.mockRestore()
    expect(focusedNode()).toBe(BSDE)
    expect(picture()).toEqual(rest)
  })

  test.each([
    [699, false],
    [700, true],
  ])(
    "with %i nodes round the focus, jumps to its end: %s",
    async (holders, jumps) => {
      holdFrames()
      await render(true, hub(holders))
      await hoverOn("holder:500")
      expect(loweredOf(nodeOf("holder:400"))).toBe(jumps ? 100 : 0)
    },
    10_000
  )

  // Both ways, as a morph's limit counts.
  test.each([
    [699, 10, false],
    [700, 10, true],
    [10, 699, false],
    [10, 700, true],
  ])(
    "from %i nodes round the focus to %i, jumps to its end: %s",
    async (from, to, jumps) => {
      holdFrames()
      await render(true, hub(from), "holder:5")
      await settle()
      await render(true, hub(to), "holder:6")
      expect(loweredOf(nodeOf("holder:5"))).toBe(jumps ? 100 : 0)
    },
    10_000
  )
})

describe("InvestorHarborGraph on demand", () => {
  // DJONI's map with ANI, BSDE's other holder, circling it.
  const ANI_HOP = Effect.runSync(
    investorHarborView({
      day: WibDate.make("2026-11-20"),
      month: WibDate.make("2026-10-30"),
      focus: { kind: "holder", key: HolderKey.make("DJONI"), name: "DJONI" },
      links: [bsdeHolder("DJONI")],
      hops: [bsdeHolder("ANI")],
      custodians: [],
      issuers: [],
      closes: [],
      splits: [],
      offList: [],
      offListCut: false,
      registerReport: undefined,
      owners: [],
      reported: [],
      reportedCut: false,
      undrawnRows: [],
      unreadReport: undefined,
    })
  ).focus
  const ON_DEMAND: Layout = {
    rings: [],
    orbits: [{ hub: BSDE, radius: 60 }],
    positions: {
      [DJONI]: { x: 0, y: 0 },
      [BSDE]: { x: 200, y: 0 },
      [ANI]: { x: 200, y: 60 },
    },
  }
  const opacity = (el: Element | null) =>
    Number(el?.getAttribute("opacity") ?? 1)
  const link = () => host.querySelector(`[data-link="${BSDE}->${ANI}"]`)
  // As the chip bar starts: ANI's chip, Local, of the hop beyond alone.
  const atRest = () => renderHiding(new Set(["local"]), ANI_HOP)

  test("draws a satellite only round the node emphasised, its name and link with it", async () => {
    mocks.layout = ON_DEMAND
    await atRest()
    // In the drawing, for a screen reader, but not shown or picked.
    expect(nodeOf(ANI).getAttribute("aria-label")).toContain("ANI")
    expect(opacity(nodeOf(ANI))).toBe(0)
    expect(opacity(link())).toBe(0)
    await at("pointermove", onScreen(nodeOf(ANI)))
    expect(tooltip() ?? "").not.toContain("ANI")
    // Round BSDE hovered, unnamed: named only while BSDE is selected
    // (spec apinrdw/kumora#1053, "Map labels").
    await at("pointermove", onScreen(nodeOf(BSDE)))
    expect(opacity(nodeOf(ANI))).toBe(1)
    expect(opacity(link())).toBe(1)
    expect(shownTexts("label")).not.toContain(ANI)
    // And while it is hovered itself, named.
    await at("pointermove", onScreen(nodeOf(ANI)))
    expect(tooltip()).toContain("ANI")
    expect(opacity(nodeOf(ANI))).toBe(1)
    expect(shownTexts("label")).toContain(ANI)
    await at("pointermove", { x: 1, y: 1 })
    expect(opacity(nodeOf(ANI))).toBe(0)
    expect(shownTexts("label")).not.toContain(ANI)
    // Round BSDE selected, with its name.
    await renderHiding(new Set(["local"]), ANI_HOP, undefined, BSDE)
    expect(opacity(nodeOf(ANI))).toBe(1)
    expect(shownTexts("label")).toContain(ANI)
  })

  // A map of 3,000 nodes names 24 at rest. A name for each of the rest would
  // be six elements to style for nothing; one drawn as it shows would have a
  // browser style every element of the map again, as the app's `:has()` rules
  // do for any element put in it. So it is lent one of a few spare names,
  // whose text and attributes alone are written.
  test("names a node on demand in a spare name, and draws no element for it", async () => {
    mocks.layout = ON_DEMAND
    await atRest()
    const elements = () => host.querySelectorAll('svg[role="group"] *').length
    const rest = elements()
    const named = (id: string) => host.querySelector(`[data-label="${id}"]`)
    expect(linesOf(DJONI)).toEqual(["DJONI"])
    expect(named(ANI)).toBeNull()
    await at("pointermove", onScreen(nodeOf(BSDE)))
    await at("pointermove", onScreen(nodeOf(ANI)))
    expect(shownTexts("label")).toContain(ANI)
    expect(linesOf(ANI)).toEqual(["ANI"])
    expect(textAt(ANI).x).toBeCloseTo(onScreen(nodeOf(ANI)).x)
    expect(elements()).toBe(rest)
    // Its spare is another's once it is hidden.
    await at("pointermove", { x: 1, y: 1 })
    expect(named(ANI)).toBeNull()
    await renderHiding(new Set(["local"]), ANI_HOP, undefined, BSDE)
    expect(linesOf(ANI)).toEqual(["ANI"])
    expect(elements()).toBe(rest)
  })

  test("draws it for all while its entry is shown, and fits it only then", async () => {
    mocks.layout = ON_DEMAND
    await atRest()
    const rest = drawn()
    await renderHiding(new Set(), ANI_HOP)
    expect(opacity(nodeOf(ANI))).toBe(1)
    expect(opacity(link())).toBe(1)
    // Named only as it is shown round BSDE.
    expect(shownTexts("label")).not.toContain(ANI)
    expect(drawn().zoom).toBeLessThan(rest.zoom)
  })

  test("keeps the picture drawn with its filters while the next is laid out", async () => {
    mocks.layout = ON_DEMAND
    await renderHiding(new Set(), ANI_HOP)
    // The next focus's filters hide ANI's band, and BSDE's.
    mocks.layout = undefined
    await renderHiding(new Set(["1%"]), bsde)
    expect(nodeOf(BSDE)).not.toBeNull()
    expect(opacity(nodeOf(ANI))).toBe(1)
    mocks.layout = BSDE_LAYOUT
    await renderHiding(new Set(["1%"]), bsde)
    expect(host.querySelector(`[data-node="${ANI}"]`)).toBeNull()
  })

  test("shows a satellite focused from the keyboard", async () => {
    mocks.layout = ON_DEMAND
    await atRest()
    await tabIn()
    await key("ArrowRight")
    expect(focusedNode()).toBe(BSDE)
    expect(opacity(nodeOf(ANI))).toBe(1)
    await key("ArrowDown")
    expect(focusedNode()).toBe(ANI)
    expect(opacity(nodeOf(ANI))).toBe(1)
  })

  test("draws no spoke at rest, but the hovered node's to the focus", async () => {
    mocks.layout = ON_DEMAND
    await atRest()
    const spoke = () =>
      Number(
        host
          .querySelector(`[data-link="${DJONI}->${BSDE}"]`)
          ?.getAttribute("stroke-opacity")
      )
    expect(spoke()).toBe(0)
    await at("pointermove", onScreen(nodeOf(BSDE)))
    expect(spoke()).toBeGreaterThan(0.5)
  })

  test("marks a holder move on its dot with its own glyph", async () => {
    await render(true)
    const marks = [...host.querySelectorAll<SVGElement>("[data-move]")]
    // TRUE, which DJONI left; BSDE is unchanged.
    expect(marks.map((el) => el.dataset["move"])).toEqual([TRUE])
    expect(marks[0]?.querySelector("circle")?.getAttribute("stroke")).toBe(
      "var(--semantic-down)"
    )
    expect(marks[0]?.querySelector("path")?.getAttribute("d")).toBeTruthy()
    // Up and right of its dot, in px.
    const dot = onScreen(nodeOf(TRUE))
    const mark = viewBoxOf(marks[0] ?? null)
    expect(drawn().x + mark.x).toBeGreaterThan(dot.x)
    expect(drawn().y + mark.y).toBeLessThan(dot.y)
  })

  test("rings the focus in Teal, and what the pointer is on", async () => {
    await render(true)
    expect(
      nodeOf(DJONI).querySelector('[stroke="var(--accent-primary)"]')
    ).not.toBeNull()
    expect(
      nodeOf(BSDE).querySelector('[stroke="var(--accent-primary)"]')
    ).toBeNull()
    expect(host.querySelector("[data-ring]")?.getAttribute("stroke")).toBe(
      "var(--accent-primary)"
    )
  })
})
