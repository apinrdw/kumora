import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"

import { parseMarketOceanSearch } from "@/lib/market-ocean-search"

describe("the Market Ocean search params", () => {
  it.effect(
    "keeps the code, the recorded day and the event as Live Waves does",
    () =>
      Effect.gen(function* () {
        expect(
          yield* parseMarketOceanSearch({
            code: "AMAG-W2",
            day: "2026-11-06",
            event: "BBCA:1:wall",
          })
        ).toMatchObject({
          code: "AMAG-W2",
          day: "2026-11-06",
          event: "BBCA:1:wall",
        })
      })
  )

  it.effect("keeps the Market bar's tab", () =>
    Effect.gen(function* () {
      for (const market of ["map", "sonar", "events", "breadth"])
        expect((yield* parseMarketOceanSearch({ market })).market).toBe(market)
    })
  )

  it.effect(
    "keeps the Breadth pane's group, and drops one it doesn't know",
    () =>
      Effect.gen(function* () {
        for (const breadth of ["up", "down", "unchanged"])
          expect((yield* parseMarketOceanSearch({ breadth })).breadth).toBe(
            breadth
          )
        expect(
          (yield* parseMarketOceanSearch({ breadth: "flat" })).breadth
        ).toBeUndefined()
      })
  )

  it.effect("keeps the phone's Watchlist · Book tab", () =>
    Effect.gen(function* () {
      for (const column of ["watchlist", "book"])
        expect((yield* parseMarketOceanSearch({ column })).column).toBe(column)
    })
  )

  it.effect("keeps the Code bar's tab as the pane", () =>
    Effect.gen(function* () {
      for (const pane of ["sweeps", "allCodes", "watchlistSweeps"])
        expect(yield* parseMarketOceanSearch({ pane })).toMatchObject({
          pane,
          market: undefined,
          column: undefined,
        })
    })
  )

  // The readout left the Code bar for a cell under the book, and Running
  // trades left the page (spec apinrdw/kumora#996): an old link's Readout or
  // Running trades tab opens the bar's first.
  it.effect("reads an old link's readout or tape pane as no Code tab", () =>
    Effect.gen(function* () {
      for (const pane of ["readout", "tape"])
        expect(yield* parseMarketOceanSearch({ pane })).toMatchObject({
          pane: undefined,
          market: undefined,
          column: undefined,
        })
    })
  )

  it.effect("reads an old link's market or column pane as its bar's tab", () =>
    Effect.gen(function* () {
      expect(yield* parseMarketOceanSearch({ pane: "map" })).toMatchObject({
        pane: undefined,
        market: "map",
        column: undefined,
      })
      expect(yield* parseMarketOceanSearch({ pane: "sonar" })).toMatchObject({
        pane: undefined,
        market: "sonar",
        column: undefined,
      })
      expect(
        yield* parseMarketOceanSearch({ pane: "watchlist" })
      ).toMatchObject({
        pane: undefined,
        market: undefined,
        column: "watchlist",
      })
      expect(yield* parseMarketOceanSearch({ pane: "book" })).toMatchObject({
        pane: undefined,
        market: undefined,
        column: "book",
      })
    })
  )

  it.effect("keeps a bar's own key over an old link's pane", () =>
    Effect.gen(function* () {
      expect(
        yield* parseMarketOceanSearch({ pane: "map", market: "events" })
      ).toMatchObject({ pane: undefined, market: "events" })
      expect(
        yield* parseMarketOceanSearch({ pane: "watchlist", column: "book" })
      ).toMatchObject({ pane: undefined, column: "book" })
      // A key that doesn't parse is not set, so the old pane fills it.
      expect(
        yield* parseMarketOceanSearch({ pane: "sonar", market: "bubbles" })
      ).toMatchObject({ pane: undefined, market: "sonar" })
      // The other bar's key leaves the old pane's bar to it.
      expect(
        yield* parseMarketOceanSearch({ pane: "book", market: "sonar" })
      ).toMatchObject({ pane: undefined, market: "sonar", column: "book" })
    })
  )

  it.effect("keeps the map's view as Market Ocean Bubbles does", () =>
    Effect.gen(function* () {
      expect(
        yield* parseMarketOceanSearch({
          code: "BBCA",
          size: "freq",
          colour: "change",
          window: "1m",
          top: 50,
          sector: "Energy",
        })
      ).toMatchObject({
        code: "BBCA",
        size: "freq",
        colour: "change",
        window: "1m",
        top: 50,
        sector: "Energy",
      })
      // A default stays out of the URL.
      expect(
        (yield* parseMarketOceanSearch({ window: "5m" })).window
      ).toBeUndefined()
    })
  )

  it.effect(
    "drops Live Waves' panel and Big only, and anything that doesn't parse",
    () =>
      Effect.gen(function* () {
        expect(
          yield* parseMarketOceanSearch({
            code: "bbri",
            day: "yesterday",
            pane: "nowhere",
            market: "bubbles",
            column: "readout",
            breadth: "sideways",
            event: "",
            panel: "tape",
            big: true,
            size: "weight",
            top: 7,
          })
        ).toStrictEqual({
          code: undefined,
          day: undefined,
          pane: undefined,
          market: undefined,
          column: undefined,
          breadth: undefined,
          event: undefined,
          size: undefined,
          colour: undefined,
          window: undefined,
          top: undefined,
          sector: undefined,
        })
      })
  )
})
