// @vitest-environment happy-dom
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { InvestorHarborPage } from "@/components/investor-harbor/investor-harbor"
import { CustodianId, HolderKey } from "@/domain/holdings"
import { investorHarborView } from "@/lib/investor-harbor"
import type { Layout } from "@/lib/investor-harbor-layout"
import type {
  InvestorHarborLink,
  InvestorHarborOffList,
  InvestorHarborRead,
} from "@/server/holdings/investor-harbor-schema"

import { mountAt } from "../../support/render-at"
import { prefersReducedMotion } from "./motion"

const mocks = vi.hoisted((): { layout: Layout | undefined } => ({
  layout: undefined,
}))

vi.mock("@/components/investor-harbor/use-investor-harbor-layout", () => ({
  useInvestorHarborLayout: () => mocks.layout,
}))

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const DAY = WibDate.make("2026-11-20")
const MONTH = WibDate.make("2026-10-30")

const held = (
  holder: string,
  code: string,
  hundredths: number,
  more: Partial<InvestorHarborLink> = {}
): InvestorHarborLink => ({
  code: StockCode.make(code),
  band: hundredths >= 500 ? "5%" : "1%",
  holder: HolderKey.make(holder),
  name: holder,
  percentageHundredths: hundredths,
  shares: hundredths * 1_000_000,
  origin: "local",
  investorType: "CP",
  move: undefined,
  crossing: undefined,
  gap: false,
  ...more,
})

const left = (holder: string, code: string): InvestorHarborOffList => ({
  code: StockCode.make(code),
  band: "5%",
  holder: HolderKey.make(holder),
  name: holder,
  since: WibDate.make("2026-11-19"),
  percentageHundredths: 600,
})

const through = (holder: string, code: string, custodian: string) => ({
  code: StockCode.make(code),
  holder: HolderKey.make(holder),
  custodian: CustodianId.make(custodian),
  broker: BrokerCode.make(custodian),
  name: `BROKER ${custodian}`,
  shares: 600_000,
})

const viewOf = (
  read: Pick<InvestorHarborRead, "focus" | "links"> &
    Partial<InvestorHarborRead>
) =>
  Effect.runSync(
    investorHarborView({
      day: DAY,
      month: MONTH,
      refused: undefined,
      days: [DAY],
      hops: [],
      custodians: [],
      issuers: [],
      closes: [],
      offList: [],
      offListCut: false,
      mostHeld: [],
      ...read,
    })
  )

const LONG = "PT SUMBER KEMAKMURAN NUSANTARA SENTOSA ABADI PERKASA"

const stockRead: Parameters<typeof viewOf>[0] = {
  focus: { kind: "stock", code: StockCode.make("TRUE"), issuerName: "TRINITI" },
  links: [
    held(LONG, "TRUE", 5_283),
    held("DJONI", "TRUE", 695, {
      investorType: "ID",
      move: { kind: "down", shareChange: -5_000_000, percentageChange: -77 },
    }),
    held("RISEN", "TRUE", 510, {
      origin: "foreign",
      investorType: undefined,
      crossing: { kind: "up into 5%", monthHundredths: 450 },
    }),
    held("FALLEN", "TRUE", 490, {
      crossing: {
        kind: "down out of 5%",
        since: WibDate.make("2026-11-18"),
      },
    }),
    held("MISSING", "TRUE", 480, { gap: true, origin: undefined }),
  ],
  hops: [held("DJONI", "TLKM", 240), held("DJONI", "BSDE", 270)],
  custodians: [through("DJONI", "TRUE", "YP")],
  offList: [left("GONE", "TRUE")],
}

const stock = viewOf(stockRead)

const holderRead: Parameters<typeof viewOf>[0] = {
  focus: { kind: "holder", key: HolderKey.make("DJONI"), name: "DJONI" },
  links: [
    held("DJONI", "TRUE", 695),
    held("DJONI", "TLKM", 240),
    held("DJONI", "BSDE", 270),
  ],
  hops: [held("OTHER", "TLKM", 1_000)],
  custodians: [through("DJONI", "TRUE", "YP")],
  issuers: [{ code: StockCode.make("TRUE"), issuerName: "TRINITI Tbk" }],
  offList: [left("DJONI", "ASRI")],
}

