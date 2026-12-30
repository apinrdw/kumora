import { describe, expect, it } from "@effect/vitest"
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { CustodianId, HolderKey, Month } from "@/domain/holdings"
import { investorHarborView } from "@/lib/investor-harbor"
import {
  drawnGraph,
  type Filter,
  onDemandOf,
  shownGraph,
} from "@/lib/investor-harbor-filters"
import type {
  InvestorHarborCustodianLink,
  InvestorHarborLink,
  InvestorHarborOffList,
  InvestorHarborRead,
} from "@/server/holdings/investor-harbor-schema"

const DAY = WibDate.make("2026-11-20")

const held = (
  code: string,
  holder: string,
  band: InvestorHarborLink["band"],
  origin?: InvestorHarborLink["origin"]
): InvestorHarborLink => ({
  code: StockCode.make(code),
  band,
  holder: HolderKey.make(holder),
  name: holder,
  percentageHundredths: band === "5%" ? 900 : 300,
  shares: 1_000,
  origin,
  investorType: "CP",
  move: undefined,
  crossing: undefined,
})
const left = (code: string, holder: string): InvestorHarborOffList => ({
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
): InvestorHarborCustodianLink => ({
  code: StockCode.make(code),
  holder: HolderKey.make(holder),
  custodian: CustodianId.make(custodian),
  broker: custodian === "YP" ? BrokerCode.make("YP") : undefined,
  name: custodian,
  shares: 500,
})
const read = (of: Partial<InvestorHarborRead>): InvestorHarborRead => ({
  day: DAY,
  month: WibDate.make("2026-10-30"),
  focus: { kind: "stock", code: StockCode.make("TRUE"), issuerName: "TRUE" },
  links: [],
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
  ...of,
})

const graphOf = Effect.fnUntraced(function* (of: InvestorHarborRead) {
  const { focus } = yield* investorHarborView(of)
  if (focus === undefined) return yield* Effect.die("no focus")
  return focus.graph
})
// What is shown of `of` with `hidden` hidden, but the focus, by key.
const shown = Effect.fnUntraced(function* (
  of: InvestorHarborRead,
  ...hidden: ReadonlyArray<Filter>
) {
  const { nodes } = yield* shownGraph(yield* graphOf(of), new Set(hidden))
  if (nodes.filter(({ focus }) => focus).length !== 1)
    return yield* Effect.die("no focus shown")
  return nodes
    .filter(({ focus }) => !focus)
    .map(({ id }) => id.replace(/^\w+:/, ""))
})
const chips = Effect.fnUntraced(function* (of: InvestorHarborRead) {
  const { focus } = yield* investorHarborView(of)
  return focus?.chips.map(({ label }) => label)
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

describe("shownGraph", () => {
  it.effect("shows every node with nothing hidden", () =>
    Effect.gen(function* () {
      const { nodes } = yield* graphOf(STOCK)
      const all = yield* shownGraph(yield* graphOf(STOCK), new Set())
      expect(all.nodes).toEqual(nodes)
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
      const ids = (yield* shownGraph(alone, new Set(["off list"]))).nodes.map(
        ({ id }) => id
      )
      expect(ids).toContain("stock:BSDE")
    })
  )
})

describe("drawn on demand", () => {
  const onDemand = Effect.fnUntraced(function* (of: InvestorHarborRead) {
    return [...(yield* onDemandOf(yield* graphOf(of)))].sort()
  })
  // What is drawn of `of` with `hidden` hidden, and of it what is drawn only
  // round the node emphasised, but the focus, by key.
  const drawn = Effect.fnUntraced(function* (
    of: InvestorHarborRead,
    ...hidden: ReadonlyArray<Filter>
  ) {
    const { nodes, dormant } = yield* drawnGraph(
      yield* graphOf(of),
      new Set(hidden)
    )
    const key = (id: string) => id.replace(/^\w+:/, "")
    return {
      drawn: nodes.filter(({ focus }) => !focus).map(({ id }) => key(id)),
      dormant: [...dormant].map(key),
    }
  })

  it.effect(
    "are the entries of the hop beyond and the custodians alone, by focus",
    () =>
      Effect.gen(function* () {
        expect(yield* onDemand(STOCK)).toEqual([
          "broker",
          "custodian bank",
          "stock",
        ])
        // A holder's other holders, by their origins: their bands are its
        // stocks' too.
        expect(yield* onDemand(HOLDER)).toEqual([
          "broker",
          "custodian bank",
          "foreign",
          "local",
        ])
        expect(yield* onDemand(CUSTODIAN)).toEqual(["stock"])
      })
  )

  it.effect(
    "draws the hop beyond and the custodians only round the node emphasised, unless their entry is shown",
    () =>
      Effect.gen(function* () {
        const all = ["stock", "broker", "custodian bank"] as const
        // As the chip bar starts.
        expect(yield* drawn(STOCK, ...all)).toEqual({
          drawn: [
            "LOCAL",
            "MIXED",
            "FOREIGN",
            "UNKNOWN",
            "LEFT",
            "ASRI",
            "BSDE",
            "CITI",
            "YP",
          ],
          dormant: ["ASRI", "BSDE", "CITI", "YP"],
        })
        // Stocks shown for all.
        expect(
          (yield* drawn(STOCK, "broker", "custodian bank")).dormant
        ).toEqual(["CITI", "YP"])
        expect((yield* drawn(STOCK)).dormant).toEqual([])
        // A band hidden hides its holders, and what hangs on them alone, round
        // any node.
        expect(yield* drawn(STOCK, ...all, "5%")).toEqual({
          drawn: ["FOREIGN", "UNKNOWN", "LEFT", "BSDE"],
          dormant: ["BSDE"],
        })
        // A holder's other holder of no known origin has no entry to show it
        // for all: it is drawn on demand alone.
        const unknown = read({
          ...HOLDER,
          hops: [...HOLDER.hops, held("TRUE", "NOBODY", "1%")],
        })
        expect(yield* drawn(unknown)).toEqual({
          drawn: ["TRUE", "BSDE", "FOREIGN", "LOCAL", "NOBODY", "CITI", "YP"],
          dormant: ["NOBODY"],
        })
        expect(
          (yield* drawn(
            unknown,
            "local",
            "foreign",
            "broker",
            "custodian bank"
          )).dormant
        ).toEqual(["FOREIGN", "LOCAL", "NOBODY", "CITI", "YP"])
      })
  )
})

describe("chipsOf", () => {
  it.effect("lists each filter in order, as the map has nodes of it", () =>
    Effect.gen(function* () {
      expect(yield* chips(STOCK)).toEqual([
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

  it.effect("counts the holders on the Off list, and nothing else", () =>
    Effect.gen(function* () {
      const counted = Effect.fnUntraced(function* (of: InvestorHarborRead) {
        const { focus } = yield* investorHarborView(of)
        return focus?.chips.flatMap(({ label, count }) =>
          count === undefined ? [] : [[label, count]]
        )
      })
      expect(yield* counted(STOCK)).toEqual([["Off list", 1]])
      expect(
        yield* counted(
          read({
            offList: [
              left("TRUE", "LEFT"),
              left("TRUE", "GONE"),
              left("TRUE", "AWAY"),
            ],
          })
        )
      ).toEqual([["Off list", 3]])
    })
  )

  it.effect("leaves out one with nothing to hide", () =>
    Effect.gen(function* () {
      // Its focus is a broker, and none of its own.
      expect(yield* chips(CUSTODIAN)).toEqual([
        "Stock",
        "5% and above",
        "Local",
      ])
      // Its stocks are by their bands.
      expect(
        yield* chips(read({ ...HOLDER, hops: [], custodians: [] }))
      ).toEqual(["5% and above", "1% to 5%"])
      expect(
        yield* chips(read({ links: [held("TRUE", "MIXED", "1%", "mixed")] }))
      ).toEqual(["1% to 5%"])
      expect(yield* chips(read({ offList: [left("TRUE", "LEFT")] }))).toEqual([
        "Off list",
      ])
    })
  )
})

describe("ultimate beneficial owners", () => {
  const owner = (
    holder: string,
    via?: string
  ): InvestorHarborRead["owners"][number] => ({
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
      expect(yield* chips(OWNED)).toContain("Ultimate beneficial owner")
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

  // A stock whose report names one of them.
  const reports = (
    code: string,
    holder: string
  ): InvestorHarborRead["reported"][number] => ({
    code: StockCode.make(code),
    report: {
      period: Month.make("2026-10"),
      day: WibDate.make("2026-11-10"),
      url: "https://www.idx.id/y.pdf",
    },
    owners: [{ ...owner(holder), code: StockCode.make(code) }],
  })
  const marks = Effect.fnUntraced(function* (
    of: InvestorHarborRead,
    ...hidden: ReadonlyArray<Filter>
  ) {
    const { nodes, links } = yield* shownGraph(
      yield* graphOf(of),
      new Set(hidden)
    )
    return {
      marked: nodes.filter((node) => node.owner).map(({ id }) => id),
      links: links.filter(({ kind }) => kind === "owner").length,
    }
  })

  it.effect("take the marks and links of holders with them", () =>
    Effect.gen(function* () {
      const all = yield* marks(OWNED)
      expect(all.marked).toContain("holder:LOCAL")
      expect(all.marked).toContain("holder:LEFT")
      expect(all.links).toBeGreaterThan(0)
      expect(yield* marks(OWNED, "owner")).toEqual({ marked: [], links: 0 })
      // Any other entry leaves them.
      expect(yield* marks(OWNED, "broker")).toEqual(all)
    })
  )

  it.effect("take the stocks that only report them", () =>
    Effect.gen(function* () {
      const of = read({
        ...OWNED,
        reported: [
          reports("ASRI", "LOCAL"),
          reports("BUMI", "LOCAL"),
          reports("DOID", "DIRECT"),
        ],
      })
      const all = yield* shown(of)
      expect(all).toContain("BUMI")
      expect(all).toContain("DOID")
      const keys = yield* shown(of, "owner")
      // Held by LOCAL too.
      expect(keys).toContain("ASRI")
      expect(keys).not.toContain("BUMI")
      expect(keys).not.toContain("DOID")
    })
  )

  // Every way BUMI can be on TRUE's map: held by either holder, reported for
  // the local one, and reported for an owner that is no holder, direct or
  // through either.
  const reached = [false, true].flatMap((heldByLocal) =>
    [false, true].flatMap((heldByForeign) =>
      [false, true].flatMap((reportsLocal) =>
        ([undefined, "LOCAL", "FOREIGN"] as const).map((via) => ({
          heldByLocal,
          heldByForeign,
          reportsLocal,
          via,
        }))
      )
    )
  )
  const HIDDEN = (["5%", "1%", "owner", "stock"] as const).reduce<
    ReadonlyArray<ReadonlyArray<Filter>>
  >((sets, key) => [...sets, ...sets.map((set) => [...set, key])], [[]])

  it.effect.each(reached)(
    "keep what one shown reaches, and go with what they hang on: %o",
    ({ heldByLocal, heldByForeign, reportsLocal, via }) =>
      Effect.gen(function* () {
        const report = reports("BUMI", "BUDI")
        const of = read({
          links: [held("TRUE", "LOCAL", "5%"), held("TRUE", "FOREIGN", "1%")],
          hops: [
            ...(heldByLocal ? [held("BUMI", "LOCAL", "1%")] : []),
            ...(heldByForeign ? [held("BUMI", "FOREIGN", "1%")] : []),
          ],
          registerReport: report.report,
          owners: [owner("LOCAL"), owner("BUDI", via)],
          reported: [
            {
              ...report,
              owners: [
                ...(reportsLocal ? reports("BUMI", "LOCAL").owners : []),
                ...report.owners,
              ],
            },
          ],
        })
        for (const hidden of HIDDEN) {
          const shows = (key: Filter) => !hidden.includes(key)
          const local = shows("5%")
          const foreign = shows("1%")
          const budi =
            shows("owner") &&
            (via === undefined || (via === "LOCAL" ? local : foreign))
          const bumi =
            shows("stock") &&
            (budi ||
              (local && (heldByLocal || (reportsLocal && shows("owner")))) ||
              (foreign && heldByForeign))
          const keys = (yield* shown(of, ...hidden)).sort()
          expect({ hidden, keys }).toEqual({
            hidden,
            keys: [
              ...(budi ? ["BUDI"] : []),
              ...(bumi ? ["BUMI"] : []),
              ...(foreign ? ["FOREIGN"] : []),
              ...(local ? ["LOCAL"] : []),
            ],
          })
        }
      })
  )

  it.effect("have an entry where a holder's mark is all there is", () =>
    Effect.gen(function* () {
      const of = read({ ...OWNED, owners: [owner("LOCAL")] })
      expect(yield* chips(of)).toContain("Ultimate beneficial owner")
      expect(yield* shown(of, "owner")).toEqual(yield* shown(of))
      // And none where there is nothing.
      expect(yield* chips(read({ ...OWNED, owners: [] }))).not.toContain(
        "Ultimate beneficial owner"
      )
    })
  )

  it.effect("take a holder focus's mark, and the stocks that report it", () =>
    Effect.gen(function* () {
      const of = read({
        ...HOLDER,
        reported: [reports("TRUE", "DJONI"), reports("BUMI", "DJONI")],
      })
      expect(yield* chips(of)).toContain("Ultimate beneficial owner")
      expect((yield* marks(of)).marked).toContain("holder:DJONI")
      expect(yield* shown(of)).toContain("BUMI")
      expect(yield* marks(of, "owner")).toEqual({ marked: [], links: 0 })
      const keys = yield* shown(of, "owner")
      expect(keys).toContain("TRUE")
      expect(keys).not.toContain("BUMI")
    })
  )

  it.effect("are all shown around one who holds nothing", () =>
    Effect.gen(function* () {
      const of = read({
        focus: { kind: "holder", key: HolderKey.make("BUDI"), name: "Budi" },
        reported: [reports("TRUE", "BUDI"), reports("BUMI", "BUDI")],
      })
      expect(yield* chips(of)).toEqual(["Stock"])
      expect(yield* shown(of, "owner")).toEqual(["TRUE", "BUMI"])
      expect(yield* marks(of, "owner")).toEqual(yield* marks(of))
    })
  )
})
