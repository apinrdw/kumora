import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { describe, expect, test } from "vitest"

import { InvestorHarborPage } from "@/components/investor-harbor/investor-harbor"
import { InvestorHarborGraph } from "@/components/investor-harbor/investor-harbor-graph"
import type { FocusListState } from "@/components/investor-harbor/use-focus-list"
import { CustodianId, HolderKey } from "@/domain/holdings"
import {
  type InvestorHarborView,
  investorHarborView,
} from "@/lib/investor-harbor"

import { renderAt } from "../../support/render-at"

const landing: InvestorHarborView = {
  day: WibDate.make("2026-06-25"),
  month: WibDate.make("2026-04-30"),
  refused: undefined,
  days: [WibDate.make("2026-06-25"), WibDate.make("2026-11-20")],
  focus: undefined,
  mostHeld: [{ code: StockCode.make("FLMC"), issuerName: "FLMC", holders: 13 }],
  dayHolderMoves: [
    {
      code: StockCode.make("NSSS"),
      issuerName: "NUSANTARA SAWIT SEJAHTERA Tbk, PT",
      holder: "INDONESIA SAMUEL SEKURITAS#1",
      name: "PT SAMUEL SEKURITAS INDONESIA",
      origin: "local",
      move: "down",
      shareChange: -219_424_600,
      percentageChange: -92,
      stakeBefore: 4494,
      stakeNow: 4402,
      valueChange: -2_194_246_000,
    },
    {
      code: StockCode.make("ENRG"),
      issuerName: "ENERGI MEGA PERSADA Tbk, PT",
      holder: "CGS HONG INTERNATIONAL KONG LIMITED SECURITIES#1",
      name: "CGS INTERNATIONAL SECURITIES HONG KONG LIMITED",
      origin: "foreign",
      move: "new",
      shareChange: 2_901_977_507,
      percentageChange: undefined,
      stakeBefore: undefined,
      stakeNow: 728,
      valueChange: 290_197_750_700,
    },
    {
      code: StockCode.make("ENRG"),
      issuerName: "ENERGI MEGA PERSADA Tbk, PT",
      holder: "INDONESIA MAYBANK SEKURITAS#1",
      name: "MAYBANK SEKURITAS INDONESIA",
      origin: "local",
      move: "transfer",
      shareChange: 0,
      percentageChange: 0,
      stakeBefore: 657,
      stakeNow: 657,
      valueChange: 0,
    },
    {
      code: StockCode.make("NSSS"),
      issuerName: "NUSANTARA SAWIT SEJAHTERA Tbk, PT",
      holder: "BERSAMA SAMUEL TUMBUH#1",
      name: "PT SAMUEL TUMBUH BERSAMA",
      origin: "local",
      move: "off list",
      shareChange: -8_162_940_500,
      percentageChange: undefined,
      stakeBefore: 3430,
      stakeNow: undefined,
      valueChange: undefined,
    },
  ],
}

const page = () => (
  <InvestorHarborPage
    map={landing}
    list={{ _tag: "Loading" }}
    onRefocus={() => undefined}
    onDay={() => undefined}
    showOffList
    onShowOffList={() => undefined}
    showOwners
    onShowOwners={() => undefined}
  />
)

const listed = {
  _tag: "Ready",
  list: {
    stocks: [{ code: StockCode.make("FLMC"), issuerName: "FLMC" }],
    holders: Array.from({ length: 1_234 }, (_none, at) => ({
      key: HolderKey.make(`HOLDER ${at}`),
      name: `HOLDER ${at}`,
    })),
    owners: [],
  },
} as const

const at = (map: InvestorHarborView, list: FocusListState) =>
  renderAt("/investor-harbor", () => (
    <InvestorHarborPage
      map={map}
      list={list}
      onRefocus={() => undefined}
      onDay={() => undefined}
      showOffList
      onShowOffList={() => undefined}
      showOwners
      onShowOwners={() => undefined}
    />
  ))

describe("InvestorHarborPage's header", () => {
  test("counts what the search lists for the day", async () => {
    expect(await at(landing, listed)).toContain("1,234 holders · 1 stock")
  })

  test("counts nothing until the list loads, or on a refused day", async () => {
    expect(await at(landing, { _tag: "Loading" })).not.toMatch(/\d holders ·/)
    const refused = { ...landing, refused: WibDate.make("2026-06-27") }
    expect(await at(refused, listed)).not.toMatch(/\d holders ·/)
  })
})

