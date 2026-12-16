import {
  makeDayStateStore as makeKeyedStore,
  selectDayState,
  type DayStateSnapshot,
  type DayStateStore as KeyedStore,
  type DayStateUpdate,
} from "@workspace/client"
import type {
  BookFigures,
  DayState,
  StockCode,
  ViewerDown,
} from "@workspace/relay"
import { Effect, Queue, Stream } from "effect"
import { useSyncExternalStore } from "react"

// A code's Day state, or undefined once a snapshot or the cursor dropped it.
export type HeldDayState = DayState | undefined

// A code's book figures, or undefined once a snapshot, a delta or the cursor
// dropped them.
type HeldBookFigures = BookFigures | undefined

// One kind of figures by code in @workspace/client's keyed store, fed from
// the page's own changes, queued: the queue keeps what arrives before the
// first row subscribes, and nothing drains it during SSR. A replacement
// drops every code it doesn't carry. The keyed store was built for Day state
// and names any code's value `dayState`, book figures included.
const makeCodeStore = Effect.fnUntraced(function* <
  A extends { readonly code: StockCode },
>() {
  const changes = yield* Queue.unbounded<DayStateUpdate<A | undefined>>()
  const store = yield* makeKeyedStore({
    source: Stream.fromQueue(changes),
    initial: new Map<StockCode, A | undefined>(),
  })
  // The codes that hold figures once every queued change has applied, so a
  // replacement knows which codes to drop.
  let held = new Set<StockCode>()
  const offer = (updates: ReadonlyArray<DayStateUpdate<A | undefined>>) =>
    void Queue.offerAllUnsafe(changes, updates)
  const replace = (all: ReadonlyArray<A>) => {
    const arriving = new Set(all.map((each) => each.code))
    const dropped = [...held].filter((code) => !arriving.has(code))
    held = arriving
    offer([
      ...all.map((each) => ({ code: each.code, dayState: each })),
      ...dropped.map((code) => ({ code, dayState: undefined })),
    ])
  }
  const update = (some: ReadonlyArray<A>) => {
    for (const each of some) held.add(each.code)
    offer(some.map((each) => ({ code: each.code, dayState: each })))
  }
  const drop = (codes: ReadonlyArray<StockCode>) => {
    for (const code of codes) held.delete(code)
    offer(codes.map((code) => ({ code, dayState: undefined })))
  }
  return { store, replace, update, drop }
})

// The Day state and book figures of each code the page watches, each in
// @workspace/client's keyed store: a watchlist row re-renders only when its
// own code changes, at most once a frame. Their source is the page's own
// changes: the viewer socket's messages (`apply`) and a recorded day's rows
// at the cursor (`replace`).
export interface DayStateStore extends KeyedStore<HeldDayState> {
  // A snapshot replaces every code's state and figures; a delta's replace
  // theirs, and the figures it drops go.
  readonly apply: (message: ViewerDown) => void
  // Every code's state and figures at once: a recorded day's rows at the
  // cursor. Figures left out are dropped.
  readonly replace: (
    states: ReadonlyArray<DayState>,
    figures?: ReadonlyArray<BookFigures>
  ) => void
  readonly figures: KeyedStore<HeldBookFigures>
}

// Its server snapshot is empty: the page's route loader has no Day state to
// give it (market-live.tsx says why).
export const makeDayStateStore = Effect.fnUntraced(function* () {
  const states = yield* makeCodeStore<DayState>()
  const figures = yield* makeCodeStore<BookFigures>()
  const marketLive: DayStateStore = {
    ...states.store,
    apply: (message) => {
      if (message._tag === "Snapshot") {
        states.replace(message.dayStates ?? [])
        figures.replace(message.bookFigures ?? [])
        return
      }
      states.update(message.dayStates ?? [])
      figures.update(message.bookFigures ?? [])
      figures.drop(message.droppedBookFigures ?? [])
    },
    replace: (all, bookFigures = []) => {
      states.replace(all)
      figures.replace(bookFigures)
    },
    figures: figures.store,
  }
  return marketLive
})

// Whether any code's figures are Ajaib's fallback.
const isFallback = Effect.fnUntraced(function* (
  snapshot: DayStateSnapshot<HeldDayState>
) {
  for (const state of snapshot.values())
    if (state?.provenance === "Ajaib") return true
  return false
})

// One code's Day state; undefined while it has no figures yet.
export function useDayState(store: DayStateStore, code: StockCode) {
  return useSyncExternalStore(
    store.subscribe,
    () => Effect.runSync(selectDayState(store.getSnapshot(), code)),
    () => Effect.runSync(selectDayState(store.getServerSnapshot(), code))
  )
}

// Whether the watchlist's figures are Ajaib's fallback.
export function useDayStateFallback(store: DayStateStore) {
  return useSyncExternalStore(
    store.subscribe,
    () => Effect.runSync(isFallback(store.getSnapshot())),
    () => Effect.runSync(isFallback(store.getServerSnapshot()))
  )
}

// One code's book figures; undefined while it has none.
export function useBookFigures(store: DayStateStore, code: StockCode) {
  return useSyncExternalStore(
    store.figures.subscribe,
    () => Effect.runSync(selectDayState(store.figures.getSnapshot(), code)),
    () =>
      Effect.runSync(selectDayState(store.figures.getServerSnapshot(), code))
  )
}
