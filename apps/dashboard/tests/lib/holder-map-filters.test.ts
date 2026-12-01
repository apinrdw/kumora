import { describe, expect, it } from "@effect/vitest"
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { CustodianId, HolderKey, Month } from "@/domain/holdings"
import { holderMapView } from "@/lib/holder-map"
import { type Filter, shownNodes } from "@/lib/holder-map-filters"
import type {
  HolderMapCustodianLink,
  HolderMapLink,
  HolderMapOffList,
  HolderMapRead,
} from "@/server/holdings/holder-map-schema"

const DAY = WibDate.make("2026-11-20")

const held = (
  code: string,
  holder: string,
  band: HolderMapLink["band"],
  origin?: HolderMapLink["origin"]
): HolderMapLink => ({
  code: StockCode.make(code),
  band,
  holder: HolderKey.make(holder),
  name: holder,
  percentageHundredths: band === "5%" ? 900 : 300,
  shares: 1_000,
  origin,
  investorType: "CP",
  move: undefined,
  gap: false,
  crossing: undefined,
})
const left = (code: string, holder: string): HolderMapOffList => ({
  code: StockCode.make(code),
  band: "5%",
  holder: HolderKey.make(holder),
  name: holder,
  since: DAY,
  percentageHundredths: 600,
})
// Through a broker, or a custodian bank.
const through = (
  code: string,
  holder: string,
  custodian: "YP" | "CITI"
): HolderMapCustodianLink => ({
  code: StockCode.make(code),
  holder: HolderKey.make(holder),
  custodian: CustodianId.make(custodian),
  broker: custodian === "YP" ? BrokerCode.make("YP") : undefined,
  name: custodian,
  shares: 500,
})
const read = (of: Partial<HolderMapRead>): HolderMapRead => ({
  day: DAY,
  month: WibDate.make("2026-10-30"),
  refused: undefined,
  days: [DAY],
  focus: { kind: "stock", code: StockCode.make("TRUE"), issuerName: "TRUE" },
  links: [],
  hops: [],
  custodians: [],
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
  ...of,
})

const graphOf = Effect.fnUntraced(function* (of: HolderMapRead) {
  const { focus } = yield* holderMapView(of)
  if (focus === undefined) return yield* Effect.die("no focus")
  return focus.graph
})
// What is shown of `of` with `hidden` hidden, but the focus, by key.
const shown = Effect.fnUntraced(function* (
  of: HolderMapRead,
  ...hidden: ReadonlyArray<Filter>
) {
  const nodes = yield* shownNodes(yield* graphOf(of), new Set(hidden))
  if (nodes.filter(({ focus }) => focus).length !== 1)
    return yield* Effect.die("no focus shown")
  return nodes
    .filter(({ focus }) => !focus)
    .map(({ id }) => id.replace(/^\w+:/, ""))
})
const legend = Effect.fnUntraced(function* (of: HolderMapRead) {
  const { focus } = yield* holderMapView(of)
  return focus?.legend.map(({ label }) => label)
})

// Held by a local above 5% and a foreigner below it, both holding BSDE too, and
// by two of mixed and unknown origin; one left it.
const STOCK = read({
  links: [
    held("TRUE", "LOCAL", "5%", "local"),
    held("TRUE", "FOREIGN", "1%", "foreign"),
    held("TRUE", "MIXED", "5%", "mixed"),
    held("TRUE", "UNKNOWN", "1%"),
  ],
  hops: [
    held("BSDE", "LOCAL", "5%", "local"),
    held("BSDE", "FOREIGN", "1%", "foreign"),
    held("ASRI", "LOCAL", "1%", "local"),
  ],
  custodians: [
    through("TRUE", "LOCAL", "YP"),
    through("TRUE", "MIXED", "CITI"),
  ],
  offList: [left("TRUE", "LEFT")],
})
// Holds one stock in each band, the first with two other holders, one of them
// through a bank.
const HOLDER = read({
  focus: { kind: "holder", key: HolderKey.make("DJONI"), name: "DJONI" },
  links: [
    held("TRUE", "DJONI", "5%", "local"),
    held("BSDE", "DJONI", "1%", "local"),
  ],
  hops: [
    held("TRUE", "FOREIGN", "5%", "foreign"),
    held("TRUE", "LOCAL", "1%", "local"),
  ],
  custodians: [
    through("TRUE", "FOREIGN", "CITI"),
    through("TRUE", "DJONI", "YP"),
  ],
})
const CUSTODIAN = read({
  focus: {
    kind: "custodian",
    id: CustodianId.make("YP"),
    broker: BrokerCode.make("YP"),
    name: "YP",
  },
  links: [held("TRUE", "LOCAL", "5%", "local")],
  custodians: [through("TRUE", "LOCAL", "YP")],
})

