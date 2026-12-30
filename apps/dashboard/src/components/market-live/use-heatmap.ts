import { fetchRecordedHeatmap } from "@workspace/client"
import {
  INDEX_CODES,
  type RecordedHeatmap,
  type StockCode,
  type WibDate,
} from "@workspace/relay"
import { Effect, Option } from "effect"
import { useEffect, useMemo, useSyncExternalStore } from "react"

import { askAgain, runLoad } from "@/components/run-load"

import { makeHeatmapStore, type HeatmapStore } from "./heatmap-store"

// The selected code's heatmap store for the recorded `day`, or `today` live.
// A recorded day's is seeded once, whole, by its heatmap GET. Live, the GET
// is asked again each time the store asks (each snapshot of the code, a
// reconnect's included), which stops the ask before it, the page feeding the
// store its socket's messages.
// An index has no book, so nothing is asked. A 401 sends the visitor to
// sign in.
export function useHeatmap(
  code: StockCode,
  day: WibDate | undefined,
  today: WibDate
) {
  const date = day ?? today
  const live = day === undefined
  // Each page mounts afresh at least whenever the day shown changes (Market
  // Ocean also when its day mode does), so a code's store is one day's.
  const store = useMemo(
    () => Effect.runSync(makeHeatmapStore(code, date)),
    [code, date]
  )
  useEffect(() => {
    if (INDEX_CODES.includes(code)) return
    const load = (seed: (answer: RecordedHeatmap) => void) =>
      runLoad(
        Effect.map(askAgain(fetchRecordedHeatmap(date, code)), (answer) => {
          if (Option.isSome(answer)) seed(answer.value)
        }),
        { what: "Book heatmap" }
      )
    if (!live) return load(store.seed)
    let asked: number | undefined
    let stopAsk: (() => void) | undefined
    const askIfAwaiting = () => {
      const asking = store.awaiting()
      if (asking === undefined || asking === asked) return
      asked = asking
      stopAsk?.()
      stopAsk = load((answer) => store.answer(asking, answer))
    }
    const stopStore = store.subscribe(askIfAwaiting)
    askIfAwaiting()
    return () => {
      stopStore()
      stopAsk?.()
    }
  }, [store, date, code, live])
  return store
}

// Whether the day did not record the store's code's book; never on the
// server.
export function useHeatmapNotRecorded(heatmap: HeatmapStore) {
  return useSyncExternalStore(
    heatmap.subscribe,
    heatmap.notRecorded,
    () => false
  )
}
