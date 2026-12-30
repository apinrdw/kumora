// @vitest-environment happy-dom
import { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { InvestorHarborGraph } from "@/components/investor-harbor/investor-harbor-graph"
import { HolderKey } from "@/domain/holdings"
import { investorHarborView } from "@/lib/investor-harbor"
import type { Filter } from "@/lib/investor-harbor-filters"
import type { Layout } from "@/lib/investor-harbor-layout"
import type {
  InvestorHarborLink,
  InvestorHarborOffList,
} from "@/server/holdings/investor-harbor-schema"

import { prefersReducedMotion } from "./motion"

const mocks = vi.hoisted((): { layout: Layout | undefined } => ({
  layout: undefined,
}))

vi.mock("@/components/investor-harbor/use-investor-harbor-layout", () => ({
  useInvestorHarborLayout: () => mocks.layout,
}))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

vi.stubGlobal(
  "ResizeObserver",
  class {
    private readonly callback: (entries: ReadonlyArray<object>) => void
    constructor(callback: (entries: ReadonlyArray<object>) => void) {
      this.callback = callback
    }
    observe() {
      this.callback([{ contentRect: { width: 800, height: 480 } }])
    }
    disconnect() {}
  }
)

const held = (
  holder: string,
  hundredths: number,
  origin: "local" | "foreign"
): InvestorHarborLink => ({
  code: StockCode.make("TRUE"),
  band: hundredths >= 500 ? "5%" : "1%",
  holder: HolderKey.make(holder),
  name: holder,
  percentageHundredths: hundredths,
  shares: hundredths * 1_000_000,
  origin,
  investorType: "CP",
  move: undefined,
  crossing: undefined,
})

const left = (holder: string): InvestorHarborOffList => ({
  code: StockCode.make("TRUE"),
  band: "1%",
  holder: HolderKey.make(holder),
  name: holder,
  since: WibDate.make("2026-11-19"),
  percentageHundredths: 150,
})

// TRUE: one holder in each band, local and foreign, and two that left.
const focus = Effect.runSync(
  investorHarborView({
    day: WibDate.make("2026-11-20"),
    month: WibDate.make("2026-10-30"),
    focus: {
      kind: "stock",
      code: StockCode.make("TRUE"),
      issuerName: "TRINITI",
    },
    links: [held("PERINTIS", 2_000, "local"), held("UBS", 300, "foreign")],
    hops: [],
    custodians: [],
    issuers: [],
    closes: [],
    splits: [],
    offList: [left("DJONI"), left("AGUNG")],
    offListCut: false,
    registerReport: undefined,
    owners: [],
    reported: [],
    reportedCut: false,
    undrawnRows: [],
    unreadReport: undefined,
  })
).focus!

const LAYOUT: Layout = {
  rings: [],
  orbits: [],
  positions: Object.fromEntries(
    focus.graph.nodes.map((node, at) => [node.id, { x: 100 * at, y: 0 }])
  ),
}

let root: Root
let host: HTMLElement
const onHide = vi.fn<(filter: Filter, hide: boolean) => void>()
beforeEach(() => {
  prefersReducedMotion(true)
  mocks.layout = LAYOUT
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 0, 800, 480)
  )
})
afterEach(async () => {
  onHide.mockClear()
  await act(async () => root.unmount())
  host.remove()
})

const render = (hidden: ReadonlySet<Filter>) =>
  act(async () =>
    root.render(
      <InvestorHarborGraph
        focus={focus}
        hidden={hidden}
        onHide={onHide}
        onRefocus={() => undefined}
        onSelect={() => undefined}
        searched={undefined}
        onClearSearched={() => undefined}
      />
    )
  )

const chips = () => [
  ...host.querySelectorAll<HTMLButtonElement>('[aria-label="Filters"] button'),
]
const chip = (name: string) =>
  chips().find((each) => each.textContent?.startsWith(name))
const shown = () =>
  [...host.querySelectorAll("[data-node]")].map((each) =>
    each.getAttribute("data-node")
  )

describe("Investor Harbor's chip bar", () => {
  test("has a chip for each of the map's filters, in the chip bar's order, pressed while it shows", async () => {
    await render(new Set(["off list"]))
    expect(
      chips().map((each) => [
        each.textContent,
        each.getAttribute("aria-pressed"),
      ])
    ).toEqual([
      ["5% and above", "true"],
      ["1% to 5%", "true"],
      ["Off list 2", "false"],
      ["Local", "true"],
      ["Foreign", "true"],
    ])
    // Each a button named by what it hides.
    expect(chips().every((each) => each.tagName === "BUTTON")).toBe(true)
  })

  test("says how many holders are on the Off list, and nothing else's count", async () => {
    await render(new Set())
    expect(chip("Off list")?.textContent).toBe("Off list 2")
    expect(chip("5% and above")?.textContent).toBe("5% and above")
  })

  test("hides what a pressed chip names, and shows what a released one does", async () => {
    await render(new Set(["off list"]))
    await act(async () => chip("1% to 5%")?.click())
    expect(onHide).toHaveBeenLastCalledWith("1%", true)
    await act(async () => chip("Off list")?.click())
    expect(onHide).toHaveBeenLastCalledWith("off list", false)
  })

  test("draws what the chips leave shown", async () => {
    await render(new Set())
    expect(shown()).toContain("holder:DJONI")
    await render(new Set(["off list", "5%"]))
    expect(shown()).not.toContain("holder:DJONI")
    expect(shown()).not.toContain("holder:PERINTIS")
    expect(shown()).toContain("holder:UBS")
  })

  test("ends in zoom out, zoom in and fit, before the map", async () => {
    await render(new Set())
    const view = host.querySelector('[role="toolbar"][aria-label="Map view"]')
    expect(
      [...(view?.querySelectorAll("button") ?? [])].map((each) =>
        each.getAttribute("aria-label")
      )
    ).toEqual(["Zoom out", "Zoom in", "Fit to view"])
    const filters = host.querySelector('[aria-label="Filters"]')!
    const map = host.querySelector('[role="group"]')!
    expect(
      filters.compareDocumentPosition(view!) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      view!.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  test("keeps its zoom off until the map is laid out, and its chips on", async () => {
    mocks.layout = undefined
    await render(new Set())
    const view = host.querySelector('[aria-label="Map view"]')
    expect(
      [...(view?.querySelectorAll("button") ?? [])].every(
        (each) => each.disabled || each.getAttribute("aria-disabled") === "true"
      )
    ).toBe(true)
    expect(chips().length).toBe(5)
    expect(chips().some((each) => each.disabled)).toBe(false)
  })
})
