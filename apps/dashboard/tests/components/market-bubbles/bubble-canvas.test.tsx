// @vitest-environment happy-dom
import { StockCode, type SectorName } from "@workspace/relay"
import { Effect } from "effect"
import { act, createRef } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import {
  BubbleCanvas,
  type BubbleMapHandle,
} from "@/components/market-bubbles/bubble-canvas"
import type { BubbleFigures } from "@/lib/bubbles"
import { DEFAULT_VIEW } from "@/lib/market-bubbles-search"

// How far to the right of its pack the next one puts every sector, in px.
let shift = 0
vi.mock(import("@/lib/bubble-sectors"), async (load) => {
  const real = await load()
  return {
    ...real,
    packSectors: (...given) =>
      Effect.map(real.packSectors(...given), (circles) =>
        circles.map((circle) => ({ ...circle, x: circle.x + shift }))
      ),
  }
})

Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  __UI_SDK_STRICT__: true,
})

// The frame's place on the page, so a pointer's page point isn't its point
// on the canvas.
const FRAME = { left: 10, top: 20, width: 800, height: 600 }
let canvasAt = { x: FRAME.left, y: FRAME.top }
const RING = "rgb(1, 2, 3)"

// What the canvas was last told to stroke, in the ring's colour.
let rings: Array<{ x: number; y: number; r: number }> = []
let boxRings = 0
// Every stroke so far that a blurred shadow was cast from, and the radius of
// the last circle filled.
let blurred = 0
let filled = 0
// How often it was painted.
let paints = 0
// The logos on it.
let logosDrawn = 0
// The text it was last told to write, and a glyph's width as it measures one.
let written: Array<string> = []
let glyph = 6
// The page's fonts, which happy-dom doesn't have: their loading events.
let fonts: EventTarget

const surfaceContext = () => {
  let arc = { x: 0, y: 0, r: 0 }
  let boxed = false
  const held: Record<string, unknown> = {
    strokeStyle: "",
    clearRect: () => {
      paints++
      logosDrawn = 0
      rings = []
      boxRings = 0
      written = []
    },
    beginPath: () => {
      boxed = false
    },
    arc: (x: number, y: number, r: number) => {
      arc = { x, y, r }
    },
    roundRect: () => {
      boxed = true
    },
    fill: () => {
      filled = arc.r
    },
    stroke: () => {
      if (Number(held["shadowBlur"] ?? 0) > 0) blurred++
      if (held["strokeStyle"] !== RING) return
      if (boxed) boxRings++
      else rings.push(arc)
    },
    fillText: (text: string) => {
      written.push(text)
    },
    drawImage: () => {
      logosDrawn++
    },
    measureText: (text: string) => ({ width: text.length * glyph }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
  }
  return new Proxy(held, {
    get: (target, name: string) => target[name] ?? (() => undefined),
  })
}

const figuresOf = (
  code: string,
  size: number,
  more: Partial<BubbleFigures> = {}
): BubbleFigures => ({
  code: StockCode.make(code),
  value: size * 1e9,
  volume: 1_000,
  frequency: 20,
  buyValue: size * 1e9,
  sellValue: 0,
  buySellDelta: 100,
  change: 1.5,
  dayChange: -2,
  last: 9_000,
  size: size * 1e9,
  ...more,
})

const SECTORS: ReadonlyArray<readonly [string, SectorName]> = [
  ["AAAA", "Energy"],
  ["BBBB", "Energy"],
  ["CCCC", "Financials"],
  ["DDDD", "Financials"],
]
const sectorsOf = (pairs: typeof SECTORS) =>
  new Map(
    pairs.map(([code, sector]) => [StockCode.make(code), sector] as const)
  )

const MARKET = [
  figuresOf("AAAA", 100),
  figuresOf("CCCC", 60),
  figuresOf("BBBB", 30),
  figuresOf("DDDD", 10),
]

const onPick = vi.fn<(code: StockCode) => void>()
const onPickSector = vi.fn<(sector: SectorName) => void>()
const openTab = vi.fn<typeof window.open>()

// Whether the person asks for reduced motion.
let reduced = false

// Tells the map's ResizeObserver that the canvas has another size.
let resized = () => {}

// Tells the map's IntersectionObserver whether the canvas is near the screen.
let tellNear = (_near: boolean) => {}
// The canvas scrolled far under the screen, and the observer told so.
const scrollAway = () => {
  canvasAt = { x: FRAME.left, y: 5_000 }
  tellNear(false)
}

let root: Root
let host: HTMLElement

const draw = (
  bubbles: ReadonlyArray<BubbleFigures> = MARKET,
  more: Partial<Parameters<typeof BubbleCanvas>[0]> = {}
) =>
  act(async () =>
    root.render(
      <BubbleCanvas
        bubbles={bubbles}
        view={DEFAULT_VIEW}
        sectors={sectorsOf(SECTORS)}
        hrefOf={(code) => `/market-ocean?code=${code}`}
        onPick={onPick}
        onPickSector={onPickSector}
        {...more}
      />
    )
  )

const frames = (count: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(16 * count)
  })

// At rest, its links' places refreshed by a recompute.
const settle = async (bubbles?: ReadonlyArray<BubbleFigures>) => {
  await frames(400)
  await draw(bubbles && [...bubbles])
}

const frame = () => host.querySelector<HTMLElement>("[role=group]")!
const surface = () => host.querySelector("canvas")!
const link = (code: string) =>
  host.querySelector<HTMLElement>(`a[data-node="${code}"]`)!
const nameOf = (code: string) => link(code).querySelector("title")?.textContent
const label = (sector: string) =>
  host.querySelector<HTMLButtonElement>(`button[data-node="${sector}"]`)!
const focused = () =>
  document.activeElement?.getAttribute("data-node") ??
  document.activeElement?.getAttribute("role") ??
  null

// Where a node was placed, in the frame.
const placeOf = (el: HTMLElement) => {
  const points = el.querySelector("polyline")?.getAttribute("points")
  if (points) {
    const [left = 0, top = 0, right = 0, bottom = 0] = points
      .split(" ")
      .map(Number)
    const [width, height] = [right - left, bottom - top]
    return { x: left + width / 2, y: top + height / 2, width, height }
  }
  const [left = 0, top = 0, width = 0, height = 0] = [
    el.style.left,
    el.style.top,
    el.style.width,
    el.style.height,
  ].map(Number.parseFloat)
  return { x: left + width / 2, y: top + height / 2, width, height }
}

const tip = () =>
  document.querySelector<HTMLElement>("[role=tooltip][data-open]")
const tipOf = () => tip()?.getAttribute("aria-label") ?? null

