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

  it.effect("keeps the pane a tab bar shows", () =>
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
      ])
        expect((yield* parseMarketOceanSearch({ pane })).pane).toBe(pane)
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
