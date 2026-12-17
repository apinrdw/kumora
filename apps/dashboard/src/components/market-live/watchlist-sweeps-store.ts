import {
  INDEX_CODES,
  TradeNumberOrder,
  wibDateAt,
  type AlertSide,
  type RecordedSweeps,
  type SidedSweep,
  type StockCode,
  type StandoutLevel,
  type Sweep,
  type TradeNumber,
  type ViewerDown,
  type WibDate,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { isBigSweep, sweepMinute } from "@/lib/sweeps"

import type { StandoutStore } from "./standout-store"

// One row of Watchlist sweeps: a whole sweep of a watchlist code, never an
// auction match, which has no side. Its key is its code and first trade's
// number, as a standout sweep's. On the live day, its standout level when it
// is a standout sweep, and its side when it set off a sweep alert.
export interface WatchlistSweep {
  readonly code: StockCode
  readonly sweep: SidedSweep
  readonly level?: StandoutLevel | undefined
  readonly alert?: AlertSide | undefined
}

// A day load the store waits for: `code`'s day so far from the per-code
// recorded Sweeps resource, answered with `ask` handed back.
export interface DayLoad {
  readonly code: StockCode
  readonly ask: number
}

export interface WatchlistSweepsStore {
  // The watchlist's codes; an index has no sweeps and is passed over. A new
  // code awaits its day load, and a removed code's rows leave.
  readonly watch: (codes: ReadonlyArray<StockCode>) => void
  // The stock codes watched.
  readonly watching: () => number
  // The day loads still to make, one per code at most.
  readonly awaiting: () => ReadonlyArray<DayLoad>
  readonly answer: (load: DayLoad, answer: RecordedSweeps) => void
  // Every watched code's sweeps up to `at` (epoch ms: a recorded day's
  // cursor; live, the end of time), newest first, the newest ROWS of them,
  // or with `bigOnly` its Big trades alone: the same list until they or `at`
  // change.
  readonly rows: (
    bigOnly: boolean,
    at?: number
  ) => ReadonlyArray<WatchlistSweep>
  // `firstOnSocket`: the snapshot is the first on its socket, after an open
  // or a reconnect (tape-snapshots.ts), not one answering a later Select.
  readonly apply: (message: ViewerDown, firstOnSocket: boolean) => void
  readonly subscribe: (listener: () => void) => () => void
}

const ROWS = 500

// A trade of a code, as a sweep alert names its trades.
const tradeKey = (code: StockCode, trade: TradeNumber) => `${code} ${trade}`

const isSided = (sweep: Sweep): sweep is SidedSweep => sweep.side !== "none"

// One code's sweeps by minute: its last day load's, and those deltas carried
// since the snapshot before it.
interface Held {
  answered: ReadonlyMap<number, ReadonlyArray<Sweep>>
  readonly carried: Map<number, ReadonlyArray<Sweep>>
  ask: number
  asking: boolean
  // Whether a snapshot came since the code was watched: until one does, the
  // server may not have heard the Select that watches it.
  selected: boolean
}

const newestFirst = (a: WatchlistSweep, b: WatchlistSweep) =>
  DateTime.toEpochMillis(b.sweep.time) - DateTime.toEpochMillis(a.sweep.time) ||
  TradeNumberOrder(b.sweep.firstTrade, a.sweep.firstTrade)

const byMinute = (sweeps: ReadonlyArray<Sweep>) => {
  const minutes = new Map<number, Array<Sweep>>()
  for (const sweep of sweeps) {
    const minute = Effect.runSync(sweepMinute(sweep))
    const held = minutes.get(minute)
    if (held === undefined) minutes.set(minute, [sweep])
    else held.push(sweep)
  }
  return minutes
}

// Every watched code's sweeps, or with `bigOnly` its Big trades alone, as
// `row` makes them, newest first.
const allRows = (
  codes: ReadonlyMap<StockCode, Held>,
  bigOnly: boolean,
  row: (code: StockCode, sweep: SidedSweep) => WatchlistSweep
) => {
  const rows: Array<WatchlistSweep> = []
  for (const [code, held] of codes)
    for (const sweeps of new Map([...held.answered, ...held.carried]).values())
      for (const sweep of sweeps)
        if (isSided(sweep) && (!bigOnly || Effect.runSync(isBigSweep(sweep))))
          rows.push(row(code, sweep))
  return rows.sort(newestFirst)
}

// The newest ROWS of `all` (newest first) up to `at`.
const rowsUpTo = (all: ReadonlyArray<WatchlistSweep>, at: number) => {
  const from = all.findIndex(
    (row) => DateTime.toEpochMillis(row.sweep.time) <= at
  )
  return from === -1 ? [] : all.slice(from, from + ROWS)
}

// Watchlist sweeps (spec apinrdw/kumora#996), outside React like the
// standout store. Each watched code joins its day load and the deltas as
// the sweep store joins the selected code's (sweep-store.ts): a delta
// carries a changed minute's sweeps whole, and a minute carried since the
// snapshot wins over the load's copy, so each sweep shows once. A socket's
// first snapshot loads each code's day again, since it may have missed
// deltas while it was down. A later one, answering a code click or a
// watchlist change, loads only the codes watched since the last snapshot:
// their deltas start once the server hears the Select, and their first
// load may have been read before then. An answer to an older ask is
// dropped. A recorded day hears no snapshot: its one load per code is the
// day.
//
// A live row joins its level from `standouts`, the page's standout store; a
// recorded day's holds none. A sweep alert marks the row whose sweep holds
// its trades, as it marked them on the tape. A snapshot keeps the marks: a
// restarted object's holds only the alerts it decided since. A snapshot of
// another WIB day drops them.
// Decision: sweep alerts live only in object memory; the page keeps its marks
// (apps/dashboard/docs/adr/0087-sweep-alerts-live-only-in-the-object-s-memory.md)
export const makeWatchlistSweepsStore = (
  standouts: Pick<StandoutStore, "level" | "subscribe">
) =>
  Effect.sync((): WatchlistSweepsStore => {
    const codes = new Map<StockCode, Held>()
    // Each alerted trade's side, by `tradeKey`.
    const alerts = new Map<string, AlertSide>()
    let day: WibDate | undefined
    // By Big only: every row, newest first, and the last cut of them.
    const sorted = new Map<boolean, ReadonlyArray<WatchlistSweep>>()
    const cuts = new Map<
      boolean,
      { readonly at: number; readonly rows: ReadonlyArray<WatchlistSweep> }
    >()
    let asks = 0
    const listeners = new Set<() => void>()
    const changed = () => {
      sorted.clear()
      cuts.clear()
      for (const listener of listeners) listener()
    }
    // The store hears `standouts` from a read or a listener on, until its
    // last listener leaves, so one the page left behind on a day change
    // holds no subscription. Unheard, the levels may have changed under the
    // cached rows: hearing again builds them anew.
    let unhear: (() => void) | undefined
    const hear = () => {
      if (unhear !== undefined) return
      unhear = standouts.subscribe(changed)
      sorted.clear()
      cuts.clear()
    }
    const mark = (message: ViewerDown) => {
      if (message._tag === "Snapshot") {
        const today = Effect.runSync(wibDateAt(message.at))
        if (day !== undefined && today !== day) alerts.clear()
        day = today
      }
      for (const alert of message.sweepAlerts ?? [])
        for (const trade of alert.tradeNumbers)
          alerts.set(tradeKey(alert.code, trade), alert.side)
      return (message.sweepAlerts?.length ?? 0) > 0
    }
    const ask = (held: Held) => {
      asks += 1
      held.ask = asks
      held.asking = true
    }
    return {
      watch: (watched) => {
        const next = new Set(
          watched.filter((code) => !INDEX_CODES.includes(code))
        )
        let moved = false
        for (const code of codes.keys())
          if (!next.has(code)) {
            codes.delete(code)
            moved = true
          }
        for (const code of next) {
          if (codes.has(code)) continue
          const held: Held = {
            answered: new Map(),
            carried: new Map(),
            ask: 0,
            asking: false,
            selected: false,
          }
          ask(held)
          codes.set(code, held)
          moved = true
        }
        if (moved) changed()
      },
      watching: () => codes.size,
      awaiting: () =>
        [...codes].flatMap(([code, held]) =>
          held.asking ? [{ code, ask: held.ask }] : []
        ),
      answer: (load, answer) => {
        const held = codes.get(load.code)
        if (held === undefined || answer.code !== load.code) return
        if (load.ask !== held.ask) return
        held.asking = false
        held.answered = byMinute(answer.sweeps)
        changed()
      },
      rows: (bigOnly, at = Number.POSITIVE_INFINITY) => {
        hear()
        let cut = cuts.get(bigOnly)
        if (cut?.at !== at) {
          let all = sorted.get(bigOnly)
          if (all === undefined) {
            all = allRows(codes, bigOnly, (code, sweep) => ({
              code,
              sweep,
              level: standouts.level(code, sweep),
              alert: alerts.get(tradeKey(code, sweep.firstTrade)),
            }))
            sorted.set(bigOnly, all)
          }
          cut = { at, rows: rowsUpTo(all, at) }
          cuts.set(bigOnly, cut)
        }
        return cut.rows
      },
      apply: (message, firstOnSocket) => {
        const marked = mark(message)
        if (message._tag === "Snapshot") {
          let asked = false
          for (const held of codes.values()) {
            const again = firstOnSocket || !held.selected
            held.selected = true
            if (!again) continue
            // Shown until the load replaces them.
            held.answered = new Map([...held.answered, ...held.carried])
            held.carried.clear()
            ask(held)
            asked = true
          }
          if (asked || marked) changed()
          return
        }
        let heard = marked
        for (const minute of message.sweeps ?? []) {
          const held = codes.get(minute.code)
          if (held === undefined) continue
          held.carried.set(DateTime.toEpochMillis(minute.minute), minute.sweeps)
          heard = true
        }
        if (heard) changed()
      },
      subscribe: (listener) => {
        listeners.add(listener)
        hear()
        return () => {
          listeners.delete(listener)
          if (listeners.size > 0) return
          unhear?.()
          unhear = undefined
        }
      },
    }
  })