describe("shownNodes", () => {
  it.effect("shows every node with nothing hidden", () =>
    Effect.gen(function* () {
      const { nodes } = yield* graphOf(STOCK)
      expect(yield* shownNodes(yield* graphOf(STOCK), new Set())).toEqual(nodes)
    })
  )

  it.effect("shows a holder that passes both its band and its origin", () =>
    Effect.gen(function* () {
      const only = ["stock", "broker", "custodian bank", "off list"] as const
      expect(yield* shown(STOCK, ...only)).toEqual([
        "LOCAL",
        "MIXED",
        "FOREIGN",
        "UNKNOWN",
      ])
      expect(yield* shown(STOCK, ...only, "local")).toEqual([
        "MIXED",
        "FOREIGN",
        "UNKNOWN",
      ])
      expect(yield* shown(STOCK, ...only, "5%")).toEqual(["FOREIGN", "UNKNOWN"])
      expect(yield* shown(STOCK, ...only, "5%", "foreign")).toEqual(["UNKNOWN"])
      // Of mixed or unknown origin: by its band alone.
      expect(yield* shown(STOCK, ...only, "local", "foreign")).toEqual([
        "MIXED",
        "UNKNOWN",
      ])
      expect(yield* shown(STOCK, ...only, "5%", "1%")).toEqual([])
    })
  )

  it.effect(
    "hides what hangs on no shown node, and keeps what hangs on one",
    () =>
      Effect.gen(function* () {
        // ASRI and YP hang on LOCAL alone, BSDE on FOREIGN too.
        expect(yield* shown(STOCK, "local")).toEqual([
          "MIXED",
          "FOREIGN",
          "UNKNOWN",
          "LEFT",
          "BSDE",
          "CITI",
        ])
        expect(yield* shown(STOCK, "5%", "1%")).toEqual(["LEFT"])
      })
  )

  it.effect(
    "hides the hop beyond's stocks, brokers and banks by their own",
    () =>
      Effect.gen(function* () {
        const all = yield* shown(STOCK)
        const without = (...ids: ReadonlyArray<string>) =>
          all.filter((id) => !ids.includes(id))
        expect(yield* shown(STOCK, "stock")).toEqual(without("BSDE", "ASRI"))
        expect(yield* shown(STOCK, "broker")).toEqual(without("YP"))
        expect(yield* shown(STOCK, "custodian bank")).toEqual(without("CITI"))
        // It has no band or origin any more.
        expect(yield* shown(STOCK, "off list")).toEqual(without("LEFT"))
      })
  )

  it.effect(
    "hides a holder focus's stocks by band, and their other holders",
    () =>
      Effect.gen(function* () {
        expect(yield* shown(HOLDER)).toEqual([
          "TRUE",
          "BSDE",
          "FOREIGN",
          "LOCAL",
          "CITI",
          "YP",
        ])
        // FOREIGN hangs on TRUE, CITI on it; YP on the focus.
        expect(yield* shown(HOLDER, "5%")).toEqual(["BSDE", "YP"])
        expect(yield* shown(HOLDER, "1%")).toEqual([
          "TRUE",
          "FOREIGN",
          "CITI",
          "YP",
        ])
        expect(yield* shown(HOLDER, "foreign")).toEqual([
          "TRUE",
          "BSDE",
          "LOCAL",
          "YP",
        ])
        expect(yield* shown(HOLDER, "stock")).toEqual(yield* shown(HOLDER))
      })
  )

  it.effect("hides a custodian focus's stocks with their holders", () =>
    Effect.gen(function* () {
      expect(yield* shown(CUSTODIAN)).toEqual(["LOCAL", "TRUE"])
      expect(yield* shown(CUSTODIAN, "stock")).toEqual(["LOCAL"])
      expect(yield* shown(CUSTODIAN, "local")).toEqual([])
      // The focus shows whatever is hidden.
      expect(yield* shown(CUSTODIAN, "broker")).toEqual(["LOCAL", "TRUE"])
    })
  )

  it.effect("shows a node of the hop beyond that had no link to lose", () =>
    Effect.gen(function* () {
      const graph = yield* graphOf(STOCK)
      const alone = { ...graph, links: [] }
      const ids = (yield* shownNodes(alone, new Set(["off list"]))).map(
        ({ id }) => id
      )
      expect(ids).toContain("stock:BSDE")
    })
  )
})

