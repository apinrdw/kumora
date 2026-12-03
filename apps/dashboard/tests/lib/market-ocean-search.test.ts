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

  it.effect("keeps the pane a column shows", () =>
    Effect.gen(function* () {
      expect((yield* parseMarketOceanSearch({ pane: "tape" })).pane).toBe(
        "tape"
      )
      expect((yield* parseMarketOceanSearch({ pane: "allCodes" })).pane).toBe(
        "allCodes"
      )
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
          })
        ).toStrictEqual({
          code: undefined,
          day: undefined,
          pane: undefined,
          event: undefined,
        })
      })
  )
})
