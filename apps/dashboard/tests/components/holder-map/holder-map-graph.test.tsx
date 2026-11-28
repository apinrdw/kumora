// @vitest-environment happy-dom
import { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { HolderMapGraph } from "@/components/holder-map/holder-map-graph"
import { HolderKey } from "@/domain/holdings"
import { holderMapView } from "@/lib/holder-map"
import type { MapNode, Refocus } from "@/lib/holder-map-graph"
import { fitExtent, type Layout } from "@/lib/holder-map-layout"

import {
  holdFrames,
  passes,
  prefersReducedMotion,
  releaseFrames,
} from "./motion"

// The layout the worker would give, set below: the focus at the centre,
// each other node further out to the right.
const mocks = vi.hoisted((): { layout: Layout | undefined } => ({
  layout: { positions: {} },
}))

vi.mock("@/components/holder-map/use-holder-map-layout", () => ({
  useHolderMapLayout: () => mocks.layout,
}))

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

// The viewport the map is drawn at, as its world's transform.
const drawn = () => {
  const style = host
    .querySelector('[data-slot="holder-map-canvas-world"]')
    ?.getAttribute("style")
  const [x, y, zoom] = [
    ...(style?.matchAll(/(?:translate\(|px,\s*|scale\()(-?[\d.e-]+)/g) ?? []),
  ].map(([, value]) => Number(value))
  return { x, y, zoom }
}

// What of the layout the map last showed, side to side or top to bottom.
const fitted = (shown: ReadonlyArray<MapNode>) => {
  const extent = Effect.runSync(fitExtent(mocks.layout ?? LAYOUT, shown))
  const zoom = Math.min(
    width / (extent.right - extent.left),
    HEIGHT / (extent.bottom - extent.top)
  )
  return {
    x: width / 2 - ((extent.left + extent.right) / 2) * zoom,
    y: HEIGHT / 2 - ((extent.top + extent.bottom) / 2) * zoom,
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
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 0, width, HEIGHT)
  )
})
afterEach(async () => {
  onRefocus.mockClear()
  await act(async () => root.unmount())
  host.remove()
  releaseFrames()
})

const onRefocus = vi.fn<(refocus: Refocus) => void>()

// Rendered again into the same map when called again.
const render = (
  showOffList: boolean,
  graphFocus: typeof focus = focus,
  searched?: string
) =>
  act(async () =>
    root.render(
      graphFocus && (
        <HolderMapGraph
          focus={graphFocus}
          showOffList={showOffList}
          onRefocus={onRefocus}
          searched={searched}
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

const DJONI = "holder:DJONI"
const BSDE = "stock:BSDE"
const TRUE = "stock:TRUE"

const nodeOf = (id: string) => {
  const el = host.querySelector<SVGElement>(`[data-node="${id}"]`)
  if (el === null) throw new Error(`no node ${id}`)
  return el
}
// Where an element is drawn in the frame, in px, and at what scale: its place
// under the world's transform.
const onScreen = (el: Element | null) => {
  const [, x, y, scale] =
    /translate\((\S+) (\S+)\) scale\((\S+)\)/.exec(
      el?.getAttribute("transform") ?? ""
    ) ?? []
  const { x: left, y: top, zoom } = drawn()
  return {
    x: left + Number(x) * zoom,
    y: top + Number(y) * zoom,
    scale: Number(scale) * zoom,
  }
}
const radiusOf = (id: string) =>
  Number(nodeOf(id).querySelector("circle")?.getAttribute("r"))
// The codes or labels shown, by node.
const shownTexts = (kind: "code" | "label") =>
  [...host.querySelectorAll<SVGElement>(`[data-${kind}]`)]
    .filter((el) => el.getAttribute("display") !== "none")
    .map((el) => el.dataset[kind])
// A pointer or click at (x, y) in the frame, which is at the page's origin.
const at = (
  type: "pointermove" | "click",
  { x, y }: { x: number; y: number }
) =>
  act(async () => {
    const init = { bubbles: true, clientX: x, clientY: y, detail: 1 }
    host
      .querySelector('svg[role="group"]')
      ?.dispatchEvent(
        type === "click"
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

describe("HolderMapGraph's drawing", () => {
  test("is one group named by what it draws, its nodes named by their tooltips", async () => {
    await render(true)
    const svg = host.querySelector('svg[role="group"]')
    expect(svg?.getAttribute("aria-label")).toBe(
      "Holder map of DJONI: 1 stock and 1 Off list. The tables below list each."
    )
    expect(nodeOf(BSDE).getAttribute("role")).toBe("button")
    expect(nodeOf(BSDE).getAttribute("aria-label")).toBe(
      "BSDE, 2.00% held by DJONI, Unchanged"
    )
  })

  test("keeps the dots' smallest sizes, texts and links in px as the map zooms", async () => {
    await render(true)
    for (let zoom = 0; zoom < 12; zoom++) await press("Zoom out")
    expect(drawn().zoom).toBeLessThan(0.1)
    expect(radiusOf(BSDE)).toBe(13)
    expect(onScreen(nodeOf(BSDE)).scale).toBeCloseTo(1)
    expect(
      onScreen(host.querySelector(`[data-label="${DJONI}"]`)).scale
    ).toBeCloseTo(1)
    const widths = [...host.querySelectorAll("[data-link]")].map((el) => [
      el.getAttribute("stroke-width"),
      el.getAttribute("vector-effect"),
    ])
    expect(widths).toEqual([
      ["1", "non-scaling-stroke"],
      ["0.5", "non-scaling-stroke"],
    ])
    // The focus's dot is too small for its type, a stock's never for its code.
    expect(shownTexts("code")).toEqual([BSDE, TRUE])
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

  test("links each node from end to end", async () => {
    await render(true)
    const { x } = LAYOUT.positions[BSDE] ?? {}
    expect(
      host.querySelector(`[data-link="${DJONI}->${BSDE}"]`)?.getAttribute("d")
    ).toBe(`M0 0L${x} 0`)
  })
})

describe("HolderMapGraph under the mouse", () => {
  test("shows the nearest node's tooltip within 48 px of its dot", async () => {
    await render(true)
    const { x, y } = onScreen(nodeOf(TRUE))
    const edge = { x, y: y + radiusOf(TRUE) }
    await at("pointermove", { ...edge, y: edge.y + 47 })
    expect(tooltip()).toContain("TRUE")
    await at("pointermove", { ...edge, y: edge.y + 49 })
    expect(tooltip()).toBeUndefined()
  })

  test("labels and rings a node with no code while it is hovered", async () => {
    const bare = focus && {
      ...focus,
      graph: {
        ...focus.graph,
        nodes: nodes.map((node) =>
          node.id === TRUE ? { ...node, inside: undefined } : node
        ),
      },
    }
    await render(true, bare)
    const ring = () => host.querySelector("[data-ring]")
    expect(shownTexts("label")).toEqual([DJONI])
    expect(ring()?.getAttribute("display")).toBe("none")
    await at("pointermove", onScreen(nodeOf(TRUE)))
    expect(shownTexts("label")).toEqual([DJONI, TRUE])
    expect(ring()?.getAttribute("transform")).toBe(
      nodeOf(TRUE).getAttribute("transform")
    )
    await at("pointermove", { x: 1, y: 1 })
    expect(shownTexts("label")).toEqual([DJONI])
    expect(ring()?.getAttribute("display")).toBe("none")
  })

  test("refocuses on a node clicked, and not on the focus or empty space", async () => {
    await render(true)
    await at("click", onScreen(nodeOf(DJONI)))
    await at("click", { x: 1, y: 1 })
    expect(onRefocus).not.toHaveBeenCalled()
    await at("click", onScreen(nodeOf(BSDE)))
    expect(onRefocus.mock.calls).toEqual([[{ stock: "BSDE" }]])
  })

  test("labels the node a search picked, whatever it prints", async () => {
    await render(true, focus, BSDE)
    expect(shownTexts("label")).toContain(BSDE)
    await render(true)
    expect(shownTexts("label")).not.toContain(BSDE)
  })
})

describe("HolderMapGraph's keyboard", () => {
  test("is one tab stop, the focus's node first", async () => {
    await render(true)
    const stops = host.querySelectorAll('[data-node][tabindex="0"]')
    expect(stops).toHaveLength(1)
    await tabIn()
    expect(focusedNode()).toBe(DJONI)
  })

  test("moves by where the nodes are, with the tooltip on the one focused", async () => {
    mocks.layout = {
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

  test("refocuses on the node focused with Enter or Space, and not on the focus", async () => {
    await render(true)
    await tabIn()
    await key("Enter")
    expect(onRefocus).not.toHaveBeenCalled()
    await key("ArrowRight")
    await key("Enter")
    await key(" ")
    expect(onRefocus.mock.calls).toEqual([
      [{ stock: "BSDE" }],
      [{ stock: "BSDE" }],
    ])
  })

  test("reveals the node focused, and zooms and fits from it", async () => {
    await render(true)
    await tabIn()
    for (let zoom = 0; zoom < 4; zoom++) await key("+")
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
})

describe("HolderMapGraph's eases", () => {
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
    mocks.layout = { positions: { ...LAYOUT.positions } }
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
      expect(onScreen(nodeOf(BSDE)).scale).toBeCloseTo(1)
      expect(
        onScreen(host.querySelector(`[data-label="${DJONI}"]`)).scale
      ).toBeCloseTo(1)
      const node = nodes.find(({ id }) => id === BSDE)
      expect(radiusOf(BSDE)).toBeCloseTo(
        Math.max(13, (node?.radius ?? NaN) * zoom)
      )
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
  gap: false,
})
const bsde = Effect.runSync(
  holderMapView({
    day: WibDate.make("2026-11-20"),
    month: WibDate.make("2026-10-30"),
    refused: undefined,
    days: [WibDate.make("2026-11-20")],
    focus: {
      kind: "stock",
      code: StockCode.make("BSDE"),
      issuerName: "BSDE",
    },
    links: ["DJONI", "ANI"].map(bsdeHolder),
    hops: [],
    custodians: [],
    issuers: [],
    offList: [],
    offListCut: false,
    mostHeld: [],
  })
).focus
const BSDE_LAYOUT: Layout = {
  positions: {
    [BSDE]: { x: 0, y: 0 },
    [DJONI]: { x: 0, y: 200 },
    [ANI]: { x: 0, y: -200 },
  },
}

describe("HolderMapGraph's morph", () => {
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
    const [, x, y] =
      /translate\((\S+) (\S+)\)/.exec(
        nodeOf(id).getAttribute("transform") ?? ""
      ) ?? []
    return { x: Number(x), y: Number(y) }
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
    expect(labelOf()).toContain("Holder map of DJONI")
    expect(
      host.querySelector('svg[role="group"]')?.getAttribute("aria-busy")
    ).toBe("true")
    expect(drawn()).toEqual(before)
    await key("Enter")
    await key(" ")
    await at("click", onScreen(nodeOf(TRUE)))
    expect(onRefocus).not.toHaveBeenCalled()
    // It can still be moved round.
    await press("Zoom in")
    await pass(1_000)
    expect(drawn().zoom).toBeCloseTo(before.zoom * 1.5)
    await key("ArrowRight")
    expect(focusedNode()).toBe(TRUE)

    await laidOut()
    expect(labelOf()).toContain("Holder map of BSDE")
    expect(
      host.querySelector('svg[role="group"]')?.hasAttribute("aria-busy")
    ).toBe(false)
    await pass(1_000)
    await at("click", onScreen(nodeOf(ANI)))
    expect(onRefocus.mock.calls).toEqual([[{ holder: "ANI" }]])
  })

  test("glides the nodes of both with their link, fading the rest out and in", async () => {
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
    expect(placeOf(ANI)).toEqual(BSDE_LAYOUT.positions[ANI])
    expect(opacityOf(linkEl(`${BSDE}->${DJONI}`))).toBe(1)
    expect(opacityOf(linkEl(`${BSDE}->${ANI}`))).toBe(0)
    // TRUE is a node no longer, only drawn.
    expect(host.querySelector(`[data-node="${TRUE}"]`)).toBeNull()
    expect(leaving("node")).toHaveLength(1)
    expect(leaving("link")).toHaveLength(1)
    const gone = `translate(${LAYOUT.positions[TRUE]?.x} 0)`

    for (let frame = 0; frame < 4; frame++) {
      await pass(32)
      const [from, to] = [placeOf(BSDE), placeOf(DJONI)]
      expect(from.x).toBeGreaterThan(0)
      expect(from.x).toBeLessThan(x)
      expect(to.y).toBeGreaterThan(0)
      expect(to.y).toBeLessThan(200)
      expect(linkEl(`${BSDE}->${DJONI}`)?.getAttribute("d")).toBe(
        `M${from.x} ${from.y}L${to.x} ${to.y}`
      )
      expect(opacityOf(linkEl(`${BSDE}->${DJONI}`))).toBe(1)
      const inBy = opacityOf(nodeOf(ANI)) ?? NaN
      expect(inBy).toBeGreaterThan(0)
      expect(inBy).toBeLessThan(1)
      expect(opacityOf(linkEl(`${BSDE}->${ANI}`))).toBe(inBy)
      const [dot] = leaving("node")
      expect(dot?.getAttribute("transform")).toContain(gone)
      for (const kind of ["node", "code", "label", "link"] as const)
        expect(opacityOf(leaving(kind)[0])).toBeCloseTo(1 - inBy)
      // Its link stays on the node it is drawn to.
      expect(leaving("link")[0]?.getAttribute("d")).toBe(
        `M${to.x} ${to.y}L${LAYOUT.positions[TRUE]?.x} 0`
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
        for (const kind of KINDS)
          expect(opacityOf(leaving(kind)[0])).toBe(shown)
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
      expect(onRefocus.mock.calls).toEqual([[{ stock: "BSDE" }]])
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

describe("HolderMapGraph's morph of a hub", () => {
  beforeEach(() => {
    holdFrames()
  })

  // DJONI's map with `size` nodes in all.
  const hub = (size: number) =>
    focus && {
      ...focus,
      graph: {
        ...focus.graph,
        links: [],
        nodes: Array.from({ length: size }, (_, n) => {
          const node = nodes[n] ?? nodes[1]
          if (node === undefined) throw new Error("no nodes")
          return n < nodes.length ? node : { ...node, id: `stock:${n}` }
        }),
      },
    }
  const layoutOf = (of: typeof focus, y: number): Layout => ({
    positions: Object.fromEntries(
      (of?.graph.nodes ?? []).map(({ id }, n) => [id, { x: 10 * n, y }])
    ),
  })
  const y = () =>
    Number(
      /translate\(\S+ (\S+)\)/.exec(
        nodeOf(DJONI).getAttribute("transform") ?? ""
      )?.[1]
    )

  test.for([
    [1_000, 3, 0],
    [1_001, 3, 500],
    [3, 1_001, 500],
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

  // DJONI's map with `size` nodes drawn, TRUE on the Off list.
  test.for([
    [1_000, 0],
    [1_001, 1],
  ] as const)(
    "the Off list toggle of %i nodes starts at %i, and its refit eases",
    { timeout: 20_000 },
    async ([size, start]) => {
      const whole = hub(size)
      const hidden = (whole?.graph.nodes ?? []).filter(
        ({ offList }) => !offList
      )
      // Far out, so the toggle refits.
      mocks.layout = {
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
      expect(drawn().zoom).toBe(zoom)
      await act(async () => {
        passes(16)
      })
      await act(async () => {
        passes(64)
      })
      const end = fitted(whole?.graph.nodes ?? []).zoom
      expect(drawn().zoom).toBeLessThan(zoom)
      expect(drawn().zoom).toBeGreaterThan(end)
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
