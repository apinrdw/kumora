import { fetchRecordedHeatmap } from "@workspace/client"
import {
  INDEX_CODES,
  type RecordedHeatmap,
  type StockCode,
  type WibDate,
} from "@workspace/relay"
import { Effect, Fiber, Option } from "effect"
import { useEffect, useMemo, useSyncExternalStore } from "react"

import { marketRuntime } from "@/components/market-runtime"
import { makeHeatmapStore, type HeatmapStore } from "./heatmap-store"
import { loadedOrSignIn } from "./sign-in-again"

// The selected code's heatmap store for the recorded `day`, or `today` live.
// A recorded day's is seeded once, whole, by its heatmap GET. Live, the GET
// is asked again each time the store asks (each snapshot of the code, a
// reconnect's included), the page feeding the store its socket's messages.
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
    const fibers: Array<Fiber.Fiber<unknown>> = []
    const load = (seed: (answer: RecordedHeatmap) => void) =>
      fibers.push(
        marketRuntime.runFork(
          loadedOrSignIn(
            fetchRecordedHeatmap(date, code).pipe(
              Effect.tap((answer) =>
                Effect.sync(() => {
                  if (Option.isSome(answer)) seed(answer.value)
                })
              )
            ),
            "Book heatmap"
          )
        )
      )
    let asked: number | undefined
    const askIfAwaiting = () => {
      const asking = store.awaiting()
      if (asking === undefined || asking === asked) return
      asked = asking
      load((answer) => store.answer(asking, answer))
    }
    let stop: (() => void) | undefined
    if (live) {
      stop = store.subscribe(askIfAwaiting)
      askIfAwaiting()
    } else load(store.seed)
    return () => {
      stop?.()
      for (const fiber of fibers) marketRuntime.runFork(Fiber.interrupt(fiber))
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
