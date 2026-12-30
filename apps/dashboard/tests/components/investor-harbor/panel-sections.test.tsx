// @vitest-environment happy-dom
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { InvestorHarborPage } from "@/components/investor-harbor/investor-harbor"
import { CustodianId, HolderKey, Month } from "@/domain/holdings"
import { investorHarborView } from "@/lib/investor-harbor"
import type { Layout } from "@/lib/investor-harbor-layout"
import type {
  InvestorHarborLink,
  InvestorHarborRead,
} from "@/server/holdings/investor-harbor-schema"

import { mountAt } from "../../support/render-at"
import { prefersReducedMotion } from "./motion"

// The side panel's sections (spec apinrdw/kumora#1053, "Side panel shell"):
// in a fixed order, each empty one a line.

const mocks = vi.hoisted((): { layout: Layout | undefined } => ({
  layout: undefined,
}))

vi.mock("@/components/investor-harbor/use-investor-harbor-layout", () => ({
  useInvestorHarborLayout: () => mocks.layout,
}))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const DAY = WibDate.make("2026-11-20")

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
  ...more,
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
      month: WibDate.make("2026-10-30"),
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
      ...read,
    })
  )

type View = ReturnType<typeof viewOf>

const TRUE = {
  kind: "stock",
  code: StockCode.make("TRUE"),
  issuerName: "TRINITI",
} as const

// A stock with something in every section.
const stock = viewOf({
  focus: TRUE,
  links: [
    held("SUMBER", "TRUE", 5_283),
    held("DJONI", "TRUE", 695, {
      move: { kind: "down", shareChange: -5_000_000, percentageChange: -77 },
    }),
    held("MISSING", "TRUE", 180),
  ],
  custodians: [through("DJONI", "TRUE", "YP")],
  offList: [
    {
      code: StockCode.make("TRUE"),
      band: "5%",
      holder: HolderKey.make("GONE"),
      name: "GONE",
      since: WibDate.make("2026-11-19"),
      percentageHundredths: 600,
    },
  ],
  registerReport: {
    period: Month.make("2026-10"),
    day: WibDate.make("2026-11-10"),
    url: "https://www.idx.id/StaticData/true.pdf",
  },
  owners: [
    {
      code: StockCode.make("TRUE"),
      holder: HolderKey.make("DJONI"),
      name: "DJONI",
      direct: true,
      through: undefined,
      route: undefined,
      percentage: "6,95",
      thousandths: 6_950,
    },
  ],
})

// A stock with holders and nothing else.
const quiet = viewOf({
  focus: TRUE,
  links: [held("SUMBER", "TRUE", 5_283), held("MISSING", "TRUE", 180)],
})

const holder = viewOf({
  focus: { kind: "holder", key: HolderKey.make("DJONI"), name: "DJONI" },
  links: [held("DJONI", "TRUE", 695), held("DJONI", "TLKM", 240)],
  custodians: [through("DJONI", "TRUE", "YP")],
})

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
})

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

const mount = (view: View) => {
  mocks.layout = {
    rings: [],
    orbits: [],
    positions: Object.fromEntries(
      (view.focus?.graph.nodes ?? []).map(({ id, focus }, at) => [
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
      showOffList
      onShowOffList={() => undefined}
      showOwners
      onShowOwners={() => undefined}
    />
  ))
}

const textOf = (el: Element | null | undefined) =>
  el?.textContent?.replaceAll(/\s+/g, " ").trim()

const panel = () => host.querySelector("[data-scroll-restoration-id]")

// The panel's section headings, in the order the reader meets them.
const headings = () =>
  [...(panel()?.querySelectorAll("h3") ?? [])].map((h) => textOf(h))

// The section a heading names, line by line, when it is its heading and one
// line under it.
const section = (title: string) => {
  const heading = [...(panel()?.querySelectorAll("h3") ?? [])].find(
    (h) => textOf(h) === title
  )
  const lines = heading?.closest("section")?.querySelectorAll("h3, p, li, tr")
  return [...(lines ?? [])].map(textOf).join(" ")
}

describe("The side panel's sections", () => {
  test("come in order around a stock, with no Custodians and no tabs", async () => {
    await mount(stock)
    expect(headings()).toEqual([
      "Control bar",
      "Holders",
      "Ultimate beneficial owners",
      "Holder moves",
      "Off list",
    ])
    expect(panel()?.querySelector('[role="tab"]')).toBeNull()
  })

  test("come in order around a holder, with no Custodians", async () => {
    await mount(holder)
    expect(headings()).toEqual([
      "Holdings summary",
      "Stocks it holds",
      "Ultimate beneficial owners",
      "Holder moves",
      "Off list",
    ])
  })

  test("list a custodian's own Custodians, before its Off list", async () => {
    await mount(custodian)
    expect(headings()).toEqual([
      "Holdings summary",
      "Holders through it",
      "Stocks through it",
      "Other custodians",
      "Off list",
    ])
  })

  test("say an empty one in a line", async () => {
    await mount(quiet)
    expect(section("Ultimate beneficial owners")).toBe(
      "Ultimate beneficial owners No register report of TRUE is parsed on or before 20 Nov 2026, so its ultimate beneficial owners aren't known."
    )
    expect(section("Holder moves")).toBe(
      "Holder moves No holder moved since its period before."
    )
    expect(section("Off list")).toBe(
      "Off list No earlier holder has left the lists."
    )
  })

  test("say a holder's empty ones by its stocks", async () => {
    await mount(holder)
    expect(section("Ultimate beneficial owners")).toBe(
      "Ultimate beneficial owners No register report by then names an ultimate beneficial owner."
    )
    expect(section("Holder moves")).toBe(
      "Holder moves No holding moved since its period before."
    )
    expect(section("Off list")).toBe(
      "Off list No earlier stock has left the lists."
    )
  })

  test("say a custodian's empty Custodians in a line", async () => {
    await mount(
      viewOf({
        focus: {
          kind: "custodian",
          id: CustodianId.make("YP"),
          broker: BrokerCode.make("YP"),
          name: "MIRAE",
        },
        links: [held("DJONI", "TRUE", 695)],
        custodians: [through("DJONI", "TRUE", "YP")],
      })
    )
    expect(section("Custodians")).toBe(
      "Custodians No custodian on the above-5% holders' securities accounts."
    )
  })
})