const holder = viewOf(holderRead)

const custodian = viewOf({
  focus: {
    kind: "custodian",
    id: CustodianId.make("YP"),
    broker: BrokerCode.make("YP"),
    name: "MIRAE",
  },
  links: [held("DJONI", "TRUE", 695), held("OTHER", "TLKM", 1_000)],
  custodians: [
    through("DJONI", "TRUE", "YP"),
    through("OTHER", "TLKM", "YP"),
    through("OTHER", "TLKM", "CC"),
  ],
  offList: [left("GONE", "ASRI")],
})

type View = typeof stock

let root: Root
let host: HTMLElement
beforeEach(() => {
  prefersReducedMotion(true)
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private readonly notify: () => void
      constructor(callback: (entries: ReadonlyArray<object>) => void) {
        this.notify = () =>
          callback([{ contentRect: { width: 800, height: 480 } }])
      }
      observe() {
        this.notify()
      }
      disconnect() {}
    }
  )
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 0, 800, 480)
  )
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const nodesOf = (view: View) => view.focus?.graph.nodes ?? []

const mount = (view: View) => {
  mocks.layout = {
    rings: [],
    positions: Object.fromEntries(
      nodesOf(view).map(({ id, focus }, at) => [
        id,
        { x: focus ? 0 : 100 * at, y: 0 },
      ])
    ),
  }
  return mountAt(root, "/investor-harbor", () => (
    <InvestorHarborPage
      map={view}
      list={{ _tag: "Loading" }}
      onRefocus={() => undefined}
      onDay={() => undefined}
      showOffList
      onShowOffList={() => undefined}
    />
  ))
}

const textOf = (el: Element | null | undefined) =>
  el?.textContent?.replaceAll(/\s+/g, " ").trim()

const panel = () =>
  host.querySelector('[aria-labelledby="investor-harbor-focus"]')

const tiles = () =>
  [...(panel()?.querySelectorAll("dl > div") ?? [])].map((tile) =>
    [...tile.children].map(textOf)
  )

const ladder = (name: string) => [
  ...(panel()?.querySelectorAll(`ol[aria-label="${name}"] > li`) ?? []),
]

const rung = (name: string, holding: string) => {
  const row = ladder(name).find((each) => each.textContent.includes(holding))
  if (row === undefined) throw new Error(`no row of ${holding}`)
  return row
}

const hrefsOf = (el: Element) =>
  [...el.querySelectorAll("a")].map((a) => a.getAttribute("href"))

describe("The side panel's tiles", () => {
  test("show a stock focus's total % and holders by band", async () => {
    await mount(stock)
    expect(tiles()).toEqual([
      ["5% and above", "64.88%", "3 holders"],
      ["1% to 5%", "9.70%", "2 holders"],
    ])
  })

  test("show how many stocks a holder focus holds by band", async () => {
    await mount(holder)
    expect(tiles()).toEqual([
      ["5% and above", "1", "stock"],
      ["1% to 5%", "2", "stocks"],
    ])
  })

  test("draw the swatch that the legend's bands do, by what the focus's are", async () => {
    const swatch = (of: Element | undefined) => {
      const dot = of?.querySelector("svg > *")
      return [dot?.tagName, dot?.getAttribute("stroke")]
    }
    const entry = (label: string) =>
      [...host.querySelectorAll('[role="checkbox"]')].find(
        (each) => each.textContent === label
      )
    const swatches = async (view: View) => {
      await mount(view)
      const [five, one] = panel()?.querySelectorAll("dl > div") ?? []
      expect(swatch(five)).toEqual(swatch(entry("5% and above")))
      expect(swatch(one)).toEqual(swatch(entry("1% to 5%")))
      return swatch(one)
    }
    expect(await swatches(stock)).toEqual([
      "polygon",
      expect.stringContaining("var(--text-secondary)"),
    ])
    expect(await swatches(holder)).toEqual([
      "circle",
      expect.stringContaining("var(--accent-primary)"),
    ])
  })

  test("are none for a custodian's book", async () => {
    await mount(custodian)
    expect(tiles()).toEqual([])
    expect(panel()?.textContent).toContain("Holders through it")
  })
})

