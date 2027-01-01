// @vitest-environment happy-dom
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { InvestorHarborPage } from "@/components/investor-harbor/investor-harbor"
import { CustodianId, HolderKey, Month } from "@/domain/holdings"
import { investorHarborView } from "@/lib/investor-harbor"
import type { Refocus } from "@/lib/investor-harbor-graph"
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
    held("MISSING", "TRUE", 480, { origin: undefined }),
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

const owner = (
  key: string,
  more: Partial<InvestorHarborRead["owners"][number]> = {}
): InvestorHarborRead["owners"][number] => ({
  code: StockCode.make("TRUE"),
  holder: HolderKey.make(key),
  name: key,
  direct: true,
  through: undefined,
  route: undefined,
  percentage: "0,706 %",
  thousandths: 706,
  ...more,
})

const ownedRead: Parameters<typeof viewOf>[0] = {
  ...stockRead,
  registerReport: {
    period: Month.make("2026-10"),
    day: WibDate.make("2026-11-10"),
    url: "https://www.idx.id/StaticData/true.pdf",
  },
  owners: [
    owner("MEITY", {
      of: StockCode.make("TRUE"),
      direct: false,
      through: HolderKey.make(LONG),
      route: "PT SUMBER KEMAKMURAN",
      percentage: "41,096 %",
    }),
    owner("DJONI", { percentage: "6,95", thousandths: 6_950 }),
    owner("MEITY", { of: StockCode.make("TRUE") }),
    owner("GONE", {
      direct: false,
      route: "PT LAIN",
      percentage: undefined,
      thousandths: undefined,
    }),
  ],
}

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

// What the toggles were last set to, and the refocuses asked for.
const set = vi.fn<(shown: boolean) => void>()
const refocused = vi.fn<(refocus: Refocus) => void>()

const mount = (view: View, showOwners = true) => {
  mocks.layout = {
    rings: [],
    orbits: [],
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
      onRefocus={refocused}
      showOffList
      onShowOffList={() => undefined}
      showOwners={showOwners}
      onShowOwners={set}
    />
  ))
}

const textOf = (el: Element | null | undefined) =>
  el?.textContent?.replaceAll(/\s+/g, " ").trim()

// Its overview, or a node's details.
const panel = () => host.querySelector("[data-scroll-restoration-id]")

const figures = () =>
  [...(panel()?.querySelectorAll("dl > div") ?? [])].map((item) =>
    [...item.children].map(textOf)
  )

// The Holders section's rows, ranked by stake, a stock's Under 1% last.
const holderRows = () => [
  ...(panel()?.querySelectorAll(
    'ol:is([aria-label="Holders"], [aria-label="Stocks it holds"]) > li'
  ) ?? []),
]

const holderRow = (holding: string) => {
  const row = holderRows().find((each) => each.textContent.includes(holding))
  if (row === undefined) throw new Error(`no row of ${holding}`)
  return row
}

// Its words as read, each element's apart from the next.
const wordsOf = (el: Element) => {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const words: Array<string> = []
  while (walker.nextNode()) words.push(walker.currentNode.textContent ?? "")
  return words.join(" ").replaceAll(/\s+/g, " ").trim()
}

const hrefsOf = (el: Element) =>
  [...el.querySelectorAll("a")].map((a) => a.getAttribute("href"))

describe("The side panel's Holdings summary", () => {
  test("are none around a stock, whose Control bar leads instead", async () => {
    await mount(stock)
    expect(figures()).toEqual([])
    expect(panel()?.querySelector("h3")?.textContent).toBe("Control bar")
  })

  test("are a holder focus's Holdings summary: its value, stocks and largest stake", async () => {
    await mount(holder)
    expect(figures()).toEqual([
      ["Value held", "—", "No close that day"],
      ["Stocks", "3", "1 at 5% or more"],
      ["Largest stake", "6.95%", "TRUE"],
    ])
  })

  test("are a custodian's Holdings summary, with no band", async () => {
    await mount(custodian)
    expect(figures()).toEqual([
      ["Value through it", "—", "No close that day"],
      ["Stocks", "2", "2 holders"],
      ["Holdings", "2", "Holder-and-stock pairs"],
    ])
    expect(panel()?.textContent).toContain("Holders through it")
  })
})

describe("The side panel's holder rows", () => {
  test("lists a stock focus's holders by stake, each with its %, name, move and details", async () => {
    await mount(stock)
    expect(holderRows().map(wordsOf)).toEqual([
      `52.83% ${LONG} 5% and above Local · Corporate · in 1 stock · 5.28 B shares · Unchanged`,
      "6.95% DJONI 5% and above Local · Individual · in 3 stocks · 695 M shares · Down ▼ 0.77% down ▼ 50,000 down lots YP BROKER YP 600 K shares",
      expect.stringMatching(
        /^5\.10% RISEN 5% and above 4\.50% at month-end · Foreign · Type unknown · .* · Up into 5%$/
      ),
      expect.stringMatching(
        /^4\.90% FALLEN Off the above-5% list since 18 Nov 2026 · Local · .* · Down out of 5%$/
      ),
      "4.80% MISSING Origin unknown · Corporate · in 1 stock · 480 M shares · Unchanged",
      expect.stringMatching(/^25\.42% Under 1% /),
    ])
  })

  test("lists a holder focus's stocks, each with its issuer and shares", async () => {
    await mount(holder)
    expect(holderRows().map(wordsOf)).toEqual([
      "6.95% TRUE TRINITI Tbk 5% and above Local · Corporate · 695 M shares · Unchanged YP BROKER YP 600 K shares",
      expect.stringMatching(/^2\.70% BSDE Issuer unknown /),
      expect.stringMatching(/^2\.40% TLKM Issuer unknown /),
    ])
  })

  test("selects each row's node, and refocuses on it from its details", async () => {
    await mount(stock)
    expect(hrefsOf(holderRow("DJONI"))).toEqual([])
    await act(async () => holderRow("DJONI").querySelector("button")?.click())
    expect(textOf(host.querySelector("#investor-harbor-node"))).toBe("DJONI")
    expect(document.activeElement?.id).toBe("investor-harbor-node")
    expect(
      [...(panel()?.querySelectorAll("button") ?? [])].map(textOf)
    ).toContain("Center on DJONI")
    await mount(holder)
    await act(async () => holderRow("TRUE").querySelector("button")?.click())
    expect(textOf(host.querySelector("#investor-harbor-node"))).toBe(
      "TRUE TRINITI Tbk"
    )
  })

  test("draws each row's node as the map does, and its bar in its origin's colour", async () => {
    await mount(stock)
    const rows = holderRows().slice(0, -1)
    const dotOf = (el: Element | null) => {
      const dot = el?.querySelector("svg > *")
      return [dot?.tagName, dot?.getAttribute("fill")]
    }
    const onMap = (id: string) =>
      dotOf(host.querySelector(`[data-node="${id}"]`))
    expect(rows.map(dotOf)).toEqual(
      [LONG, "DJONI", "RISEN", "FALLEN", "MISSING"].map((key) =>
        onMap(`holder:${key}`)
      )
    )
    expect(
      rows.map(
        (row) => row.querySelector<HTMLElement>("[data-bar]")?.style.background
      )
    ).toEqual([
      "var(--origin-local)",
      "var(--origin-local)",
      "var(--origin-foreign)",
      "var(--origin-local)",
      "var(--text-muted)",
    ])
  })
})

