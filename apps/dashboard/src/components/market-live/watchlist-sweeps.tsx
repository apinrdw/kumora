import {
  clientRuntime,
  fetchRecordedSweeps,
  type StockCode,
} from "@workspace/client"
import { STANDOUT_LEVELS, type WibDate } from "@workspace/relay"
import { Effect, Exit, Option } from "effect"
import { useCallback, useEffect, useState, useSyncExternalStore } from "react"

import { askAgain, runLoad } from "@/components/run-load"
import { makeStoredSwitch } from "@/lib/stored-value"

import { CodeSweepList, RowCounts, type CodeSweep } from "./code-sweep-list"
import {
  HeaderChip,
  makeLevelSetting,
  StandoutLevelPicker,
  useStoredLevel,
  type LevelFilter,
} from "./standout-level-picker"
import type { ReplayCursor } from "./replay-cursor"
import type { StandoutStore } from "./standout-store"
import {
  makeWatchlistSweepsStore,
  type WatchlistSweepsStore,
} from "./watchlist-sweeps-store"

// A subscription that hears nothing: no cursor, or a hidden tab's rows.
const unheard = () => () => undefined

const NO_ROWS: ReadonlyArray<CodeSweep> = []

// A recorded day's standouts: none.
const NO_LEVELS: Pick<StandoutStore, "level" | "heldUpTo" | "subscribe"> = {
  level: () => undefined,
  heldUpTo: () => [],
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
  return useSyncExternalStore(cursor?.subscribe ?? unheard, second, second)
}

// Decision: each browser keeps its own settings in localStorage
// (apps/dashboard/docs/adr/0021-each-browser-keeps-its-own-settings-in-localstorage.md)
const bigOnlySetting = Effect.runSync(
  makeStoredSwitch("kumora:market-live:watchlist-big-only")
)

// Unpicked, every sweep. Its key is apart from All codes' level's.
const levelSetting = Effect.runSync(
  makeLevelSetting("kumora:market-live:watchlist-standout-level", "all")
)

const LEVEL_OPTIONS: ReadonlyArray<LevelFilter> = ["all", ...STANDOUT_LEVELS]

// The day loads in flight at once: a watchlist of thousands of codes would
// otherwise send a request for each at once.
const LOADS = 4

// Loads each code's day `store` awaits while its tab is `shown`, LOADS at a
// time, in watchlist order; a hidden tab loads nothing, so a page that
// never shows it never asks. A newer ask, or the code leaving, stops the
// older load. A load that brings no day (none recorded yet, or a failure that
// `askAgain` gave up on)
// isn't asked again until the store asks again or the tab shows again.
function useDayLoads(
  store: WatchlistSweepsStore,
  date: WibDate,
  shown: boolean
) {
  useEffect(() => {
    if (!shown) return
    // Each code's load in flight, by its ask, and the last ask that ended
    // with no day.
    const running = new Map<StockCode, { ask: number; stop: () => void }>()
    const ended = new Map<StockCode, number>()
    let open = true
    const load = () => {
      if (!open) return
      const awaiting = store.awaiting()
      const asks = new Map(awaiting.map(({ code, ask }) => [code, ask]))
      for (const [code, run] of running)
        if (asks.get(code) !== run.ask) {
          run.stop()
          running.delete(code)
        }
      for (const asked of awaiting) {
        if (running.size >= LOADS) return
        if (running.has(asked.code) || ended.get(asked.code) === asked.ask)
          continue
        const done = () => {
          if (running.get(asked.code)?.ask !== asked.ask) return false
          running.delete(asked.code)
          ended.set(asked.code, asked.ask)
          return true
        }
        const stop = runLoad(
          // Inside `onExit`, which takes only one answer.
          askAgain(fetchRecordedSweeps(date, asked.code)).pipe(
            Effect.onExit((exit) =>
              Effect.sync(() => {
                if (!done()) return
                // The answer's change loads the next code; no day, here.
                if (Exit.isSuccess(exit) && Option.isSome(exit.value))
                  store.answer(asked, exit.value.value)
                else load()
              })
            )
          )
        )
        running.set(asked.code, { ask: asked.ask, stop })
      }
    }
    load()
    const unsubscribe = store.subscribe(load)
    return () => {
      open = false
      unsubscribe()
      for (const { stop } of running.values()) stop()
    }
  }, [store, date, shown])
}

// `store`'s rows up to `at`, or with `bigOnly` its Big trades alone. A
// hidden tab reads none: the page's messages keep the store's order up to
// date, and it is read once the tab shows.
function useRows(
  store: WatchlistSweepsStore,
  shown: boolean,
  bigOnly: boolean,
  level: LevelFilter,
  at: number
) {
  const listed = useCallback(
    () => (shown ? store.rows(bigOnly, at, level) : NO_ROWS),
    [store, shown, bigOnly, level, at]
  )
  return useSyncExternalStore(shown ? store.subscribe : unheard, listed, listed)
}