const point = (
  type: string,
  at: { x: number; y: number },
  init: PointerEventInit = {}
) =>
  act(async () => {
    surface().dispatchEvent(
      new PointerEvent(type, {
        pointerId: 1,
        isPrimary: true,
        pointerType: "mouse",
        button: type === "pointermove" ? -1 : 0,
        buttons: type === "pointerup" ? 0 : 1,
        clientX: FRAME.left + at.x,
        clientY: FRAME.top + at.y,
        bubbles: true,
        cancelable: true,
        ...init,
      })
    )
  })

const click = async (
  at: { x: number; y: number },
  init: PointerEventInit = {}
) => {
  await point("pointerdown", at, init)
  await point("pointerup", at, init)
}
const TOUCH: PointerEventInit = { pointerType: "touch" }

const press = (key: string, init: KeyboardEventInit = {}) =>
  act(async () => {
    const on = document.activeElement ?? document.body
    const event = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    })
    on.dispatchEvent(event)
    // What a browser does with Enter on a link or a button.
    if (key === "Enter" && !event.defaultPrevented)
      on.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, ...init })
      )
  })
const focus = (el: HTMLElement) => act(async () => el.focus())

beforeEach(async () => {
  vi.stubGlobal("open", openTab)
  reduced = false
  shift = 0
  glyph = 6
  fonts = new EventTarget()
  Object.defineProperty(document, "fonts", { value: fonts, configurable: true })
  canvasAt = { x: FRAME.left, y: FRAME.top }
  resized = () => {}
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly told: () => void) {}
      observe(on: Element) {
        if (on === host.querySelector("canvas")) resized = this.told
      }
      unobserve() {}
      disconnect() {}
    }
  )
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(told: (entries: ReadonlyArray<object>) => void) {
        tellNear = (isIntersecting) => told([{ isIntersecting }])
      }
      observe() {}
      disconnect() {}
    }
  )
  vi.spyOn(window, "matchMedia").mockImplementation(
    (media) =>
      ({
        media,
        get matches() {
          return reduced && media === "(prefers-reduced-motion: reduce)"
        },
      }) as MediaQueryList
  )
  vi.spyOn(Math, "random").mockReturnValue(0.3)
  document.documentElement.style.setProperty("--bubble-ring", RING)
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    surfaceContext as never
  )
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(
    FRAME.width
  )
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(
    FRAME.height
  )
  vi.spyOn(
    HTMLCanvasElement.prototype,
    "getBoundingClientRect"
  ).mockImplementation(
    () => new DOMRect(canvasAt.x, canvasAt.y, FRAME.width, FRAME.height)
  )
  Element.prototype.setPointerCapture = () => undefined
  Element.prototype.hasPointerCapture = () => true
  Element.prototype.releasePointerCapture = () => undefined
  vi.useFakeTimers({
    toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"],
  })
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  await draw()
  await settle()
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  Reflect.deleteProperty(document, "fonts")
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe("the nodes", () => {
  test("the frame is a group named by its count, its canvas hidden", () => {
    expect(frame().getAttribute("aria-label")).toBe("Market map: 4 stock codes")
    expect(surface().getAttribute("aria-hidden")).toBe("true")
  })

  test("each bubble is a link to its code, named by it and its figures", async () => {
    expect(link("AAAA").getAttribute("href")).toBe("/market-ocean?code=AAAA")
    expect(nameOf("AAAA")).toBe(
      "AAAA −2.00%, Price 9,000, Value (5m) Rp100.00 B, Volume 1,000 lots, Frequency 20, Buy/Sell delta +100.00%, Change (5m) +1.50%"
    )
    await draw([figuresOf("AAAA", 200), ...MARKET.slice(1)])
    expect(nameOf("AAAA")).toContain("Rp200.00 B")
  })

  test("each sector is a group named by its name, total and %, with a label button", () => {
    const group = link("AAAA").closest("[role=group]")!
    expect(group.getAttribute("aria-label")).toBe(
      "Energy, Rp130.00 B, +100.00%"
    )
    expect(group.contains(link("BBBB"))).toBe(true)
    expect(group.contains(link("CCCC"))).toBe(false)
    expect(group.contains(label("Energy"))).toBe(true)
    expect(label("Energy").getAttribute("aria-label")).toBe("Energy")
  })

  test("a recompute places each node where it is drawn", () => {
    const large = placeOf(link("AAAA"))
    expect(large.width).toBeGreaterThan(placeOf(link("DDDD")).width)
    expect(placeOf(label("Energy")).y).toBeLessThan(large.y)
    expect(placeOf(label("Energy")).width).toBeGreaterThan(0)
  })

  test("the smallest bubble grows to the Size metric's three lines when the metric changes", async () => {
    // At Value's floor, about 42.4 px across its radius.
    const value = placeOf(link("DDDD")).width / 2
    expect(value).toBeCloseTo(42.4, 0)
    // Frequency's figures, such as 999.99 K trades, are wider than rupiah's.
    const freq = { view: { ...DEFAULT_VIEW, size: "freq" } } as const
    await draw(MARKET, freq)
    await frames(400)
    // A recompute places the links where the bubbles came to rest.
    await draw(MARKET, freq)
    expect(placeOf(link("DDDD")).width / 2).toBeGreaterThan(value + 5)
  })

  test("a code that leaves takes its link, and its sector its group", async () => {
    await draw(MARKET.slice(0, 1))
    expect(host.querySelectorAll("a")).toHaveLength(1)
    expect(label("Financials")).toBeNull()
  })
})

describe("the drawing", () => {
  test("a large bubble's light reaches past its rim, with no blurred stroke", async () => {
    const codes = Array.from({ length: 100 }, (_, i) =>
      String.fromCharCode(65, 65 + Math.floor(i / 26), 65 + (i % 26), 65)
    )
    const market = codes.map((code, i) => figuresOf(code, 100 + i))
    const sectors = sectorsOf(codes.map((code) => [code, "Energy"]))
    await draw(market, { sectors })
    await frames(400)
    await draw([...market], { sectors })
    blurred = 0
    await frames(60)
    expect(written).toContain("Energy")
    // The largest is drawn last.
    expect(filled).toBeGreaterThan(placeOf(link(codes[99]!)).width / 2 + 1)
    expect(blurred).toBe(0)
  })

  test("the canvas takes up the pixel ratio of the screen its window moves to", async () => {
    expect(surface().width).toBe(800)
    vi.stubGlobal("devicePixelRatio", 2)
    await frames(1)
    expect([surface().width, surface().height]).toEqual([1600, 1200])
    // No sharper than 2, and back.
    vi.stubGlobal("devicePixelRatio", 3)
    await frames(1)
    expect(surface().width).toBe(1600)
    vi.stubGlobal("devicePixelRatio", 1)
    await frames(1)
    expect(surface().width).toBe(800)
  })
})