describe("The side panel's ultimate beneficial owners", () => {
  const section = () => panel()?.querySelector('[aria-labelledby="owners"]')
  const rows = () => [
    ...(section()?.querySelectorAll(
      'ul[aria-label="Ultimate beneficial owners"] > li'
    ) ?? []),
  ]

  test("are listed each once, with a focus link and each row as printed", async () => {
    await mount(viewOf(ownedRead))
    expect(rows().map(textOf)).toEqual([
      "MEITYThrough PT SUMBER KEMAKMURAN, which holds 41,096 %The map draws that holder's 52.83%, from the 5% and above bandDirectly: 0,706 %",
      "DJONIDirectly: 6,95 %",
      "GONEThrough PT LAIN: no readable percentage",
    ])
    expect(rows().map(hrefsOf)).toEqual([
      // Within the stock alone, as read.
      ["/investor-harbor?holder=MEITY&of=TRUE"],
      ["/investor-harbor?holder=DJONI"],
      ["/investor-harbor?holder=GONE"],
    ])
    expect(rows().map((row) => row.getAttribute("data-points"))).toEqual([
      "holder:MEITY",
      "holder:DJONI",
      "holder:GONE",
    ])
  })

  test("name the report's month and publish day, and link its PDF", async () => {
    await mount(viewOf(ownedRead))
    expect(textOf(section())).toContain(
      "Oct 2026's register report, published 10 Nov 2026"
    )
    const link = section()?.querySelector('a[href^="https:"]')
    expect(link?.getAttribute("href")).toBe(
      "https://www.idx.id/StaticData/true.pdf"
    )
    expect(link?.getAttribute("rel")).toContain("noreferrer")
  })

  test("are drawn as the map draws them, and a holder's marked on its holder row too", async () => {
    await mount(viewOf(ownedRead))
    const shapes = (el: Element | null | undefined) =>
      [...(el?.querySelectorAll("polygon") ?? [])].map((dot) => [
        dot.getAttribute("points")?.split(" ").length,
        dot.hasAttribute("data-mark"),
      ])
    const alone = [[3, false]]
    // A holder's circle, with the owner's triangle in it.
    const marked = [[3, true]]
    expect(rows().map(shapes)).toEqual([alone, marked, marked])
    expect(shapes(host.querySelector('[data-node="holder:MEITY"]'))).toEqual(
      alone
    )
    expect(shapes(host.querySelector('[data-node="holder:DJONI"]'))).toEqual(
      marked
    )
    expect(shapes(holderRow("DJONI"))).toEqual(marked)
    // After the shares, before its move.
    expect(wordsOf(holderRow("DJONI"))).toContain(
      "Local · Individual · in 3 stocks · 695 M shares · Ultimate beneficial owner · Down"
    )
    expect(textOf(holderRow("RISEN"))).not.toContain("beneficial")
  })

  test("change no lead figure, and no holder rows' order", async () => {
    await mount(stock)
    const before = [figures(), holderRows().length]
    await mount(viewOf(ownedRead))
    expect([figures(), holderRows().length]).toEqual(before)
  })

  test("are listed for a stock with no holders", async () => {
    await mount(viewOf({ ...ownedRead, links: [], hops: [], custodians: [] }))
    expect(rows()).toHaveLength(3)
    expect(panel()?.textContent).toContain(
      "No holder at 1% or more on 20 Nov 2026."
    )
    expect(panel()?.textContent).not.toContain("search another stock")
    // Nor for one whose report names no single person.
    await mount(
      viewOf({
        ...ownedRead,
        links: [],
        owners: [],
        undrawnRows: [{ ...owner("MASYARAKAT"), holder: undefined }],
      })
    )
    expect(panel()?.textContent).not.toContain("search another stock")
    // With no report either, the code may be wrong.
    await mount(viewOf({ ...stockRead, links: [] }))
    expect(panel()?.textContent).toContain("search another stock")
  })

  test("say why there is none, with no report", async () => {
    await mount(stock)
    expect(textOf(section())).toBe(
      "Ultimate beneficial owners" +
        "No register report of TRUE is parsed on or before 20 Nov 2026, so its ultimate beneficial owners aren't known."
    )
  })

  test("say when the report couldn't be read, or an earlier one is shown", async () => {
    const unreadReport = {
      period: Month.make("2026-11"),
      day: WibDate.make("2026-11-20"),
    }
    const note = () => textOf(section()?.querySelector('[role="note"]'))
    await mount(viewOf({ ...stockRead, unreadReport }))
    expect(note()).toBe(
      "TRUE's register report for Nov 2026, published 20 Nov 2026, couldn't be read, so its ultimate beneficial owners aren't known."
    )
    await mount(viewOf({ ...ownedRead, unreadReport }))
    expect(note()).toBe(
      "TRUE's register report for Nov 2026, published 20 Nov 2026, couldn't be read, so an earlier one is shown."
    )
    expect(rows()).toHaveLength(3)
  })

  test("say when the report's table is empty", async () => {
    await mount(viewOf({ ...ownedRead, owners: [] }))
    expect(textOf(section())).toContain(
      "The register report's table is empty: it names no ultimate beneficial owner."
    )
    expect(textOf(section())).toContain("published 10 Nov 2026")
    expect(section()?.querySelector("ul")).toBeNull()
  })

  test("say in a line that none is named around another focus, or with no trading day read", async () => {
    const none =
      "Ultimate beneficial ownersNo register report by then names an ultimate beneficial owner."
    await mount(holder)
    expect(textOf(section())).toBe(none)
    await mount(
      viewOf({
        ...stockRead,
        day: undefined,
        month: undefined,
        links: [],
        hops: [],
        custodians: [],
        offList: [],
      })
    )
    expect(textOf(section())).toBe(none)
  })

  test("list the rows not drawn, as printed, with no link", async () => {
    await mount(
      viewOf({
        ...ownedRead,
        undrawnRows: [
          { ...owner("MASYARAKAT"), holder: undefined },
          {
            ...owner("KELUARGA CONTOH"),
            holder: undefined,
            percentage: undefined,
            thousandths: undefined,
          },
        ],
      })
    )
    const list = section()?.querySelector('ul[aria-label="Rows not drawn"]')
    expect(textOf(section())).toContain("table also has these rows as printed")
    expect([...(list?.children ?? [])].map(textOf)).toEqual([
      "MASYARAKATDirectly: 0,706 %",
      "KELUARGA CONTOHDirectly: no readable percentage",
    ])
    expect(list?.querySelector("a")).toBeNull()
    expect(host.querySelector('[data-node="holder:MASYARAKAT"]')).toBeNull()
  })

  test("say the rows not drawn are all the table has, when they are", async () => {
    await mount(
      viewOf({
        ...ownedRead,
        owners: [],
        undrawnRows: [{ ...owner("MASYARAKAT"), holder: undefined }],
      })
    )
    expect(textOf(section())).toContain("table has these rows as printed")
  })

  test("never part a percentage from its %", async () => {
    await mount(viewOf(ownedRead))
    expect(section()?.textContent).toContain("41,096\u00a0%")
    expect(section()?.textContent).not.toContain("41,096 %")
  })

  test("flag a percentage that is none, and no other", async () => {
    await mount(viewOf(ownedRead))
    const flagged = [...(section()?.querySelectorAll("li") ?? [])].filter(
      (row) => row.querySelector(".text-warning svg") !== null
    )
    expect(flagged.map(textOf)).toEqual([
      "GONEThrough PT LAIN: no readable percentage",
    ])
  })

  test("show the band's figure under one that differs", async () => {
    await mount(
      viewOf({
        ...ownedRead,
        owners: [
          owner("DJONI", { percentage: "30,31 %", thousandths: 30_310 }),
          owner("MEITY", {
            direct: false,
            through: HolderKey.make("FALLEN"),
            route: "FALLEN",
            percentage: "41,096 %",
            thousandths: 41_096,
          }),
        ],
      })
    )
    expect(rows().map(textOf)).toEqual([
      "DJONIDirectly: 30,31 %The map draws 6.95%, from the 5% and above band",
      "MEITYThrough FALLEN, which holds 41,096 %The map draws that holder's 4.90%, from the 1% to 5% band",
    ])
    expect(textOf(holderRow("DJONI"))).toMatch(/^6\.95%/)
  })

  const chip = () =>
    [...(panel()?.querySelectorAll("button") ?? [])].find(
      (each) => textOf(each) === "Show on map: ultimate beneficial owners"
    )
  const entry = () =>
    [
      ...host.querySelectorAll<HTMLElement>('[aria-label="Filters"] button'),
    ].find((each) => each.textContent?.startsWith("Ultimate beneficial owner"))
  const node = (key: string) =>
    host.querySelector(`[data-node="holder:${key}"]`)
  const ownerLink = `[data-link^="holder:MEITY->"]`

  test("are hidden on the map by the chip bar's chip and the panel's toggle", async () => {
    await mount(viewOf(ownedRead))
    expect(entry()?.querySelector("polygon")).not.toBeNull()
    expect(entry()?.getAttribute("aria-pressed")).toBe("true")
    expect(chip()?.getAttribute("aria-pressed")).toBe("true")
    await act(async () => entry()?.click())
    await act(async () => chip()?.click())
    expect(set.mock.calls).toEqual([[false], [false]])
    set.mockReset()
    expect(node("MEITY")).not.toBeNull()
    expect(node("DJONI")?.querySelector("[data-mark]")).not.toBeNull()
    expect(host.querySelector(ownerLink)).not.toBeNull()
    const listed = rows().map(textOf)
    const focusLinks = rows().map(hrefsOf)

    await mount(viewOf(ownedRead), false)
    expect(entry()?.getAttribute("aria-pressed")).toBe("false")
    expect(chip()?.getAttribute("aria-pressed")).toBe("false")
    expect(node("MEITY")).toBeNull()
    expect(host.querySelector(ownerLink)).toBeNull()
    expect(node("GONE")).not.toBeNull()
    // Still a holder, with nothing of an owner on it.
    expect(node("DJONI")?.querySelector("[data-mark]")).toBeNull()
    expect(node("DJONI")?.getAttribute("aria-label")).not.toContain(
      "beneficial"
    )
    // The panel lists each all the same, with its focus link.
    expect(rows().map(textOf)).toEqual(listed)
    expect(rows().map(hrefsOf)).toEqual(focusLinks)
    await act(async () => chip()?.click())
    expect(set.mock.calls).toEqual([[true]])
    set.mockReset()
  })

  test("have no toggle where the map has none", async () => {
    await mount(stock)
    expect(entry()).toBeUndefined()
    expect(chip()).toBeUndefined()
    await mount(viewOf({ ...ownedRead, owners: [] }))
    expect(entry()).toBeUndefined()
    expect(chip()).toBeUndefined()
  })

  test("name no stake on the map, and dot their links", async () => {
    await mount(viewOf(ownedRead))
    expect(
      host
        .querySelector('[data-node="holder:MEITY"]')
        ?.getAttribute("aria-label")
    ).toBe(
      "MEITY, Ultimate beneficial owner of TRUE, Through PT SUMBER KEMAKMURAN, which holds 41,096 %, Directly: 0,706 %"
    )
    const link = (id: string) => host.querySelector(`[data-link="${id}"]`)
    const dots = link(`holder:MEITY->holder:${LONG}`)?.getAttribute(
      "stroke-dasharray"
    )
    expect(dots).toBeTruthy()
    expect(
      link("holder:MEITY->stock:TRUE")?.getAttribute("stroke-dasharray")
    ).toBe(dots)
    expect(
      link("stock:TRUE->holder:DJONI")?.hasAttribute("stroke-dasharray")
    ).toBe(false)
    expect(
      host
        .querySelector('[aria-roledescription="chart"]')
        ?.getAttribute("aria-label")
    ).toContain(", 1 ultimate beneficial owner with no stake on it. ")
  })
})

