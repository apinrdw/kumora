import type { Answered } from "@workspace/client"
import {
  IHSG,
  StockCode,
  TradeNumber,
  ViewerProtocolVersion,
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
const TLKM = StockCode.make("TLKM")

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

// What a snapshot answers: a Select naming `codes`, as the first snapshot
// on its socket or a later one.
const answering = (
  first: boolean,
  codes: ReadonlyArray<StockCode>
): Answered => ({
  first,
  select: {
    _tag: "Select",
    protocolVersion: ViewerProtocolVersion,
    selected: codes[0] ?? IHSG,
    watchlist: codes,
  },
})

// A socket's first snapshot, its Select naming every code the tests watch.
const OPENED = answering(true, [UNTR, BBCA, TLKM, IHSG])

// A Watchlist sweeps store over a live page's standout store, which the
// page feeds each message too (`hear`).
const makeStore = Effect.map(makeStandoutStore, (standouts) => {
  const store = Effect.runSync(makeWatchlistSweepsStore(standouts))
  return {
    ...store,
    // A snapshot heard here is its socket's first, as on a reconnect.
    hear: (message: ViewerDown) => {
      standouts.apply(message)
      store.apply(message, message._tag === "Snapshot" ? OPENED : undefined)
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

// A row as the random test compares them: "CODE first-trade lots".
const asShown = (row: { code: StockCode; sweep: Sweep }) =>
  `${row.code} ${row.sweep.firstTrade} ${row.sweep.lots}`

const RANDOM_CODES = [UNTR, BBCA, TLKM]
const MINUTES = ["09:00", "09:01", "09:02", "09:03"]

// A seeded source of numbers in [0, 1).
const random = (seed: number) => {
  let state = seed
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return state / 2_147_483_648
  }
}

// Trade numbers the random sweeps take, rising, each used once.
let lastTrade = 0

// A minute's sweeps: a few, at random seconds, sides and sizes, half of
// them Big.
const randomMinute = (next: () => number, minute: string) =>
  Array.from({ length: Math.floor(next() * 4) }, () => ({
    ...sweep(
      (lastTrade += 1 + Math.floor(next() * 3)),
      `${minute}:${String(Math.floor(next() * 60)).padStart(2, "0")}`,
      next() < 0.5
        ? 10_000 + Math.floor(next() * 5)
        : 1 + Math.floor(next() * 50)
    ),
    side: (["buy", "sell", "none"] as const)[Math.floor(next() * 3)]!,
  }))

// A day load's minutes: some of MINUTES, each random.
const randomDay = (next: () => number) =>
  new Map(
    MINUTES.filter(() => next() < 0.5).map(
      (minute) => [minute, randomMinute(next, minute)] as const
    )
  )

// A random second within MINUTES, in epoch ms.
const randomAt = (next: () => number) =>
  DateTime.toEpochMillis(
    DateTime.makeUnsafe(
      `2026-11-09T09:0${Math.floor(next() * 4)}:${String(Math.floor(next() * 60)).padStart(2, "0")}+07:00`
    )
  )

// What Watchlist sweeps lists, worked out apart from the store: each
// watched code's minutes as last answered and as carried since the snapshot
// that last asked for its day, the carried copy shown; every shown sweep
// with a side up to `at`, sorted newest first and cut at 500. A snapshot
// asks for a code's day when its Select names the code and the snapshot
// before it didn't, or when it is its socket's first.
const reference = () => {
  const answered = new Map<StockCode, Map<string, ReadonlyArray<Sweep>>>()
  const carried = new Map<StockCode, Map<string, ReadonlyArray<Sweep>>>()
  const acknowledged = new Set<StockCode>()
  let watched: ReadonlyArray<StockCode> = []
  const shownSweeps = () =>
    watched.flatMap((code) =>
      [
        ...new Map([
          ...(answered.get(code) ?? []),
          ...(carried.get(code) ?? []),
        ]).values(),
      ].flatMap((sweeps) => sweeps.map((held) => ({ code, sweep: held })))
    )
  return {
    watch: (codes: ReadonlyArray<StockCode>) => {
      watched = codes
      for (const code of RANDOM_CODES)
        if (!codes.includes(code)) {
          answered.delete(code)
          carried.delete(code)
          acknowledged.delete(code)
        }
    },
    snapshot: (first: boolean, named: ReadonlyArray<StockCode>) => {
      for (const code of watched) {
        const known = acknowledged.has(code) && !first
        acknowledged.delete(code)
        if (!named.includes(code)) continue
        acknowledged.add(code)
        if (known) continue
        answered.set(
          code,
          new Map([...(answered.get(code) ?? []), ...(carried.get(code) ?? [])])
        )
        carried.delete(code)
      }
    },
    answer: (code: StockCode, day: Map<string, ReadonlyArray<Sweep>>) =>
      void answered.set(code, day),
    carry: (code: StockCode, minute: string, sweeps: ReadonlyArray<Sweep>) => {
      if (watched.includes(code))
        carried.set(code, (carried.get(code) ?? new Map()).set(minute, sweeps))
    },
    rows: (bigOnly: boolean, at: number) =>
      shownSweeps()
        .filter(
          ({ sweep: held }) =>
            held.side !== "none" &&
            (!bigOnly || held.value >= 1_000_000_000) &&
            DateTime.toEpochMillis(held.time) <= at
        )
        .sort(
          (a, b) =>
            DateTime.toEpochMillis(b.sweep.time) -
              DateTime.toEpochMillis(a.sweep.time) ||
            Number(b.sweep.firstTrade) - Number(a.sweep.firstTrade)
        )
        .slice(0, 500)
        .map(asShown),
  }
}

describe("Watchlist sweeps", () => {
  it.effect(
    "a code's day load and its deltas join, each sweep once, newest first",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore
        store.watch([UNTR, BBCA])
        store.apply(snapshot, OPENED)
        answerAll(store, {
          UNTR: [sweep(1, "09:00:05", 10), sweep(2, "09:01:10", 20)],
          BBCA: [sweep(3, "09:00:30", 30)],
        })
        // 09:01 regrouped: its sweep grew, and a new one joined it.
        store.apply(
          delta(UNTR, "09:01", [
            sweep(2, "09:01:10", 25),
            sweep(4, "09:01:40", 5),
          ])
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
        store.apply(snapshot, OPENED)
        store.apply(delta(UNTR, "09:01", [sweep(2, "09:01:10", 25)]))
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
      store.apply(snapshot, OPENED)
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
      store.apply(snapshot, OPENED)
      answerAll(store, {})
      store.apply(delta(BBCA, "09:01", [sweep(2, "09:01:10", 25)]))
      expect(shown(store)).toStrictEqual([])
    })
  )

  it.effect("it keeps the newest 500 rows", () =>
    Effect.gen(function* () {
      const store = yield* makeStore
      store.watch([UNTR])
      store.apply(snapshot, OPENED)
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
        store.apply(snapshot, OPENED)
        // Rp1 B is 10,000 lots at Rp1,000: Big; one lot less is not.
        answerAll(store, {
          UNTR: [sweep(1, "09:00:05", 10_000), sweep(2, "09:00:10", 9_999)],
          BBCA: [sweep(3, "09:00:15", 12_000)],
        })
        store.apply(
          delta(UNTR, "09:01", [
            sweep(4, "09:01:05", 20_000),
            sweep(5, "09:01:10", 5),
          ])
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
      store.apply(snapshot, OPENED)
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
        store.apply(snapshot, OPENED)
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
        store.apply(snapshot, OPENED)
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
      store.apply(snapshot, OPENED)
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
        store.apply(delta(UNTR, "09:01", [sweep(2, "09:01:10", 25)]))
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
    "a snapshot loads a code's day again only when it is the first to answer a Select naming the code",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore
        const awaited = () => store.awaiting().map((load) => load.code)
        store.watch([UNTR])
        store.apply(snapshot, answering(true, [UNTR]))
        answerAll(store, { UNTR: [sweep(1, "09:00:05", 10)] })
        // A code click re-Selects: UNTR's day is already here.
        store.apply(snapshot, answering(false, [UNTR]))
        expect(awaited()).toStrictEqual([])
        expect(shown(store)).toStrictEqual(["UNTR 1 10"])
        // BBCA joins the watchlist while that Select's answer is on its
        // way: the snapshot names UNTR alone and says nothing of BBCA.
        store.watch([UNTR, BBCA])
        answerAll(store, {})
        store.apply(snapshot, answering(false, [UNTR]))
        expect(awaited()).toStrictEqual([])
        // The snapshot answering BBCA's own Select: the object sends its
        // sweeps from here on, and those since its first load are in no
        // delta.
        store.apply(snapshot, answering(false, [UNTR, BBCA]))
        expect(awaited()).toStrictEqual([BBCA])
        answerAll(store, { BBCA: [sweep(3, "09:00:30", 30)] })
        expect(shown(store)).toStrictEqual(["BBCA 3 30", "UNTR 1 10"])
        store.apply(snapshot, answering(false, [UNTR, BBCA]))
        expect(awaited()).toStrictEqual([])
        // A reconnect may have missed deltas: every code loads again.
        store.apply(snapshot, answering(true, [UNTR, BBCA]))
        expect(awaited()).toStrictEqual([UNTR, BBCA])
      })
  )

  it.effect(
    "a socket's first snapshot loads only the codes its Select names, the rest once a snapshot names them",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore
        const awaited = () => store.awaiting().map((load) => load.code)
        store.watch([UNTR, BBCA])
        answerAll(store, {})
        // The socket reopened with a Select sent before BBCA was watched.
        store.apply(snapshot, answering(true, [UNTR]))
        expect(awaited()).toStrictEqual([UNTR])
        answerAll(store, {})
        store.apply(snapshot, answering(false, [UNTR, BBCA]))
        expect(awaited()).toStrictEqual([BBCA])
      })
  )

  it.effect(
    "a code removed and watched again loads again once a snapshot names it, not on the removal's",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore
        const awaited = () => store.awaiting().map((load) => load.code)
        store.watch([UNTR, BBCA])
        store.apply(snapshot, answering(true, [UNTR, BBCA]))
        answerAll(store, {})
        store.watch([UNTR])
        store.watch([UNTR, BBCA])
        answerAll(store, {})
        // The removal's snapshot: the object stops sending BBCA's sweeps.
        store.apply(snapshot, answering(false, [UNTR]))
        expect(awaited()).toStrictEqual([])
        store.apply(snapshot, answering(false, [UNTR, BBCA]))
        expect(awaited()).toStrictEqual([BBCA])
      })
  )

  it.effect(
    "a code a snapshot left unnamed loads again once a snapshot names it",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore
        const awaited = () => store.awaiting().map((load) => load.code)
        store.watch([UNTR, BBCA])
        store.apply(snapshot, answering(true, [UNTR, BBCA]))
        answerAll(store, {})
        store.apply(snapshot, answering(false, [UNTR]))
        expect(awaited()).toStrictEqual([])
        store.apply(snapshot, answering(false, [UNTR, BBCA]))
        expect(awaited()).toStrictEqual([BBCA])
      })
  )

  it.effect(
    "a Select names its selected code too, and a snapshot answering none names no code",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore
        const awaited = () => store.awaiting().map((load) => load.code)
        store.watch([UNTR, BBCA])
        answerAll(store, {})
        store.apply(snapshot)
        expect(awaited()).toStrictEqual([])
        // BBCA selected, and a watchlist sent before BBCA joined it.
        store.apply(snapshot, {
          first: false,
          select: { ...answering(false, [UNTR]).select, selected: BBCA },
        })
        expect(awaited()).toStrictEqual([UNTR, BBCA])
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
          heldUpTo: standouts.heldUpTo,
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
        store.apply(delta(UNTR, "09:00", [sweep(1, "09:00:05", 10)]))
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

  it.effect(
    "a change costs what it touches: a read after it joins a level for no more than the rows it lists",
    () =>
      Effect.gen(function* () {
        const standouts = yield* makeStandoutStore
        // How many sweeps the store looked up a level for.
        let looked = 0
        const store = yield* makeWatchlistSweepsStore({
          level: (code, looking) => {
            looked += 1
            return standouts.level(code, looking)
          },
          heldUpTo: standouts.heldUpTo,
          subscribe: standouts.subscribe,
        })
        store.watch([UNTR, BBCA])
        store.apply(snapshot, OPENED)
        // A long day: 5,000 sweeps of each code, one a second.
        const day = (from: number) =>
          Array.from({ length: 5_000 }, (_, index) =>
            sweep(
              from + index,
              `${String(9 + Math.floor(index / 3600)).padStart(2, "0")}:${String(Math.floor(index / 60) % 60).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}`,
              index % 2 === 0 ? 10_000 : 1
            )
          )
        answerAll(store, { UNTR: day(1), BBCA: day(10_001) })
        store.subscribe(() => {})
        for (const bigOnly of [false, true]) {
          looked = 0
          expect(store.rows(bigOnly)).toHaveLength(500)
          expect(looked).toBeLessThanOrEqual(500)
        }
        // Each delta then costs a read of the rows it lists, not the day's.
        for (let minute = 0; minute < 20; minute++) {
          store.apply(
            delta(UNTR, `10:${String(30 + minute).padStart(2, "0")}`, [
              sweep(
                20_001 + minute,
                `10:${String(30 + minute).padStart(2, "0")}:01`,
                10_000
              ),
            ])
          )
          looked = 0
          expect(store.rows(false)[0]?.sweep.firstTrade).toBe(
            String(20_001 + minute)
          )
          expect(store.rows(true)[0]?.sweep.firstTrade).toBe(
            String(20_001 + minute)
          )
          expect(looked).toBeLessThanOrEqual(1_000)
        }
      })
  )

  it.effect(
    "a delta that replaces a minute's sweeps drops the ones it no longer holds",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore
        store.watch([UNTR])
        store.apply(snapshot, OPENED)
        answerAll(store, {
          UNTR: [sweep(1, "09:00:05", 10_000), sweep(2, "09:00:10", 10)],
        })
        // 09:00 regrouped into one sweep; then a later delta empties it.
        store.apply(delta(UNTR, "09:00", [sweep(1, "09:00:05", 10_010)]))
        expect(shown(store)).toStrictEqual(["UNTR 1 10010"])
        expect(shown(store, true)).toStrictEqual(["UNTR 1 10010"])
        store.apply(delta(UNTR, "09:00", []))
        expect(shown(store)).toStrictEqual([])
        expect(shown(store, true)).toStrictEqual([])
      })
  )

  it.effect(
    "whatever the loads, deltas, snapshots and watchlist changes, the rows are every shown sweep sorted newest first and cut",
    () =>
      Effect.gen(function* () {
        for (let seed = 1; seed <= 40; seed++) {
          const next = random(seed)
          const pick = (below: number) => Math.floor(next() * below)
          const store = yield* makeStore
          const model = reference()
          for (let step = 0; step < 60; step++) {
            const code = RANDOM_CODES[pick(RANDOM_CODES.length)]!
            const roll = pick(10)
            if (roll === 0) {
              const watched = RANDOM_CODES.filter(() => pick(3) > 0)
              store.watch(watched)
              model.watch(watched)
            } else if (roll === 1) {
              // A snapshot, a socket's first or a later one, answering a
              // Select that names some of the codes.
              const first = pick(2) === 0
              const named = RANDOM_CODES.filter(() => pick(3) > 0)
              store.apply(snapshot, answering(first, named))
              model.snapshot(first, named)
            } else if (roll <= 4) {
              const day = randomDay(next)
              for (const load of store.awaiting())
                if (load.code === code) {
                  store.answer(load, { code, sweeps: [...day.values()].flat() })
                  model.answer(code, day)
                }
            } else {
              const minute = MINUTES[pick(MINUTES.length)]!
              const sweeps = randomMinute(next, minute)
              store.apply(delta(code, minute, sweeps))
              model.carry(code, minute, sweeps)
            }
            const at = pick(2) === 0 ? Number.POSITIVE_INFINITY : randomAt(next)
            for (const bigOnly of [false, true])
              expect(
                store.rows(bigOnly, at).map(asShown),
                `seed ${seed} step ${step}`
              ).toStrictEqual(model.rows(bigOnly, at))
          }
        }
      }),
    { timeout: 20_000 }
  )
})