describe("off the screen", () => {
  test("it paints nothing, until the frame that brings it back", async () => {
    scrollAway()
    await frames(1)
    paints = 0
    await frames(60)
    expect(paints).toBe(0)
    // Scrolled back to: the observer is told only after that frame.
    canvasAt = { x: FRAME.left, y: 700 }
    await frames(1)
    expect(paints).toBe(1)
    tellNear(true)
    await frames(10)
    expect(paints).toBe(11)
  })

  test("its links and labels still go where the bubbles are, and the search counts them", async () => {
    scrollAway()
    await draw(MARKET, { search: "DD" })
    await frames(10)
    expect(surface().dataset["matches"]).toBe("1")
    const before = placeOf(link("DDDD"))
    // DDDD grows, and takes its sector's label with it to a new one.
    const market = [...MARKET.slice(0, 3), figuresOf("DDDD", 80)]
    const more = {
      search: "A",
      sectors: sectorsOf([...SECTORS, ["DDDD", "Technology"]]),
    }
    await draw(market, more)
    paints = 0
    await frames(400)
    await draw([...market], more)
    expect(paints).toBe(0)
    expect(surface().dataset["matches"]).toBe("1")
    const after = placeOf(link("DDDD"))
    expect(after.width).toBeGreaterThan(before.width)
    const labelled = placeOf(label("Technology"))
    expect(Math.abs(labelled.x - after.x)).toBeLessThan(2)
    expect(labelled.y).toBeLessThan(after.y - after.height / 2)
  })

  // The Snapshot button, pressed by a key with the map scrolled away.
  test.each([
    ["moving", false],
    ["under reduced motion", true],
  ])(
    "what a snapshot reads is painted for it, once: %s",
    async (_motion, still) => {
      reduced = still
      const ref = createRef<BubbleMapHandle>()
      await draw(MARKET, { ref })
      scrollAway()
      await frames(1)
      // DDDD leaves unseen, and has shrunk out by the time it is asked for.
      await draw(MARKET.slice(0, 3), { ref })
      await frames(100)
      expect(written).toContain("DDDD")
      paints = 0
      expect(ref.current?.painted()).toBe(surface())
      expect(paints).toBe(1)
      expect(written).toContain("AAAA")
      expect(written).not.toContain("DDDD")
      await frames(10)
      expect(paints).toBe(1)
    }
  )
})

// Seconds in which nothing trades: each brings a recompute of the same figures.
const closedSeconds = async (
  count: number,
  bubbles: ReadonlyArray<BubbleFigures> = MARKET,
  more: Partial<Parameters<typeof BubbleCanvas>[0]> = {}
) => {
  for (let second = 0; second < count; second++) {
    await draw(
      bubbles.map((bubble) => ({ ...bubble })),
      more
    )
    await frames(60)
  }
}