describe("The side panel's values", () => {
  const close = (code: string, at: number) => ({
    code: StockCode.make(code),
    close: at,
  })
  const named = () =>
    textOf(panel())?.match(/at the close of 20 Nov 2026/g)?.length ?? 0

  test("show a stock focus's on each holder row, the day named once", async () => {
    await mount(
      viewOf({ ...stockRead, closes: [close("TRUE", 150), close("TLKM", 9)] })
    )
    expect(wordsOf(holderRow("DJONI"))).toMatch(
      /^6\.95% DJONI 5% and above Rp104\.25 B Local · /
    )
    expect(wordsOf(holderRow("FALLEN"))).toMatch(/^4\.90% FALLEN Rp73\.5 B /)
    expect(named()).toBe(1)
  })

  test("are never in what a holder row cuts off", async () => {
    await mount(viewOf({ ...stockRead, closes: [close("TRUE", 150)] }))
    const row = holderRow("DJONI")
    expect(textOf(row)).toContain("Rp104.25 B")
    for (const cut of row.querySelectorAll("[data-cut]"))
      expect(cut.textContent).not.toContain("Rp")
  })

  test("sum a holder focus's in its Holdings summary, the stocks without one counted", async () => {
    await mount(
      viewOf({
        ...holderRead,
        closes: [close("TRUE", 150), close("TLKM", 2_800)],
      })
    )
    expect(figures()[0]).toEqual([
      "Value held",
      "Rp776.25 B",
      "At the close of 20 Nov 2026",
    ])
    expect(textOf(panel())).toContain(
      "1 of 3 holdings has no value: BSDE has no close on 20 Nov 2026."
    )
    expect(wordsOf(holderRow("TLKM"))).toMatch(
      /^2\.40% TLKM Issuer unknown Rp672 B /
    )
    expect(wordsOf(holderRow("BSDE"))).toMatch(
      /^2\.70% BSDE Issuer unknown Local /
    )
  })

  test("leave the stocks of no close out of a holder's sum, and name them", async () => {
    await mount(viewOf({ ...holderRead, closes: [close("TRUE", 150)] }))
    expect(figures()[0]).toEqual([
      "Value held",
      "Rp104.25 B",
      "At the close of 20 Nov 2026",
    ])
    expect(textOf(panel())).toContain(
      "2 of 3 holdings have no value: BSDE and TLKM have no close on 20 Nov 2026."
    )
  })

  const split = (code: string) => ({
    code: StockCode.make(code),
    exDate: DAY,
    paidOn: null,
    factor: null,
    shareFactor: null,
  })

  test("name a holder focus's stocks whose split is held apart from those of no close", async () => {
    await mount(
      viewOf({
        ...holderRead,
        closes: [close("TRUE", 150), close("TLKM", 2_800)],
        splits: [split("TLKM")],
      })
    )
    expect(textOf(panel())).toContain(
      "2 of 3 holdings have no value: BSDE has no close on 20 Nov 2026; a split or bonus issue of TLKM is held, not yet applied."
    )
    await mount(
      viewOf({
        ...holderRead,
        closes: ["BSDE", "TLKM", "TRUE"].map((code) => close(code, 150)),
        splits: ["BSDE", "TLKM", "TRUE"].map(split),
      })
    )
    expect(figures()[0]).toEqual(["Value held", "—", "Split or bonus held"])
    expect(textOf(panel())).toContain(
      "3 of 3 holdings have no value: splits or bonus issues of BSDE, TLKM, and TRUE are held, not yet applied."
    )
  })

  test("say a stock focus's split is held, for both bands or the 1% band alone", async () => {
    const closes = [close("TRUE", 150)]
    await mount(viewOf({ ...stockRead, closes, splits: [split("TRUE")] }))
    expect(textOf(panel())).toContain(
      "No values: a split or bonus issue of TRUE is held, not yet applied, so the close of 20 Nov 2026 doesn't fit the shares listed."
    )
    // The day's list has the new shares; the month's still hasn't.
    await mount(
      viewOf({
        ...stockRead,
        closes,
        splits: [{ ...split("TRUE"), exDate: WibDate.make("2026-11-18") }],
      })
    )
    expect(textOf(panel())).toContain(
      "None in the 1% to 5% band: a split or bonus issue of TRUE is held, not yet applied."
    )
    expect(textOf(panel())).toContain("Values at the close of 20 Nov 2026")
  })

  // Its 1:5 split's new shares, not in a list yet.
  const applied = (code: string, exDate = "2026-11-20") => ({
    ...split(code),
    exDate: WibDate.make(exDate),
    factor: 0.2,
  })

  test("say a stock focus's lists count the shares from before its split, both bands' or the 1% band's alone", async () => {
    const closes = [close("TRUE", 150)]
    const values = "Values at the close of 20 Nov 2026, Rp150."
    const old = (day: string) =>
      `KSEI's list doesn't count the new shares of ${day} yet.`
    const said = async (splits: InvestorHarborRead["splits"]) => {
      await mount(viewOf({ ...stockRead, closes, splits }))
      return [...(panel()?.querySelectorAll("p") ?? [])]
        .map(textOf)
        .find((text) => text?.startsWith("Values at the close"))
    }
    expect(await said([applied("TRUE")])).toBe(
      `${values} ${old("20 Nov 2026")}`
    )
    // The day's list has the new shares; the month's still hasn't.
    expect(await said([applied("TRUE", "2026-11-18")])).toBe(
      `${values} In the 1% to 5% band, ${old("18 Nov 2026")}`
    )
    expect(await said([applied("TRUE"), applied("TRUE", "2026-11-09")])).toBe(
      `${values} ${old("20 Nov 2026")} In the 1% to 5% band, ${old("9 Nov 2026")}`
    )
    // Both lists have them.
    expect(await said([applied("TRUE", "2026-10-01")])).toBe(values)
  })

  test("name each stock of a holder focus whose list counts the shares from before its split", async () => {
    await mount(
      viewOf({
        ...holderRead,
        closes: [close("TRUE", 150), close("TLKM", 2_800)],
        splits: [
          applied("TRUE"),
          applied("TLKM", "2026-11-09"),
          applied("BSDE"),
        ],
      })
    )
    const text = textOf(panel())
    expect(text).toContain(
      "KSEI's list doesn't count TLKM's new shares of 9 Nov 2026 yet."
    )
    expect(text).toContain(
      "KSEI's list doesn't count TRUE's new shares of 20 Nov 2026 yet."
    )
    // No value of it to explain.
    expect(text).not.toContain("BSDE's new shares")
  })

  test("say the closes couldn't be read, not that there were none", async () => {
    const unread = "The closes couldn't be read, so no values."
    await mount(viewOf({ ...stockRead, closes: "not read" }))
    expect(textOf(panel())).toContain(unread)
    expect(textOf(panel())).not.toContain("No close")
    await mount(viewOf({ ...holderRead, closes: "not read" }))
    expect(figures()[0]).toEqual(["Value held", "—", "Closes not read"])
    expect(textOf(panel())).toContain(unread)
    expect(textOf(panel())).not.toContain("no close")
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
  "The side panel's overview has a row of every node a %s focus's map draws but the focus and the hop beyond",
  async ([kind, view]) => {
    await mount(view)
    const rows = new Set(
      [...(panel()?.querySelectorAll("[data-points]") ?? [])].map((row) =>
        row.getAttribute("data-points")
      )
    )
    const beyond = new Set(
      (view.focus?.beyond ?? []).map((far) =>
        kind === "stock" ? `stock:${far.code}` : `holder:${far.holder}`
      )
    )
    const others = nodesOf(view).filter(
      ({ focus, id }) => !focus && !beyond.has(id)
    )
    expect(others.length).toBeGreaterThan(3)
    expect(others.map(({ id }) => id).filter((id) => !rows.has(id))).toEqual([])
  }
)

test("The side panel lists the hop beyond in its hub's details, each a link to its map", async () => {
  await mount(stock)
  await act(async () => holderRow("DJONI").querySelector("button")?.click())
  const others = [
    ...(panel()?.querySelectorAll('ul[aria-label="Its other stocks"] > li') ??
      []),
  ]
  expect(others.map(textOf)).toEqual([
    expect.stringMatching(/^2\.70% ?BSDE/),
    expect.stringMatching(/^2\.40% ?TLKM/),
  ])
  expect(others.flatMap(hrefsOf)).toEqual([
    "/investor-harbor?stock=BSDE",
    "/investor-harbor?stock=TLKM",
  ])
  // Its securities account, and back to the overview.
  expect(
    textOf(panel()?.querySelector('ul[aria-label="Securities accounts"]'))
  ).toMatch(/^YP ?BROKER YP ?6,000$/)
  await act(async () =>
    [...(panel()?.querySelectorAll("button") ?? [])]
      .find((button) => textOf(button) === "Overview")
      ?.click()
  )
  expect(host.querySelector("#investor-harbor-node")).toBeNull()
  expect(document.activeElement?.id).toBe("investor-harbor-focus")
})

describe("The side panel's selection", () => {
  const details = () => textOf(host.querySelector("#investor-harbor-node"))
  // A screen reader's click, on the node itself.
  const choose = (id: string) =>
    act(async () => {
      host
        .querySelector(`[data-node="${id}"]`)
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }))
    })
  const press = (key: string, on: Element = document.body) =>
    act(async () => {
      on.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
      )
    })
  const button = (name: string) =>
    [...(panel()?.querySelectorAll("button") ?? [])].find(
      (each) => textOf(each) === name
    )

  beforeEach(() => refocused.mockClear())

  test("shows the details of a node clicked on the map, and the overview for the focus", async () => {
    await mount(stock)
    await choose("holder:DJONI")
    expect(details()).toBe("DJONI")
    expect(textOf(panel())).toContain(
      "Local · Individual · 5% and above in TRUE"
    )
    expect(
      host
        .querySelector('[data-node="holder:DJONI"]')
        ?.getAttribute("aria-current")
    ).toBe("true")
    // The map keeps the focus: none moves to the panel.
    expect(document.activeElement?.id).not.toBe("investor-harbor-node")
    await choose("stock:TRUE")
    expect(details()).toBeUndefined()
    expect(host.querySelector("#investor-harbor-focus")).not.toBeNull()
    expect(refocused).not.toHaveBeenCalled()
  })

  test("selects none on Esc, but not on one typed in a field", async () => {
    await mount(stock)
    await choose("holder:DJONI")
    const field = host.querySelector('[role="combobox"]')
    if (field === null) throw new Error("no search")
    await press("Escape", field)
    expect(details()).toBe("DJONI")
    await press("Escape")
    expect(details()).toBeUndefined()
  })

  test("keeps the focus in the panel as Esc closes the details it holds", async () => {
    await mount(stock)
    await act(async () => holderRow("DJONI").querySelector("button")?.click())
    expect(document.activeElement?.id).toBe("investor-harbor-node")
    await press("Escape", document.activeElement ?? document.body)
    expect(details()).toBeUndefined()
    expect(document.activeElement?.id).toBe("investor-harbor-focus")
  })

  test("keeps the focus on the map as Esc closes the details", async () => {
    await mount(stock)
    const node = host.querySelector<SVGElement>('[data-node="holder:DJONI"]')
    if (node === null) throw new Error("no node")
    node.focus()
    await choose("holder:DJONI")
    await press("Escape", node)
    expect(details()).toBeUndefined()
    expect(document.activeElement).toBe(node)
  })

  test("comes back to the overview's sections from a node's details", async () => {
    const headings = () =>
      [...(panel()?.querySelectorAll("h3") ?? [])].map((h) => textOf(h))
    await mount(stock)
    const sections = headings()
    expect(sections).toContain("Off list")
    await choose("holder:DJONI")
    expect(headings()).not.toContain("Off list")
    await act(async () => button("Overview")?.click())
    expect(headings()).toEqual(sections)
  })

  test("refocuses on Center on, and opens a stock's page", async () => {
    await mount(stock)
    await choose("holder:DJONI")
    await act(async () => button("Center on DJONI")?.click())
    expect(refocused.mock.calls).toEqual([[{ holder: "DJONI" }]])
    await mount(holder)
    await choose("stock:TRUE")
    expect(hrefsOf(panel() ?? host)).toContain("/stocks/TRUE")
  })

  test("shows a holder's move: its % and lots, and its change in value in its colour alone", async () => {
    await mount(
      viewOf({
        ...stockRead,
        closes: [{ code: StockCode.make("TRUE"), close: 150 }],
      })
    )
    await choose("holder:DJONI")
    const moved = [...(panel()?.querySelectorAll("dl > div") ?? [])].find(
      (item) => item.firstElementChild?.textContent === "Holder move"
    )
    expect(textOf(moved)).toMatch(
      /^Holder move ?Down ?▼ 0\.77% down · ▼ 50,000 down lots · Rp750 M$/
    )
    expect(moved?.innerHTML).toMatch(/class="[^"]*text-down[^"]*">Rp750 M</)
  })

  test("describes a holder of the hop beyond by its own holding, not the focus's", async () => {
    await mount(
      viewOf({
        ...holderRead,
        hops: [
          held("OTHER", "TLKM", 1_000, {
            move: { kind: "up", shareChange: 5_000_000, percentageChange: 50 },
          }),
          held("OTHER", "BSDE", 300),
        ],
        custodians: [
          through("DJONI", "TRUE", "YP"),
          through("OTHER", "TLKM", "CC"),
        ],
        closes: [{ code: StockCode.make("TLKM"), close: 2_800 }],
      })
    )
    await choose("holder:OTHER")
    expect(details()).toBe("OTHER")
    expect(textOf(panel())).toContain(
      "Local · Corporate · 5% and above in TLKM"
    )
    expect(textOf(panel())).not.toContain("DJONI ")
    const shown = [...(panel()?.querySelectorAll("dl > div") ?? [])].map(
      (item) => [...item.children].map(textOf)
    )
    expect(shown).toEqual([
      ["Stake in TLKM", "10.00%"],
      ["Value at the close", "Rp2,800 B"],
      ["Shares", "1 B shares"],
      [
        "Holder move",
        expect.stringMatching(/^Up ?▲ 0\.50% up · ▲ 50,000 up lots · Rp14 B$/),
      ],
    ])
    expect(
      textOf(panel()?.querySelector('ul[aria-label="Securities accounts"]'))
    ).toMatch(/^CC ?BROKER CC ?6,000$/)
    // Its other stocks are besides the one it is described in.
    expect(
      [
        ...(panel()?.querySelectorAll(
          'ul[aria-label="Its other stocks"] > li'
        ) ?? []),
      ].map(textOf)
    ).toEqual([expect.stringMatching(/^3\.00% ?BSDE/)])
  })

  test("calls an account's custodian with no broker code Custodian", async () => {
    await mount(
      viewOf({
        ...stockRead,
        custodians: [
          {
            ...through("DJONI", "TRUE", "ZZ"),
            broker: undefined,
            name: "BANK KUSTODIAN",
          },
        ],
      })
    )
    await choose("holder:DJONI")
    expect(
      textOf(panel()?.querySelector('ul[aria-label="Securities accounts"]'))
    ).toMatch(/^Custodian ?BANK KUSTODIAN ?6,000$/)
  })

  test("says why a ≥1% holder lists no securities account", async () => {
    await mount(stock)
    await choose("holder:FALLEN")
    expect(textOf(panel())).toContain(
      "The reports list securities accounts for above-5% holders only."
    )
  })

  test("focuses the search on /, outside a field", async () => {
    await mount(stock)
    await press("/")
    expect(document.activeElement?.getAttribute("role")).toBe("combobox")
  })
})