// What the list holds, as its header says it, and what its empty list says.
// A picked level is only live, so its empty list says "yet today" and
// ignores `when`; at All, the empty list ends with `when`.
const listing = (bigOnly: boolean, level: LevelFilter, when: string) =>
  Effect.sync(() => {
    if (level !== "all")
      return {
        held: `${bigOnly ? "Big trades" : "Sweeps"} of the watchlist's codes in their top ${level}%`,
        none: `No ${bigOnly ? "Big trade" : "sweep"} of the watchlist's codes reached their top ${level}% yet today.`,
      }
    return bigOnly
      ? {
          held: "Big trades of the watchlist's codes",
          none: `No Big trades of the watchlist's codes ${when}`,
        }
      : {
          held: "Every sweep of the watchlist's codes",
          none: `No sweeps of the watchlist's codes ${when}`,
        }
  })

// The tab's title, its standout level picker live, its Big only switch,
// and what it lists with the rows' counts.
function Header({
  live,
  level,
  bigOnly,
  held,
  rows,
}: {
  live: boolean
  level: LevelFilter
  bigOnly: boolean
  held: string
  rows: ReadonlyArray<CodeSweep>
}) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-[13px] font-semibold">
        <h2>Watchlist sweeps</h2>
        {live && (
          <StandoutLevelPicker
            options={LEVEL_OPTIONS}
            level={level}
            setting={levelSetting}
          />
        )}
        <HeaderChip
          kind="switch"
          checked={bigOnly}
          onClick={() => clientRuntime.runSync(bigOnlySetting.write(!bigOnly))}
          className={live ? undefined : "ml-auto"}
        >
          Big only
        </HeaderChip>
      </div>
      <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
        {held} · <RowCounts rows={rows} />
      </p>
    </>
  )
}

/**
 * The Watchlist sweeps tab (spec apinrdw/kumora#996): every sweep of the
 * watchlist's stock codes, newest first, up to a recorded day's `cursor`, or
 * the Big trades alone while the Big only switch this browser keeps is on.
 * Live, a column shows each row's standout level, and the standout level
 * picker this browser keeps lists the standouts at or under its level alone
 * (spec apinrdw/kumora#1030); a recorded day has no levels, so it hides the
 * picker and lists every sweep. Clicking a row selects its code.
 */
function WatchlistSweeps({
  store,
  date,
  shown,
  live,
  cursor,
  onSelect,
}: {
  store: WatchlistSweepsStore
  date: WibDate
  shown: boolean
  live: boolean
  cursor: ReplayCursor | undefined
  onSelect: (code: StockCode) => void
}) {
  useDayLoads(store, date, shown)
  const bigOnly = useSyncExternalStore(
    bigOnlySetting.subscribe,
    bigOnlySetting.snapshot,
    () => false
  )
  const stored = useStoredLevel(levelSetting, "all")
  // The stored level stays as it is for live.
  const level = live ? stored : "all"
  const rows = useRows(store, shown, bigOnly, level, useCursorSecond(cursor))
  const watching = useSyncExternalStore(
    store.subscribe,
    store.watching,
    store.watching
  )
  const { held, none } = Effect.runSync(
    listing(
      bigOnly,
      level,
      cursor === undefined ? "yet today." : "by this time."
    )
  )
  return (
    <CodeSweepList
      label="Watchlist sweeps"
      listLabel="Watchlist sweeps, newest first"
      rows={rows}
      levels={live}
      onSelect={onSelect}
      empty={
        watching === 0
          ? "The watchlist has no stock codes. Add one to list its sweeps."
          : none
      }
      header={
        <Header
          live={live}
          level={level}
          bigOnly={bigOnly}
          held={held}
          rows={rows}
        />
      }
    />
  )
}

/**
 * The page's Watchlist sweeps: one store per day over the watchlist's
 * `codes`, which live the page's `apply` feeds each viewer message, and
 * the tab over it, given whether it is shown: live, or a recorded `day`'s
 * at its `cursor`, which hears no message, so each code loads once. While
 * shown, the tab loads each code's day so far the store awaits from the
 * per-code recorded Sweeps resource. Its rows take their levels from
 * `standouts`, the page's standout store.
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
  // Shown or not as its panel is; live, the page's messages fill it either
  // way.
  const tab = (shown: boolean) => (
    <WatchlistSweeps
      store={store}
      date={date}
      shown={shown}
      live={day === undefined}
      cursor={cursor}
      onSelect={onSelect}
    />
  )
  return { store, tab }
}