describe("when nothing trades", () => {
  test("it paints for ten seconds, then nothing, until a new figure", async () => {
    await draw([figuresOf("AAAA", 90), ...MARKET.slice(1)])
    await frames(1)
    await draw()
    paints = 0
    await closedSeconds(9)
    expect(paints).toBe(540)
    await closedSeconds(3)
    paints = 0
    await closedSeconds(5)
    expect(paints).toBe(0)
    // A trade: DDDD grows, and is still growing some frames later.
    const more = { search: "DDDD" }
    const before = placeOf(link("DDDD")).width / 2
    await draw([...MARKET.slice(0, 3), figuresOf("DDDD", 80)], more)
    await frames(2)
    expect(paints).toBe(2)
    expect(rings[0]!.r).toBeGreaterThan(before)
    await frames(60)
    expect(paints).toBe(62)
  })

  test("a figure that changes a sector's label alone shows within two frames", async () => {
    await closedSeconds(12)
    paints = 0
    // Coloured by Buy/Sell delta: the bubble's own is as it was.
    await draw([
      figuresOf("AAAA", 100, { buyValue: 60e9, sellValue: 40e9 }),
      ...MARKET.slice(1),
    ])
    await frames(2)
    expect(paints).toBe(2)
    expect(written.some((text) => text.includes("+38.46%"))).toBe(true)
  })

  test("at rest, whatever else a frame shows is painted, and it rests again", async () => {
    // The same props: only new ones are a recompute.
    const ref = createRef<BubbleMapHandle>()
    let props = { ref, sectors: sectorsOf(SECTORS), view: DEFAULT_VIEW }
    const show = (more: Partial<Parameters<typeof BubbleCanvas>[0]>) => {
      props = { ...props, ...more } as typeof props
      return draw(MARKET, props)
    }
    await show({})
    const at = placeOf(link("AAAA"))
    const far = { x: at.x + 60, y: at.y + 60 }
    const changes: ReadonlyArray<readonly [string, () => unknown]> = [
      ["search", () => show({ search: "AAAA" })],
      ["selected", () => show({ selected: StockCode.make("CCCC") })],
      ["a label's focus", () => focus(label("Energy"))],
      ["hover", () => point("pointermove", at, { buttons: 0 })],
      ["resize", () => resized()],
      ["ratio", () => vi.stubGlobal("devicePixelRatio", 2)],
      ["font", () => fonts.dispatchEvent(new Event("loadingdone"))],
      [
        "lost canvas",
        () => surface().dispatchEvent(new Event("contextrestored")),
      ],
      [
        "drag",
        async () => {
          await point("pointerdown", at)
          await point("pointermove", far)
        },
      ],
      ["release", () => point("pointerup", far)],
      [
        "a drag and its release within a frame",
        async () => {
          await point("pointerdown", at, TOUCH)
          await point("pointermove", far, TOUCH)
          await point("pointerup", far, TOUCH)
        },
      ],
      ["snapshot", () => ref.current?.painted()],
      ["reduced motion", () => (reduced = true)],
      ["and back", () => (reduced = false)],
    ]
    const rested: Array<readonly [string, number]> = []
    const shown: Array<readonly [string, boolean]> = []
    for (const [change, make] of changes) {
      await frames(700)
      paints = 0
      await frames(60)
      rested.push([change, paints])
      await make()
      // ui-sdk hands on a drag's move a frame later.
      await frames(2)
      shown.push([change, paints > 0])
    }
    expect(rested).toEqual(changes.map(([change]) => [change, 0]))
    expect(shown).toEqual(changes.map(([change]) => [change, true]))
  })

  test("after a minute's rest a hover leaves the bubbles where they are", async () => {
    const more = { search: "AAAA" }
    await closedSeconds(72, MARKET, more)
    const before = rings[0]!
    await point("pointermove", before, { buttons: 0 })
    await frames(180)
    const after = rings.at(-1)!
    expect(after.r).toBeGreaterThan(before.r)
    expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(2)
  })

  // A crowd whose bubbles never settle: any frame that steps them moves some.
  describe("in a crowd", () => {
    const codes = Array.from({ length: 200 }, (_, i) =>
      String.fromCharCode(65, 65 + Math.floor(i / 26), 65 + (i % 26), 65)
    )
    const crowd = codes.map((code, i) => figuresOf(code, 1 + (i % 7) * 10))
    const sectors = sectorsOf(
      codes.map((code, i) => [code, SECTORS[i % 4]![1]])
    )
    // The last code is a small bubble, with neighbours all round.
    const small = codes[196]!
    const show = (more: Partial<Parameters<typeof BubbleCanvas>[0]> = {}) =>
      draw(
        crowd.map((figures) => ({ ...figures })),
        { sectors, ...more }
      )
    // Where a recompute of the same figures finds every bubble.
    const places = async (
      more: Partial<Parameters<typeof BubbleCanvas>[0]> = {}
    ) => {
      await show(more)
      return codes.map((code) => placeOf(link(code)))
    }
    const furthest = (
      from: Awaited<ReturnType<typeof places>>,
      to: Awaited<ReturnType<typeof places>>
    ) =>
      Math.max(
        ...from.map(({ x, y }, at) => Math.hypot(to[at]!.x - x, to[at]!.y - y))
      )
    const hover = (at: { x: number; y: number }) =>
      point("pointermove", at, { buttons: 0 })
    const paintsIn = async (count: number) => {
      paints = 0
      await frames(count)
      return paints
    }

    beforeEach(async () => {
      await show()
      await frames(1_500)
    })

    test("at rest, what is only marked is painted and moves no bubble", async () => {
      const changes: ReadonlyArray<
        readonly [
          string,
          Partial<Parameters<typeof BubbleCanvas>[0]>,
          () => unknown,
        ]
      > = [
        ["hover", {}, () => hover(placeOf(link(small)))],
        ["leave", {}, () => point("pointerleave", { x: 0, y: 0 })],
        ["a bubble's focus", {}, () => focus(link(small))],
        ["a label's focus", {}, () => focus(label("Energy"))],
        ["blur", {}, () => act(async () => label("Energy").blur())],
        // As a logo that the grown bubble has room for comes.
        ["an arrival", {}, () => fonts.dispatchEvent(new Event("loadingdone"))],
        ["search", { search: "AAA" }, () => show({ search: "AAA" })],
        [
          "selected",
          { search: "AAA", selected: StockCode.make(small) },
          () => show({ search: "AAA", selected: StockCode.make(small) }),
        ],
      ]
      const before = await places()
      expect(await paintsIn(60)).toBe(0)
      for (const [change, more, make] of changes) {
        paints = 0
        await make()
        await frames(2)
        expect([change, paints]).not.toEqual([change, 0])
        await frames(60)
        expect([change, await paintsIn(180)]).toEqual([change, 0])
        expect([change, furthest(before, await places(more))]).toEqual([
          change,
          0,
        ])
      }
      expect(surface().dataset["matches"]).toBe(
        String(codes.filter((code) => code.includes("AAA")).length)
      )
    })

    test("at rest, a hovered bubble grows with its tooltip, and shrinks as the pointer leaves", async () => {
      const more = { search: small }
      await show(more)
      await frames(1)
      const before = rings[0]!
      await hover(before)
      expect(tipOf()).toBe(`${small} figures`)
      await frames(2)
      expect(rings[0]!.r).toBeGreaterThan(before.r)
      await frames(60)
      expect(rings[0]!.r).toBeGreaterThan(before.r * 1.69)
      const grown = rings[0]!.r
      await point("pointerleave", before)
      expect(tipOf()).toBeNull()
      await frames(2)
      expect(rings[0]!.r).toBeLessThan(grown)
      await frames(60)
      expect(rings[0]).toEqual(before)
    })

    test("a trade, a drag and a resize move a map that rests with a bubble hovered", async () => {
      const wakes: ReadonlyArray<readonly [string, () => unknown]> = [
        [
          "trade",
          () => draw([figuresOf("AAAA", 2), ...crowd.slice(1)], { sectors }),
        ],
        [
          "drag",
          async () => {
            const at = placeOf(link(small))
            await point("pointerdown", at)
            await point("pointermove", { x: at.x + 9, y: at.y })
            await point("pointerup", { x: at.x + 9, y: at.y })
          },
        ],
        ["resize", () => resized()],
      ]
      for (const [wake, make] of wakes) {
        await hover(placeOf(link(small)))
        await frames(700)
        expect([wake, await paintsIn(60)]).toEqual([wake, 0])
        const before = await places()
        await make()
        expect([wake, await paintsIn(300)]).toEqual([wake, 300])
        expect(furthest(before, await places())).toBeGreaterThan(0)
        await frames(1_500)
      }
    })

    test("a hover on a moving map keeps it moving as long as any change", async () => {
      await draw([figuresOf("AAAA", 2), ...crowd.slice(1)], { sectors })
      await frames(500)
      await hover(placeOf(link(small)))
      expect(await paintsIn(590)).toBe(590)
      await frames(30)
      expect(await paintsIn(60)).toBe(0)
    })
  })

  test("a pack that moves the sectors under rest has them get there, unless by a hair", async () => {
    const more = { search: "AAAA" }
    await closedSeconds(12, MARKET, more)
    const before = rings[0]!
    paints = 0
    shift = 0.3
    await draw([...MARKET], more)
    await frames(60)
    expect(paints).toBe(0)
    shift = 40
    await draw([...MARKET], more)
    await frames(1_000)
    expect(rings[0]!.x - before.x).toBeGreaterThan(35)
    paints = 0
    await frames(60)
    expect(paints).toBe(0)
  })

  test("a resize paints the canvas it cleared before that frame shows", async () => {
    await frames(700)
    paints = 0
    // The observer is told after the frame's own callbacks.
    resized()
    expect(paints).toBe(1)
  })
})

describe("the bubbles' lines", () => {
  test("a font that finishes loading has them measured again", async () => {
    // Measured in the fallback font, before the page's font arrived.
    expect(written).toContain("AAAA")
    // The loaded font's glyphs are far wider: no line fits its bubble now.
    // It loaded wholly between two frames, as in a background tab.
    glyph = 60_000
    fonts.dispatchEvent(new Event("loadingdone"))
    await frames(2)
    expect(written).not.toContain("AAAA")
  })

  test("the canvas stops listening for fonts when it leaves", async () => {
    const stopped = vi.spyOn(fonts, "removeEventListener")
    await act(async () => root.render(null))
    expect(stopped).toHaveBeenCalledWith("loadingdone", expect.any(Function))
  })
})