test("The side panel's holder moves lead, the largest change in value first", async () => {
  await mount(
    viewOf({
      ...stockRead,
      closes: [{ code: StockCode.make("TRUE"), close: 150 }],
      offList: [left("GONE", "TRUE"), { ...left("TODAY", "TRUE"), since: DAY }],
    })
  )
  const moves = [
    ...(panel()?.querySelectorAll('ul[aria-label="Holder moves"] > li') ?? []),
  ].map(textOf)
  // Djoni's change is valued; the crossings and today's leaver aren't.
  expect(moves).toEqual([
    expect.stringMatching(/^Down ?DJONI ?Rp750 M ?▼ ?0\.77%/),
    expect.stringMatching(/^Down out of 5% ?FALLEN ?—/),
    expect.stringMatching(/^Up into 5% ?RISEN ?—/),
    expect.stringMatching(/^Off list ?TODAY ?— ?Left the list 20 Nov 2026/),
  ])
})

// A crossing is since month-end; its stored move is the day's alone, so its
// figures never sit beside the crossing's chip (codex review of
// apinrdw/kumora#893, round 5).
describe("A crossing that moved today", () => {
  const view = viewOf({
    ...stockRead,
    links: stockRead.links.map((link) =>
      link.name === "RISEN"
        ? {
            ...link,
            move: {
              kind: "down",
              shareChange: -5_000_000,
              percentageChange: -77,
            },
          }
        : link
    ),
    closes: [{ code: StockCode.make("TRUE"), close: 150 }],
  })
  const crossed = () => mount(view)

  test("names its crossing alone on the map, as its tooltip says it", () => {
    expect(nodesOf(view).find(({ id }) => id === "holder:RISEN")?.move).toEqual(
      { kind: "up into 5%", percentageChange: undefined }
    )
  })

  test("shows its other side of 5% in the details, not the day's move", async () => {
    await crossed()
    await act(async () => {
      host
        .querySelector('[data-node="holder:RISEN"]')
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }))
    })
    const moved = [...(panel()?.querySelectorAll("dl > div") ?? [])].find(
      (item) => item.firstElementChild?.textContent === "Holder move"
    )
    expect(textOf(moved)).toMatch(
      /^Holder move ?Up into 5% ?4\.50% at month-end$/
    )
  })

  test("shows its other side of 5% in the holder moves, not the day's move", async () => {
    await crossed()
    const row = [
      ...(panel()?.querySelectorAll('ul[aria-label="Holder moves"] > li') ??
        []),
    ].find((each) => each.textContent.includes("RISEN"))
    expect(textOf(row)).toMatch(
      /^Up into 5% ?RISEN ?— ?4\.50% at month-end · now 5\.10%$/
    )
  })

  test("shows its other side of 5% on its holder row, not the day's move", async () => {
    await crossed()
    const text = textOf(holderRow("RISEN"))
    expect(text).toContain("4.50% at month-end")
    expect(text).not.toMatch(/[▲▼]/)
  })
})

