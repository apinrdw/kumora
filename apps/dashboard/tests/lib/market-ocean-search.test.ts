import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"

import {
  barKeys,
  barPane,
  parseMarketOceanSearch,
  urlOfBarPane,
} from "@/lib/market-ocean-search"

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
      for (const market of ["map", "sonar", "events"])
        expect((yield* parseMarketOceanSearch({ market })).market).toBe(market)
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
      for (const pane of ["sweeps", "readout", "allCodes", "tape"])
        expect(yield* parseMarketOceanSearch({ pane })).toMatchObject({
          pane,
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
          event: undefined,
          size: undefined,
          colour: undefined,
          window: undefined,
          top: undefined,
          sector: undefined,
        })
      })
  )

  // Until the Market and Code bars land (apinrdw/kumora#985).
  it.effect(
    "folds the three keys into today's one pane, as the URL keeps it",
    () =>
      Effect.gen(function* () {
        for (const pane of [
          "map",
          "sonar",
          "sweeps",
          "allCodes",
          "tape",
          "watchlist",
          "book",
          "readout",
        ] as const) {
          const read = yield* parseMarketOceanSearch({ pane })
          expect(barPane(read)).toBe(pane)
          // A pick from another pane's URL shows the picked pane alone.
          const picked = {
            ...(yield* parseMarketOceanSearch({ pane: "tape" })),
            ...barKeys(pane),
          }
          expect(barPane(picked)).toBe(pane)
          expect(urlOfBarPane(picked)).toMatchObject({
            pane,
            market: undefined,
            column: undefined,
          })
        }
        expect(
          barPane(yield* parseMarketOceanSearch({ market: "events" }))
        ).toBe("sonar")
        expect(barPane(yield* parseMarketOceanSearch({}))).toBeUndefined()
      })
  )
})