describe("the keyboard", () => {
  test("there is one tab stop, at first the largest bubble", () => {
    const stops = host.querySelectorAll("[tabindex='0']")
    expect([...stops].map((el) => el.getAttribute("data-node"))).toEqual([
      "AAAA",
    ])
  })

  test("Home and End go to the largest and smallest bubble", async () => {
    await focus(link("CCCC"))
    await press("End")
    expect(focused()).toBe("DDDD")
    await press("Home")
    expect(focused()).toBe("AAAA")
  })

  test("the arrows go to the nearest node that way, bubbles and labels alike", async () => {
    await focus(link("AAAA"))
    const visited = new Set<string | null>()
    const moves: Array<boolean> = []
    for (const key of [
      "ArrowUp",
      "ArrowRight",
      "ArrowDown",
      "ArrowLeft",
    ] as const)
      for (let times = 0; times < 4; times++) {
        const from = placeOf(document.activeElement as HTMLElement)
        const before = focused()
        await press(key)
        const to = placeOf(document.activeElement as HTMLElement)
        visited.add(focused())
        const along = {
          ArrowUp: from.y - to.y,
          ArrowDown: to.y - from.y,
          ArrowLeft: from.x - to.x,
          ArrowRight: to.x - from.x,
        }[key]
        moves.push(focused() === before || along > 0)
      }
    expect(moves).not.toContain(false)
    expect([...visited].some((key) => key === "Energy")).toBe(true)
    expect(visited.size).toBeGreaterThan(3)
  })

  test("the arrows go by where bubbles are drawn now, not at the last recompute", async () => {
    const onLeft = placeOf(link("AAAA")).x < placeOf(link("CCCC")).x
    const [left, right] = onLeft
      ? [link("AAAA"), link("CCCC")]
      : [link("CCCC"), link("AAAA")]
    const at = placeOf(left)
    // Past the other, with no recompute since.
    await point("pointerdown", at)
    await point("pointermove", { x: 700, y: placeOf(right).y })
    await frames(2)
    await focus(right)
    await press("ArrowRight")
    expect(document.activeElement).toBe(left)
  })

  test("Enter on a bubble opens it, and with Ctrl is left to the link", async () => {
    await focus(link("CCCC"))
    await press("Enter")
    expect(onPick).toHaveBeenCalledExactlyOnceWith("CCCC")
    const ctrl = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
    })
    // As a browser would open a tab, and happy-dom a page.
    host.addEventListener("click", (event) => {
      expect(event.defaultPrevented).toBe(false)
      event.preventDefault()
    })
    link("CCCC").dispatchEvent(ctrl)
    expect(onPick).toHaveBeenCalledTimes(1)
  })

  test("Enter on a label picks its sector and keeps the focus", async () => {
    await focus(label("Energy"))
    await press("Enter")
    expect(onPickSector).toHaveBeenCalledExactlyOnceWith("Energy")
    await draw([MARKET[0]!, MARKET[2]!], {
      view: { ...DEFAULT_VIEW, sector: "Energy" },
    })
    expect(focused()).toBe("Energy")
    expect(boxRings).toBe(0)
    await frames(1)
    expect(boxRings).toBe(1)
    await press("Enter")
    expect(onPickSector).toHaveBeenCalledTimes(1)
  })
})

describe("focus as the map changes", () => {
  test("a recompute keeps it on a bubble that stays, in its sector or another", async () => {
    await focus(link("BBBB"))
    await draw([...MARKET].reverse())
    expect(focused()).toBe("BBBB")
    await draw(MARKET, {
      sectors: sectorsOf([...SECTORS, ["BBBB", "Technology"]]),
    })
    expect(focused()).toBe("BBBB")
    expect(
      link("BBBB").closest("[role=group]")?.contains(label("Technology"))
    ).toBe(true)
    expect(tipOf()).toBe("BBBB figures")
  })

  test("a bubble that leaves hands it to the nearest node, with its tooltip", async () => {
    await focus(link("AAAA"))
    const from = placeOf(link("AAAA"))
    const left = MARKET.slice(1)
    const nearest = [
      link("BBBB"),
      link("CCCC"),
      link("DDDD"),
      label("Energy"),
      label("Financials"),
    ].sort((a, b) => {
      const away = (el: HTMLElement) =>
        Math.hypot(placeOf(el).x - from.x, placeOf(el).y - from.y)
      return away(a) - away(b)
    })[0]!
    await draw(left)
    expect(document.activeElement).toBe(nearest)
    expect(tipOf()).toBe(
      nearest.matches("a") ? `${nearest.dataset["node"]} figures` : null
    )
  })

  test("the last node's leaving hands it to the frame", async () => {
    await focus(link("AAAA"))
    await draw([])
    expect(document.activeElement).toBe(frame())
    expect(tipOf()).toBeNull()
  })
})