test.for([
  ["holder", holderRead.focus, left("DJONI", "TRUE"), "TRUE"],
  ["stock", stockRead.focus, left("GONE", "TRUE"), "GONE"],
] as const)(
  "The side panel's holder moves show a %s focus's last holding leaving the list",
  async ([, focus, last, name]) => {
    await mount(
      viewOf({ focus, links: [], offList: [{ ...last, since: DAY }] })
    )
    expect(
      [
        ...(panel()?.querySelectorAll('ul[aria-label="Holder moves"] > li') ??
          []),
      ].map(textOf)
    ).toEqual([
      expect.stringMatching(
        new RegExp(`^Off list ?${name} ?— ?Left the list 20 Nov 2026`)
      ),
    ])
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
    const link = row.querySelector<HTMLElement>("a, button")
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
    await over(holderRow("DJONI"))
    expect([lowered("holder:DJONI"), lowered(LONGEST)]).toEqual([false, true])
    expect(ringShown()).toBe(true)
    expect(tip()).toBeNull()
    // Its holder move's row and its holder row.
    expect(marked()).toEqual(["holder:DJONI", "holder:DJONI"])
    await offPanel()
    expect(lowered(LONGEST)).toBe(false)
    expect(ringShown()).toBe(false)
    expect(marked()).toEqual([])
  })

  test("emphasise the node of the row focused from the keyboard, until it is left", async () => {
    await mount(stock)
    const link = linkIn(holderRow("FALLEN"))
    await focusOn(link)
    expect([lowered("holder:FALLEN"), lowered(LONGEST)]).toEqual([false, true])
    await act(async () => link.blur())
    expect(lowered(LONGEST)).toBe(false)
  })

  test("emphasise the node of a details row hovered", async () => {
    await mount(stock)
    await act(async () => linkIn(holderRow("DJONI")).click())
    const row = panel()?.querySelector('ul[aria-label="Its other stocks"] > li')
    if (!row) throw new Error("no hop beyond")
    await over(row)
    expect(lowered("stock:BSDE")).toBe(false)
    expect(lowered("stock:TLKM")).toBe(true)
  })

  test("take no hover from a finger", async () => {
    await mount(stock)
    await over(holderRow("DJONI"), { pointerType: "touch" })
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
    expect(marked()).toEqual(["holder:DJONI", "holder:DJONI"])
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
    await over(holderRow("DJONI"))
    await over(holderRow("RISEN"))
    observer.disconnect()
    expect([...written]).toEqual([
      "attributes holder:DJONI",
      "attributes holder:RISEN",
    ])
  })

  test("stop emphasising a row's node as the panel goes", async () => {
    await mount(stock)
    await over(holderRow("DJONI"))
    await mount(holder)
    expect(marked()).toEqual([])
    expect(lowered("stock:TRUE")).toBe(false)
  })

  test("show the name a row cuts off whole, on hover and on focus", async () => {
    await mount(stock)
    const row = holderRow(LONG)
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
    await over(holderRow("DJONI"))
    expect(tip()).toBeNull()
  })
})

