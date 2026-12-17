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
  // Every watched code's sweeps, newest first, the newest ROWS of them, or
  // with `bigOnly` its Big trades alone: the same list until they change.
  readonly rows: (bigOnly: boolean) => ReadonlyArray<WatchlistSweep>
  readonly apply: (message: ViewerDown) => void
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

// Watchlist sweeps (spec apinrdw/kumora#996), outside React like the
// standout store. Each watched code joins its day load and the deltas as
// the sweep store joins the selected code's (sweep-store.ts): a delta
// carries a changed minute's sweeps whole, and a minute carried since the
// snapshot wins over the load's copy, so each sweep shows once. Every
// snapshot loads each code's day again, since the socket may have missed
// deltas while it was down; an answer to an older ask is dropped. A
// recorded day hears no snapshot: its one load per code is the day.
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
    // The rows by Big only, each kept until a change.
    const rows = new Map<boolean, ReadonlyArray<WatchlistSweep>>()
    let asks = 0
    const listeners = new Set<() => void>()
    const changed = () => {
      rows.clear()
      for (const listener of listeners) listener()
    }
    standouts.subscribe(changed)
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
      rows: (bigOnly) => {
        const kept = rows.get(bigOnly)
        if (kept !== undefined) return kept
        const all: Array<WatchlistSweep> = []
        for (const [code, held] of codes)
          for (const [, sweeps] of new Map([...held.answered, ...held.carried]))
            for (const sweep of sweeps)
              if (
                isSided(sweep) &&
                (!bigOnly || Effect.runSync(isBigSweep(sweep)))
              )
                all.push({
                  code,
                  sweep,
                  level: standouts.level(code, sweep),
                  alert: alerts.get(tradeKey(code, sweep.firstTrade)),
                })
        const shown = all.sort(newestFirst).slice(0, ROWS)
        rows.set(bigOnly, shown)
        return shown
      },
      apply: (message) => {
        const marked = mark(message)
        if (message._tag === "Snapshot") {
          // Shown until the load replaces them.
          for (const held of codes.values()) {
            held.answered = new Map([...held.answered, ...held.carried])
            held.carried.clear()
            ask(held)
          }
          if (codes.size > 0 || marked) changed()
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
        return () => void listeners.delete(listener)
      },
    }
  })