describe("the active bubble", () => {
  test("a hover grows it and shows its figures beside it, following its drift", async () => {
    const at = placeOf(link("AAAA"))
    await point("pointermove", at, { buttons: 0 })
    expect(tipOf()).toBe("AAAA figures")
    expect(tip()?.textContent).toContain("Rp100.00 B")
    await frames(60)
    expect(rings[0]?.r).toBeCloseTo((at.width / 2) * 1.7, 0)
    await draw([figuresOf("AAAA", 200), ...MARKET.slice(1)])
    expect(tip()?.textContent).toContain("Rp200.00 B")
    await point("pointerleave", at, { buttons: 0 })
    expect(tipOf()).toBeNull()
  })

  test("the keyboard's shows its figures, and Escape closes them", async () => {
    await focus(link("CCCC"))
    expect(tipOf()).toBe("CCCC figures")
    await press("Escape")
    expect(tipOf()).toBeNull()
    expect(focused()).toBe("CCCC")
    await draw([...MARKET])
    expect(tipOf()).toBeNull()
  })

  test("a hover outranks the focus, which keeps a ring, until a key moves on", async () => {
    await focus(link("CCCC"))
    await point("pointermove", placeOf(link("AAAA")), { buttons: 0 })
    expect(tipOf()).toBe("AAAA figures")
    await frames(30)
    const at = placeOf(link("CCCC"))
    expect(rings.some(({ x, y }) => Math.hypot(x - at.x, y - at.y) < 3)).toBe(
      true
    )
    await press("End")
    expect(tipOf()).toBe("DDDD figures")
  })

  test.each([
    ["a phone", 390, 844],
    ["a phone on its side", 844, 390],
    ["a phone with its keyboard up", 390, 300],
    ["a desktop", 1600, 900],
  ])(
    "its tooltip shows whole on %s, wherever the bubble is",
    // The desktop's sweep is slow, and a body that times out runs on into the
    // tests after it, which then fail too.
    { timeout: 15_000 },
    async (_screen, width, height) => {
      const TIP = { width: 200, height: 150 }
      vi.stubGlobal(
        "visualViewport",
        Object.assign(new EventTarget(), {
          offsetLeft: 0,
          offsetTop: 0,
          width,
          height,
        })
      )
      vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(
        TIP.width
      )
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(
        TIP.height
      )
      const tipBox = () => {
        const { left, top } = tip()!.style
        return new DOMRect(
          Number.parseFloat(left) || 0,
          Number.parseFloat(top) || 0,
          TIP.width,
          TIP.height
        )
      }
      vi.spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect"
      ).mockImplementation(function (this: HTMLElement) {
        return this === tip() ? tipBox() : new DOMRect()
      })
      // A bubble at the floor, Value's three-line 42.4 px on a map of five
      // codes, hovered to 1.7 times that.
      const market = [...MARKET, figuresOf("EEEE", 0.1)]
      await draw(market)
      await settle(market)
      const on = placeOf(link("EEEE"))
      await point("pointermove", on, { buttons: 0 })
      await frames(60)
      const r = rings[0]!.r
      expect(r).toBeCloseTo(1.7 * 42.4, 0)
      const cutOff: Array<string> = []
      const covered: Array<string> = []
      for (let x = r; x <= width - r; x += 10)
        for (let y = r; y <= height - r; y += 30) {
          // The page scrolled so that the bubble is there.
          canvasAt = { x: x - on.x, y: y - on.y }
          await frames(1)
          const box = tipBox()
          if (
            box.left < 0 ||
            box.top < 0 ||
            box.right > width ||
            box.bottom > height
          )
            cutOff.push(`${x},${y}`)
          // Beside the bubble, with a side of it that has the room.
          const gap = r + 18
          const room =
            x + gap + TIP.width <= width ||
            x - gap - TIP.width >= 0 ||
            y + gap + TIP.height <= height ||
            y - gap - TIP.height >= 0
          const apart =
            box.left >= x + r ||
            box.right <= x - r ||
            box.top >= y + r ||
            box.bottom <= y - r
          if (room && !apart) covered.push(`${x},${y}`)
        }
      expect(cutOff).toEqual([])
      expect(covered).toEqual([])
    }
  )

  test("a focus handed on to what is nearest doesn't outrank a hover", async () => {
    await focus(link("CCCC"))
    await point("pointermove", placeOf(link("BBBB")), { buttons: 0 })
    await draw(MARKET.filter(({ code }) => code !== "CCCC"))
    // What was nearest CCCC: its sector's label, above DDDD.
    expect(focused()).toBe("Financials")
    expect(tipOf()).toBe("BBBB figures")
    // A key moves on from there.
    await press("Home")
    expect(tipOf()).toBe("AAAA figures")
  })

  test("nor does a focus the window gets back", async () => {
    await focus(link("CCCC"))
    // The window's own blur and focus, with the link still the page's focus.
    await act(async () => link("CCCC").dispatchEvent(new FocusEvent("blur")))
    await point("pointermove", placeOf(link("AAAA")), { buttons: 0 })
    await act(async () => link("CCCC").dispatchEvent(new FocusEvent("focus")))
    expect(tipOf()).toBe("AAAA figures")
    await press("End")
    expect(tipOf()).toBe("DDDD figures")
  })

  test("a focus that Find or Tab moves outranks a hover", async () => {
    const handle = createRef<BubbleMapHandle>()
    await draw(MARKET, { ref: handle, search: "BBBB" })
    await point("pointermove", placeOf(link("AAAA")), { buttons: 0 })
    await act(async () => handle.current?.match()?.focus())
    expect(tipOf()).toBe("BBBB figures")
    await act(async () => link("BBBB").blur())
    await point("pointermove", placeOf(link("CCCC")), { buttons: 0 })
    expect(tipOf()).toBe("CCCC figures")
    await focus(link("BBBB"))
    expect(tipOf()).toBe("BBBB figures")
  })

  test("only one tooltip is ever open", async () => {
    await focus(link("CCCC"))
    await point("pointermove", placeOf(link("AAAA")), { buttons: 0 })
    expect(document.querySelectorAll("[role=tooltip][data-open]")).toHaveLength(
      1
    )
  })
})

