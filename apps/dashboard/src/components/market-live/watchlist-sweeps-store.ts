import {
  INDEX_CODES,
  standoutKey,
  TradeNumberOrder,
  wibDateAt,
  type AlertSide,
  type RecordedSweeps,
  type SidedSweep,
  type StockCode,
  type Sweep,
  type ViewerDown,
  type WibDate,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { isBigSweep, sweepMinute } from "@/lib/sweeps"

import type { CodeSweep } from "./code-sweep-list"
import type { StandoutStore } from "./standout-store"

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
  readonly rows: (bigOnly: boolean, at?: number) => ReadonlyArray<CodeSweep>
  // `firstOnSocket`: the snapshot is the first on its socket, after an open
  // or a reconnect, not one answering a later Select.
  readonly apply: (message: ViewerDown, firstOnSocket: boolean) => void
  readonly subscribe: (listener: () => void) => () => void
}

const ROWS = 500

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

// A sweep of a watched code, as an order holds it.
interface Entry {
  readonly code: StockCode
  readonly sweep: SidedSweep
}

// Rows in the list's order, kept as they change: each sweep time's entries,
// newest first by first trade, and the times held, ascending.
interface Order {
  readonly slots: Map<number, Array<Entry>>
  readonly times: Array<number>
}

// A day load's sweeps by minute.
const byMinute = Effect.fnUntraced(function* (sweeps: ReadonlyArray<Sweep>) {
  const minutes = new Map<number, Array<Sweep>>()
  for (const sweep of sweeps) {
    const minute = yield* sweepMinute(sweep)
    const held = minutes.get(minute)
    if (held === undefined) minutes.set(minute, [sweep])
    else held.push(sweep)
  }
  return minutes
})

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
// A day can hold tens of thousands of sweeps and a delta comes every
// ~250 ms, so a change costs what it touches: each change moves only its
// minute's sweeps in an order kept per Big only, and a read walks the
// newest ROWS from the order, unread until a listener reads it.
//
// A live row joins its level from `standouts`, the page's standout store; a
// recorded day's holds none. A sweep alert marks the row of the sweep its
// first trade starts, as the object names an alert's trades from its sweep's
// first (candles.test.ts pins it). A snapshot keeps the marks: a restarted
// object's holds only the alerts it decided since. A snapshot of another WIB
// day drops them.
// Decision: sweep alerts live only in object memory; the page keeps its marks
// (apps/dashboard/docs/adr/0087-sweep-alerts-live-only-in-the-object-s-memory.md)
export const makeWatchlistSweepsStore = (
  standouts: Pick<StandoutStore, "level" | "subscribe">
) =>
  Effect.sync((): WatchlistSweepsStore => {
    const codes = new Map<StockCode, Held>()
    // Each alerted trade's side, by `standoutKey` of a sweep it would be the
    // first trade of.
    const alerts = new Map<string, AlertSide>()
    let day: WibDate | undefined
    // By Big only: every row's entry in the list's order.
    const orders = new Map<boolean, Order>([
      [false, { slots: new Map(), times: [] }],
      [true, { slots: new Map(), times: [] }],
    ])
    // Each change's number, and by Big only the last read of the rows.
    let version = 0
    const reads = new Map<
      boolean,
      {
        readonly version: number
        readonly at: number
        readonly rows: ReadonlyArray<CodeSweep>
      }
    >()
    // Each sweep's last row, kept while its level and alert stay, so an
    // unchanged row stays the same object.
    const made = new WeakMap<SidedSweep, CodeSweep>()
    let asks = 0
    const listeners = new Set<() => void>()
    const changed = () => {
      version += 1
      for (const listener of listeners) listener()
    }
    // The store hears `standouts` from a read or a listener on, until its
    // last listener leaves, so one the page left behind on a day change
    // holds no subscription. Unheard, the levels may have changed under the
    // last read: hearing again reads them anew.
    let unhear: (() => void) | undefined
    const hear = () => {
      if (unhear !== undefined) return
      unhear = standouts.subscribe(changed)
      version += 1
    }
    const sided = (sweep: Sweep): sweep is SidedSweep => sweep.side !== "none"
    // The place of the first of `times` after `time`.
    const after = (times: ReadonlyArray<number>, time: number) => {
      let low = 0
      let high = times.length
      while (low < high) {
        const middle = (low + high) >>> 1
        if (times[middle]! <= time) low = middle + 1
        else high = middle
      }
      return low
    }
    const put = (order: Order, entry: Entry) => {
      const time = DateTime.toEpochMillis(entry.sweep.time)
      let slot = order.slots.get(time)
      if (slot === undefined) {
        slot = []
        order.slots.set(time, slot)
        order.times.splice(after(order.times, time), 0, time)
      }
      const before = slot.findIndex(
        (held) =>
          TradeNumberOrder(held.sweep.firstTrade, entry.sweep.firstTrade) < 0
      )
      slot.splice(before === -1 ? slot.length : before, 0, entry)
    }
    const take = (order: Order, entry: Entry) => {
      const time = DateTime.toEpochMillis(entry.sweep.time)
      const slot = order.slots.get(time)
      const at =
        slot?.findIndex(
          (held) => held.sweep === entry.sweep && held.code === entry.code
        ) ?? -1
      if (slot === undefined || at === -1) return
      slot.splice(at, 1)
      if (slot.length > 0) return
      order.slots.delete(time)
      order.times.splice(after(order.times, time) - 1, 1)
    }
    // `code`'s sweeps of one minute, `before`, replaced by `next` in both
    // orders.
    const swap = (
      code: StockCode,
      before: ReadonlyArray<Sweep> | undefined,
      next: ReadonlyArray<Sweep> | undefined
    ) => {
      for (const [sweeps, move] of [
        [before, take],
        [next, put],
      ] as const)
        for (const sweep of sweeps ?? [])
          if (sided(sweep)) {
            const entry = { code, sweep }
            move(orders.get(false)!, entry)
            if (Effect.runSync(isBigSweep(sweep)))
              move(orders.get(true)!, entry)
          }
    }
    // The sweeps of `held`'s minute the list shows: the carried copy wins.
    const shownAt = (held: Held, minute: number) =>
      held.carried.get(minute) ?? held.answered.get(minute)
    const row = ({ code, sweep }: Entry) => {
      const level = standouts.level(code, sweep)
      const alert = alerts.get(Effect.runSync(standoutKey({ code, sweep })))
      const kept = made.get(sweep)
      if (kept !== undefined && kept.level === level && kept.alert === alert)
        return kept
      const next: CodeSweep = { code, sweep, level, alert }
      made.set(sweep, next)
      return next
    }
    // The newest ROWS of `order` up to `at`.
    const upTo = (order: Order, at: number) => {
      const rows: Array<CodeSweep> = []
      for (
        let place = after(order.times, at) - 1;
        place >= 0 && rows.length < ROWS;
        place--
      )
        for (const entry of order.slots.get(order.times[place]!)!) {
          if (rows.length === ROWS) break
          rows.push(row(entry))
        }
      return rows
    }
    const mark = (message: ViewerDown) => {
      if (message._tag === "Snapshot") {
        const today = Effect.runSync(wibDateAt(message.at))
        if (day !== undefined && today !== day) alerts.clear()
        day = today
      }
      for (const alert of message.sweepAlerts ?? [])
        for (const trade of alert.tradeNumbers)
          alerts.set(
            Effect.runSync(
              standoutKey({ code: alert.code, sweep: { firstTrade: trade } })
            ),
            alert.side
          )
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
        for (const [code, held] of codes)
          if (!next.has(code)) {
            for (const minute of new Set([
              ...held.answered.keys(),
              ...held.carried.keys(),
            ]))
              swap(code, shownAt(held, minute), undefined)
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
        const answered = Effect.runSync(byMinute(answer.sweeps))
        for (const minute of new Set([
          ...held.answered.keys(),
          ...answered.keys(),
        ]))
          if (!held.carried.has(minute))
            swap(load.code, held.answered.get(minute), answered.get(minute))
        held.answered = answered
        changed()
      },
      rows: (bigOnly, at = Number.POSITIVE_INFINITY) => {
        hear()
        const read = reads.get(bigOnly)
        if (read?.version === version && read.at === at) return read.rows
        const rows = upTo(orders.get(bigOnly)!, at)
        reads.set(bigOnly, { version, at, rows })
        return rows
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
        for (const carried of message.sweeps ?? []) {
          const held = codes.get(carried.code)
          if (held === undefined) continue
          const minute = DateTime.toEpochMillis(carried.minute)
          swap(carried.code, shownAt(held, minute), carried.sweeps)
          held.carried.set(minute, carried.sweeps)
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