describe("The side panel's ladder", () => {
  test("lists a stock focus's holders by stake, each with its %, name, move and details", async () => {
    await mount(stock)
    expect(ladder("5% and above").map(textOf)).toEqual([
      expect.stringMatching(
        new RegExp(
          `^52\\.83% ?${LONG} ?Unchanged ?Local · Corporate · in 1 stock · 5\\.28 B shares$`
        )
      ),
      expect.stringMatching(
        /^6\.95% ?−0\.77% ?DJONI ?Down ?Local · Individual · in 3 stocks · 695 M shares ?−50,000 lots$/
      ),
      expect.stringMatching(
        /^5\.10% ?RISEN ?Up into 5% ?4\.50% at month-end · Foreign · Type unknown · /
      ),
    ])
    expect(ladder("1% to 5%").map(textOf)).toEqual([
      expect.stringMatching(
        /^4\.90% ?FALLEN ?Down out of 5% ?Off the above-5% list since 18 Nov 2026 · Local · /
      ),
      expect.stringMatching(
        /^4\.80% ?MISSING ?Unchanged ?≥5% at month-end ?Origin unknown · Corporate · in 1 stock · 480 M shares · not on 20 Nov 2026's above-5% list$/
      ),
    ])
  })

  test("lists a holder focus's stocks, each with its issuer and shares", async () => {
    await mount(holder)
    expect(ladder("5% and above").map(textOf)).toEqual([
      expect.stringMatching(
        /^6\.95% ?TRUE ?TRINITI Tbk ?Unchanged ?695 M shares$/
      ),
    ])
    expect(ladder("1% to 5%").map(textOf)).toEqual([
      expect.stringMatching(/^2\.70% ?BSDE ?Issuer unknown/),
      expect.stringMatching(/^2\.40% ?TLKM ?Issuer unknown/),
    ])
  })

  test("links each row to its map", async () => {
    await mount(stock)
    expect(hrefsOf(rung("5% and above", "DJONI"))).toEqual([
      "/investor-harbor?holder=DJONI",
    ])
    await mount(holder)
    expect(hrefsOf(rung("5% and above", "TRUE"))).toEqual([
      "/investor-harbor?stock=TRUE",
    ])
  })

  test("draws each row's node as the map does", async () => {
    await mount(stock)
    const looks = (name: string) =>
      ladder(name).map((row) => {
        const dot = row.querySelector("svg > *")
        return [dot?.tagName, dot?.getAttribute("fill")]
      })
    const onMap = (id: string) => {
      const dot = host.querySelector(`[data-node="${id}"] svg > *`)
      return [dot?.tagName, dot?.getAttribute("fill")]
    }
    expect(looks("5% and above")).toEqual([
      onMap(`holder:${LONG}`),
      onMap("holder:DJONI"),
      onMap("holder:RISEN"),
    ])
    expect(looks("1% to 5%")).toEqual([
      onMap("holder:FALLEN"),
      onMap("holder:MISSING"),
    ])
  })
})

