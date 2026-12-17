import {
  IHSG,
  StockCode,
  TradeNumber,
  type StandoutLevel,
  type Sweep,
  type ViewerDown,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"

import { makeStandoutStore } from "@/components/market-live/standout-store"
import { makeWatchlistSweepsStore } from "@/components/market-live/watchlist-sweeps-store"

const UNTR = StockCode.make("UNTR")
const BBCA = StockCode.make("BBCA")

const snapshot: ViewerDown = {
  _tag: "Snapshot",
  at: DateTime.makeUnsafe(0),
  selected: BBCA,
  tape: [],
  candles: [],
  footprints: [],
  conditions: {
    phase: "session-1",
    relayOnline: true,
    feeds: { Stockbit: "live", Ajaib: "live" },
    gaps: [],
  },
}

// A Watchlist sweeps store over a live page's standout store, which the
// page feeds each message too (`hear`).
const makeStore = Effect.map(makeStandoutStore, (standouts) => {
  const store = Effect.runSync(makeWatchlistSweepsStore(standouts))
  return {
    ...store,
    // A snapshot heard here is its socket's first, as on a reconnect.
    hear: (message: ViewerDown) => {
      standouts.apply(message)
      store.apply(message, message._tag === "Snapshot")
    },
  }
})

// A sweep as the tests write it: its first trade's number, WIB time and lots.
const sweep = (firstTrade: number, time: string, lots: number): Sweep => ({
  side: "buy",
  firstTrade: TradeNumber.make(String(firstTrade)),
  time: DateTime.makeUnsafe(`2026-11-09T${time}+07:00`),
  first: 1_000,
  last: 1_000,
  lots,
  value: lots * 100_000,
  trades: 1,
})

// A delta carrying one minute's sweeps of `code`, whole.
const delta = (
  code: StockCode,
  minute: string,
  sweeps: ReadonlyArray<Sweep>
): ViewerDown => ({
  _tag: "Delta",
  at: DateTime.makeUnsafe(0),
  tape: [],
  candles: [],
  sweeps: [
    {
      code,
      minute: DateTime.makeUnsafe(`2026-11-09T${minute}:00+07:00`),
      sweeps,
    },
  ],
})

// The rows as the tests compare them: "CODE first-trade lots".
const shown = (
  store: {
    rows: (bigOnly: boolean) => ReadonlyArray<{ code: StockCode; sweep: Sweep }>
  },
  bigOnly = false
) =>
  store
    .rows(bigOnly)
    .map((row) => `${row.code} ${row.sweep.firstTrade} ${row.sweep.lots}`)

// The rows with their standout level: "CODE first-trade level".
const levels = (store: {
  rows: (bigOnly: boolean) => ReadonlyArray<{
    code: StockCode
    sweep: Sweep
    level?: StandoutLevel | undefined
  }>
}) =>
  store
    .rows(false)
    .map((row) => `${row.code} ${row.sweep.firstTrade} ${row.level ?? "none"}`)

// The rows with their sweep alert's side: "CODE first-trade side".
const alerts = (store: Effect.Success<typeof makeStore>) =>
  store
    .rows(false)
    .map((row) => `${row.code} ${row.sweep.firstTrade} ${row.alert ?? "none"}`)

// Answers every day load the store awaits with `days`' sweeps of its code.
const answerAll = (
  store: Effect.Success<ReturnType<typeof makeWatchlistSweepsStore>>,
  days: Partial<Record<string, ReadonlyArray<Sweep>>>
) => {
  for (const load of store.awaiting())
    store.answer(load, { code: load.code, sweeps: days[load.code] ?? [] })
}

describe("Watchlist sweeps", () => {
  it.effect(
    "a code's day load and its deltas join, each sweep once, newest first",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore
        store.watch([UNTR, BBCA])
        store.apply(snapshot, true)
        answerAll(store, {
          UNTR: [sweep(1, "09:00:05", 10), sweep(2, "09:01:10", 20)],
          BBCA: [sweep(3, "09:00:30", 30)],
        })
        // 09:01 regrouped: its sweep grew, and a new one joined it.
        store.apply(
          delta(UNTR, "09:01", [
            sweep(2, "09:01:10", 25),
            sweep(4, "09:01:40", 5),
          ]),
          false
        )
        expect(shown(store)).toStrictEqual([
          "UNTR 4 5",
          "UNTR 2 25",
          "BBCA 3 30",
          "UNTR 1 10",
        ])
      })
  )

  it.effect(
    "a delta heard before the day load answers isn't lost or doubled by it",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore
        store.watch([UNTR])
        store.apply(snapshot, true)
        store.apply(delta(UNTR, "09:01", [sweep(2, "09:01:10", 25)]), false)
        // The load was read before the delta's regroup.
        answerAll(store, {
          UNTR: [sweep(1, "09:00:05", 10), sweep(2, "09:01:10", 20)],
        })
        expect(shown(store)).toStrictEqual(["UNTR 2 25", "UNTR 1 10"])
      })
  )

  it.effect("an auction match, which has no side, adds no row", () =>
    Effect.gen(function* () {
      const store = yield* makeStore
      store.watch([UNTR])
      store.apply(snapshot, true)
      answerAll(store, {
        UNTR: [
          { ...sweep(1, "08:58:00", 54), side: "none" },
          sweep(2, "09:00:05", 10),
        ],
      })
      expect(shown(store)).toStrictEqual(["UNTR 2 10"])
    })
  )

  it.effect("a delta's sweeps of a code not watched add no rows", () =>
    Effect.gen(function* () {
      const store = yield* makeStore
      store.watch([UNTR])
      store.apply(snapshot, true)
      answerAll(store, {})
      store.apply(delta(BBCA, "09:01", [sweep(2, "09:01:10", 25)]), false)
      expect(shown(store)).toStrictEqual([])
    })
  )

  it.effect("it keeps the newest 500 rows", () =>
    Effect.gen(function* () {
      const store = yield* makeStore
      store.watch([UNTR])
      store.apply(snapshot, true)
      answerAll(store, {
        UNTR: Array.from({ length: 501 }, (_, index) =>
          sweep(
            index + 1,
            `09:${String(Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}`,
            1
          )
        ),
      })
      const rows = shown(store)
      expect(rows).toHaveLength(500)
      expect(rows[0]).toBe("UNTR 501 1")
      expect(rows.at(-1)).toBe("UNTR 2 1")
    })
  )

  it.effect(
    "Big only keeps only Big trades, from a day load and from deltas alike",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore
        store.watch([UNTR, BBCA])
        store.apply(snapshot, true)
        // Rp1 B is 10,000 lots at Rp1,000: Big; one lot less is not.
        answerAll(store, {
          UNTR: [sweep(1, "09:00:05", 10_000), sweep(2, "09:00:10", 9_999)],
          BBCA: [sweep(3, "09:00:15", 12_000)],
        })
        store.apply(
          delta(UNTR, "09:01", [
            sweep(4, "09:01:05", 20_000),
            sweep(5, "09:01:10", 5),
          ]),
          false
        )
        expect(shown(store, true)).toStrictEqual([
          "UNTR 4 20000",
          "BBCA 3 12000",
          "UNTR 1 10000",
        ])
        expect(shown(store)).toStrictEqual([
          "UNTR 5 5",
          "UNTR 4 20000",
          "BBCA 3 12000",
          "UNTR 2 9999",
          "UNTR 1 10000",
        ])
      })
  )

  it.effect("Big only keeps the newest 500 Big trades", () =>
    Effect.gen(function* () {
      const store = yield* makeStore
      store.watch([UNTR])
      store.apply(snapshot, true)
      // 600 sweeps, every other one Big: the oldest Big trade still shows.
      answerAll(store, {
        UNTR: Array.from({ length: 600 }, (_, index) =>
          sweep(
            index + 1,
            `09:${String(Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}`,
            index % 2 === 0 ? 10_000 : 1
          )
        ),
      })
      const rows = shown(store, true)
      expect(rows).toHaveLength(300)
      expect(rows.at(-1)).toBe("UNTR 1 10000")
    })
  )

  it.effect(
    "a code added to the watchlist loads its day; a removed code's rows leave",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore
        store.watch([UNTR])
        store.apply(snapshot, true)
        answerAll(store, { UNTR: [sweep(1, "09:00:05", 10)] })
        store.watch([UNTR, BBCA])
        expect(store.awaiting().map((load) => load.code)).toStrictEqual([BBCA])
        answerAll(store, { BBCA: [sweep(3, "09:00:30", 30)] })
        expect(shown(store)).toStrictEqual(["BBCA 3 30", "UNTR 1 10"])
        store.watch([BBCA])
        expect(shown(store)).toStrictEqual(["BBCA 3 30"])
        // A late answer for the removed code shows nothing.
        store.answer(
          { code: UNTR, ask: 1 },
          { code: UNTR, sweeps: [sweep(1, "09:00:05", 10)] }
        )
        expect(shown(store)).toStrictEqual(["BBCA 3 30"])
      })
  )

  it.effect(
    "an answer to an older ask is dropped, so a reconnect's reload wins",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore
        store.watch([UNTR])
        const [first] = store.awaiting()
        store.apply(snapshot, true)
        answerAll(store, { UNTR: [sweep(1, "09:00:05", 10)] })
        if (first !== undefined)
          store.answer(first, { code: UNTR, sweeps: [sweep(9, "09:05:00", 9)] })
        expect(shown(store)).toStrictEqual(["UNTR 1 10"])
      })
  )

  it.effect("an index adds no rows and awaits no load", () =>
    Effect.gen(function* () {
      const store = yield* makeStore
      store.watch([IHSG])
      store.apply(snapshot, true)
      expect(store.awaiting()).toStrictEqual([])
      expect(store.watching()).toBe(0)
    })
  )

  it.effect(
    "a listener hears each change, and rows stay the same list until one, with Big only or without",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore
        let heard = 0
        store.subscribe(() => (heard += 1))
        store.watch([UNTR])
        answerAll(store, { UNTR: [sweep(1, "09:00:05", 10)] })
        const rows = store.rows(false)
        const big = store.rows(true)
        // Each flag keeps its own list: asking for one keeps the other.
        expect(store.rows(false)).toBe(rows)
        expect(store.rows(true)).toBe(big)
        expect(heard).toBeGreaterThan(0)
        const before = heard
        store.apply(delta(UNTR, "09:01", [sweep(2, "09:01:10", 25)]), false)
        expect(heard).toBe(before + 1)
        expect(store.rows(false)).not.toBe(rows)
      })
  )

  it.effect(
    "a live standout row shows its level; a non-standout row shows none",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore
        store.watch([UNTR, BBCA])
        store.hear(snapshot)
        answerAll(store, {
          UNTR: [sweep(1, "09:00:05", 10), sweep(2, "09:01:10", 20)],
          BBCA: [sweep(3, "09:00:30", 30)],
        })
        store.hear({
          ...delta(UNTR, "09:01", [sweep(2, "09:01:10", 20)]),
          standoutSweeps: [
            {
              code: UNTR,
              level: 5,
              sweep: { ...sweep(2, "09:01:10", 20), side: "buy" },
            },
            // Another code's trade 1: UNTR's trade 1 isn't a standout.
            {
              code: BBCA,
              level: 1,
              sweep: { ...sweep(1, "09:00:05", 10), side: "buy" },
            },
          ],
        })
        expect(levels(store)).toStrictEqual([
          "UNTR 2 5",
          "BBCA 3 none",
          "UNTR 1 none",
        ])
        // A reconnect keeps the level the page heard.
        store.hear(snapshot)
        expect(levels(store)).toStrictEqual([
          "UNTR 2 5",
          "BBCA 3 none",
          "UNTR 1 none",
        ])
      })
  )

  it.effect(
    "a sweep alert of a watchlist code marks its row; reconnecting keeps it",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore
        store.watch([UNTR])
        store.hear(snapshot)
        answerAll(store, {
          UNTR: [sweep(1, "09:00:05", 10), sweep(4, "09:01:10", 90)],
        })
        store.hear({
          ...delta(UNTR, "09:01", [sweep(4, "09:01:10", 90)]),
          sweepAlerts: [
            {
              code: UNTR,
              side: "buy",
              lots: 90,
              tradeNumbers: [TradeNumber.make("4"), TradeNumber.make("5")],
            },
            // Another code's trade 1.
            {
              code: BBCA,
              side: "sell",
              lots: 10,
              tradeNumbers: [TradeNumber.make("1")],
            },
          ],
        })
        expect(alerts(store)).toStrictEqual(["UNTR 4 buy", "UNTR 1 none"])
        // A restarted object's snapshot holds no alerts, and its reload
        // brings the sweep back: the mark stays.
        store.hear(snapshot)
        answerAll(store, {
          UNTR: [sweep(1, "09:00:05", 10), sweep(4, "09:01:10", 90)],
        })
        expect(alerts(store)).toStrictEqual(["UNTR 4 buy", "UNTR 1 none"])
      })
  )

  it.effect("a snapshot's sweep alerts mark rows too", () =>
    Effect.gen(function* () {
      const store = yield* makeStore
      store.watch([UNTR])
      store.hear({
        ...snapshot,
        sweepAlerts: [
          {
            code: UNTR,
            side: "sell",
            lots: 10,
            tradeNumbers: [TradeNumber.make("1")],
          },
        ],
      })
      answerAll(store, { UNTR: [sweep(1, "09:00:05", 10)] })
      expect(alerts(store)).toStrictEqual(["UNTR 1 sell"])
    })
  )

  it.effect(
    "a re-Select's snapshot loads no code again, but an added code's and a reconnect's do",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore
        store.watch([UNTR])
        store.apply(snapshot, true)
        answerAll(store, { UNTR: [sweep(1, "09:00:05", 10)] })
        // A code click re-Selects: UNTR's day is already here.
        store.apply(snapshot, false)
        expect(store.awaiting()).toStrictEqual([])
        expect(shown(store)).toStrictEqual(["UNTR 1 10"])
        // A watchlist change re-Selects: only the added code loads, again
        // after the snapshot, since its deltas start only once the server
        // heard the Select.
        store.watch([UNTR, BBCA])
        answerAll(store, { BBCA: [sweep(3, "09:00:30", 30)] })
        store.apply(snapshot, false)
        expect(store.awaiting().map((load) => load.code)).toStrictEqual([BBCA])
        answerAll(store, { BBCA: [sweep(3, "09:00:30", 30)] })
        store.apply(snapshot, false)
        expect(store.awaiting()).toStrictEqual([])
        // A reconnect may have missed deltas: every code loads again.
        store.apply(snapshot, true)
        expect(store.awaiting().map((load) => load.code)).toStrictEqual([
          UNTR,
          BBCA,
        ])
      })
  )

  it.effect(
    "a recorded day lists the rows up to its cursor, the newest 500, with no level",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore
        // A recorded day hears no snapshot: the loads are the day.
        store.watch([UNTR])
        const day = Array.from({ length: 600 }, (_, index) =>
          sweep(
            index + 1,
            `09:${String(Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}`,
            1
          )
        )
        answerAll(store, { UNTR: day })
        const at = DateTime.toEpochMillis(
          DateTime.makeUnsafe("2026-11-09T09:09:29+07:00")
        )
        const rows = store.rows(false, at)
        expect(rows).toHaveLength(500)
        // 09:09:29 is sweep 570's second.
        expect(rows[0]).toStrictEqual({
          code: UNTR,
          sweep: day[569],
          level: undefined,
          alert: undefined,
        })
        expect(rows.at(-1)?.sweep).toBe(day[70])
        expect(store.rows(false, at)).toBe(rows)
        expect(store.rows(false)).toHaveLength(500)
        expect(store.rows(false)[0]?.sweep).toBe(day[599])
      })
  )

  it.effect(
    "a store hears the page's standout store until its last listener leaves",
    () =>
      Effect.gen(function* () {
        const standouts = yield* makeStandoutStore
        // The store's subscriptions to `standouts` still open.
        let hearing = 0
        const store = yield* makeWatchlistSweepsStore({
          level: standouts.level,
          subscribe: (listener) => {
            hearing += 1
            const stop = standouts.subscribe(listener)
            return () => {
              hearing -= 1
              stop()
            }
          },
        })
        expect(hearing).toBe(0)
        const unsubscribe = store.subscribe(() => {})
        const again = store.subscribe(() => {})
        expect(hearing).toBe(1)
        unsubscribe()
        expect(hearing).toBe(1)
        again()
        // A store the page left behind, on a day change, hears nothing.
        expect(hearing).toBe(0)
      })
  )

  it.effect(
    "a level the page hears while nothing reads the store shows on its row",
    () =>
      Effect.gen(function* () {
        const standouts = yield* makeStandoutStore
        const store = yield* makeWatchlistSweepsStore(standouts)
        store.watch([UNTR])
        store.apply(delta(UNTR, "09:00", [sweep(1, "09:00:05", 10)]), false)
        const stop = store.subscribe(() => {})
        expect(levels(store)).toStrictEqual(["UNTR 1 none"])
        stop()
        standouts.apply({
          _tag: "Delta",
          at: DateTime.makeUnsafe("2026-11-09T09:00:30+07:00"),
          tape: [],
          candles: [],
          standoutSweeps: [
            {
              code: UNTR,
              level: 5,
              sweep: { ...sweep(1, "09:00:05", 10), side: "buy" },
            },
          ],
        })
        store.subscribe(() => {})
        expect(levels(store)).toStrictEqual(["UNTR 1 5"])
      })
  )
})
