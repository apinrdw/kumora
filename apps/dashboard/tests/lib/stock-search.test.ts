import { describe, expect, it } from "@effect/vitest"
import { defaultParseSearch } from "@tanstack/react-router"
import { BrokerCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { BrokerPair, type Chip } from "@/lib/broker-inventory"
import { stringifySearch } from "@/lib/search-url"

import {
  brokerInventorySearch,
  chipsOf,
  chipsSearch,
  insiderFilterSearch,
  inventoryWindow,
  legacyHoldings,
  lensOf,
  lensSearch,
  parseStockSearch,
  pickerSearch,
  scaleOf,
  scaleSearch,
  selectionOf,
  stockHref,
  strayTab,
  summarySegmentOf,
  summarySegmentSearch,
  summarySortOf,
  summarySortSearch,
  tabSearch,
  windowSearch,
} from "@/lib/stock-search"

describe("the Holdings month and origin in the URL", () => {
  it.effect(
    "keeps a `YYYY-MM` month and an origin, and drops anything else",
    () =>
      Effect.gen(function* () {
        expect(
          yield* parseStockSearch({ month: "2026-09", origin: "foreign" })
        ).toMatchObject({ month: "2026-09", origin: "foreign" })
        for (const month of ["2026-13", "2026-09-30", "Sep", 202609])
          expect((yield* parseStockSearch({ month })).month).toBeUndefined()
        for (const origin of ["all", "Local", "scripless", 1])
          expect((yield* parseStockSearch({ origin })).origin).toBeUndefined()
      })
  )

  it.effect(
    "reads an old link's panel month and origin as the Holdings month and origin",
    () =>
      Effect.gen(function* () {
        expect(
          yield* parseStockSearch({ holdersMonth: "2026-09" })
        ).toMatchObject({ tab: "holdings", month: "2026-09" })
        expect((yield* parseStockSearch({ sizeMonth: "2026-03" })).month).toBe(
          "2026-03"
        )
        // `month` first, then Major holders', then Holder size's.
        expect(
          (yield* parseStockSearch({
            month: "2026-01",
            holdersMonth: "2026-09",
            sizeMonth: "2026-03",
          })).month
        ).toBe("2026-01")
        expect(
          (yield* parseStockSearch({
            holdersMonth: "Sep",
            sizeMonth: "2026-03",
          })).month
        ).toBe("2026-03")
        for (const raw of [
          { panel: "local" },
          { sizeOrigin: "local" },
          { chart: "local" },
        ])
          expect((yield* parseStockSearch(raw)).origin).toBe("local")
        expect(
          (yield* parseStockSearch({ panel: "foreign", chart: "local" })).origin
        ).toBe("foreign")
        // The old params leave the URL.
        expect(
          stringifySearch(
            yield* parseStockSearch({
              tab: "holdings",
              holdersMonth: "2026-09",
              panel: "local",
              sizeOrigin: "foreign",
              chart: "foreign",
              sizeMonth: "2026-03",
            })
          )
        ).toBe("?tab=holdings&month=2026-09&origin=local")
        expect(yield* legacyHoldings({ holdersMonth: "2026-09" })).toBe(true)
        expect(
          yield* legacyHoldings({ month: "2026-09", origin: "local" })
        ).toBe(false)
      })
  )
})

describe("Daily holders' day in the URL", () => {
  it.effect("keeps a `YYYY-MM-DD` and drops anything else", () =>
    Effect.gen(function* () {
      expect(
        (yield* parseStockSearch({ holdersDay: "2026-11-19" })).holdersDay
      ).toBe("2026-11-19")
      for (const holdersDay of ["2026-11", "2026-11-31", "19 Nov", 20261119])
        expect(
          (yield* parseStockSearch({ holdersDay })).holdersDay
        ).toBeUndefined()
    })
  )
})

describe("the stock page's Broker inventory search params", () => {
  it.effect("keeps the Holdings tab, a preset and a Custom range", () =>
    Effect.gen(function* () {
      expect(yield* parseStockSearch({ tab: "holdings" })).toMatchObject({
        tab: "holdings",
      })
      // The tab leads the URL, before the panels' params.
      expect(
        stringifySearch(
          yield* parseStockSearch({ origin: "local", tab: "holdings" })
        )
      ).toBe("?tab=holdings&origin=local")
      for (const range of ["2W", "1M", "6M", "YTD", "1Y"])
        expect((yield* parseStockSearch({ range })).range).toBe(range)
      expect(
        yield* parseStockSearch({ from: "2026-06-01", to: "2026-09-30" })
      ).toMatchObject({ from: "2026-06-01", to: "2026-09-30" })
    })
  )

  it.effect("leaves the defaults out: Broker inventory and 3M", () =>
    Effect.gen(function* () {
      expect(yield* parseStockSearch({})).toMatchObject({
        tab: undefined,
        range: undefined,
        from: undefined,
        to: undefined,
      })
      expect((yield* parseStockSearch({ range: "3M" })).range).toBeUndefined()
    })
  )

  it.effect("drops a tab, preset or date that doesn't parse", () =>
    Effect.gen(function* () {
      for (const tab of ["brokers", "Holdings", 1, ""])
        expect((yield* parseStockSearch({ tab })).tab).toBeUndefined()
      for (const range of ["2w", "3Y", "MAX", 6, ""])
        expect((yield* parseStockSearch({ range })).range).toBeUndefined()
      for (const from of ["2026-02-30", "2026-6-01", "yesterday", 20260601])
        expect(
          yield* parseStockSearch({ from, to: "2026-09-30" })
        ).toMatchObject({ from: undefined, to: undefined })
    })
  )

  it.effect("names Broker inventory by no tab and Holdings by its own", () =>
    Effect.gen(function* () {
      expect(yield* tabSearch("brokers")).toEqual({ tab: undefined })
      expect(yield* tabSearch("holdings")).toEqual({ tab: "holdings" })
      expect(yield* stockHref("BBCA", "brokers")).toBe("/stocks/BBCA")
      expect(yield* stockHref("BBCA", "holdings")).toBe(
        "/stocks/BBCA?tab=holdings"
      )
      // An href from a raw code, as a sign-in return path holds it.
      expect(yield* stockHref("a/b", "holdings")).toBe(
        "/stocks/a%2Fb?tab=holdings"
      )
    })
  )

  it.effect("opens Holdings for a link with a Holdings panel's param", () =>
    Effect.gen(function* () {
      for (const raw of [
        { month: "2026-03" },
        { origin: "local" },
        { panel: "local" },
        { chart: "foreign" },
        { view: "table" },
        { sizeMonth: "2026-03" },
        { sizeOrigin: "local" },
        { sizeBase: "scripless" },
        { sizeView: "table" },
        { holdersMonth: "2026-09" },
        { holdersDay: "2026-11-19" },
      ])
        expect((yield* parseStockSearch(raw)).tab).toBe("holdings")
      // A param that doesn't parse, or a Broker inventory one, doesn't.
      expect((yield* parseStockSearch({ month: "Mar" })).tab).toBeUndefined()
      expect((yield* parseStockSearch({ range: "1Y" })).tab).toBeUndefined()
      // Investor Tides' link, as the router settles it.
      expect(
        stringifySearch(
          yield* parseStockSearch(defaultParseSearch("?holdersDay=2026-11-19"))
        )
      ).toBe("?tab=holdings&holdersDay=2026-11-19")
    })
  )

  it.effect(
    "leaves the Holdings panels' params behind on Broker inventory",
    () =>
      Effect.gen(function* () {
        const holdings = yield* parseStockSearch({
          tab: "holdings",
          month: "2026-03",
          holdersDay: "2026-11-19",
          range: "1Y",
        })
        const next = { ...holdings, ...(yield* tabSearch("brokers")) }
        expect(stringifySearch(next)).toBe("?range=1Y")
        expect((yield* parseStockSearch(next)).tab).toBeUndefined()
      })
  )

  it.effect(
    "sends a link with a tab the page doesn't have to the bare URL",
    () =>
      Effect.gen(function* () {
        for (const tab of ["brokers", "Holdings", 1, ""])
          expect(yield* strayTab({ tab, range: "1Y" })).toBe(true)
        expect(yield* strayTab({ tab: "holdings" })).toBe(false)
        expect(yield* strayTab({ range: "1Y" })).toBe(false)
        // The URL it lands on keeps the other params.
        expect(
          stringifySearch(
            yield* parseStockSearch(
              defaultParseSearch("?tab=brokers&range=1Y&measure=value")
            )
          )
        ).toBe("?range=1Y&measure=value")
      })
  )

  it.effect(
    "drops a Custom range missing an end, or ending before it starts",
    () =>
      Effect.gen(function* () {
        for (const raw of [
          { from: "2026-06-01" },
          { to: "2026-09-30" },
          { from: "2026-09-30", to: "2026-06-01" },
        ])
          expect(yield* parseStockSearch(raw)).toMatchObject({
            from: undefined,
            to: undefined,
          })
      })
  )

  it.effect("lets a Custom range replace the preset", () =>
    Effect.gen(function* () {
      expect(
        yield* parseStockSearch({
          range: "1Y",
          from: "2026-06-01",
          to: "2026-09-30",
        })
      ).toMatchObject({
        range: undefined,
        from: "2026-06-01",
        to: "2026-09-30",
      })
    })
  )

  it.effect("clamps a Custom range to 2 years", () =>
    Effect.gen(function* () {
      expect(
        yield* parseStockSearch({ from: "2019-03-04", to: "2026-09-30" })
      ).toMatchObject({ from: "2024-10-01", to: "2026-09-30" })
    })
  )
})

describe("the Broker inventory range in the URL", () => {
  it.effect("round-trips a preset and a Custom range, 3M left out", () =>
    Effect.gen(function* () {
      for (const range of ["2W", "1M", "3M", "6M", "YTD", "1Y"] as const) {
        const search = yield* windowSearch({ range })
        expect(search.range).toBe(range === "3M" ? undefined : range)
        expect(
          yield* inventoryWindow(yield* parseStockSearch({ ...search }))
        ).toStrictEqual({ range })
      }
      const custom = yield* parseStockSearch({
        from: "2026-06-01",
        to: "2026-09-30",
      })
      expect(yield* windowSearch(yield* inventoryWindow(custom))).toStrictEqual(
        {
          range: undefined,
          from: "2026-06-01",
          to: "2026-09-30",
          selFrom: undefined,
          selTo: undefined,
        }
      )
    })
  )

  it.effect("carries the tab and range to the next stock, not the months", () =>
    Effect.gen(function* () {
      expect(
        yield* pickerSearch(
          yield* parseStockSearch({
            tab: "holdings",
            range: "1Y",
            month: "2026-09",
            sizeMonth: "2026-09",
            holdersMonth: "2026-09",
            holdersDay: "2026-11-19",
            panel: "foreign",
            sort: "avgBuy",
            sortDir: "asc",
            segment: "sellers",
          })
        )
      ).toStrictEqual({
        tab: "holdings",
        range: "1Y",
        from: undefined,
        to: undefined,
        measure: undefined,
        investor: undefined,
        brokers: undefined,
        scale: undefined,
        sort: "avgBuy",
        sortDir: "asc",
        segment: "sellers",
      })
    })
  )

  it.effect(
    "carries the measure, filter and group chips to the next stock, and drops single brokers",
    () =>
      Effect.gen(function* () {
        const carried = (raw: Record<string, unknown>) =>
          Effect.flatMap(parseStockSearch(raw), (s) => pickerSearch(s))
        expect(
          yield* carried({
            measure: "value",
            investor: "foreign",
            brokers: "YP,sell,PD",
            from: "2026-06-01",
            to: "2026-09-30",
          })
        ).toStrictEqual({
          tab: undefined,
          range: undefined,
          from: "2026-06-01",
          to: "2026-09-30",
          measure: "value",
          investor: "foreign",
          brokers: ["sell"],
          scale: undefined,
          sort: undefined,
          sortDir: undefined,
          segment: undefined,
        })
        // Both groups are the default; single brokers alone leave no chips.
        expect((yield* carried({ brokers: "buy,YP,sell" })).brokers).toBe(
          undefined
        )
        expect((yield* carried({ brokers: "YP,PD" })).brokers).toStrictEqual([])
        expect((yield* carried({ brokers: "" })).brokers).toStrictEqual([])
      })
  )
})

describe("the Broker inventory lens and chips in the URL", () => {
  it.effect("keeps net value and a Foreign or Domestic filter", () =>
    Effect.gen(function* () {
      expect(
        yield* parseStockSearch({ measure: "value", investor: "foreign" })
      ).toMatchObject({ measure: "value", investor: "foreign" })
      expect((yield* parseStockSearch({ investor: "domestic" })).investor).toBe(
        "domestic"
      )
      expect(yield* lensOf(yield* parseStockSearch({}))).toStrictEqual({
        measure: "lots",
        investor: "all",
      })
      expect(
        yield* lensOf(
          yield* parseStockSearch({ measure: "value", investor: "domestic" })
        )
      ).toStrictEqual({ measure: "value", investor: "domestic" })
    })
  )

  it.effect(
    "leaves the defaults out, and drops a lens that doesn't parse",
    () =>
      Effect.gen(function* () {
        for (const measure of ["lots", "Value", 1, ""])
          expect((yield* parseStockSearch({ measure })).measure).toBeUndefined()
        for (const investor of ["all", "F", "foreigners", true])
          expect(
            (yield* parseStockSearch({ investor })).investor
          ).toBeUndefined()
      })
  )

  it.effect("round-trips a lens, net lots over all sides left out", () =>
    Effect.gen(function* () {
      for (const lens of [
        { measure: "lots", investor: "all" },
        { measure: "value", investor: "foreign" },
        { measure: "lots", investor: "domestic" },
      ] as const)
        expect(
          yield* lensOf(
            yield* parseStockSearch({ ...(yield* lensSearch(lens)) })
          )
        ).toStrictEqual(lens)
      expect(
        yield* lensSearch({ measure: "lots", investor: "all" })
      ).toStrictEqual({ measure: undefined, investor: undefined })
    })
  )

  it.effect("round-trips the chips in order through the URL", () =>
    Effect.gen(function* () {
      const YP = BrokerCode.make("YP")
      const PD = BrokerCode.make("PD")
      const lists: ReadonlyArray<ReadonlyArray<Chip>> = [
        ["sell", YP, "buy"],
        [YP, PD],
        ["buy"],
        [],
      ]
      for (const chips of lists) {
        const url = stringifySearch(yield* chipsSearch(chips))
        expect(
          yield* chipsOf(yield* parseStockSearch(defaultParseSearch(url)))
        ).toStrictEqual(chips)
      }
      expect(yield* chipsSearch(["sell", YP])).toStrictEqual({
        brokers: ["sell", YP],
      })
      expect(stringifySearch({ range: "1Y", brokers: ["sell", YP] })).toBe(
        "?range=1Y&brokers=sell%2CYP"
      )
      expect(stringifySearch({ brokers: [] })).toBe("?brokers=")
    })
  )

  it.effect(
    "plots both groups by default, and leaves them out of the URL",
    () =>
      Effect.gen(function* () {
        expect(yield* chipsOf(yield* parseStockSearch({}))).toStrictEqual([
          "buy",
          "sell",
        ])
        expect(yield* chipsSearch(["buy", "sell"])).toStrictEqual({
          brokers: undefined,
        })
        expect((yield* parseStockSearch({ brokers: "buy,sell" })).brokers).toBe(
          undefined
        )
      })
  )

  it.effect("keeps an empty list as no chips", () =>
    Effect.gen(function* () {
      const search = yield* parseStockSearch({ brokers: "" })
      expect(search.brokers).toStrictEqual([])
      expect(yield* chipsOf(search)).toStrictEqual([])
    })
  )

  it.effect(
    "drops unknown codes and repeats, and the whole list when nothing in it parses",
    () =>
      Effect.gen(function* () {
        expect(
          (yield* parseStockSearch({ brokers: "YP,yp,XYZ,buy,YP,,top,PD" }))
            .brokers
        ).toStrictEqual(["YP", "buy", "PD"])
        for (const brokers of ["XYZ,top", ",", 42, ["XYZ"], [42]])
          expect((yield* parseStockSearch({ brokers })).brokers).toBeUndefined()
      })
  )

  it.effect(
    "reads a broker code and investor type as one pair's chip, beside a bare code, and round-trips it",
    () =>
      Effect.gen(function* () {
        expect(
          (yield* parseStockSearch({ brokers: "AK.F,AK,AK.D,AK.F,AK.X,ak.f" }))
            .brokers
        ).toStrictEqual(["AK.F", "AK", "AK.D"])
        const chips: ReadonlyArray<Chip> = [
          "buy",
          BrokerPair.make("AK.F"),
          BrokerCode.make("YP"),
        ]
        const url = stringifySearch(yield* chipsSearch(chips))
        expect(url).toBe("?brokers=buy%2CAK.F%2CYP")
        expect(
          yield* chipsOf(yield* parseStockSearch(defaultParseSearch(url)))
        ).toStrictEqual(chips)
      })
  )

  // The router validates a navigation's search object too, not only the
  // URL's, so the chips arrive as the list a control set.
  it.effect("keeps chips that arrive already a list", () =>
    Effect.gen(function* () {
      const YP = BrokerCode.make("YP")
      expect(
        (yield* parseStockSearch({ brokers: ["sell", YP, "yp", YP] })).brokers
      ).toStrictEqual(["sell", YP])
      expect((yield* parseStockSearch({ brokers: [] })).brokers).toStrictEqual(
        []
      )
    })
  )
})

describe("the drag selection in the URL", () => {
  // The axis of a read: Mon 2 to Fri 6 Nov 2026, then Mon 9 Nov.
  const days = [
    "2026-11-02",
    "2026-11-03",
    "2026-11-04",
    "2026-11-05",
    "2026-11-06",
    "2026-11-09",
  ].map((day) => WibDate.make(day))
  const selection = (raw: Record<string, unknown>) =>
    Effect.flatMap(parseStockSearch(raw), (search) => selectionOf(search, days))

  it.effect("round-trips a selection as the axis days it covers", () =>
    Effect.gen(function* () {
      expect(
        yield* parseStockSearch({ selFrom: "2026-11-03", selTo: "2026-11-05" })
      ).toMatchObject({ selFrom: "2026-11-03", selTo: "2026-11-05" })
      expect(
        yield* selection({ selFrom: "2026-11-03", selTo: "2026-11-05" })
      ).toStrictEqual([1, 3])
      // A weekend end covers the trading days inside it.
      expect(
        yield* selection({ selFrom: "2026-11-06", selTo: "2026-11-08" })
      ).toStrictEqual([4, 4])
    })
  )

  it.effect("drops a selection outside the range, or with no day in it", () =>
    Effect.gen(function* () {
      for (const raw of [
        { selFrom: "2026-10-30", selTo: "2026-11-03" },
        { selFrom: "2026-11-06", selTo: "2026-11-10" },
        { selFrom: "2026-11-07", selTo: "2026-11-08" },
      ])
        expect(yield* selection(raw)).toBeUndefined()
    })
  )

  it.effect("drops a selection missing an end, out of order or mangled", () =>
    Effect.gen(function* () {
      for (const raw of [
        { selFrom: "2026-11-03" },
        { selTo: "2026-11-03" },
        { selFrom: "2026-11-05", selTo: "2026-11-03" },
        { selFrom: "2026-11-3", selTo: "2026-11-05" },
      ])
        expect(yield* parseStockSearch(raw)).toMatchObject({
          selFrom: undefined,
          selTo: undefined,
        })
    })
  )

  it.effect("clears the selection when the range changes", () =>
    Effect.gen(function* () {
      expect(yield* windowSearch({ range: "1Y" })).toMatchObject({
        selFrom: undefined,
        selTo: undefined,
      })
    })
  )

  it.effect("never carries the selection to the next stock", () =>
    Effect.gen(function* () {
      const carried = yield* pickerSearch(
        yield* parseStockSearch({
          selFrom: "2026-11-03",
          selTo: "2026-11-05",
        })
      )
      expect(carried).not.toHaveProperty("selFrom")
      expect(carried).not.toHaveProperty("selTo")
    })
  )
})

describe("the Broker summary's sort in the URL", () => {
  it.effect(
    "keeps a column and direction, the column's first direction left out, and no column for the default order",
    () =>
      Effect.gen(function* () {
        const sortOf = (raw: Record<string, unknown>) =>
          Effect.flatMap(parseStockSearch(raw), (search) =>
            summarySortOf(search)
          )
        expect(yield* sortOf({})).toBeUndefined()
        expect(yield* sortOf({ sort: "net" })).toEqual({
          column: "net",
          dir: "desc",
        })
        expect(yield* sortOf({ sort: "broker" })).toEqual({
          column: "broker",
          dir: "asc",
        })
        expect(yield* sortOf({ sort: "avgSell", sortDir: "asc" })).toEqual({
          column: "avgSell",
          dir: "asc",
        })
        // A link from before Net could be picked: a direction alone is Net's.
        expect(yield* sortOf({ sortDir: "asc" })).toEqual({
          column: "net",
          dir: "asc",
        })
        // A column or direction that doesn't parse is dropped.
        for (const raw of [{ sort: "Net" }, { sort: "x" }, { sortDir: "up" }])
          expect(yield* sortOf(raw)).toBeUndefined()
        expect(stringifySearch(yield* summarySortSearch(undefined))).toBe("")
        for (const [sort, url] of [
          [{ column: "net", dir: "desc" }, "?sort=net"],
          [{ column: "net", dir: "asc" }, "?sort=net&sortDir=asc"],
          [{ column: "broker", dir: "asc" }, "?sort=broker"],
          [{ column: "broker", dir: "desc" }, "?sort=broker&sortDir=desc"],
          [{ column: "freq", dir: "desc" }, "?sort=freq"],
        ] as const)
          expect(stringifySearch(yield* summarySortSearch(sort))).toBe(url)
        expect(
          stringifySearch(
            yield* parseStockSearch({ sort: "net", sortDir: "desc" })
          )
        ).toBe("?sort=net")
        expect(
          stringifySearch(yield* parseStockSearch({ sortDir: "asc" }))
        ).toBe("?sort=net&sortDir=asc")
        expect(
          stringifySearch(
            yield* parseStockSearch({ sort: "broker", sortDir: "asc" })
          )
        ).toBe("?sort=broker")
      })
  )
})

describe("the Broker summary's segment in the URL", () => {
  it.effect(
    "keeps Buyers or Sellers, and opens on All for a link with none or a value it doesn't know",
    () =>
      Effect.gen(function* () {
        const segmentIn = (raw: Record<string, unknown>) =>
          Effect.flatMap(parseStockSearch(raw), (search) =>
            summarySegmentOf(search)
          )
        expect(yield* segmentIn({})).toBe("all")
        expect(yield* segmentIn({ segment: "buyers" })).toBe("buyers")
        expect(yield* segmentIn({ segment: "sellers" })).toBe("sellers")
        for (const segment of ["all", "Buyers", "x", 1])
          expect(yield* segmentIn({ segment })).toBe("all")
        expect(
          stringifySearch(yield* parseStockSearch({ segment: "all" }))
        ).toBe("")
        for (const [segment, url] of [
          ["all", ""],
          ["buyers", "?segment=buyers"],
          ["sellers", "?segment=sellers"],
        ] as const)
          expect(stringifySearch(yield* summarySegmentSearch(segment))).toBe(
            url
          )
      })
  )
})

describe("the Broker inventory Scale in the URL", () => {
  const scaleIn = (raw: Record<string, unknown>) =>
    Effect.flatMap(parseStockSearch(raw), (search) => scaleOf(search))

  it.effect(
    "opens on Own range for a link with no Scale, as one from before it",
    () =>
      Effect.gen(function* () {
        expect(yield* scaleIn({})).toBe("own")
        expect(yield* scaleIn({ range: "1Y", measure: "value" })).toBe("own")
      })
  )

  it.effect(
    "keeps Shared, and opens on Own range for a value it doesn't know",
    () =>
      Effect.gen(function* () {
        expect(yield* scaleIn({ scale: "shared" })).toBe("shared")
        for (const scale of ["own", "Shared", "log", "", 1])
          expect(yield* scaleIn({ scale })).toBe("own")
        expect(stringifySearch(yield* parseStockSearch({ scale: "log" }))).toBe(
          ""
        )
      })
  )

  it.effect("writes Shared to the URL and leaves Own range out", () =>
    Effect.gen(function* () {
      expect(stringifySearch(yield* scaleSearch("shared"))).toBe(
        "?scale=shared"
      )
      expect(stringifySearch(yield* scaleSearch("own"))).toBe("")
      expect(
        stringifySearch(yield* parseStockSearch({ scale: "shared" }))
      ).toBe("?scale=shared")
      // A URL's Scale reads back as it was written.
      expect(
        yield* scaleIn(
          defaultParseSearch(stringifySearch(yield* scaleSearch("shared")))
        )
      ).toBe("shared")
    })
  )

  it.effect("goes with the picker to the next stock", () =>
    Effect.gen(function* () {
      expect(
        (yield* pickerSearch(yield* parseStockSearch({ scale: "shared" })))
          .scale
      ).toBe("shared")
    })
  )
})

describe("the Insider tab's search params", () => {
  const KEY = "20261124230949-02894/FMS/OPS-BTIM/XI/26"

  it.effect(
    "opens at ?tab=ownership-changes, Broker inventory still first",
    () =>
      Effect.gen(function* () {
        expect(
          (yield* parseStockSearch({ tab: "ownership-changes" })).tab
        ).toBe("ownership-changes")
        expect(yield* strayTab({ tab: "ownership-changes" })).toBe(false)
        expect((yield* parseStockSearch({})).tab).toBeUndefined()
        expect(yield* stockHref("BBCA", "ownership-changes")).toBe(
          "/stocks/BBCA?tab=ownership-changes"
        )
      })
  )

  it.effect(
    "keeps an Older or a Newer page key with the tab, and drops a stray one",
    () =>
      Effect.gen(function* () {
        expect(
          yield* parseStockSearch({ tab: "ownership-changes", older: KEY })
        ).toMatchObject({ older: KEY, newer: undefined })
        expect(
          yield* parseStockSearch({ tab: "ownership-changes", newer: KEY })
        ).toMatchObject({ older: undefined, newer: KEY })
        // Both: Older is kept.
        expect(
          yield* parseStockSearch({
            tab: "ownership-changes",
            older: KEY,
            newer: KEY,
          })
        ).toMatchObject({ older: KEY, newer: undefined })
        for (const key of ["", "BBCA", "2026-11-24", "20261324230949-1", 1])
          expect(
            yield* parseStockSearch({ tab: "ownership-changes", older: key })
          ).toMatchObject({ older: undefined })
        // Another tab's page doesn't hold them.
        for (const tab of [undefined, "holdings"])
          expect(yield* parseStockSearch({ tab, older: KEY })).toMatchObject({
            older: undefined,
            newer: undefined,
          })
        // The newest page leaves both out; a page key reads back from its URL.
        expect(
          stringifySearch(yield* parseStockSearch({ tab: "ownership-changes" }))
        ).toBe("?tab=ownership-changes")
        const url = stringifySearch(
          yield* parseStockSearch({ tab: "ownership-changes", older: KEY })
        )
        expect((yield* parseStockSearch(defaultParseSearch(url))).older).toBe(
          KEY
        )
      })
  )

  it.effect(
    "keeps a KSEI move's page key, read back from its URL, and drops a stray one",
    () =>
      Effect.gen(function* () {
        const move = "KSEI:2026-11-09:DANA & CO LESTARI#1"
        const url = stringifySearch(
          yield* parseStockSearch({ tab: "ownership-changes", newer: move })
        )
        expect((yield* parseStockSearch(defaultParseSearch(url))).newer).toBe(
          move
        )
        for (const key of [
          "KSEI:2026-02-30:DANA#1",
          "KSEI:2026-11-09:DANA",
          "KSEI:2026-11-09",
          "ksei:2026-11-09:DANA#1",
        ])
          expect(
            yield* parseStockSearch({ tab: "ownership-changes", older: key })
          ).toMatchObject({ older: undefined })
      })
  )

  it.effect(
    "leaves the Holdings panels' params and its page behind between tabs",
    () =>
      Effect.gen(function* () {
        const holdings = yield* parseStockSearch({
          tab: "holdings",
          month: "2026-03",
          range: "1Y",
        })
        const insider = {
          ...holdings,
          ...(yield* tabSearch("ownership-changes")),
        }
        expect(stringifySearch(insider)).toBe("?tab=ownership-changes&range=1Y")
        const paged = yield* parseStockSearch({ ...insider, older: KEY })
        for (const tab of ["brokers", "holdings"] as const) {
          const next = { ...paged, ...(yield* tabSearch(tab)) }
          expect(next).toMatchObject({ older: undefined, newer: undefined })
        }
        // The picker carries the tab, not the stock's own page.
        expect(yield* pickerSearch(paged)).toMatchObject({
          tab: "ownership-changes",
        })
        expect(yield* pickerSearch(paged)).not.toHaveProperty("older")
      })
  )
})

describe("the Insider tab's filters in the URL", () => {
  const KEY = "20261124230949-02894/FMS/OPS-BTIM/XI/26"
  const ALL = {
    tab: "ownership-changes",
    source: "ksei",
    role: "director-or-commissioner",
    hasBuy: true,
    hasSell: true,
    holder: "BUDI SANTOSO",
    broker: "YP",
  }
  const NONE = {
    source: undefined,
    role: undefined,
    hasBuy: undefined,
    hasSell: undefined,
    holder: undefined,
    broker: undefined,
  }

  it.effect("keeps each filter that parses, with the tab", () =>
    Effect.gen(function* () {
      expect(yield* parseStockSearch(ALL)).toMatchObject(ALL)
      for (const key of [
        "source",
        "role",
        "hasBuy",
        "hasSell",
        "holder",
        "broker",
      ] as const)
        expect(
          yield* parseStockSearch({ tab: ALL.tab, [key]: ALL[key] })
        ).toMatchObject({ ...NONE, [key]: ALL[key] })
    })
  )

  it.effect("drops a stray value, and every filter without the tab", () =>
    Effect.gen(function* () {
      for (const [key, value] of [
        ["source", "all"],
        ["source", "KSEI"],
        ["role", "director"],
        ["role", "neither"],
        ["role", ""],
        ["hasBuy", false],
        ["hasBuy", "true"],
        ["hasBuy", "yes"],
        ["hasSell", 1],
        ["holder", ""],
        ["holder", "   "],
        ["holder", 7],
        ["holder", "X".repeat(1000)],
        ["broker", ""],
        ["broker", "yp"],
        ["broker", "custodian"],
        ["broker", "YP,CC"],
        ["broker", ["YP"]],
        ["broker", 7],
      ] as const)
        expect(
          yield* parseStockSearch({ tab: ALL.tab, [key]: value })
        ).toMatchObject(NONE)
      for (const tab of [undefined, "holdings"])
        expect(yield* parseStockSearch({ ...ALL, tab })).toMatchObject(NONE)
    })
  )

  it.effect(
    "leaves each filter out at its default, and reads one back from its URL",
    () =>
      Effect.gen(function* () {
        expect(stringifySearch(yield* parseStockSearch({ tab: ALL.tab }))).toBe(
          "?tab=ownership-changes"
        )
        const url = stringifySearch(
          yield* parseStockSearch({ ...ALL, older: KEY })
        )
        expect(url).toBe(
          "?tab=ownership-changes&older=20261124230949-02894%2FFMS%2FOPS-BTIM%2FXI%2F26&source=ksei&role=director-or-commissioner&hasBuy=true&hasSell=true&holder=BUDI+SANTOSO&broker=YP"
        )
        expect(yield* parseStockSearch(defaultParseSearch(url))).toMatchObject({
          ...ALL,
          older: KEY,
        })
      })
  )

  it.effect("a filter set or cleared opens the newest page", () =>
    Effect.gen(function* () {
      const paged = yield* parseStockSearch({ ...ALL, older: KEY })
      const next = {
        ...paged,
        ...(yield* insiderFilterSearch({ holder: undefined })),
      }
      expect(next).toMatchObject({
        older: undefined,
        newer: undefined,
        holder: undefined,
        role: "director-or-commissioner",
      })
    })
  )

  it.effect(
    "another tab leaves the filters; the picker carries all but the holder and the broker",
    () =>
      Effect.gen(function* () {
        const filtered = yield* parseStockSearch(ALL)
        for (const tab of ["brokers", "holdings"] as const)
          expect({
            ...filtered,
            ...(yield* tabSearch(tab)),
          }).toMatchObject(NONE)
        const picked = yield* pickerSearch(filtered)
        expect(picked).toMatchObject({
          source: "ksei",
          role: "director-or-commissioner",
          hasBuy: true,
          hasSell: true,
        })
        expect(picked).not.toHaveProperty("holder")
        expect(picked).not.toHaveProperty("broker")
      })
  )
})

describe("the link to a broker's Broker inventory", () => {
  const YP = BrokerCode.make("YP")
  const BUILT = {
    earliest: WibDate.make("2024-01-02"),
    newest: WibDate.make("2026-12-23"),
  }
  // Its URL's From and To for a broker's first and last days, or none.
  const linked = Effect.fnUntraced(function* (
    first: string,
    last = first,
    built: Parameters<typeof brokerInventorySearch>[2] = BUILT
  ) {
    const search = yield* brokerInventorySearch(
      YP,
      { first: WibDate.make(first), last: WibDate.make(last) },
      built
    )
    return search && [search.from, search.to]
  })

  it.effect("opens Broker inventory with the broker plotted alone", () =>
    Effect.gen(function* () {
      const day = WibDate.make("2026-10-15")
      const search = yield* brokerInventorySearch(
        YP,
        { first: day, last: day },
        BUILT
      )
      const url = stringifySearch(search ?? {})
      expect(url).toBe("?from=2026-09-15&to=2026-11-15&brokers=YP")
      const read = yield* parseStockSearch(defaultParseSearch(url))
      expect(read.tab).toBeUndefined()
      expect(yield* chipsOf(read)).toStrictEqual([YP])
    })
  )

  it.effect("covers a month before the first day to one after the last", () =>
    Effect.gen(function* () {
      expect(yield* linked("2026-03-31", "2026-08-31")).toStrictEqual([
        "2026-02-28",
        "2026-09-30",
      ])
    })
  )

  it.effect("ends on the newest built day and starts on the first", () =>
    Effect.gen(function* () {
      expect(yield* linked("2026-12-10")).toStrictEqual([
        "2026-11-10",
        "2026-12-23",
      ])
      // Filed for a day not built yet.
      expect(yield* linked("2026-12-24")).toStrictEqual([
        "2026-11-24",
        "2026-12-23",
      ])
      expect(yield* linked("2024-01-10")).toStrictEqual([
        "2024-01-02",
        "2024-02-10",
      ])
    })
  )

  it.effect("covers the last 2 years, the longest Custom range", () =>
    Effect.gen(function* () {
      expect(yield* linked("2024-03-01", "2026-08-15")).toStrictEqual([
        "2024-09-16",
        "2026-09-15",
      ])
      // Counted back from the newest built day where the range ends on it.
      expect(yield* linked("2024-03-01", "2026-12-20")).toStrictEqual([
        "2024-12-24",
        "2026-12-23",
      ])
    })
  )

  it.effect("is none where Broker inventory has no day of the range", () =>
    Effect.gen(function* () {
      expect(yield* linked("2023-11-30")).toBeUndefined()
      expect(yield* linked("2027-01-25")).toBeUndefined()
      const none = { earliest: null, newest: null }
      expect(yield* linked("2026-10-15", undefined, none)).toBeUndefined()
    })
  )
})
