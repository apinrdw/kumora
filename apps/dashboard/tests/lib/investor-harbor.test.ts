import { describe, expect, it } from "@effect/vitest"
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { CustodianId, HolderKey } from "@/domain/holdings"
import {
  type InvestorHarborView,
  investorHarborView,
} from "@/lib/investor-harbor"
import { layoutInputOf } from "@/lib/investor-harbor-layout"
import type {
  InvestorHarborCustodianLink,
  InvestorHarborLink,
  InvestorHarborOffList,
  InvestorHarborRead,
} from "@/server/holdings/investor-harbor-schema"

const link = (
  band: InvestorHarborLink["band"],
  name: string,
  hundredths: number
): InvestorHarborLink => ({
  code: StockCode.make("TRUE"),
  band,
  holder: HolderKey.make(name),
  name,
  percentageHundredths: hundredths,
  shares: hundredths * 1000,
  origin: "local",
  investorType: "CP",
  move: undefined,
  gap: false,
  crossing: undefined,
})

const read = (
  links: ReadonlyArray<InvestorHarborLink>
): InvestorHarborRead => ({
  day: WibDate.make("2026-11-20"),
  month: WibDate.make("2026-10-30"),
  refused: undefined,
  days: [WibDate.make("2026-11-20")],
  focus: { kind: "stock", code: StockCode.make("TRUE"), issuerName: "TRUE" },
  links,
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
  dayHolderMoves: [],
})

// A holding's shares at a custodian: a broker's, by its code, else a bank's
// by its name's key.
const through = (
  holder: string,
  custodian: string,
  shares: number,
  code = "TRUE"
): InvestorHarborCustodianLink => {
  const broker = /^[A-Z]{2}$/.test(custodian)
    ? BrokerCode.make(custodian)
    : undefined
  return {
    code: StockCode.make(code),
    holder: HolderKey.make(holder),
    custodian: CustodianId.make(custodian),
    broker,
    name: broker === undefined ? custodian : `BROKER ${custodian}`,
    shares,
  }
}

const off = (
  band: InvestorHarborLink["band"],
  name: string,
  since: string
): InvestorHarborOffList => ({
  code: StockCode.make("TRUE"),
  band,
  holder: HolderKey.make(name),
  name,
  since: WibDate.make(since),
  percentageHundredths: 300,
})

describe("investorHarborView, values", () => {
  const BBCA = StockCode.make("BBCA")
  const at = (code: string, close: number) => ({
    code: StockCode.make(code),
    close,
  })
  const valuesOf = (view: InvestorHarborView) =>
    view.focus?.bands.map(({ holders, value }) => [
      holders.map((holder) => [holder.code, holder.value]),
      value,
    ])
  const nodeValues = (view: InvestorHarborView) =>
    view.focus?.graph.nodes.map(({ name, value }) => [name, value])

  it.effect(
    "values each of a stock focus's holdings at its close, a 1% band's month's shares at the same one",
    () =>
      Effect.gen(function* () {
        const view = yield* investorHarborView({
          ...read([link("5%", "A", 900), link("1%", "B", 200)]),
          hops: [{ ...link("5%", "A", 600), code: BBCA }],
          closes: [at("BBCA", 8_000), at("TRUE", 150)],
          offList: [off("5%", "GONE", "2026-11-19")],
        })
        expect(valuesOf(view)).toEqual([
          [[["TRUE", 135_000_000]], { sum: 135_000_000, without: 0 }],
          [[["TRUE", 30_000_000]], { sum: 30_000_000, without: 0 }],
        ])
        // The focus and the stock a hop beyond are no holding, and an Off
        // list holder's shares aren't known.
        expect(nodeValues(view)).toEqual([
          ["TRUE", undefined],
          ["A", 135_000_000],
          ["B", 30_000_000],
          ["GONE", undefined],
          ["BBCA", undefined],
        ])
      })
  )

  const ofHolder = (
    closes: InvestorHarborRead["closes"]
  ): InvestorHarborRead => ({
    ...read([
      link("5%", "A", 900),
      { ...link("5%", "A", 600), code: BBCA },
      { ...link("5%", "A", 500), code: StockCode.make("ANTM") },
      { ...link("1%", "A", 200), code: StockCode.make("BSDE") },
    ]),
    focus: { kind: "holder", key: HolderKey.make("A"), name: "A" },
    hops: [{ ...link("5%", "B", 700), code: BBCA }],
    closes,
  })

  it.effect(
    "sums a holder focus's stocks that have a close, and counts the ones without",
    () =>
      Effect.gen(function* () {
        const view = yield* investorHarborView(
          ofHolder([at("BBCA", 8_000), at("TRUE", 150)])
        )
        expect(valuesOf(view)).toEqual([
          [
            [
              ["TRUE", 135_000_000],
              ["BBCA", 4_800_000_000],
              ["ANTM", undefined],
            ],
            { sum: 4_935_000_000, without: 1 },
          ],
          // None of the band's has one: no total.
          [[["BSDE", undefined]], undefined],
        ])
        // A holder a hop beyond is valued in the stock its stake is of.
        expect(nodeValues(view)).toContainEqual(["B", 5_600_000_000])
      })
  )

  it.effect("has no values and no totals with no close", () =>
    Effect.gen(function* () {
      const view = yield* investorHarborView(ofHolder([]))
      expect(view.focus?.bands.map(({ value }) => value)).toEqual([
        undefined,
        undefined,
      ])
      expect(
        view.focus?.graph.nodes.filter(({ value }) => value !== undefined)
      ).toEqual([])
    })
  )
})

