import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { describe, expect, test } from "vitest"

import { HolderMapPage } from "@/components/holder-map/holder-map"
import { HolderMapGraph } from "@/components/holder-map/holder-map-graph"
import type { FocusListState } from "@/components/holder-map/use-focus-list"
import { CustodianId, HolderKey } from "@/domain/holdings"
import { type HolderMapView, holderMapView } from "@/lib/holder-map"

import { renderAt } from "../../support/render-at"

const landing: HolderMapView = {
  day: WibDate.make("2026-06-25"),
  month: WibDate.make("2026-04-30"),
  refused: undefined,
  days: [WibDate.make("2026-06-25"), WibDate.make("2026-11-20")],
  focus: undefined,
  mostHeld: [{ code: StockCode.make("FLMC"), issuerName: "FLMC", holders: 13 }],
}

const page = () => (
  <HolderMapPage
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

const at = (map: HolderMapView, list: FocusListState) =>
  renderAt("/holder-map", () => (
    <HolderMapPage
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

describe("HolderMapPage's header", () => {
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

describe("HolderMapPage's stocks most held", () => {
  test("keep the day picked", async () => {
    const html = await renderAt("/holder-map?day=2026-06-25", page)
    expect(mostHeldHref(html)).toBe("/holder-map?stock=FLMC&day=2026-06-25")
  })

  test("open the newest day when none is picked", async () => {
    const html = await renderAt("/holder-map", page)
    expect(mostHeldHref(html)).toBe("/holder-map?stock=FLMC")
  })
})

const throughCustodian = Effect.runSync(
  holderMapView({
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
  })
)

test("HolderMapPage lists custodians without a link", async () => {
  const html = await renderAt("/holder-map?stock=TRUE", () => (
    <HolderMapPage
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
  expect(html).toContain("holder=DJONI")
  expect(html).not.toContain("custodian=")
})

test("HolderMapPage puts the search before the map, and the map before its side panel", async () => {
  const html = await at(throughCustodian, { _tag: "Loading" })
  const places = [
    'role="combobox"',
    'id="holder-map-graph"',
    'aria-label="Map view"',
    ">Legend<",
    'id="holder-map-focus"',
    'id="band-5"',
  ].map((each) => html.indexOf(each))
  expect(places).not.toContain(-1)
  expect(places).toEqual([...places].sort((one, other) => one - other))
})

// A holder that left its only stock: no bands' holdings, one Off list
// holding.
const leftEverything = Effect.runSync(
  holderMapView({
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
  })
)

const leftPage = (showOffList: boolean) => () => (
  <HolderMapPage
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

describe("HolderMapPage's focus with only Off list holdings", () => {
  test("draws the map while the Off list is shown", async () => {
    const html = await renderAt("/holder-map?holder=DJONI", leftPage(true))
    expect(html).toContain('id="holder-map-graph"')
    expect(html).toContain("No stocks held by DJONI")
  })

  test("draws it with the Off list hidden too, for the legend to show it again", async () => {
    const html = await renderAt(
      "/holder-map?holder=DJONI&offList=hide",
      leftPage(false)
    )
    expect(html).toContain('id="holder-map-graph"')
    expect(html).toContain("No stocks held by DJONI")
  })
})

describe("HolderMapGraph's search note", () => {
  const focus = leftEverything.focus
  const graph = (showOffList: boolean) => () =>
    focus && (
      <HolderMapGraph
        focus={focus}
        hidden={new Set(showOffList ? [] : ["off list" as const])}
        onHide={() => undefined}
        onRefocus={() => undefined}
        searched="stock:TRUE"
        onClearSearched={() => undefined}
      />
    )

  test("names a searched Off list node while it is shown", async () => {
    const html = await renderAt("/holder-map?holder=DJONI", graph(true))
    expect(html).toContain("is labelled on the map")
  })

  test("names none once the Off list toggle hides it", async () => {
    const html = await renderAt("/holder-map?holder=DJONI", graph(false))
    expect(html).not.toContain("is labelled on the map")
  })
})

// A focus whose newest group of leavings alone passes the Off list's row
// budget: none of its earlier holdings fit, and older ones were left out
// (ADR 0133).
const cutEmpty = Effect.runSync(
  holderMapView({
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
  })
)

const cutEmptyPage = (showOffList: boolean) => () => (
  <HolderMapPage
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

describe("HolderMapPage's Off list cut to none", () => {
  test("says older holdings were left out", async () => {
    const html = await renderAt("/holder-map?holder=DJONI", cutEmptyPage(true))
    expect(html).toContain("Older ones are left out.")
  })

  test("says so while the Off list is hidden too", async () => {
    const html = await renderAt(
      "/holder-map?holder=DJONI&offList=hide",
      cutEmptyPage(false)
    )
    expect(html).toContain("Older ones are left out.")
  })
})
