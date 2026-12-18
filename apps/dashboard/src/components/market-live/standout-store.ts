import {
  keptStandouts,
  shownStandouts,
  sweepKey,
  wibDateAt,
  type SidedSweep,
  type StandoutLevel,
  type StandoutSweep,
  type StockCode,
  type ViewerDown,
  type WibDate,
} from "@workspace/relay"
import type { DateTime } from "effect"
import { Effect } from "effect"

export interface StandoutStore {
  // The standout sweeps of every code shown at `level`, newest first: the
  // same list until the rows change.
  readonly shown: (level: StandoutLevel) => ReadonlyArray<StandoutSweep>
  // The standout sweeps of every code held at the levels at or under
  // `level`, newest first: what `shown` lists at those levels together, so
  // a 1% row only the 1% list keeps is held up to 10% too. The same list
  // until the rows change.
  readonly heldUpTo: (level: StandoutLevel) => ReadonlyArray<StandoutSweep>
  // The level of `code`'s `sweep` when it is a standout sweep the page holds.
  readonly level: (
    code: StockCode,
    sweep: SidedSweep
  ) => StandoutLevel | undefined
  readonly apply: (message: ViewerDown) => void
  readonly subscribe: (listener: () => void) => () => void
}

// Decision: sweep alerts live only in object memory; the page keeps its marks
// (apps/dashboard/docs/adr/0087-sweep-alerts-live-only-in-the-object-s-memory.md)
//
// The day's standout sweeps of every code from the live page's viewer
// socket, outside React. A snapshot's and each delta's join the list, each
// sweep once by `sweepKey`, the row already held kept: a reconnect drops
// none, even to an object restarted with an empty backlog. A snapshot of
// another WIB day starts the list again. The list holds what every level
// shows, so the page asks for one level's rows, never the list.
// Decision: each standout level keeps its newest 500 sweeps
// (packages/relay/docs/adr/0027-each-standout-level-keeps-its-newest-500-sweeps.md)
export const makeStandoutStore = Effect.sync((): StandoutStore => {
  let rows: ReadonlyArray<StandoutSweep> = []
  let day: WibDate | undefined
  // `shown`'s and `heldUpTo`'s answers per level for the current `rows`.
  let shown = new Map<StandoutLevel, ReadonlyArray<StandoutSweep>>()
  let upTo = new Map<StandoutLevel, ReadonlyArray<StandoutSweep>>()
  // Each row's level by `sweepKey`, for the current `rows`.
  let levels: Map<string, StandoutLevel> | undefined
  const listeners = new Set<() => void>()
  const changed = () => {
    for (const listener of listeners) listener()
  }
  const startDay = (at: DateTime.Utc) => {
    const today = Effect.runSync(wibDateAt(at))
    const another = day !== undefined && today !== day
    day = today
    if (!another) return
    rows = []
    shown = new Map()
    upTo = new Map()
    levels = undefined
    changed()
  }
  const add = (arriving: ReadonlyArray<StandoutSweep>) => {
    const next = Effect.runSync(keptStandouts(rows, arriving))
    if (next === rows) return
    rows = next
    shown = new Map()
    upTo = new Map()
    levels = undefined
    changed()
  }
  return {
    shown: (level) => {
      const held = shown.get(level)
      if (held !== undefined) return held
      const rowsAt = Effect.runSync(shownStandouts(rows, level))
      shown.set(level, rowsAt)
      return rowsAt
    },
    // `rows` keeps only the rows some level shows (`keptStandouts`), and a
    // row among a level's newest is among its own level's newest too, as
    // fewer rows are at or under that. So every held row at or under `level`
    // is one the levels up to it show, and only those are.
    heldUpTo: (level) => {
      const held = upTo.get(level)
      if (held !== undefined) return held
      const rowsUpTo = rows.filter((row) => row.level <= level)
      upTo.set(level, rowsUpTo)
      return rowsUpTo
    },
    level: (code, sweep) => {
      levels ??= new Map(
        rows.map((row) => [Effect.runSync(sweepKey(row)), row.level])
      )
      return levels.get(Effect.runSync(sweepKey({ code, sweep })))
    },
    apply: (message) => {
      if (message._tag === "Snapshot") startDay(message.at)
      add(message.standoutSweeps ?? [])
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
})
