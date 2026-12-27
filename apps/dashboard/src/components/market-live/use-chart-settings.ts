import { clientRuntime } from "@workspace/client"
import { Effect } from "effect"
import { useCallback, useEffect, useSyncExternalStore } from "react"

import {
  CHART_SETTINGS_DEFAULT,
  parseChartSettings,
  type ChartSettings,
  type ChartZooms,
} from "@/lib/chart-settings"
import { jsonText, makeStoredValue } from "@/lib/stored-value"

import type { SweepStore } from "./sweep-store"

// Decision: each browser keeps its own settings in localStorage
// (apps/dashboard/docs/adr/0021-each-browser-keeps-its-own-settings-in-localstorage.md)
const KEY = "kumora:market-live:charts"

// Storage blocked reads as nothing stored: the defaults.
const { subscribe, snapshot, write } = Effect.runSync(
  makeStoredValue<ChartSettings>({
    key: KEY,
    parse: parseChartSettings,
    serialize: jsonText,
  })
)

// This browser's chart settings and a change to some of them. The server
// render has the defaults.
export function useChartSettings() {
  const settings = useSyncExternalStore(
    subscribe,
    snapshot,
    () => CHART_SETTINGS_DEFAULT
  )
  const change = useCallback(
    (patch: Partial<ChartSettings>) =>
      clientRuntime.runSync(write({ ...snapshot(), ...patch })),
    []
  )
  return { settings, change }
}

// `chart`'s saved zoom: a chart reads it once, when it is made, and from then
// on keeps its own.
export const savedZoom = <K extends keyof ChartZooms>(chart: K) =>
  snapshot().zoom[chart]

// The POC toggle, which outlines the POC on both charts, for a canvas: it reads
// the toggle at each draw and hears each change of the settings.
export const shownPoc = Effect.sync(() => snapshot().poc)
export const onSettings = subscribe

// The day profiles' columns the viewer turned on or off, and their TPO block's
// length, for the canvas too.
export const profileSettings = Effect.sync(() => {
  const { columns, block } = snapshot()
  return { columns, block }
})

// Saves `change` into `chart`'s zoom; a field set to undefined goes back to
// the default.
export const saveZoom = <K extends keyof ChartZooms>(
  chart: K,
  change: ChartZooms[K]
) => {
  const settings = snapshot()
  clientRuntime.runSync(
    write({
      ...settings,
      zoom: {
        ...settings.zoom,
        [chart]: { ...settings.zoom[chart], ...change },
      },
    })
  )
}

// The candle chart's top-N, remembered: the code's sweep store opens on the
// saved percent, and each change the control makes is saved.
export function useRememberedTopN(sweeps: SweepStore) {
  const { settings, change } = useChartSettings()
  useEffect(() => sweeps.setTopN(settings.topN), [sweeps, settings.topN])
  useEffect(
    () =>
      sweeps.subscribe((event) => {
        if (event._tag === "TopN") change({ topN: sweeps.topN() })
      }),
    [sweeps, change]
  )
}
