import type { StockCode } from "@workspace/client"
import { ALERT_LEVEL, STANDOUT_LEVELS, type WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { useCallback, useState, useSyncExternalStore } from "react"

import { CodeSweepList, RowCounts } from "./code-sweep-list"
import {
  makeLevelSetting,
  StandoutLevelPicker,
  useStoredLevel,
} from "./standout-level-picker"
import { makeStandoutStore, type StandoutStore } from "./standout-store"

// Decision: each browser keeps its own settings in localStorage
// (apps/dashboard/docs/adr/0021-each-browser-keeps-its-own-settings-in-localstorage.md)
const KEY = "kumora:market-live:standout-level"

// Unpicked, ALERT_LEVEL, which lists the sweeps that alert.
const levelSetting = Effect.runSync(makeLevelSetting(KEY, ALERT_LEVEL))

/**
 * The All codes tab (spec apinrdw/kumora#705): the standout sweeps of every
 * stock code the live page heard, newest first, at or under the level the
 * picker keeps for this browser. Clicking a row selects its code.
 */
function AllCodes({
  store,
  onSelect,
}: {
  store: StandoutStore
  onSelect: (code: StockCode) => void
}) {
  const level = useStoredLevel(levelSetting, ALERT_LEVEL)
  const shown = useCallback(() => store.shown(level), [store, level])
  const rows = useSyncExternalStore(store.subscribe, shown, shown)
  return (
    <CodeSweepList
      label="All codes"
      listLabel="Standout sweeps, newest first"
      rows={rows}
      onSelect={onSelect}
      empty="No standout sweeps yet. A code lists once a side has 100 sweeps today."
      header={
        <>
          <div className="flex flex-wrap items-center gap-2 text-[13px] font-semibold">
            <h2>Standout sweeps · All codes</h2>
            <StandoutLevelPicker
              options={STANDOUT_LEVELS}
              level={level}
              setting={levelSetting}
            />
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
            Top {level}% of each code's sweeps by side ·{" "}
            <RowCounts rows={rows} />
          </p>
        </>
      }
    />
  )
}

/**
 * The live page's standout sweeps, every code's, in one store that every
 * code picked shares and that keeps its rows across reconnects, and the All
 * codes tab over it: none on a recorded day (`day`) or for an index, which
 * have no live standout sweeps to list.
 */
export function useAllCodes({
  day,
  index,
  onSelect,
}: {
  day: WibDate | undefined
  index: boolean
  onSelect: (code: StockCode) => void
}) {
  const [store] = useState(() => Effect.runSync(makeStandoutStore))
  const tab =
    day === undefined && !index ? (
      <AllCodes store={store} onSelect={onSelect} />
    ) : undefined
  return { store, tab }
}
