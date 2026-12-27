import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"

import {
  CHART_SETTINGS_DEFAULT,
  parseChartSettings,
} from "@/lib/chart-settings"

describe("the remembered chart settings", () => {
  it.effect("open on the defaults with nothing stored", () =>
    Effect.gen(function* () {
      expect(yield* parseChartSettings(null)).toEqual({
        topN: 25,
        mode: "stacked",
        imbalance: 3,
        poc: true,
        vwap: true,
        columns: {},
        block: 30,
        zoom: { candles: {}, footprint: {} },
      })
      expect(CHART_SETTINGS_DEFAULT).toEqual(yield* parseChartSettings(null))
    })
  )

  it.effect("read back what was stored", () =>
    Effect.gen(function* () {
      const stored = {
        topN: 10,
        mode: "profile",
        imbalance: 0,
        poc: false,
        vwap: false,
        columns: { volume: false, tpo: true },
        block: 5,
        zoom: {
          candles: { barSpacing: 14.5, priceStretch: 2 },
          footprint: { minutes: 6.25, priceStretch: 0.5 },
        },
      }
      expect(yield* parseChartSettings(JSON.stringify(stored))).toEqual(stored)
      expect(
        (yield* parseChartSettings(JSON.stringify({ ...stored, topN: 1 }))).topN
      ).toBe(1)
    })
  )

  it.effect(
    "keep each stored setting that parses and default the rest, broken text included",
    () =>
      Effect.gen(function* () {
        expect(
          yield* parseChartSettings(
            JSON.stringify({
              topN: 33,
              mode: "side",
              imbalance: 7,
              poc: "no",
              vwap: false,
            })
          )
        ).toEqual({
          topN: 25,
          mode: "side",
          imbalance: 3,
          poc: true,
          vwap: false,
          columns: {},
          block: 30,
          zoom: { candles: {}, footprint: {} },
        })
        expect(yield* parseChartSettings("{not json")).toEqual(
          CHART_SETTINGS_DEFAULT
        )
        expect(yield* parseChartSettings("[1,2]")).toEqual(
          CHART_SETTINGS_DEFAULT
        )
      })
  )

  it.effect(
    "from before the day profiles had any still load, no column touched",
    () =>
      Effect.gen(function* () {
        const before = {
          topN: 10,
          mode: "profile",
          imbalance: 2,
          poc: false,
          vwap: false,
          zoom: { candles: { barSpacing: 14.5 }, footprint: { minutes: 6 } },
        }
        expect(yield* parseChartSettings(JSON.stringify(before))).toEqual({
          ...before,
          columns: {},
          block: 30,
        })
      })
  )

  it.effect(
    "keep each column chosen on or off and a block length offered, and leave the rest untouched",
    () =>
      Effect.gen(function* () {
        const read = (stored: object) =>
          parseChartSettings(JSON.stringify({ topN: 10, ...stored }))
        expect(
          yield* read({
            columns: { volume: "on", delta: false, tpo: null, other: true },
            block: 10,
          })
        ).toEqual({
          ...CHART_SETTINGS_DEFAULT,
          topN: 10,
          columns: { delta: false },
        })
        expect(yield* read({ columns: [true], block: 15 })).toEqual({
          ...CHART_SETTINGS_DEFAULT,
          topN: 10,
          block: 15,
        })
      })
  )

  it.effect(
    "keep each zoom that is a positive number and default the rest, the other settings kept",
    () =>
      Effect.gen(function* () {
        const read = (zoom: unknown) =>
          parseChartSettings(JSON.stringify({ topN: 10, zoom }))
        expect(
          yield* read({
            candles: { barSpacing: 0, priceStretch: "2" },
            footprint: { minutes: 12, priceStretch: -1 },
          })
        ).toEqual({
          ...CHART_SETTINGS_DEFAULT,
          topN: 10,
          zoom: { candles: {}, footprint: { minutes: 12 } },
        })
        for (const broken of [
          null,
          "wide",
          [3],
          { candles: [4], footprint: null },
        ])
          expect(yield* read(broken)).toEqual({
            ...CHART_SETTINGS_DEFAULT,
            topN: 10,
          })
      })
  )
})
