import { describe, expect, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { CustodianId, HolderKey, Month } from "@/domain/holdings"

import { investorHarborView } from "@/lib/investor-harbor"
import {
  defaultFocus,
  type FocusMatch,
  investorHarborMoveSearch,
  parseInvestorHarborSearch,
  pickOf,
  findFoci,
  queryOf,
  refocused,
  resolvedHolder,
} from "@/lib/investor-harbor-search"
import type { Filter } from "@/lib/investor-harbor-filters"

describe("parseInvestorHarborSearch", () => {
  it.effect("keeps a stock focus, in any case, and an as-of day", () =>
    Effect.gen(function* () {
      const search = yield* parseInvestorHarborSearch({
        stock: "true",
        day: "2026-06-25",
      })
      expect(search).toEqual({
        stock: "TRUE",
        holder: undefined,
        custodian: undefined,
        day: "2026-06-25",
      })
      expect(yield* queryOf(search)).toEqual({
        focus: { kind: "stock", code: "TRUE" },
        day: "2026-06-25",
      })
    })
  )

  it.effect("keeps a holder focus by its key", () =>
    Effect.gen(function* () {
      const search = yield* parseInvestorHarborSearch({
        holder: "INDONESIA MAYBANK SEKURITAS",
      })
      expect(search).toEqual({
        stock: undefined,
        holder: "INDONESIA MAYBANK SEKURITAS",
        custodian: undefined,
        day: undefined,
      })
      expect(yield* queryOf(search)).toEqual({
        focus: { kind: "holder", key: "INDONESIA MAYBANK SEKURITAS" },
        day: undefined,
      })
    })
  )

  it.effect("keeps the Off list hidden, and drops any other value", () =>
    Effect.gen(function* () {
      expect(
        (yield* parseInvestorHarborSearch({ stock: "TRUE", offList: "hide" }))
          .offList
      ).toBe("hide")
      expect(
        (yield* parseInvestorHarborSearch({ stock: "TRUE", offList: "show" }))
          .offList
      ).toBeUndefined()
      // A refocus keeps it, as it keeps the day.
      expect(
        (yield* refocused(
          { stock: StockCode.make("TRUE"), offList: "hide" },
          { holder: HolderKey.make("DJONI") }
        )).offList
      ).toBe("hide")
    })
  )

  it.effect("keeps the owners hidden, and drops any other value", () =>
    Effect.gen(function* () {
      expect(
        (yield* parseInvestorHarborSearch({ stock: "TRUE", owners: "hide" }))
          .owners
      ).toBe("hide")
      expect(
        (yield* parseInvestorHarborSearch({ stock: "TRUE", owners: "show" }))
          .owners
      ).toBeUndefined()
      expect(
        (yield* refocused(
          { stock: StockCode.make("TRUE"), owners: "hide" },
          { holder: HolderKey.make("DJONI") }
        )).owners
      ).toBe("hide")
    })
  )

  it.effect("drops both foci when the URL names a stock and a holder", () =>
    Effect.gen(function* () {
      const search = yield* parseInvestorHarborSearch({
        stock: "TRUE",
        holder: "DJONI",
        day: "2026-06-25",
      })
      expect(search).toEqual({
        stock: undefined,
        holder: undefined,
        custodian: undefined,
        day: "2026-06-25",
      })
    })
  )

  it.effect("keeps a custodian focus by its id, in any case", () =>
    Effect.gen(function* () {
      const search = yield* parseInvestorHarborSearch({ custodian: "zp" })
      expect(search).toEqual({
        stock: undefined,
        holder: undefined,
        custodian: "ZP",
        day: undefined,
      })
      expect(yield* queryOf(search)).toEqual({
        focus: { kind: "custodian", id: "ZP" },
        day: undefined,
      })
      // A custodian without a broker code, by its name's key.
      expect(
        (yield* parseInvestorHarborSearch({ custodian: "name:a citibank n" }))
          .custodian
      ).toBe("NAME:A CITIBANK N")
    })
  )

  it.effect(
    "drops every focus when the URL names a custodian and another",
    () =>
      Effect.gen(function* () {
        for (const other of [{ stock: "TRUE" }, { holder: "DJONI" }])
          expect(
            yield* parseInvestorHarborSearch({ custodian: "ZP", ...other })
          ).toEqual({
            stock: undefined,
            holder: undefined,
            custodian: undefined,
            day: undefined,
          })
      })
  )

  it.effect("keeps a one-word owner's stock, and drops any other", () =>
    Effect.gen(function* () {
      const search = yield* parseInvestorHarborSearch({
        holder: "RUDY",
        of: "aadi",
      })
      expect(search).toEqual({ holder: "RUDY", of: "AADI" })
      expect(yield* queryOf(search)).toEqual({
        focus: { kind: "holder", key: "RUDY", of: "AADI" },
        day: undefined,
      })
      for (const raw of [
        { holder: "MEITY SUBIANTO", of: "AADI" },
        { stock: "TRUE", of: "AADI" },
        { holder: "RUDY", stock: "TRUE", of: "AADI" },
        { holder: "RUDY", of: "no such code!" },
      ])
        expect((yield* parseInvestorHarborSearch(raw)).of).toBeUndefined()
    })
  )

  it.effect("drops a blank or overlong holder key", () =>
    Effect.gen(function* () {
      for (const holder of ["  ", "X".repeat(257), 7])
        expect((yield* parseInvestorHarborSearch({ holder })).holder).toBe(
          undefined
        )
    })
  )

  it.effect("drops what doesn't parse, leaving no focus", () =>
    Effect.gen(function* () {
      const search = yield* parseInvestorHarborSearch({
        stock: "no such code!",
        day: "2026-02-30",
        other: "x",
      })
      expect(search).toEqual({
        stock: undefined,
        holder: undefined,
        custodian: undefined,
        day: undefined,
      })
      expect(yield* queryOf(search)).toEqual({
        focus: undefined,
        day: undefined,
      })
    })
  )

  it.effect(
    "sends a URL naming no focus on to BBCA, keeping its day and filters",
    () =>
      Effect.gen(function* () {
        const day = WibDate.make("2026-11-19")
        expect(
          yield* defaultFocus(
            yield* parseInvestorHarborSearch({ day, offList: "hide" })
          )
        ).toMatchObject({ stock: "BBCA", day, offList: "hide" })
        // Two foci name none, so it opens BBCA too.
        expect(
          yield* defaultFocus(
            yield* parseInvestorHarborSearch({ stock: "TRUE", holder: "X Y" })
          )
        ).toMatchObject({ stock: "BBCA" })
        for (const focus of [
          { stock: "TRUE" },
          { holder: "SAMUEL INTERNATIONAL" },
          { custodian: "YP" },
        ])
          expect(
            yield* defaultFocus(yield* parseInvestorHarborSearch(focus))
          ).toBeUndefined()
      })
  )
})

describe("refocused", () => {
  it.effect("clears a one-word owner's stock, and keeps the day", () =>
    Effect.gen(function* () {
      const from = {
        holder: HolderKey.make("RUDY"),
        of: StockCode.make("AADI"),
        day: WibDate.make("2026-06-25"),
      }
      expect(
        yield* queryOf(
          yield* refocused(from, { holder: HolderKey.make("DJONI") })
        )
      ).toEqual({ focus: { kind: "holder", key: "DJONI" }, day: from.day })
      expect(
        yield* refocused(
          { stock: StockCode.make("AADI"), day: from.day },
          { holder: from.holder, of: from.of }
        )
      ).toEqual(from)
    })
  )

  it.effect("clears the stock when focusing a holder, keeping the day", () =>
    Effect.gen(function* () {
      const next = yield* refocused(
        { stock: StockCode.make("TRUE"), day: WibDate.make("2026-06-25") },
        { holder: HolderKey.make("DJONI") }
      )
      expect(yield* queryOf(next)).toEqual({
        focus: { kind: "holder", key: "DJONI" },
        day: "2026-06-25",
      })
    })
  )

  it.effect("clears a linked custodian when focusing a holder", () =>
    Effect.gen(function* () {
      expect(
        yield* queryOf(
          yield* refocused(
            {
              custodian: CustodianId.make("YP"),
              day: WibDate.make("2026-06-25"),
            },
            { holder: HolderKey.make("DJONI") }
          )
        )
      ).toEqual({
        focus: { kind: "holder", key: "DJONI" },
        day: "2026-06-25",
      })
    })
  )

  it.effect("clears the holder when focusing a stock", () =>
    Effect.gen(function* () {
      const next = yield* refocused(
        { holder: HolderKey.make("DJONI") },
        { stock: StockCode.make("TRUE") }
      )
      expect(yield* queryOf(next)).toEqual({
        focus: { kind: "stock", code: "TRUE" },
        day: undefined,
      })
    })
  )
})

describe("investorHarborMoveSearch", () => {
  const TRUE = StockCode.make("TRUE")

  it.effect("focuses a Daily row's stock as of the row's day", () =>
    Effect.gen(function* () {
      expect(
        yield* investorHarborMoveSearch(
          "daily",
          TRUE,
          WibDate.make("2026-11-20")
        )
      ).toEqual({
        stock: "TRUE",
        day: "2026-11-20",
      })
    })
  )

  it.effect("opens a Monthly row's stock on the newest day", () =>
    Effect.gen(function* () {
      expect(
        yield* investorHarborMoveSearch(
          "monthly",
          TRUE,
          WibDate.make("2026-10-30")
        )
      ).toEqual({ stock: "TRUE" })
    })
  )
})

describe("resolvedHolder", () => {
  const ALIAS = HolderKey.make("ALPHA LTD")
  const ALPHA = HolderKey.make("ALPHA LIMITED")
  const asked = {
    focus: { kind: "holder" as const, key: ALIAS },
    day: undefined,
  }

  it.effect("names the key a holder focus was read under instead", () =>
    Effect.gen(function* () {
      expect(
        yield* resolvedHolder(asked, {
          focus: { kind: "holder", key: ALPHA, name: "ALPHA LIMITED" },
        })
      ).toEqual({ holder: ALPHA })
    })
  )

  it.effect("drops the stock of a one-word owner that is its holder", () =>
    Effect.gen(function* () {
      const of = StockCode.make("TRUE")
      const focus = { kind: "holder" as const, key: HolderKey.make("RUDY") }
      const resolved = yield* resolvedHolder(
        { focus: { ...focus, of }, day: undefined },
        { focus: { ...focus, name: "RUDY" } }
      )
      expect(resolved).toStrictEqual({ holder: focus.key, of: undefined })
      expect(
        yield* resolvedHolder(
          { focus: { ...focus, of }, day: undefined },
          { focus: { ...focus, name: "Rudy", of } }
        )
      ).toBeUndefined()
    })
  )

  it.effect("names none for a focus read as asked", () =>
    Effect.gen(function* () {
      expect(
        yield* resolvedHolder(asked, {
          focus: { kind: "holder", key: ALIAS, name: undefined },
        })
      ).toBeUndefined()
      expect(
        yield* resolvedHolder(
          { focus: undefined, day: undefined },
          { focus: undefined }
        )
      ).toBeUndefined()
    })
  )
})

describe("findFoci", () => {
  const list = {
    stocks: [
      { code: StockCode.make("BSDE"), issuerName: "BUMI SERPONG DAMAI Tbk" },
      { code: StockCode.make("MAYA"), issuerName: "BANK MAYAPADA" },
      { code: StockCode.make("TRUE"), issuerName: "TRINITI DINAMIK Tbk, PT" },
    ],
    holders: [
      {
        key: HolderKey.make("INDONESIA MAYBANK SEKURITAS"),
        name: "MAYBANK SEKURITAS INDONESIA",
      },
      {
        key: HolderKey.make("AGUNG INVESTINDO PERKASA"),
        name: "PT AGUNG PERKASA INVESTINDO",
      },
      {
        key: HolderKey.make("KWONG LOW TUCK"),
        name: "LOW TUCK KWONG",
        reportedAs: "Dato' DR. Low Tuck Kwong",
      },
    ],
    owners: [
      { key: HolderKey.make("MEITY SUBIANTO"), name: "Meity Subianto" },
      {
        key: HolderKey.make("RUDY"),
        name: "Rudy",
        of: StockCode.make("AADI"),
      },
      {
        key: HolderKey.make("RUDY"),
        name: "Rudy",
        of: StockCode.make("TRUE"),
      },
    ],
  }
  const found = (query: string, shown = 50) =>
    Effect.map(findFoci(list, query, shown), (foci) =>
      foci.map((focus) =>
        focus.kind === "stock"
          ? focus.code
          : focus.kind === "holder"
            ? `${focus.reportedAs === undefined ? "holder" : "reported holder"} ${focus.key}`
            : `owner ${focus.key}${focus.of === undefined ? "" : ` of ${focus.of}`}`
      )
    )

  it.effect("finds ultimate beneficial owners by name, after holders", () =>
    Effect.gen(function* () {
      expect(yield* found("meity")).toEqual(["owner MEITY SUBIANTO"])
      // A holder by the name it is reported under too, and as one match.
      expect(yield* found("dato low")).toEqual([
        "reported holder KWONG LOW TUCK",
      ])
      // Two stocks' owners of one word are two.
      expect(yield* found("rudy")).toEqual([
        "owner RUDY of AADI",
        "owner RUDY of TRUE",
      ])
      expect(yield* found("rudy", 1)).toEqual(["owner RUDY of AADI"])
    })
  )

  it.effect("finds stocks by code first, then by name, then holders", () =>
    Effect.gen(function* () {
      expect(yield* found("may")).toEqual([
        "MAYA",
        "holder INDONESIA MAYBANK SEKURITAS",
      ])
      expect(yield* found("dinamik")).toEqual(["TRUE"])
    })
  )

  it.effect("finds a holder by every word typed, in any order", () =>
    Effect.gen(function* () {
      expect(yield* found("investindo agung")).toEqual([
        "holder AGUNG INVESTINDO PERKASA",
      ])
      expect(yield* found("agung bumi")).toEqual([])
    })
  )

  it.effect(
    "lists the stocks for an empty search, at most as many as shown",
    () =>
      Effect.gen(function* () {
        expect(yield* found("  ", 2)).toEqual(["BSDE", "MAYA"])
      })
  )
})

describe("pickOf", () => {
  // A map of TRUE: its focus, a local holder of above 5%, one on its Off list,
  // and a custodian.
  const { focus } = Effect.runSync(
    investorHarborView({
      day: WibDate.make("2026-11-20"),
      month: WibDate.make("2026-10-30"),
      refused: undefined,
      days: [],
      focus: { kind: "stock", code: StockCode.make("TRUE"), issuerName: "T" },
      links: [
        {
          code: StockCode.make("TRUE"),
          band: "5%",
          holder: HolderKey.make("DJONI"),
          name: "DJONI",
          percentageHundredths: 600,
          shares: 600,
          origin: "local",
          investorType: "ID",
          move: undefined,
          crossing: undefined,
          gap: false,
        },
      ],
      hops: [],
      custodians: [],
      issuers: [],
      closes: [],
      offList: [
        {
          code: StockCode.make("TRUE"),
          band: "5%",
          holder: HolderKey.make("ABADI"),
          name: "ABADI",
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
    })
  )
  const stock = (code: string) =>
    ({ kind: "stock", code: StockCode.make(code), name: code }) as const
  const holder = (key: string) =>
    ({ kind: "holder", key: HolderKey.make(key), name: key }) as const
  const pick = (
    match: FocusMatch,
    hidden: ReadonlyArray<Filter> = [],
    graph = focus?.graph
  ) => pickOf(graph, match, new Set(hidden))

  it.effect("highlights a match the map draws, in place", () =>
    Effect.gen(function* () {
      expect(yield* pick(holder("DJONI"))).toEqual({
        highlight: "holder:DJONI",
      })
      expect(yield* pick(holder("ABADI"))).toEqual({
        highlight: "holder:ABADI",
      })
    })
  )

  it.effect("refocuses on a match the map doesn't draw, or its focus", () =>
    Effect.gen(function* () {
      expect(yield* pick(stock("BSDE"))).toEqual({ refocus: { stock: "BSDE" } })
      expect(yield* pick(stock("TRUE"))).toEqual({ refocus: { stock: "TRUE" } })
      expect(yield* pickOf(undefined, stock("TRUE"), new Set())).toEqual({
        refocus: { stock: "TRUE" },
      })
    })
  )

  it.effect("refocuses on a match the legend's filters hide", () =>
    Effect.gen(function* () {
      expect(yield* pick(holder("ABADI"), ["off list"])).toEqual({
        refocus: { holder: "ABADI" },
      })
      for (const filter of ["5%", "local"] as const)
        expect(yield* pick(holder("DJONI"), [filter])).toEqual({
          refocus: { holder: "DJONI" },
        })
      expect(yield* pick(holder("DJONI"), ["off list", "1%"])).toEqual({
        highlight: "holder:DJONI",
      })
    })
  )

  it.effect("tells a stock's one-word owner from a holder of the key", () =>
    Effect.gen(function* () {
      const rudy = HolderKey.make("RUDY")
      const of = StockCode.make("AADI")
      const owner: FocusMatch = { kind: "owner", key: rudy, name: "Rudy", of }
      const refocus = { refocus: { holder: rudy, of } }
      const read = (
        code: StockCode,
        holders: ReadonlyArray<string>
      ): Parameters<typeof investorHarborView>[0] => ({
        day: WibDate.make("2026-11-20"),
        refused: undefined,
        days: [],
        month: undefined,
        focus: { kind: "stock", code, issuerName: undefined },
        links: holders.map((name) => ({
          code,
          band: "5%",
          holder: HolderKey.make(name),
          name,
          percentageHundredths: 600,
          shares: 600,
          origin: "local",
          investorType: "ID",
          move: undefined,
          crossing: undefined,
          gap: false,
        })),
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
      })
      const owned = yield* investorHarborView({
        ...read(of, ["OTHER"]),
        registerReport: {
          period: Month.make("2026-10"),
          day: WibDate.make("2026-11-10"),
          url: "https://www.idx.id/x.pdf",
        },
        owners: [
          {
            code: of,
            holder: rudy,
            of,
            name: "Rudy",
            direct: true,
            through: undefined,
            route: undefined,
            percentage: "1 %",
            thousandths: 1_000,
          },
        ],
      })
      const elsewhere = yield* investorHarborView(
        read(StockCode.make("TRUE"), ["RUDY"])
      )
      expect(yield* pick(owner, [], owned.focus?.graph)).toEqual({
        highlight: "holder:RUDY",
      })
      expect(yield* pick(holder("RUDY"), [], owned.focus?.graph)).toEqual({
        refocus: { holder: rudy },
      })
      expect(yield* pick(owner, [], elsewhere.focus?.graph)).toEqual(refocus)
      expect(
        owned.focus?.graph.nodes.find(({ id }) => id === "holder:RUDY")?.refocus
      ).toEqual(refocus.refocus)
    })
  )
})