const mostHeldHref = (html: string) =>
  /href="([^"]*stock=FLMC[^"]*)"/.exec(html)?.[1]?.replaceAll("&amp;", "&")

describe("InvestorHarborPage's stocks most held", () => {
  test("keep the day picked", async () => {
    const html = await renderAt("/investor-harbor?day=2026-06-25", page)
    expect(mostHeldHref(html)).toBe(
      "/investor-harbor?stock=FLMC&day=2026-06-25"
    )
  })

  test("open the newest day when none is picked", async () => {
    const html = await renderAt("/investor-harbor", page)
    expect(mostHeldHref(html)).toBe("/investor-harbor?stock=FLMC")
  })
})

// The text of the table's rows, its cells apart.
const rowsOf = (html: string) =>
  [...html.matchAll(/<tr[^>]*tabindex="0"[^>]*>(.*?)<\/tr>/g)].map(([, row]) =>
    (row ?? "")
      // A closed tooltip renders hidden, with its arrow as its last child.
      .replaceAll(/<div[^>]*role="tooltip"[^>]*>.*?<\/div><\/div>/g, "")
      .replaceAll(/<\/td>/g, " | ")
      .replaceAll(/<[^>]+>/g, "")
      .replaceAll("&#x27;", "'")
      .replaceAll(/\s+/g, " ")
      .trim()
  )

describe("InvestorHarborPage's start page", () => {
  test("says what the two bands are as of", async () => {
    expect(await at(landing, listed)).toContain(
      "The 5% band is 25 Jun 2026&#x27;s above-5% report; the 1% band is Apr 2026&#x27;s above-1% report."
    )
  })

  test("lists the Day's holder moves, each change in % marked, never in pp, and a crossing of 5% shown by its move alone", async () => {
    const html = await at(landing, listed)
    expect(html).toContain("Day&#x27;s holder moves")
    expect(html).toContain("Value of change")
    // A change in value beside its % change keeps only its colour; one
    // with no % change beside it is marked as a change; zero is muted.
    expect(rowsOf(html)).toEqual([
      "NSSSNUSANTARA SAWIT SEJAHTERA Tbk, PT | PT SAMUEL SEKURITAS INDONESIA, Local | Down | ▼ 0.92% turun | Rp2.19 B | 44.02% |",
      "ENRGENERGI MEGA PERSADA Tbk, PT | CGS INTERNATIONAL SECURITIES HONG KONG LIMITED, Foreign | New | — | ▲ Rp290.2 B naik | 7.28% |",
      "ENRGENERGI MEGA PERSADA Tbk, PT | MAYBANK SEKURITAS INDONESIA, Local | Transfer | 0.00% tidak berubah | Rp0 | 6.57% |",
      "NSSSNUSANTARA SAWIT SEJAHTERA Tbk, PT | PT SAMUEL TUMBUH BERSAMA, Local | Off list | — | — | — |",
    ])
    expect(html).toMatch(/class="[^"]*text-down[^"]*">Rp2\.19 B</)
    expect(html).toMatch(/class="[^"]*text-muted-foreground[^"]*">Rp0</)
    expect(html).not.toMatch(/\dpp\b|\bpts\b|[+−]Rp/)
  })

  test("says so on a day no above-5% holder moved", async () => {
    const html = await at({ ...landing, dayHolderMoves: [] }, listed)
    expect(html).toContain("No above-5% holder moved on 25 Jun 2026.")
    expect(rowsOf(html)).toEqual([])
  })

  test("ranks the stocks most held with a bar of each count", async () => {
    const html = await at(
      {
        ...landing,
        mostHeld: [
          { code: StockCode.make("FLMC"), issuerName: "FLMC", holders: 12 },
          { code: StockCode.make("AADI"), issuerName: "ADARO", holders: 3 },
        ],
      },
      listed
    )
    expect(html).toContain("Most ≥1% holders")
    expect(html).toMatch(/width:100%.*12<span class="sr-only"> holders/)
    expect(html).toMatch(/width:25%.*3<span class="sr-only"> holders/)
  })
})

const throughCustodian = Effect.runSync(
  investorHarborView({
    day: WibDate.make("2026-11-20"),
    month: WibDate.make("2026-10-30"),
    refused: undefined,
    days: [WibDate.make("2026-11-20")],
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
        gap: false,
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
    offList: [],
    offListCut: false,
    registerReport: undefined,
    owners: [],
    reported: [],
    reportedCut: false,
    undrawnRows: [],
    unreadReport: undefined,
    mostHeld: [],
    dayHolderMoves: [],
  })
)

test("InvestorHarborPage lists custodians without a link", async () => {
  const html = await renderAt("/investor-harbor?stock=TRUE", () => (
    <InvestorHarborPage
      map={throughCustodian}
      list={{ _tag: "Loading" }}
      onRefocus={() => undefined}
      onDay={() => undefined}
      showOffList
      onShowOffList={() => undefined}
      showOwners
      onShowOwners={() => undefined}
    />
  ))
  expect(html).toContain("MIRAE")
  expect(html).toContain(">DJONI</button>")
  expect(html).not.toContain("custodian=")
})

test("InvestorHarborPage puts the search before the map, and the map before its side panel", async () => {
  const html = await at(throughCustodian, { _tag: "Loading" })
  const places = [
    'role="combobox"',
    'id="investor-harbor-graph"',
    'aria-label="Map view"',
    ">Legend<",
    'id="investor-harbor-focus"',
    'id="band-5"',
  ].map((each) => html.indexOf(each))
  expect(places).not.toContain(-1)
  expect(places).toEqual([...places].sort((one, other) => one - other))
})

// A holder that left its only stock: no bands' holdings, one Off list
// holding.
const leftEverything = Effect.runSync(
  investorHarborView({
    day: WibDate.make("2026-11-20"),
    month: WibDate.make("2026-10-30"),
    refused: undefined,
    days: [WibDate.make("2026-11-20")],
    focus: { kind: "holder", key: HolderKey.make("DJONI"), name: "DJONI" },
    links: [],
    hops: [],
    custodians: [],
    issuers: [],
    closes: [],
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
    mostHeld: [],
    dayHolderMoves: [],
  })
)

const leftPage = (showOffList: boolean) => () => (
  <InvestorHarborPage
    map={leftEverything}
    list={{ _tag: "Loading" }}
    onRefocus={() => undefined}
    onDay={() => undefined}
    showOffList={showOffList}
    onShowOffList={() => undefined}
    showOwners
    onShowOwners={() => undefined}
  />
)

describe("InvestorHarborPage's focus with only Off list holdings", () => {
  test("draws the map while the Off list is shown", async () => {
    const html = await renderAt("/investor-harbor?holder=DJONI", leftPage(true))
    expect(html).toContain('id="investor-harbor-graph"')
    expect(html).toContain("No stocks held by DJONI")
  })

  test("draws it with the Off list hidden too, for the legend to show it again", async () => {
    const html = await renderAt(
      "/investor-harbor?holder=DJONI&offList=hide",
      leftPage(false)
    )
    expect(html).toContain('id="investor-harbor-graph"')
    expect(html).toContain("No stocks held by DJONI")
  })
})

describe("InvestorHarborGraph's search note", () => {
  const focus = leftEverything.focus
  const graph = (showOffList: boolean) => () =>
    focus && (
      <InvestorHarborGraph
        focus={focus}
        hidden={new Set(showOffList ? [] : ["off list" as const])}
        onHide={() => undefined}
        onRefocus={() => undefined}
        searched="stock:TRUE"
        onClearSearched={() => undefined}
      />
    )

  test("names a searched Off list node while it is shown", async () => {
    const html = await renderAt("/investor-harbor?holder=DJONI", graph(true))
    expect(html).toContain("is labelled on the map")
  })

  test("names none once the Off list toggle hides it", async () => {
    const html = await renderAt("/investor-harbor?holder=DJONI", graph(false))
    expect(html).not.toContain("is labelled on the map")
  })
})

// A focus whose newest group of leavings alone passes the Off list's row
// budget: none of its earlier holdings fit, and older ones were left out
// (ADR 0133).
const cutEmpty = Effect.runSync(
  investorHarborView({
    day: WibDate.make("2026-11-20"),
    month: WibDate.make("2026-10-30"),
    refused: undefined,
    days: [WibDate.make("2026-11-20")],
    focus: { kind: "holder", key: HolderKey.make("DJONI"), name: "DJONI" },
    links: [],
    hops: [],
    custodians: [],
    issuers: [],
    closes: [],
    offList: [],
    offListCut: true,
    registerReport: undefined,
    owners: [],
    reported: [],
    reportedCut: false,
    undrawnRows: [],
    unreadReport: undefined,
    mostHeld: [],
    dayHolderMoves: [],
  })
)

const cutEmptyPage = (showOffList: boolean) => () => (
  <InvestorHarborPage
    map={cutEmpty}
    list={{ _tag: "Loading" }}
    onRefocus={() => undefined}
    onDay={() => undefined}
    showOffList={showOffList}
    onShowOffList={() => undefined}
    showOwners
    onShowOwners={() => undefined}
  />
)

describe("InvestorHarborPage's Off list cut to none", () => {
  test("says older holdings were left out", async () => {
    const html = await renderAt(
      "/investor-harbor?holder=DJONI",
      cutEmptyPage(true)
    )
    expect(html).toContain("Older ones are left out.")
  })

  test("says so while the Off list is hidden too", async () => {
    const html = await renderAt(
      "/investor-harbor?holder=DJONI&offList=hide",
      cutEmptyPage(false)
    )
    expect(html).toContain("Older ones are left out.")
  })
})