// `code`'s report, naming `key`.
const reporting = (code: string, key: string, percentage = "30,31") => ({
  code: StockCode.make(code),
  report: {
    period: Month.make("2026-10"),
    day: WibDate.make("2026-11-10"),
    url: `https://www.idx.id/StaticData/${code}.pdf`,
  },
  owners: [owner(key, { code: StockCode.make(code), percentage })],
})

describe("The side panel's stocks that report a focus", () => {
  const HOLDER = "Ultimate beneficial owner of"
  const STOCK = "Other stocks of its ultimate beneficial owners"
  const section = () => panel()?.querySelector('[aria-labelledby="reported"]')
  const rows = (title: string) => [
    ...(section()?.querySelectorAll(`ul[aria-label="${title}"] > li`) ?? []),
  ]
  const heading = () => textOf(panel()?.querySelector("h2"))
  const mapName = () =>
    host
      .querySelector('[aria-label^="Investor Harbor of"]')
      ?.getAttribute("aria-label")

  test("are none for a focus that none reports", async () => {
    await mount(stock)
    expect(section()).toBeNull()
    await mount(holder)
    expect(section()).toBeNull()
    expect(heading()).toBe("DJONI Holder")
  })

  const toggles = () =>
    [...(panel()?.querySelectorAll("[aria-pressed]") ?? [])]
      .map(textOf)
      .filter((text) => text !== "Show Off list1")
  test("are listed apart from a holder's own, each with its report", async () => {
    await mount(
      viewOf({
        ...holderRead,
        reported: [reporting("EMAS", "DJONI"), reporting("TRUE", "DJONI")],
      })
    )
    expect(heading()).toBe("DJONI Holder · ultimate beneficial owner")
    expect(rows(HOLDER).map(textOf)).toEqual([
      "EMAS Issuer unknownDirectly: 30,31 %Oct 2026's register report, published 10 Nov 2026 · PDF on IDX's site",
      "TRUE TRINITI TbkDirectly: 30,31 %The map draws 6.95%, from the 5% and above bandOct 2026's register report, published 10 Nov 2026 · PDF on IDX's site",
    ])
    expect(rows(HOLDER).map(hrefsOf)).toEqual([
      ["/investor-harbor?stock=EMAS", "https://www.idx.id/StaticData/EMAS.pdf"],
      ["/investor-harbor?stock=TRUE", "https://www.idx.id/StaticData/TRUE.pdf"],
    ])
    expect(figures()[0]).toEqual(["Value held", "—", "No close that day"])
    expect(textOf(holderRow("TRUE"))).toContain("Ultimate beneficial owner")
    expect(textOf(holderRow("TLKM"))).not.toContain("beneficial")
    expect(toggles()).toEqual(["Show on map: ultimate beneficial owners"])
    expect(mapName()).toContain(
      "Investor Harbor of DJONI: 3 stocks and 1 Off list, 1 other holder a hop beyond, 1 stock that reports it as an ultimate beneficial owner."
    )
  })

  test("are the map of an owner with no holding", async () => {
    await mount(
      viewOf({
        focus: {
          kind: "holder",
          key: HolderKey.make("MEITY"),
          name: "Meity",
          of: StockCode.make("EMAS"),
        },
        links: [],
        reported: [reporting("EMAS", "MEITY")],
      })
    )
    expect(heading()).toBe("Meity Ultimate beneficial owner of EMAS")
    expect(panel()?.textContent).toContain(
      "No stock held at 1% or more on 20 Nov 2026."
    )
    expect(panel()?.textContent).not.toContain("No stocks held by")
    expect(rows(HOLDER)).toHaveLength(1)
    // They are all of its map.
    expect(toggles()).toEqual([])
    // Its own shape, with a link to the stock.
    expect(
      host
        .querySelector('[data-node="holder:MEITY"] polygon')
        ?.getAttribute("points")
        ?.split(" ")
    ).toHaveLength(3)
    expect(
      host.querySelector('[data-node="stock:EMAS"]')?.getAttribute("aria-label")
    ).toBe(
      "EMAS, Reports the focus as an ultimate beneficial owner, Directly: 30,31 %"
    )
  })

  test("say no report names a holder that none lists", async () => {
    await mount(
      viewOf({
        focus: {
          kind: "holder",
          key: HolderKey.make("NO ONE"),
          name: undefined,
        },
        links: [],
      })
    )
    expect(panel()?.textContent).toContain(
      "no stock's newest register report by then names it as an ultimate beneficial owner"
    )
  })

  // Nothing is held or reported by the holder of one word, as `?holder=RUDY`
  // or, within a stock, `?holder=RUDY&of=TRUE`.
  test.each([
    [
      undefined,
      "and a register report's one-word name is matched within its own stock alone. Search for RUDY to find each stock whose report names one.",
    ],
    [
      StockCode.make("TRUE"),
      "and TRUE's newest register report by then doesn't name it as an ultimate beneficial owner.",
    ],
  ])("say what is known of a one-word name within %s", async (of, said) => {
    await mount(
      viewOf({
        focus: {
          kind: "holder",
          key: HolderKey.make("RUDY"),
          name: undefined,
          of,
        },
        links: [],
      })
    )
    expect(textOf(panel())).toContain(said)
  })

  test("name a stock focus's owners, each a focus link", async () => {
    await mount(
      viewOf({ ...ownedRead, reported: [reporting("EMAS", "DJONI")] })
    )
    expect(rows(STOCK).map(textOf)).toEqual([
      "EMAS Issuer unknownDJONIDirectly: 30,31 %Oct 2026's register report, published 10 Nov 2026 · PDF on IDX's site",
    ])
    expect(rows(STOCK).map((row) => row.getAttribute("data-points"))).toEqual([
      "stock:EMAS",
    ])
    expect(
      section()?.querySelector("[data-points='holder:DJONI']")
    ).not.toBeNull()
    expect(host.querySelector('[data-node="stock:EMAS"]')).not.toBeNull()
  })

  test("say when some are left out", async () => {
    await mount(
      viewOf({
        ...ownedRead,
        reported: [reporting("EMAS", "DJONI")],
        reportedCut: true,
      })
    )
    expect(textOf(section())).toContain("only the first by code are")
  })
})