describe("the pointer", () => {
  test("a click opens the bubble; with Ctrl or Cmd, or a middle click, in a new tab", async () => {
    const at = placeOf(link("AAAA"))
    await click(at)
    expect(onPick).toHaveBeenCalledExactlyOnceWith("AAAA")
    await click(at, { ctrlKey: true })
    await click(at, { metaKey: true })
    for (const type of ["mousedown", "auxclick"])
      await act(async () => {
        surface().dispatchEvent(
          new MouseEvent(type, {
            button: 1,
            clientX: FRAME.left + at.x,
            clientY: FRAME.top + at.y,
            bubbles: true,
            cancelable: true,
          })
        )
      })
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(openTab.mock.calls.map(([href]) => String(href))).toEqual([
      "/market-ocean?code=AAAA",
      "/market-ocean?code=AAAA",
      "/market-ocean?code=AAAA",
    ])
  })

  test("a right press is no click", async () => {
    await click(placeOf(link("AAAA")), { button: 2 })
    expect(onPick).not.toHaveBeenCalled()
  })

  test("a click on a label picks its sector", async () => {
    await click(placeOf(label("Financials")))
    expect(onPickSector).toHaveBeenCalledExactlyOnceWith("Financials")
    expect(onPick).not.toHaveBeenCalled()
  })

  test("a finger's first tap shows figures, the second opens, a tap off clears", async () => {
    const at = placeOf(link("AAAA"))
    await click(at, TOUCH)
    expect(tipOf()).toBe("AAAA figures")
    expect(onPick).not.toHaveBeenCalled()
    await click(placeOf(link("CCCC")), TOUCH)
    expect(tipOf()).toBe("CCCC figures")
    await click({ x: 2, y: 598 }, TOUCH)
    expect(tipOf()).toBeNull()
    await click(at, TOUCH)
    await click(at, TOUCH)
    expect(onPick).toHaveBeenCalledExactlyOnceWith("AAAA")
  })

  test("a tap on the focused bubble opens it", async () => {
    await focus(link("CCCC"))
    await click(placeOf(link("CCCC")), TOUCH)
    expect(onPick).toHaveBeenCalledExactlyOnceWith("CCCC")
  })

  test("the search's match is the largest bubble whose code contains it", async () => {
    const ref = createRef<BubbleMapHandle>()
    const bubbles = [
      figuresOf("ABBA", 30),
      figuresOf("XABB", 70),
      figuresOf("CCCC", 100),
    ]
    const match = async (search: string) => {
      await draw(bubbles, { ref, search })
      return ref.current?.match()
    }
    expect(await match(" abb ")).toBe(link("XABB"))
    expect(await match("ABBA")).toBe(link("ABBA"))
    expect(await match("ZZ")).toBeUndefined()
    expect(await match("")).toBeUndefined()
    // Its focus is the map's: its figures show, and a tap opens it.
    await focus((await match("ABB"))!)
    expect(tipOf()).toBe("XABB figures")
    expect(link("XABB").getAttribute("tabindex")).toBe("0")
  })

  test("the selected code's bubble is marked, its link current, and the mark follows the selection", async () => {
    expect(link("CCCC").getAttribute("aria-current")).toBeNull()
    const ringedAt = (code: string) => {
      const { x, y, width } = placeOf(link(code))
      return rings.filter(
        (ring) =>
          Math.abs(ring.x - x) < 2 &&
          Math.abs(ring.y - y) < 2 &&
          ring.r > width / 2
      )
    }
    expect(ringedAt("CCCC")).toEqual([])
    await draw(MARKET, { selected: StockCode.make("CCCC") })
    await frames(2)
    expect(link("CCCC").getAttribute("aria-current")).toBe("true")
    expect(ringedAt("CCCC")).toHaveLength(1)
    await draw(MARKET, { selected: StockCode.make("DDDD") })
    await frames(2)
    expect(link("CCCC").getAttribute("aria-current")).toBeNull()
    expect(link("DDDD").getAttribute("aria-current")).toBe("true")
    expect(ringedAt("CCCC")).toEqual([])
  })

  test("a click on the map that leaves it up keeps its tooltip", async () => {
    const at = placeOf(link("AAAA"))
    await point("pointermove", at, { buttons: 0 })
    await click(at, { ctrlKey: true })
    expect(tipOf()).toBe("AAAA figures")
  })

  test("a drag by a finger hides the focused bubble's figures until it ends", async () => {
    await focus(link("CCCC"))
    const at = placeOf(link("AAAA"))
    await point("pointerdown", at, TOUCH)
    await point("pointermove", { x: at.x, y: at.y + 40 }, TOUCH)
    await frames(2)
    expect(tipOf()).toBeNull()
    await point("pointerup", { x: at.x, y: at.y + 40 }, TOUCH)
    expect(tipOf()).toBe("CCCC figures")
  })

  test("a press elsewhere on the page lets the tapped bubble go", async () => {
    const at = placeOf(link("AAAA"))
    await click(at, TOUCH)
    await act(async () => {
      const init = { bubbles: true, pointerType: "touch", isPrimary: true }
      document.body.dispatchEvent(new PointerEvent("pointerdown", init))
      document.body.dispatchEvent(new PointerEvent("pointerup", init))
      document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    })
    expect(tipOf()).toBeNull()
    await click(at, TOUCH)
    expect(tipOf()).toBe("AAAA figures")
    expect(onPick).not.toHaveBeenCalled()
  })

  test("a press that moves within the slop is a click, past it a drag that opens nothing", async () => {
    const at = placeOf(link("AAAA"))
    await point("pointerdown", at)
    await point("pointermove", { x: at.x + 4, y: at.y })
    await point("pointerup", { x: at.x + 4, y: at.y })
    expect(onPick).toHaveBeenCalledTimes(1)

    await point("pointermove", at, { buttons: 0 })
    await point("pointerdown", at)
    const to = { x: 400, y: 900 }
    await point("pointermove", to)
    await frames(2)
    expect(tipOf()).toBeNull()
    expect(surface().style.cursor).toBe("grabbing")
    await draw([...MARKET])
    expect(placeOf(link("AAAA"))).toMatchObject(to)
    await point("pointerup", to)
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(surface().style.cursor).toBe("default")
    await settle()
    const home = placeOf(link("AAAA"))
    expect(Math.hypot(home.x - to.x, home.y - to.y)).toBeGreaterThan(400)
  })

  test("Escape cancels a drag: the bubble eases home from there, the pointer still down", async () => {
    const at = placeOf(link("AAAA"))
    const to = { x: at.x - 30, y: at.y + 40 }
    await point("pointerdown", at)
    await point("pointermove", to)
    await frames(2)
    await press("Escape")
    await frames(1)
    await draw([...MARKET])
    const now = placeOf(link("AAAA"))
    expect(Math.hypot(now.x - to.x, now.y - to.y)).toBeLessThan(4)
    await frames(60)
    await draw([...MARKET])
    const later = placeOf(link("AAAA"))
    expect(Math.hypot(later.x - to.x, later.y - to.y)).toBeGreaterThan(10)
    await point("pointerup", to)
    expect(onPick).not.toHaveBeenCalled()
  })

  // The drawn circle of a grown bubble at an edge is moved in, off its body.
  test("a grown bubble is hit where it is drawn", async () => {
    await focus(link("AAAA"))
    await frames(60)
    const at = placeOf(link("AAAA"))
    const grown = rings[0]!
    const inGrown = { x: grown.x - grown.r + 2, y: grown.y }
    expect(at.x - inGrown.x).toBeGreaterThan(at.width / 2)
    await point("pointermove", inGrown, { buttons: 0 })
    expect(surface().style.cursor).toBe("pointer")
    expect(tipOf()).toBe("AAAA figures")
  })
})