describe("legendOf", () => {
  it.effect("lists each filter in order, as the map has nodes of it", () =>
    Effect.gen(function* () {
      expect(yield* legend(STOCK)).toEqual([
        "Stock",
        "5% and above",
        "1% to 5%",
        "Broker",
        "Custodian bank",
        "Off list",
        "Local",
        "Foreign",
      ])
    })
  )

  it.effect("leaves out one with nothing to hide", () =>
    Effect.gen(function* () {
      // Its focus is a broker, and none of its own.
      expect(yield* legend(CUSTODIAN)).toEqual([
        "Stock",
        "5% and above",
        "Local",
      ])
      // Its stocks are by their bands.
      expect(
        yield* legend(read({ ...HOLDER, hops: [], custodians: [] }))
      ).toEqual(["5% and above", "1% to 5%"])
      expect(
        yield* legend(read({ links: [held("TRUE", "MIXED", "1%", "mixed")] }))
      ).toEqual(["1% to 5%"])
      expect(yield* legend(read({ offList: [left("TRUE", "LEFT")] }))).toEqual([
        "Off list",
      ])
    })
  )
})

describe("reported beneficial owners", () => {
  const owner = (
    holder: string,
    via?: string
  ): HolderMapRead["owners"][number] => ({
    code: StockCode.make("TRUE"),
    holder: HolderKey.make(holder),
    name: holder,
    direct: via === undefined,
    through: via === undefined ? undefined : HolderKey.make(via),
    route: via,
    percentage: "1 %",
    thousandths: 1_000,
  })
  const OWNED = read({
    ...STOCK,
    custodians: [],
    offList: [left("TRUE", "LEFT"), left("TRUE", "GONE")],
    registerReport: {
      period: Month.make("2026-10"),
      day: WibDate.make("2026-11-10"),
      url: "https://www.idx.id/x.pdf",
    },
    owners: [
      owner("DIRECT"),
      owner("VIA", "FOREIGN"),
      owner("LOCAL"),
      owner("LEFT"),
    ],
  })
  const ALL = [
    "LOCAL",
    "MIXED",
    "FOREIGN",
    "UNKNOWN",
    "GONE",
    "LEFT",
    "ASRI",
    "BSDE",
    "DIRECT",
    "VIA",
  ]

  it.effect("are hidden by their entry, but for holders", () =>
    Effect.gen(function* () {
      expect((yield* shown(OWNED)).sort()).toEqual([...ALL].sort())
      expect(yield* legend(OWNED)).toContain("Reported beneficial owner")
      expect((yield* shown(OWNED, "owner")).sort()).toEqual(
        ALL.filter((key) => key !== "DIRECT" && key !== "VIA").sort()
      )
    })
  )

  it.effect("go with the holder they hold through", () =>
    Effect.gen(function* () {
      const keys = yield* shown(OWNED, "1%")
      expect(keys).toContain("DIRECT")
      expect(keys).not.toContain("VIA")
    })
  )

  it.effect("stay with the Off list hidden, until they are too", () =>
    Effect.gen(function* () {
      const keys = yield* shown(OWNED, "off list")
      expect(keys).toContain("LEFT")
      expect(keys).not.toContain("GONE")
      expect(yield* shown(OWNED, "off list", "owner")).not.toContain("LEFT")
    })
  )
})
