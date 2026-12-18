import {
  INDEX_CODES,
  STANDOUT_LEVELS,
  sweepKey,
  TradeNumberOrder,
  wibDateAt,
  type AlertSide,
  type RecordedSweeps,
  type SidedSweep,
  type StandoutLevel,
  type StockCode,
  type Sweep,
  type ViewerDown,
  type WibDate,
} from "@workspace/relay"
import type { Answered } from "@workspace/client"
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

// A standout level a row's must be at or under, or every row.
export type LevelFilter = StandoutLevel | "all"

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
  // with `bigOnly` its Big trades alone, and at a `level` the standouts at
  // or under it alone: the same list until they or the arguments change.
  readonly rows: (
    bigOnly: boolean,
    at?: number,
    level?: LevelFilter
  ) => ReadonlyArray<CodeSweep>
  // `answered`: what a snapshot answers, its Select and whether it is the
  // first on its socket (`Answered`, market-live-socket.ts).
  readonly apply: (message: ViewerDown, answered?: Answered) => void
  readonly subscribe: (listener: () => void) => () => void
}

const ROWS = 500

// One code's sweeps by minute: its last day load's, and those deltas carried
// since that load was asked for.
interface Held {
  answered: ReadonlyMap<number, ReadonlyArray<Sweep>>
  readonly carried: Map<number, ReadonlyArray<Sweep>>
  ask: number
  asking: boolean
  // Whether the socket's last snapshot answered a Select that names the
  // code: from such a snapshot on, and no sooner, the object is known to
  // send the code's sweeps.
  acknowledged: boolean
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
// snapshot wins over the load's copy, so each sweep shows once.
//
// The object sends a code's sweeps only from the snapshot that answers a
// Select naming it, and a day load read before that snapshot may miss
// sweeps no delta carried. So a snapshot loads a code's day again when it
// is the first on this socket to answer a Select that names the code since
// the code was watched, or since a snapshot last left it unnamed: a
// socket's first snapshot does for every code it names, since deltas went
// missing while the socket was down. A snapshot answering an earlier
// Select, of a code click or of the watchlist before the code joined it,
// says nothing of the code and loads nothing. An answer to an older ask is
// dropped. A recorded day hears no snapshot: its one load per code is the
// day.
//
// A day can hold tens of thousands of sweeps and a delta comes every
// ~250 ms, so a change costs what it touches: each change moves only its
// minute's sweeps in an order kept per Big only, and a read walks the
// newest ROWS from the order, unread until a listener reads it.
//
// A live row joins its level from `standouts`, the page's standout store; a
// recorded day's holds none. A level's rows are the sweeps `standouts`
// holds at or under it: a read finds them by their sweep times, as a day
// can hold far more sweeps than standouts. A sweep alert marks the row of the sweep its
// first trade starts, as the object names an alert's trades from its sweep's
// first (candles.test.ts pins it). A snapshot keeps the marks: a restarted
// object's holds only the alerts it decided since. A snapshot of another WIB
// day drops them.
// Decision: a changed minute's sweeps go out whole and the page replaces them
// (apps/dashboard/docs/adr/0064-a-changed-minute-s-sweeps-go-out-whole.md)
//
// Decision: sweep alerts live only in object memory; the page keeps its marks
// (apps/dashboard/docs/adr/0087-sweep-alerts-live-only-in-the-object-s-memory.md)
//
// Decision: a socket's nth snapshot answers its nth Select
// (packages/relay/docs/adr/0032-a-socket-s-nth-snapshot-answers-its-nth-select.md)
export const makeWatchlistSweepsStore = (
  standouts: Pick<StandoutStore, "level" | "shown" | "subscribe">
) =>
  Effect.sync((): WatchlistSweepsStore => {
    const codes = new Map<StockCode, Held>()
    // Each alerted trade's side, by `sweepKey` of a sweep it would be the
    // first trade of.
    const alerts = new Map<string, AlertSide>()
    let day: WibDate | undefined
    // By Big only: every row's entry in the list's order.
    const orders = new Map<boolean, Order>([
      [false, { slots: new Map(), times: [] }],
      [true, { slots: new Map(), times: [] }],
    ])
    // Each change's number, and by Big only and level the last read of the
    // rows.
    let version = 0
    const reads = new Map<
      string,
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
    // `times` up to `at`, newest first.
    function* descending(times: ReadonlyArray<number>, at: number) {
      for (let place = after(times, at) - 1; place >= 0; place--)
        yield times[place]!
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
      const alert = alerts.get(Effect.runSync(sweepKey({ code, sweep })))
      const kept = made.get(sweep)
      if (kept !== undefined && kept.level === level && kept.alert === alert)
        return kept
      const next: CodeSweep = { code, sweep, level, alert }
      made.set(sweep, next)
      return next
    }
    // The newest ROWS of `order` up to `at`, of `times` (descending) when
    // given, whose entries pass `kept`.
    const upTo = (
      order: Order,
      at: number,
      times: Iterable<number> = descending(order.times, at),
      kept: (entry: Entry) => boolean = () => true
    ) => {
      const rows: Array<CodeSweep> = []
      for (const time of times)
        for (const entry of order.slots.get(time) ?? []) {
          if (rows.length === ROWS) return rows
          if (kept(entry)) rows.push(row(entry))
        }
      return rows
    }
    // The newest ROWS of `order` up to `at` at or under `level`: the
    // watched codes' standouts `standouts` holds at a level at or under it,
    // as each level shows its own newest, found at their sweep times. A
    // sweep past every such list has no level the page holds, and drops out.
    // Decision: each standout level keeps its newest 500 sweeps
    // (packages/relay/docs/adr/0027-each-standout-level-keeps-its-newest-500-sweeps.md)
    const standoutsUpTo = (order: Order, at: number, level: StandoutLevel) => {
      const keys = new Set<string>()
      const times = new Set<number>()
      for (const under of STANDOUT_LEVELS)
        if (under <= level)
          for (const standout of standouts.shown(under)) {
            const time = DateTime.toEpochMillis(standout.sweep.time)
            if (!codes.has(standout.code) || time > at) continue
            keys.add(Effect.runSync(sweepKey(standout)))
            times.add(time)
          }
      return upTo(
        order,
        at,
        [...times].sort((a, b) => b - a),
        (entry) => keys.has(Effect.runSync(sweepKey(entry)))
      )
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
              sweepKey({ code: alert.code, sweep: { firstTrade: trade } })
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
    // Takes a snapshot's word on which codes the object sends this socket:
    // its Select's (`viewerMessage` in
    // apps/dashboard/src/server/market-live/trading-day.ts), none when it
    // answers no Select. Asks again for the day of each code it is the
    // first to name, and says whether it asked.
    const acknowledge = (answered: Answered | undefined) => {
      const named = new Set(
        answered === undefined
          ? []
          : [answered.select.selected, ...answered.select.watchlist]
      )
      let asked = false
      for (const [code, held] of codes) {
        const known = held.acknowledged && answered?.first !== true
        held.acknowledged = named.has(code)
        if (known || !held.acknowledged) continue
        // Shown until the load replaces them.
        held.answered = new Map([...held.answered, ...held.carried])
        held.carried.clear()
        ask(held)
        asked = true
      }
      return asked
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
            acknowledged: false,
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
      rows: (bigOnly, at = Number.POSITIVE_INFINITY, level = "all") => {
        hear()
        const asked = `${bigOnly} ${level}`
        const read = reads.get(asked)
        if (read?.version === version && read.at === at) return read.rows
        const order = orders.get(bigOnly)!
        const rows =
          level === "all" ? upTo(order, at) : standoutsUpTo(order, at, level)
        reads.set(asked, { version, at, rows })
        return rows
      },
      apply: (message, answered) => {
        const marked = mark(message)
        if (message._tag === "Snapshot") {
          if (acknowledge(answered) || marked) changed()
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
