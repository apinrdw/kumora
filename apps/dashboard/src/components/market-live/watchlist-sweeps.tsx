import {
  clientRuntime,
  fetchRecordedSweeps,
  type StockCode,
} from "@workspace/client"
import type { WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect, Option } from "effect"
import { useCallback, useEffect, useState, useSyncExternalStore } from "react"

import { makeStoredValue } from "@/lib/stored-value"

import { CodeSweepList, RowCounts } from "./code-sweep-list"
import { runLoad } from "./recorded-day"
import type { ReplayCursor } from "./replay-cursor"
import type { StandoutStore } from "./standout-store"
import {
  makeWatchlistSweepsStore,
  type WatchlistSweepsStore,
} from "./watchlist-sweeps-store"

const noCursor = () => () => undefined

// A recorded day's standouts: none.
const NO_LEVELS: Pick<StandoutStore, "level" | "subscribe"> = {
  level: () => undefined,
  subscribe: () => () => {},
}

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

// Decision: each browser keeps its own settings in localStorage
// (apps/dashboard/docs/adr/0021-each-browser-keeps-its-own-settings-in-localstorage.md)
const KEY = "kumora:market-live:watchlist-big-only"
const ON = "on"

// Anything but "on" stored, or storage blocked, reads as off.
const bigOnlySetting = Effect.runSync(
  makeStoredValue({
    key: KEY,
    parse: (raw) => Effect.succeed(raw === ON),
    serialize: (on) => Effect.succeed(on ? ON : null),
  })
)

/**
 * The Watchlist sweeps tab (spec apinrdw/kumora#996): every sweep of the
 * watchlist's stock codes, newest first, up to a recorded day's `cursor`, or
 * the Big trades alone while the Big only switch this browser keeps is on.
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
  const bigOnly = useSyncExternalStore(
    bigOnlySetting.subscribe,
    bigOnlySetting.snapshot,
    () => false
  )
  const at = useCursorSecond(cursor)
  const shown = useCallback(() => store.rows(bigOnly, at), [store, bigOnly, at])
  const rows = useSyncExternalStore(store.subscribe, shown, shown)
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
          : `${
              bigOnly
                ? "No Big trades of the watchlist's codes"
                : "No sweeps of the watchlist's codes"
            } ${cursor === undefined ? "yet today." : "by this time."}`
      }
      header={
        <>
          <div className="flex flex-wrap items-center gap-2 text-[13px] font-semibold">
            <h2>Watchlist sweeps</h2>
            <button
              type="button"
              role="switch"
              aria-checked={bigOnly}
              onClick={() =>
                clientRuntime.runSync(bigOnlySetting.write(!bigOnly))
              }
              className={cn(
                "ml-auto rounded-md border border-border px-1.5 py-px text-[11px] font-normal",
                bigOnly ? "border-primary text-primary" : "hover:bg-elevated"
              )}
            >
              Big only
            </button>
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
            {bigOnly
              ? "Big trades of the watchlist's codes"
              : "Every sweep of the watchlist's codes"}{" "}
            · <RowCounts rows={rows} />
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
 * Its rows take their levels from `standouts`, the page's standout store.
 */
export function useWatchlistSweeps({
  day,
  today,
  cursor,
  codes,
  standouts,
  onSelect,
}: {
  day: WibDate | undefined
  today: WibDate
  cursor: ReplayCursor | undefined
  codes: ReadonlyArray<StockCode>
  standouts: StandoutStore
  onSelect: (code: StockCode) => void
}) {
  const date = day ?? today
  // Another day's rows are none of this one's, nor are live rows a recorded
  // day's, even today's: either change starts a new store. A recorded day
  // has no standout levels; the page's standout store may still hold
  // today's live ones.
  const make = () =>
    Effect.runSync(
      makeWatchlistSweepsStore(day === undefined ? standouts : NO_LEVELS)
    )
  const [kept, hold] = useState(() => ({ day, date, store: make() }))
  let { store } = kept
  if (kept.day !== day || kept.date !== date) {
    store = make()
    hold({ day, date, store })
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