describe("investorHarborView", () => {
  it.effect(
    "splits the links into the 5% band then the 1% band, each dated by its report",
    () =>
      Effect.gen(function* () {
        const view = yield* investorHarborView(
          read([
            link("1%", "C", 200),
            link("5%", "A", 900),
            link("1%", "D", 150),
          ])
        )
        const [above5, above1] = view.focus?.bands ?? []
        expect(above5?.date).toBe("2026-11-20")
        expect(above5?.holders.map(({ name }) => name)).toEqual(["A"])
        expect(above5?.totalHundredths).toBe(900)
        expect(above1?.date).toBe("2026-10-30")
        expect(above1?.holders.map(({ name }) => name)).toEqual(["C", "D"])
        expect(above1?.totalHundredths).toBe(350)
      })
  )

  it.effect("lists most % first, then by name", () =>
    Effect.gen(function* () {
      const view = yield* investorHarborView(
        read([link("5%", "B", 600), link("5%", "Z", 700), link("5%", "A", 600)])
      )
      expect(view.focus?.bands[0]?.holders.map(({ name }) => name)).toEqual([
        "Z",
        "A",
        "B",
      ])
    })
  )

  it.effect(
    "counts the stocks each of a stock focus's holders is in, each once",
    () =>
      Effect.gen(function* () {
        const hop = (name: string, code: string) => ({
          ...link("1%", name, 200),
          code: StockCode.make(code),
        })
        const view = yield* investorHarborView({
          ...read([link("5%", "A", 900), link("1%", "B", 200)]),
          hops: [hop("A", "BSDE"), hop("A", "TLKM"), hop("A", "TLKM")],
          // One it left isn't counted.
          offList: [off("5%", "B", "2026-11-19")],
        })
        expect(
          view.focus?.bands.flatMap(({ holders }) =>
            holders.map(({ name, stocks }) => [name, stocks])
          )
        ).toEqual([
          ["A", 3],
          ["B", 1],
        ])
      })
  )

  it.effect("has empty bands for a focus with no holders", () =>
    Effect.gen(function* () {
      const view = yield* investorHarborView(read([]))
      expect(
        view.focus?.bands.map(({ holders, totalHundredths }) => [
          holders.length,
          totalHundredths,
        ])
      ).toEqual([
        [0, 0],
        [0, 0],
      ])
    })
  )

  it.effect(
    "shows each holder's crossing of 5% over its move, else its move, else Unchanged",
    () =>
      Effect.gen(function* () {
        const moved = (kind: "new" | "down") => ({
          kind,
          shareChange: -1000,
          percentageChange: -10,
        })
        const view = yield* investorHarborView(
          read([
            { ...link("5%", "A", 900), move: moved("new") },
            {
              ...link("5%", "B", 800),
              move: moved("new"),
              crossing: { kind: "up into 5%", monthHundredths: 450 },
            },
            link("5%", "C", 700),
            {
              ...link("1%", "D", 600),
              move: moved("down"),
              crossing: {
                kind: "down out of 5%",
                since: WibDate.make("2026-11-20"),
              },
            },
            { ...link("1%", "E", 200), move: moved("down") },
          ])
        )
        expect(
          view.focus?.bands.flatMap(({ holders }) =>
            holders.map(({ name, shownMove }) => [name, shownMove])
          )
        ).toEqual([
          ["A", "new"],
          ["B", "up into 5%"],
          ["C", "unchanged"],
          ["D", "down out of 5%"],
          ["E", "down"],
        ])
      })
  )

  it.effect("lists Off list holders latest to leave first, then by name", () =>
    Effect.gen(function* () {
      const view = yield* investorHarborView({
        ...read([]),
        offList: [
          off("1%", "B", "2026-08-31"),
          off("5%", "C", "2026-11-19"),
          off("1%", "A", "2026-08-31"),
        ],
      })
      expect(view.focus?.offList.map(({ name }) => name)).toEqual([
        "C",
        "A",
        "B",
      ])
    })
  )

  it.effect(
    "draws the focus stock linked to each holder the side panel lists, one node each",
    () =>
      Effect.gen(function* () {
        const view = yield* investorHarborView(
          read([
            link("1%", "C", 200),
            link("5%", "A", 900),
            link("1%", "D", 150),
          ])
        )
        const graph = view.focus?.graph
        expect(
          graph?.nodes.map(({ kind, name, band }) => [kind, name, band])
        ).toEqual([
          ["stock", "TRUE", undefined],
          ["holder", "A", "5%"],
          ["holder", "C", "1%"],
          ["holder", "D", "1%"],
        ])
        expect(
          graph?.links.map(({ source, target, band }) => [source, target, band])
        ).toEqual([
          ["stock:TRUE", "holder:A", "5%"],
          ["stock:TRUE", "holder:C", "1%"],
          ["stock:TRUE", "holder:D", "1%"],
        ])
      })
  )

  it.effect("gives each holder's node the move its row shows", () =>
    Effect.gen(function* () {
      const view = yield* investorHarborView(
        read([
          {
            ...link("5%", "A", 900),
            move: { kind: "up", shareChange: 1000, percentageChange: 20 },
            crossing: { kind: "up into 5%", monthHundredths: 450 },
          },
          {
            ...link("5%", "B", 800),
            move: { kind: "transfer", shareChange: 0, percentageChange: 0 },
          },
          link("1%", "C", 200),
        ])
      )
      expect(
        view.focus?.graph.nodes.slice(1).map(({ id, move }) => [id, move?.kind])
      ).toEqual([
        ["holder:A", "up into 5%"],
        ["holder:B", "transfer"],
        ["holder:C", "unchanged"],
      ])
    })
  )

  it.effect(
    "gives a crossing node no stored change, as it is the day's or the month's, not the crossing's",
    () =>
      Effect.gen(function* () {
        // At 4.50% at month-end and 6.95% now, down 0.77% today: the
        // tooltip says Up into 5%, never Up into 5% ▼ 0.77%.
        const view = yield* investorHarborView(
          read([
            {
              ...link("5%", "A", 695),
              move: { kind: "down", shareChange: -1000, percentageChange: -77 },
              crossing: { kind: "up into 5%", monthHundredths: 450 },
            },
            {
              ...link("1%", "B", 600),
              move: { kind: "up", shareChange: 1000, percentageChange: 12 },
              crossing: {
                kind: "down out of 5%",
                since: WibDate.make("2026-11-20"),
              },
            },
            {
              ...link("5%", "C", 900),
              move: { kind: "down", shareChange: -1000, percentageChange: -77 },
            },
          ])
        )
        expect(
          view.focus?.graph.nodes
            .filter(({ kind }) => kind === "holder")
            .map(({ name, move }) => [name, move])
        ).toEqual([
          ["C", { kind: "down", percentageChange: -77 }],
          ["A", { kind: "up into 5%", percentageChange: undefined }],
          ["B", { kind: "down out of 5%", percentageChange: undefined }],
        ])
      })
  )

  it.effect(
    "draws each Off list holder after the holders, linked as Off list, and names it in the legend",
    () =>
      Effect.gen(function* () {
        const view = yield* investorHarborView({
          ...read([link("5%", "A", 900)]),
          offList: [off("1%", "B", "2026-08-31"), off("5%", "C", "2026-11-19")],
        })
        const graph = view.focus?.graph
        expect(
          graph?.nodes.map(({ name, offList, move }) => [name, offList, move])
        ).toEqual([
          ["TRUE", false, undefined],
          ["A", false, { kind: "unchanged", percentageChange: undefined }],
          [
            "C",
            true,
            { kind: "off list", band: "5%", since: WibDate.make("2026-11-19") },
          ],
          [
            "B",
            true,
            { kind: "off list", band: "1%", since: WibDate.make("2026-08-31") },
          ],
        ])
        expect(graph?.links.map(({ target, kind }) => [target, kind])).toEqual([
          ["holder:A", "holding"],
          ["holder:C", "off list"],
          ["holder:B", "off list"],
        ])
        // An Off list holder's band and unknown origin aren't drawn.
        expect(view.focus?.legend.map(({ label }) => label)).toEqual([
          "5% and above",
          "Off list",
          "Local",
        ])
      })
  )

  it.effect("keys the map on its focus and day", () =>
    Effect.gen(function* () {
      const on = (day: string, code = "TRUE") =>
        investorHarborView({
          ...read([link("5%", "A", 900)]),
          day: WibDate.make(day),
          focus: {
            kind: "stock",
            code: StockCode.make(code),
            issuerName: code,
          },
        })
      const key = (view: InvestorHarborView) => view.focus?.graph.key
      expect(key(yield* on("2026-11-20"))).toBe("stock:TRUE@2026-11-20")
      expect(key(yield* on("2026-11-19"))).toBe("stock:TRUE@2026-11-19")
      expect(key(yield* on("2026-11-20", "FLMC"))).toBe("stock:FLMC@2026-11-20")
    })
  )

  const closed = (close: number) => [{ code: StockCode.make("TRUE"), close }]

  it.effect(
    "sizes a holder's node by its stake's value, out of the largest, and its link by its stake",
    () =>
      Effect.gen(function* () {
        const view = yield* investorHarborView({
          ...read([
            link("5%", "A", 5283),
            link("1%", "B", 142),
            link("1%", "C", 0),
          ]),
          closes: closed(150),
        })
        const [, big, small, none] = view.focus?.graph.nodes ?? []
        const [bigLink, smallLink] = view.focus?.graph.links ?? []
        expect(big?.radius).toBe(6 + 22)
        expect(small?.radius).toBeCloseTo(6 + 22 * Math.sqrt(142 / 5283))
        expect(none?.radius).toBe(6)
        expect(bigLink?.width).toBeGreaterThan(smallLink?.width ?? Infinity)
        // The day's price moves none: each is a part of the largest.
        const dearer = yield* investorHarborView({
          ...read([link("5%", "A", 5283), link("1%", "B", 142)]),
          closes: closed(9_000),
        })
        expect(dearer.focus?.graph.nodes.map(({ radius }) => radius)).toEqual(
          view.focus?.graph.nodes.slice(0, 3).map(({ radius }) => radius)
        )
      })
  )

  it.effect(
    "draws a stake with no close that day, and one left, at a fixed small dot",
    () =>
      Effect.gen(function* () {
        const view = yield* investorHarborView({
          ...read([link("5%", "A", 5283), link("1%", "B", 142)]),
          offList: [off("5%", "GONE", "2026-11-19")],
        })
        const radii = view.focus?.graph.nodes.map(({ name, value, radius }) => [
          name,
          value,
          radius,
        ])
        expect(radii).toEqual([
          ["TRUE", undefined, 34],
          ["A", undefined, 6],
          ["B", undefined, 6],
          ["GONE", undefined, 6],
        ])
      })
  )

  it.effect("keys the layout on the day's closes, which size its nodes", () =>
    Effect.gen(function* () {
      const keyOf = (closes: InvestorHarborRead["closes"]) =>
        Effect.gen(function* () {
          const view = yield* investorHarborView({
            ...read([
              link("5%", "A", 900),
              { ...link("5%", "A", 600), code: StockCode.make("BBCA") },
            ]),
            focus: { kind: "holder", key: HolderKey.make("A"), name: "A" },
            closes,
          })
          const { key } = yield* layoutInputOf(
            view.focus?.graph ?? { nodes: [], links: [] }
          )
          return key
        })
      const bbca = { code: StockCode.make("BBCA"), close: 8_000 }
      const both = yield* keyOf([...closed(150), bbca])
      expect(yield* keyOf([...closed(150), bbca])).toBe(both)
      expect(yield* keyOf(closed(150))).not.toBe(both)
      expect(yield* keyOf([...closed(150), { ...bbca, close: 1 }])).not.toBe(
        both
      )
    })
  )

  it.effect(
    "marks the focus, labels it and its holders, and refocuses a click on a holder",
    () =>
      Effect.gen(function* () {
        const view = yield* investorHarborView(read([link("5%", "A", 900)]))
        const [stock, holder] = view.focus?.graph.nodes ?? []
        expect(stock).toMatchObject({
          focus: true,
          labelled: true,
          refocus: { stock: "TRUE" },
        })
        expect(holder).toMatchObject({
          focus: false,
          labelled: true,
          refocus: { holder: "A" },
        })
      })
  )

  it.effect(
    "lists the hop beyond for the side panel, by first-hop row, then most %",
    () =>
      Effect.gen(function* () {
        const at = (code: string, held: InvestorHarborLink) => ({
          ...held,
          code: StockCode.make(code),
        })
        const stock = yield* investorHarborView({
          ...read([link("5%", "A", 900), link("1%", "B", 200)]),
          hops: [
            at("BSDE", link("1%", "B", 150)),
            at("BSDE", link("1%", "A", 300)),
            at("TLKM", link("5%", "A", 600)),
          ],
          issuers: [{ code: StockCode.make("TLKM"), issuerName: "TELKOM" }],
        })
        // Each of its holders' other stocks: A's, then B's, as the bands
        // list them.
        expect(
          stock.focus?.beyond.map(({ name, code, issuerName, shownMove }) => [
            name,
            code,
            issuerName,
            shownMove,
          ])
        ).toEqual([
          ["A", "TLKM", "TELKOM", "unchanged"],
          ["A", "BSDE", undefined, "unchanged"],
          ["B", "BSDE", undefined, "unchanged"],
        ])
        const holder = yield* investorHarborView({
          ...read([]),
          focus: { kind: "holder", key: HolderKey.make("A"), name: "A" },
          links: [at("TLKM", link("1%", "A", 240)), link("5%", "A", 900)],
          hops: [
            at("TLKM", link("1%", "C", 150)),
            at("TRUE", link("5%", "B", 600)),
          ],
        })
        // Each of its stocks' other holders: TRUE's, then TLKM's.
        expect(
          holder.focus?.beyond.map(({ name, code }) => [code, name])
        ).toEqual([
          ["TRUE", "B"],
          ["TLKM", "C"],
        ])
      })
  )

  it.effect(
    "rings each holder's other stocks round it, unlabelled, their code inside",
    () =>
      Effect.gen(function* () {
        const view = yield* investorHarborView({
          ...read([link("5%", "A", 900), link("1%", "B", 200)]),
          hops: [
            { ...link("1%", "A", 300), code: StockCode.make("TLKM") },
            {
              ...link("5%", "B", 700),
              code: StockCode.make("BSDE"),
              move: { kind: "up", shareChange: 10, percentageChange: 5 },
            },
            { ...link("1%", "B", 120), code: StockCode.make("TLKM") },
          ],
          issuers: [
            { code: StockCode.make("BSDE"), issuerName: "BUMI SERPONG" },
            { code: StockCode.make("TLKM"), issuerName: "TELKOM" },
          ],
        })
        const graph = view.focus?.graph
        // One node a stock, however many of the focus's holders hold it.
        expect(
          graph?.nodes
            .slice(3)
            .map(({ id, labelled, inside, refocus, issuerName }) => [
              id,
              labelled,
              inside,
              refocus,
              issuerName,
            ])
        ).toEqual([
          ["stock:BSDE", false, "BSDE", { stock: "BSDE" }, "BUMI SERPONG"],
          ["stock:TLKM", false, "TLKM", { stock: "TLKM" }, "TELKOM"],
        ])
        expect(
          graph?.links
            .slice(2)
            .map(({ source, target, band, kind }) => [
              source,
              target,
              band,
              kind,
            ])
          // By stock, then holder: a stable order for the layout.
        ).toEqual([
          ["holder:B", "stock:BSDE", "5%", "holding"],
          ["holder:A", "stock:TLKM", "1%", "holding"],
          ["holder:B", "stock:TLKM", "1%", "holding"],
        ])
        expect(graph?.links.map(({ id }) => id)).toEqual([
          ...new Set(graph?.links.map(({ id }) => id)),
        ])
      })
  )

  it.effect(
    "draws a holder focus linked to its stocks, and their other holders once each",
    () =>
      Effect.gen(function* () {
        const at = (code: string, held: InvestorHarborLink) => ({
          ...held,
          code: StockCode.make(code),
        })
        const view = yield* investorHarborView({
          ...read([]),
          focus: { kind: "holder", key: HolderKey.make("A"), name: "PT A" },
          links: [
            at("TLKM", { ...link("1%", "A", 240), name: "PT A" }),
            at("BSDE", { ...link("5%", "A", 900), name: "PT A" }),
          ],
          hops: [
            at("BSDE", link("1%", "B", 300)),
            at("TLKM", link("5%", "B", 600)),
            at("TLKM", link("1%", "C", 150)),
          ],
          issuers: [
            { code: StockCode.make("BSDE"), issuerName: "BUMI SERPONG" },
            { code: StockCode.make("TLKM"), issuerName: "TELKOM" },
          ],
          offList: [
            { ...off("1%", "A", "2026-08-31"), code: StockCode.make("TRUE") },
          ],
        })
        const held = view.focus
        expect(held?.kind).toBe("holder")
        expect(held?.title).toBe("PT A")
        // Its stocks, by band, most % first.
        expect(
          held?.bands.map(({ band, holders }) => [
            band,
            holders.map(({ code }) => code),
          ])
        ).toEqual([
          ["5%", ["BSDE"]],
          ["1%", ["TLKM"]],
        ])
        expect(
          held?.graph.nodes.map(({ id, focus, labelled, offList, refocus }) => [
            id,
            focus,
            labelled,
            offList,
            refocus,
          ])
        ).toEqual([
          ["holder:A", true, true, false, { holder: "A" }],
          ["stock:BSDE", false, true, false, { stock: "BSDE" }],
          ["stock:TLKM", false, true, false, { stock: "TLKM" }],
          ["stock:TRUE", false, false, true, { stock: "TRUE" }],
          ["holder:B", false, false, false, { holder: "B" }],
          ["holder:C", false, false, false, { holder: "C" }],
        ])
        // B holds two of its stocks: its node takes its largest holding.
        const b = held?.graph.nodes.find(({ id }) => id === "holder:B")
        expect([
          b?.band,
          b?.stakeHundredths,
          b?.holding?.code,
          b?.holding?.name,
        ]).toEqual(["5%", 600, "TLKM", "B"])
        expect(
          held?.graph.links.map(({ source, target, kind }) => [
            source,
            target,
            kind,
          ])
        ).toEqual([
          ["holder:A", "stock:BSDE", "holding"],
          ["holder:A", "stock:TLKM", "holding"],
          ["holder:A", "stock:TRUE", "off list"],
          ["stock:BSDE", "holder:B", "holding"],
          ["stock:TLKM", "holder:B", "holding"],
          ["stock:TLKM", "holder:C", "holding"],
        ])
        expect(held?.graph.key).toBe("holder:A@2026-11-20")
      })
  )

  it.effect(
    "links each above-5% holder to its custodians, one node a custodian, sized by shares",
    () =>
      Effect.gen(function* () {
        const view = yield* investorHarborView({
          ...read([link("5%", "A", 900), link("5%", "B", 600)]),
          // A's 900,000 shares, two thirds at YP; B's all at YP.
          custodians: [
            through("A", "CITIBANK", 300_000),
            through("A", "YP", 600_000),
            through("B", "YP", 600_000),
          ],
        })
        const graph = view.focus?.graph
        expect(
          graph?.nodes
            .filter(({ kind }) => kind === "custodian")
            .map(({ id, name, inside, labelled, refocus, shares }) => [
              id,
              name,
              inside,
              labelled,
              refocus,
              shares,
            ])
        ).toEqual([
          [
            "custodian:CITIBANK",
            "CITIBANK",
            undefined,
            false,
            undefined,
            300_000,
          ],
          ["custodian:YP", "BROKER YP", "YP", false, undefined, 1_200_000],
        ])
        const custodianLinks = (graph?.links ?? []).filter(({ source }) =>
          source.startsWith("custodian:")
        )
        expect(
          custodianLinks.map(({ source, target, kind, stakeHundredths }) => [
            source,
            target,
            kind,
            stakeHundredths,
          ])
        ).toEqual([
          ["custodian:CITIBANK", "holder:A", "custodian", 300],
          ["custodian:YP", "holder:A", "custodian", 600],
          ["custodian:YP", "holder:B", "custodian", 600],
        ])
        expect(view.focus?.legend.map(({ label }) => label)).toEqual([
          "5% and above",
          "Broker",
          "Custodian bank",
          "Local",
        ])
        // The side panel lists them, most shares first.
        expect(
          view.focus?.custodians.map(({ id, shares, holders }) => [
            id,
            shares,
            holders,
          ])
        ).toEqual([
          ["YP", 1_200_000, 2],
          ["CITIBANK", 300_000, 1],
        ])
      })
  )

  it.effect("tells each node's hop, by which it is laid out", () =>
    Effect.gen(function* () {
      const view = yield* investorHarborView({
        ...read([link("5%", "A", 900), link("1%", "B", 300)]),
        hops: [{ ...link("1%", "A", 200), code: StockCode.make("BSDE") }],
        custodians: [through("A", "YP", 600_000)],
        offList: [off("5%", "D", "2026-11-19")],
      })
      expect(
        Object.fromEntries(
          (view.focus?.graph.nodes ?? []).map(({ id, hop }) => [id, hop])
        )
      ).toEqual({
        "stock:TRUE": 0,
        "holder:A": 1,
        "holder:B": 1,
        "holder:D": 1,
        "stock:BSDE": 2,
        "custodian:YP": 3,
      })
    })
  )

  it.effect(
    "draws a custodian focus linked to its holders, once each, and their stocks through it",
    () =>
      Effect.gen(function* () {
        const at = (code: string, held: InvestorHarborLink) => ({
          ...held,
          code: StockCode.make(code),
        })
        const view = yield* investorHarborView({
          ...read([]),
          focus: {
            kind: "custodian",
            id: CustodianId.make("ZP"),
            broker: BrokerCode.make("ZP"),
            name: "MAYBANK SEKURITAS INDONESIA",
          },
          links: [
            at("ASRI", link("5%", "M", 900)),
            at("ENRG", {
              ...link("5%", "M", 1000),
              move: { kind: "up", shareChange: 10, percentageChange: 5 },
            }),
            at("ASRI", link("5%", "T", 2000)),
          ],
          custodians: [
            through("M", "ZP", 900_000, "ASRI"),
            through("M", "ZP", 400_000, "ENRG"),
            through("M", "PD", 600_000, "ENRG"),
            through("T", "ZP", 1_000, "ASRI"),
            through("T", "PD", 1_999_000, "ASRI"),
          ],
          issuers: [
            { code: StockCode.make("ASRI"), issuerName: "ALAM SUTERA" },
            { code: StockCode.make("ENRG"), issuerName: "ENERGI MEGA" },
          ],
        })
        const custodian = view.focus
        expect(custodian?.kind).toBe("custodian")
        expect(custodian?.title).toBe("MAYBANK SEKURITAS INDONESIA")
        expect(custodian?.bands).toEqual([])
        // Its book: each holder and stock with the shares held through it.
        const book =
          custodian?.kind === "custodian" ? custodian.book : undefined
        expect(
          book?.holders.map(({ key, name, shares, stocks }) => [
            key,
            name,
            shares,
            stocks,
          ])
        ).toEqual([
          ["M", "M", 1_300_000, ["ASRI", "ENRG"]],
          ["T", "T", 1_000, ["ASRI"]],
        ])
        expect(
          book?.stocks.map(({ code, issuerName, shares, holders }) => [
            code,
            issuerName,
            shares,
            holders,
          ])
        ).toEqual([
          ["ASRI", "ALAM SUTERA", 901_000, 2],
          ["ENRG", "ENERGI MEGA", 400_000, 1],
        ])
        // Its other custodians, not itself.
        expect(custodian?.custodians.map(({ id }) => id)).toEqual(["PD"])
        expect(
          custodian?.graph.nodes.map(
            ({ id, focus, hop, labelled, refocus }) => [
              id,
              focus,
              hop,
              labelled,
              refocus,
            ]
          )
        ).toEqual([
          ["custodian:ZP", true, 0, true, undefined],
          ["holder:M", false, 1, true, { holder: "M" }],
          ["holder:T", false, 1, true, { holder: "T" }],
          ["stock:ASRI", false, 2, false, { stock: "ASRI" }],
          ["stock:ENRG", false, 2, false, { stock: "ENRG" }],
          ["custodian:PD", false, 3, false, undefined],
        ])
        expect(
          custodian?.graph.links.map(({ source, target, kind }) => [
            source,
            target,
            kind,
          ])
        ).toEqual([
          ["holder:M", "stock:ASRI", "holding"],
          ["holder:T", "stock:ASRI", "holding"],
          ["holder:M", "stock:ENRG", "holding"],
          ["custodian:PD", "holder:M", "custodian"],
          ["custodian:PD", "holder:T", "custodian"],
          ["custodian:ZP", "holder:M", "custodian"],
          ["custodian:ZP", "holder:T", "custodian"],
        ])
        expect(custodian?.graph.key).toBe("custodian:ZP@2026-11-20")
      })
  )

  it.effect(
    "draws a custodian's Off list holders once each, not those still holding through it",
    () =>
      Effect.gen(function* () {
        const view = yield* investorHarborView({
          ...read([]),
          focus: {
            kind: "custodian",
            id: CustodianId.make("ZP"),
            broker: BrokerCode.make("ZP"),
            name: "MAYBANK SEKURITAS INDONESIA",
          },
          links: [link("5%", "M", 900)],
          custodians: [through("M", "ZP", 900_000)],
          offList: [
            // M left TLKM through it, but still holds TRUE through it.
            { ...off("5%", "M", "2026-11-19"), code: StockCode.make("TLKM") },
            { ...off("5%", "D", "2026-11-19"), code: StockCode.make("TLKM") },
            { ...off("5%", "D", "2026-11-18"), code: StockCode.make("BSDE") },
          ],
        })
        const graph = view.focus?.graph
        expect(view.focus?.offList).toHaveLength(3)
        expect(graph?.nodes.map(({ id, offList }) => [id, offList])).toEqual([
          ["custodian:ZP", false],
          ["holder:M", false],
          ["holder:D", true],
          ["stock:TRUE", false],
        ])
        expect(
          graph?.links
            .filter(({ kind }) => kind === "off list")
            .map(({ source, target }) => [source, target])
        ).toEqual([["custodian:ZP", "holder:D"]])
      })
  )

  it.effect("shortens a long holder name for its label", () =>
    Effect.gen(function* () {
      const name =
        "DJS HARI TUA BADAN PENYELENGGARA JAMINAN SOSIAL KETENAGAKERJAAN"
      const view = yield* investorHarborView(read([link("1%", name, 200)]))
      const holder = view.focus?.graph.nodes[1]
      expect(holder?.name).toBe(name)
      expect(holder?.label).toBe("DJS HARI TUA BADAN PENYELENG…")
    })
  )

  it.effect("names in the legend each filter the map has nodes of", () =>
    Effect.gen(function* () {
      const view = yield* investorHarborView(
        read([
          link("5%", "A", 900),
          { ...link("1%", "B", 200), origin: "foreign" },
          { ...link("1%", "C", 150), origin: undefined },
        ])
      )
      expect(view.focus?.legend.map(({ label }) => label)).toEqual([
        "5% and above",
        "1% to 5%",
        "Local",
        "Foreign",
      ])
      const only5 = yield* investorHarborView(read([link("5%", "A", 900)]))
      expect(only5.focus?.legend.map(({ label }) => label)).toEqual([
        "5% and above",
        "Local",
      ])
    })
  )

  it.effect(
    "has no focus on the landing view, only the stocks most held and the Day's holder moves",
    () =>
      Effect.gen(function* () {
        const mostHeld = [
          { code: StockCode.make("FLMC"), issuerName: "FLMC", holders: 13 },
        ]
        const dayHolderMoves = [
          {
            code: StockCode.make("TRUE"),
            issuerName: "TRINITI DINAMIK Tbk, PT",
            holder: "PERINTIS PROPERTI TRINITI#1",
            name: "PT PERINTIS TRINITI PROPERTI TBK",
            origin: "local",
            move: "down",
            shareChange: -58_765_800,
            percentageChange: -77,
            stakeBefore: 772,
            stakeNow: 695,
            valueChange: -8_814_870_000,
            crossing: undefined,
          },
        ] as const
        const view = yield* investorHarborView({
          ...read([]),
          focus: undefined,
          mostHeld,
          dayHolderMoves,
        })
        expect(view.focus).toBeUndefined()
        expect(view.mostHeld).toEqual(mostHeld)
        expect(view.dayHolderMoves).toEqual(dayHolderMoves)
      })
  )
})