describe("The side panel's values", () => {
  const close = (code: string, at: number) => ({
    code: StockCode.make(code),
    close: at,
  })
  const named = () =>
    textOf(panel())?.match(/at the close of 20 Nov 2026/g)?.length ?? 0

  test("show a stock focus's on each rung, the day named once", async () => {
    await mount(
      viewOf({ ...stockRead, closes: [close("TRUE", 150), close("TLKM", 9)] })
    )
    expect(textOf(rung("5% and above", "DJONI"))).toContain(
      "in 3 stocks · 695 M shares · Rp104.25 B"
    )
    expect(textOf(rung("1% to 5%", "FALLEN"))).toContain(
      "490 M shares · Rp73.5 B"
    )
    expect(tiles()[0]).toEqual(["5% and above", "64.88%", "3 holders"])
    expect(named()).toBe(1)
  })

  test("are never in what a rung cuts off", async () => {
    await mount(viewOf({ ...stockRead, closes: [close("TRUE", 150)] }))
    const row = rung("5% and above", "DJONI")
    expect(textOf(row)).toContain("Rp104.25 B")
    for (const cut of row.querySelectorAll("[data-cut]"))
      expect(cut.textContent).not.toContain("Rp")
  })

  test("sum a holder focus's on each tile, the stocks without one counted", async () => {
    await mount(
      viewOf({
        ...holderRead,
        closes: [close("TRUE", 150), close("TLKM", 2_800)],
      })
    )
    expect(tiles()).toEqual([
      ["5% and above", "Rp104.25 B", "1 stock"],
      ["1% to 5%", "Rp672 B", "2 stocks, 1 without a close"],
    ])
    expect(textOf(rung("1% to 5%", "TLKM"))).toContain("240 M shares · Rp672 B")
    expect(textOf(rung("1% to 5%", "BSDE"))).toMatch(/270 M shares$/)
    expect(named()).toBe(1)
  })

  test("show no total on a tile of no close", async () => {
    await mount(viewOf({ ...holderRead, closes: [close("TRUE", 150)] }))
    expect(tiles()[1]).toEqual(["1% to 5%", "2", "stocks"])
  })

  test("show none with no close, and name no day for them", async () => {
    await mount(holder)
    expect(textOf(panel())).not.toContain("Rp")
    expect(named()).toBe(0)
  })
})

test.for([
  ["stock", stock],
  ["holder", holder],
  ["custodian", custodian],
] as const)(
  "The side panel has a row of every node a %s focus's map draws but the focus",
  async ([, view]) => {
    await mount(view)
    const rows = new Set(
      [...(panel()?.querySelectorAll("[data-points]") ?? [])].map((row) =>
        row.getAttribute("data-points")
      )
    )
    const others = nodesOf(view).filter(({ focus }) => !focus)
    expect(others.length).toBeGreaterThan(3)
    expect(others.map(({ id }) => id).filter((id) => !rows.has(id))).toEqual([])
  }
)