describe("under reduced motion", () => {
  beforeEach(async () => {
    reduced = true
    await frames(1)
  })

  const CODES = ["AAAA", "BBBB", "CCCC", "DDDD"]
  const all = () => CODES.map((code) => placeOf(link(code)))
  // Where the ring of the focused or searched bubble was drawn.
  const ringed = async (query: string) => {
    await draw(undefined, { search: query })
    await frames(1)
    return rings[0]!
  }

  test("the setting, changed on the open page, stops the map at once, and starts it again", async () => {
    const before = await ringed("AAAA")
    await frames(30)
    expect(rings[0]).toEqual(before)
    reduced = false
    await frames(30)
    expect(rings[0]).not.toEqual(before)
  })

  test("a recompute draws its bubbles at rest and places their links there, with no frame between", async () => {
    // DDDD, the smallest, grows past the floor: AAAA, the largest, is
    // already at the cap.
    const before = await ringed("DDDD")
    await draw([...MARKET.slice(0, 3), figuresOf("DDDD", 80)], {
      search: "DDDD",
    })
    const drawn = rings[0]!
    expect(drawn.r).toBeGreaterThan(before.r)
    const at = placeOf(link("DDDD"))
    expect(Math.hypot(at.x - drawn.x, at.y - drawn.y)).toBeLessThan(1)
    const placed = all()
    const labelled = placeOf(host.querySelector<HTMLElement>("button")!)
    await frames(60)
    expect(rings[0]).toEqual(drawn)
    await draw([...MARKET.slice(0, 3), figuresOf("DDDD", 80)])
    expect(all()).toEqual(placed)
    expect(placeOf(host.querySelector<HTMLElement>("button")!)).toEqual(
      labelled
    )
  })

  test("a map that nothing changes is painted at most once, and a new figure at once", async () => {
    await frames(1)
    paints = 0
    await frames(60)
    expect(paints).toBeLessThanOrEqual(1)
    paints = 0
    await draw([figuresOf("AAAA", 100), ...MARKET.slice(1, 3)])
    await frames(2)
    expect(paints).toBe(1)
    expect(written).not.toContain("DDDD")
  })

  test("back on the screen, it shows what changed meanwhile in the first frame, once", async () => {
    scrollAway()
    await draw(MARKET.slice(0, 3))
    await frames(10)
    expect(written).toContain("DDDD")
    paints = 0
    canvasAt = { x: FRAME.left, y: FRAME.top }
    await frames(1)
    expect(written).not.toContain("DDDD")
    tellNear(true)
    await frames(10)
    expect(paints).toBe(1)
  })

  test("the search, the selected code, a label's focus, a resize and the setting each paint it once, with no recompute", async () => {
    // The same props: only new ones are a recompute.
    const same = { sectors: sectorsOf(SECTORS), view: DEFAULT_VIEW }
    await draw(MARKET, same)
    await frames(1)
    const changes: ReadonlyArray<readonly [string, () => unknown]> = [
      ["search", () => draw(MARKET, { ...same, search: "AAAA" })],
      [
        "selected",
        () =>
          draw(MARKET, {
            ...same,
            search: "AAAA",
            selected: StockCode.make("CCCC"),
          }),
      ],
      ["focus", () => focus(label("Energy"))],
      ["resize", () => resized()],
    ]
    const painted: Array<readonly [string, number]> = []
    for (const [change, make] of changes) {
      paints = 0
      await make()
      await frames(10)
      painted.push([change, paints])
    }
    expect(painted).toEqual(changes.map(([change]) => [change, 1]))
    reduced = false
    await frames(3)
    reduced = true
    paints = 0
    await frames(10)
    expect(paints).toBe(1)
  })

  test("a font, a lost canvas and another screen's ratio, which no recompute tells of, each paint it once", async () => {
    await frames(1)
    for (const arrive of [
      () => fonts.dispatchEvent(new Event("loadingdone")),
      () => surface().dispatchEvent(new Event("contextrestored")),
      () => vi.stubGlobal("devicePixelRatio", 2),
    ]) {
      paints = 0
      arrive()
      await frames(10)
      expect(paints).toBe(1)
    }
  })

  test("a logo that loads late is painted once it has", async () => {
    const loading: Array<EventTarget> = []
    vi.stubGlobal(
      "Image",
      class extends EventTarget {
        complete = false
        naturalWidth = 0
        constructor() {
          super()
          loading.push(this)
        }
      }
    )
    // A code this map has not asked a logo for.
    await draw([figuresOf("EEEE", 200), ...MARKET])
    await frames(10)
    expect(loading).toHaveLength(1)
    expect(logosDrawn).toBe(0)
    paints = 0
    Object.assign(loading[0]!, { complete: true, naturalWidth: 64 })
    loading[0]!.dispatchEvent(new Event("load"))
    await frames(10)
    expect(paints).toBe(1)
    expect(logosDrawn).toBe(1)
  })

  test("a code that joins is there at once, at its size", async () => {
    await draw(MARKET.slice(0, 3))
    await draw(MARKET, { search: "DDDD" })
    const drawn = rings[0]!
    expect(drawn.r).toBeCloseTo(placeOf(link("DDDD")).width / 2, 0)
    await frames(30)
    expect(rings[0]).toEqual(drawn)
  })

  test("a hover and the focus grow a bubble at once, and let it go at once", async () => {
    const at = placeOf(link("AAAA"))
    const grown = (at.width / 2) * 1.7
    await point("pointermove", at, { buttons: 0 })
    await frames(1)
    expect(rings[0]?.r).toBeCloseTo(grown, 0)
    expect(tipOf()).toBe("AAAA figures")
    await point("pointerleave", at, { buttons: 0 })
    await frames(1)
    expect(rings).toEqual([])
    await focus(link("AAAA"))
    await frames(1)
    expect(rings[0]?.r).toBeCloseTo(grown, 0)
    expect((await ringed("")).r).toBeCloseTo(grown, 0)
  })

  test("a drag follows the pointer, moves no other, and jumps home on release or Escape", async () => {
    const at = placeOf(link("AAAA"))
    const home = all()
    for (const end of [
      () => point("pointerup", { x: 400, y: 500 }),
      () => press("Escape"),
    ]) {
      await point("pointerdown", at)
      await point("pointermove", { x: at.x + 60, y: at.y + 60 })
      await point("pointermove", { x: 400, y: 500 })
      await frames(1)
      expect(await ringed("AAAA")).toMatchObject({ x: 400, y: 500 })
      await draw([...MARKET])
      expect(all().slice(1)).toEqual(home.slice(1))
      await end()
      await frames(1)
      expect(all()).toEqual(home)
      const ring = await ringed("AAAA")
      expect(Math.hypot(ring.x - at.x, ring.y - at.y)).toBeLessThan(1)
      await point("pointerup", { x: 400, y: 500 })
    }
    expect(onPick).not.toHaveBeenCalled()
  })

  // The nodes by how near they are to a place, the nearest first.
  const byNearness = (from: { x: number; y: number }) =>
    [...host.querySelectorAll<HTMLElement>("[data-node]")]
      .map((el) => {
        const { x, y } = placeOf(el)
        return { el, away: Math.hypot(x - from.x, y - from.y) }
      })
      .sort((a, b) => a.away - b.away)
      .map(({ el }) => el)

  // Both at the right: what is nearest to a lost place is not what is nearest
  // to the corner.
  test("a bubble or a label that leaves hands the focus to the nearest to where it was", async () => {
    const order = byNearness({ x: 0, y: 0 })
    const last = order.filter((el) => el.matches("a")).at(-1)!
    await focus(last)
    const from = placeOf(last)
    await draw(MARKET.filter(({ code }) => code !== last.dataset["node"]))
    expect(byNearness(from)[0]).not.toBe(byNearness({ x: 0, y: 0 })[0])
    expect(document.activeElement).toBe(byNearness(from)[0])

    await draw()
    const right = [label("Energy"), label("Financials")].sort(
      (a, b) => placeOf(b).x - placeOf(a).x
    )[0]!
    await focus(right)
    const was = placeOf(right)
    const gone = new Set(
      SECTORS.filter(([, sector]) => sector === right.dataset["node"]).map(
        ([code]) => code
      )
    )
    await draw(MARKET.filter(({ code }) => !gone.has(code)))
    // Not merely whichever node is nearest the frame's far corner.
    expect(byNearness(was)[0]).not.toBe(byNearness({ x: 10_000, y: 10_000 })[0])
    expect(document.activeElement).toBe(byNearness(was)[0])
  })
})
