import { fetchRecordedSweeps, type StockCode } from "@workspace/client"
import type { WibDate } from "@workspace/relay"
import { Effect, Option } from "effect"
import { useEffect, useState, useSyncExternalStore } from "react"

import { plain } from "@/lib/format"

import { bigRows, CodeSweepList } from "./code-sweep-list"
import { runLoad } from "./recorded-day"
import type { StandoutStore } from "./standout-store"
import {
  makeWatchlistSweepsStore,
  type WatchlistSweepsStore,
} from "./watchlist-sweeps-store"

/**
 * The Watchlist sweeps tab (spec apinrdw/kumora#996): every sweep of the
 * watchlist's stock codes, newest first. Clicking a row selects its code.
 */
function WatchlistSweeps({
  store,
  onSelect,
}: {
  store: WatchlistSweepsStore
  onSelect: (code: StockCode) => void
}) {
  const rows = useSyncExternalStore(store.subscribe, store.rows, store.rows)
  const watching = useSyncExternalStore(
    store.subscribe,
    store.watching,
    store.watching
  )
  return (
    <CodeSweepList
      label="Watchlist sweeps"
      listLabel="Watchlist sweeps, newest first"
      rows={rows}
      levels
      onSelect={onSelect}
      empty={
        watching === 0
          ? "The watchlist has no stock codes. Add one to list its sweeps."
          : "No sweeps of the watchlist's codes yet today."
      }
      header={
        <>
          <h2 className="text-[13px] font-semibold">Watchlist sweeps</h2>
          <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
            Every sweep of the watchlist's codes ·{" "}
            <span aria-label="Big sweeps shown">
              Big {Effect.runSync(plain(bigRows(rows)))}
            </span>{" "}
            ·{" "}
            <span aria-label="Rows shown">
              showing {Effect.runSync(plain(rows.length))}
            </span>
          </p>
        </>
      }
    />
  )
}

/**
 * The live page's Watchlist sweeps: one store over the watchlist's `codes`,
 * which the page's `apply` feeds each viewer message, each code's day so far
 * loaded from the per-code recorded Sweeps resource whenever the store
 * awaits it, and the tab over it. Its rows take their levels from
 * `standouts`, the page's standout store. None on a recorded day (`day`) yet.
 */
export function useWatchlistSweeps({
  day,
  today,
  codes,
  standouts,
  onSelect,
}: {
  day: WibDate | undefined
  today: WibDate
  codes: ReadonlyArray<StockCode>
  standouts: StandoutStore
  onSelect: (code: StockCode) => void
}) {
  const [store] = useState(() =>
    Effect.runSync(makeWatchlistSweepsStore(standouts))
  )
  useEffect(() => store.watch(codes), [store, codes])
  const date = day ?? today
  useEffect(() => {
    // Each code's newest load; a newer ask cancels the one before it.
    const loading = new Map<StockCode, { ask: number; stop: () => void }>()
    const load = () => {
      for (const asked of store.awaiting()) {
        const held = loading.get(asked.code)
        if (held?.ask === asked.ask) continue
        held?.stop()
        const stop = runLoad(
          Effect.map(fetchRecordedSweeps(date, asked.code), (answer) => {
            if (Option.isSome(answer)) store.answer(asked, answer.value)
          })
        )
        loading.set(asked.code, { ask: asked.ask, stop })
      }
    }
    load()
    const unsubscribe = store.subscribe(load)
    return () => {
      unsubscribe()
      for (const { stop } of loading.values()) stop()
    }
  }, [store, date])
  const tab =
    day === undefined ? (
      <WatchlistSweeps store={store} onSelect={onSelect} />
    ) : undefined
  return { store, tab }
}
