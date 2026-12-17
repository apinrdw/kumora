import { fetchRecordedSweeps, type StockCode } from "@workspace/client"
import type { WibDate } from "@workspace/relay"
import { Effect, Option } from "effect"
import { useCallback, useEffect, useState, useSyncExternalStore } from "react"

import { CodeSweepList, RowCounts } from "./code-sweep-list"
import { runLoad } from "./recorded-day"
import type { ReplayCursor } from "./replay-cursor"
import {
  makeWatchlistSweepsStore,
  type WatchlistSweepsStore,
} from "./watchlist-sweeps-store"

const noCursor = () => () => undefined

// The second a recorded day's cursor is in, as its end, so a sweep shows
// for the whole second it happened in and the list redraws once a second
// while it plays; live, the end of time.
function useCursorSecond(cursor: ReplayCursor | undefined) {
  const second = useCallback(
    () =>
      cursor === undefined
        ? Number.POSITIVE_INFINITY
        : Math.floor(cursor.state().at / 1000) * 1000 + 999,
    [cursor]
  )
  return useSyncExternalStore(cursor?.subscribe ?? noCursor, second, second)
}

/**
 * The Watchlist sweeps tab (spec apinrdw/kumora#996): every sweep of the
 * watchlist's stock codes, newest first, up to a recorded day's `cursor`.
 * Clicking a row selects its code.
 */
function WatchlistSweeps({
  store,
  cursor,
  onSelect,
}: {
  store: WatchlistSweepsStore
  cursor: ReplayCursor | undefined
  onSelect: (code: StockCode) => void
}) {
  const at = useCursorSecond(cursor)
  const rowsAt = useCallback(() => store.rows(at), [store, at])
  const rows = useSyncExternalStore(store.subscribe, rowsAt, rowsAt)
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
      onSelect={onSelect}
      empty={
        watching === 0
          ? "The watchlist has no stock codes. Add one to list its sweeps."
          : cursor === undefined
            ? "No sweeps of the watchlist's codes yet today."
            : "No sweeps of the watchlist's codes by this time."
      }
      header={
        <>
          <h2 className="text-[13px] font-semibold">Watchlist sweeps</h2>
          <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
            Every sweep of the watchlist's codes · <RowCounts rows={rows} />
          </p>
        </>
      }
    />
  )
}

/**
 * The page's Watchlist sweeps: one store per day over the watchlist's
 * `codes`, which live the page's `apply` feeds each viewer message, each
 * code's day so far loaded from the per-code recorded Sweeps resource
 * whenever the store awaits it, and the tab over it: live, or a recorded
 * `day`'s at its `cursor`, which hears no message, so each code loads once.
 */
export function useWatchlistSweeps({
  day,
  today,
  cursor,
  codes,
  onSelect,
}: {
  day: WibDate | undefined
  today: WibDate
  cursor: ReplayCursor | undefined
  codes: ReadonlyArray<StockCode>
  onSelect: (code: StockCode) => void
}) {
  const date = day ?? today
  // Another day's rows are none of this one's: a new day starts a new store.
  const [kept, hold] = useState(() => ({
    date,
    store: Effect.runSync(makeWatchlistSweepsStore),
  }))
  let { store } = kept
  if (kept.date !== date) {
    store = Effect.runSync(makeWatchlistSweepsStore)
    hold({ date, store })
  }
  useEffect(() => store.watch(codes), [store, codes])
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
  const tab = (
    <WatchlistSweeps store={store} cursor={cursor} onSelect={onSelect} />
  )
  return { store, tab }
}