describe("The side panel and its map", () => {
  const node = (id: string) => {
    const el = host.querySelector<SVGElement>(`[data-node="${id}"]`)
    if (el === null) throw new Error(`no node ${id}`)
    return el
  }
  const lowered = (id: string) =>
    node(id).style.getPropertyValue("--lowered") === "100%"
  const ringShown = () =>
    host.querySelector("[data-ring]")?.getAttribute("display") !== "none"
  const marked = () =>
    [...(panel()?.querySelectorAll("[data-on]") ?? [])].map((row) =>
      row.getAttribute("data-points")
    )
  const tip = () => document.querySelector('[role="tooltip"][data-open]')
  const pointer = (on: Element, type: string, init: PointerEventInit = {}) =>
    act(async () => {
      on.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerType: "mouse",
          ...init,
        })
      )
    })
  const over = (on: Element, init?: PointerEventInit) =>
    pointer(on, "pointerover", init)
  const offPanel = () => pointer(panel() ?? host, "pointerout")
  // On the map at (x, y): its nodes are in a row, the focus first.
  const overMap = (x: number, y: number) =>
    pointer(host.querySelector('svg[role="group"]') ?? host, "pointermove", {
      clientX: x,
      clientY: y,
      buttons: 0,
    })
  const key = (name: string) =>
    act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: name, bubbles: true })
      )
    })
  const linkIn = (row: Element) => {
    const link = row.querySelector("a")
    if (link === null) throw new Error("no link")
    return link
  }
  const focusOn = async (link: HTMLElement) => {
    await key("Tab")
    await act(async () => link.focus())
  }
  const LONGEST = `holder:${LONG}`

  test("emphasise the node of the row hovered, with no tooltip of it, until it is left", async () => {
    await mount(stock)
    expect(lowered(LONGEST)).toBe(false)
    await over(rung("5% and above", "DJONI"))
    expect([lowered("holder:DJONI"), lowered(LONGEST)]).toEqual([false, true])
    expect(ringShown()).toBe(true)
    expect(tip()).toBeNull()
    expect(marked()).toEqual(["holder:DJONI"])
    await offPanel()
    expect(lowered(LONGEST)).toBe(false)
    expect(ringShown()).toBe(false)
    expect(marked()).toEqual([])
  })

  test("emphasise the node of the row focused from the keyboard, until it is left", async () => {
    await mount(stock)
    const link = linkIn(rung("1% to 5%", "FALLEN"))
    await focusOn(link)
    expect([lowered("holder:FALLEN"), lowered(LONGEST)]).toEqual([false, true])
    await act(async () => link.blur())
    expect(lowered(LONGEST)).toBe(false)
  })

  test("emphasise a row's own end for the link to it", async () => {
    await mount(stock)
    const row = panel()?.querySelector(
      'table[aria-label="Its holders\' other stocks"] tbody tr'
    )
    if (!row) throw new Error("no hop beyond")
    await over(row)
    expect(lowered("stock:BSDE")).toBe(false)
    expect(lowered("holder:DJONI")).toBe(false)
    expect(lowered("stock:TLKM")).toBe(true)
    await over(linkIn(row))
    expect(lowered("stock:TLKM")).toBe(false)
  })

  test("take no hover from a finger", async () => {
    await mount(stock)
    await over(rung("5% and above", "DJONI"), { pointerType: "touch" })
    expect(lowered(LONGEST)).toBe(false)
  })

  test("mark the rows of the node hovered on the map, scrolling nothing", async () => {
    await mount(stock)
    const scrolled = vi.fn<() => void>()
    Object.assign(Element.prototype, { scrollIntoView: scrolled })
    const at = node("holder:DJONI").querySelector("svg")
    const place = panel()?.scrollTop
    // The second of the holders, past the focus.
    const world =
      /translate\((-?[\d.e-]+)px, ?(-?[\d.e-]+)px\) scale\((-?[\d.e-]+)\)/.exec(
        host
          .querySelector('[data-slot="investor-harbor-canvas-world"]')
          ?.getAttribute("style") ?? ""
      )
    expect(at).not.toBeNull()
    const [x, y, zoom] = [...(world ?? [])].slice(1).map(Number)
    await overMap((x ?? NaN) + 200 * (zoom ?? NaN), y ?? NaN)
    expect(marked()).toEqual(["holder:DJONI"])
    expect(panel()?.scrollTop).toBe(place)
    expect(scrolled).not.toHaveBeenCalled()
    await pointer(
      host.querySelector('[data-slot="investor-harbor-canvas"]') ?? host,
      "pointerleave"
    )
    expect(marked()).toEqual([])
  })

  test("render nothing of the map for a hover, and only the rows it marks", async () => {
    await mount(stock)
    const written = new Set<string>()
    const observer = new MutationObserver((records) => {
      for (const { target, type } of records)
        if (target instanceof Element && panel()?.contains(target))
          written.add(`${type} ${target.getAttribute("data-points")}`)
        else if (type === "childList") written.add("the map's elements")
    })
    observer.observe(host, { attributes: true, childList: true, subtree: true })
    await over(rung("5% and above", "DJONI"))
    await over(rung("5% and above", "RISEN"))
    observer.disconnect()
    expect([...written]).toEqual([
      "attributes holder:DJONI",
      "attributes holder:RISEN",
    ])
  })

  test("stop emphasising a row's node as the panel goes", async () => {
    await mount(stock)
    await over(rung("5% and above", "DJONI"))
    await mount(holder)
    expect(marked()).toEqual([])
    expect(lowered("stock:TRUE")).toBe(false)
  })

  test("show the name a row cuts off whole, on hover and on focus", async () => {
    await mount(stock)
    const row = rung("5% and above", LONG)
    Object.defineProperties(linkIn(row), {
      scrollWidth: { value: 500 },
      clientWidth: { value: 300 },
    })
    await over(row)
    expect(textOf(tip())).toBe(LONG)
    await offPanel()
    expect(tip()).toBeNull()
    await focusOn(linkIn(row))
    expect(textOf(tip())).toBe(LONG)
    await over(rung("5% and above", "DJONI"))
    expect(tip()).toBeNull()
  })
})
