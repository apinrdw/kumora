import {
  makeCodeStore,
  selectCode,
  type CodeSnapshot,
  type CodeStore,
  type CodeUpdate,
} from "@workspace/client"
import type { DayState, StockCode, ViewerDown } from "@workspace/relay"
import { Effect, Queue, Stream } from "effect"
import { useSyncExternalStore } from "react"

// A code's Day state, or undefined once a snapshot or the cursor dropped it.
export type HeldDayState = DayState | undefined

// One kind of figures by code in @workspace/client's code store, fed from
// the page's own changes, queued: the queue keeps what arrives before the
// first row subscribes, and nothing drains it during SSR. A replacement
// drops every code it doesn't carry.
export const makeQueuedStore = Effect.fnUntraced(function* <
  A extends { readonly code: StockCode },
>() {
  const changes = yield* Queue.unbounded<CodeUpdate<A | undefined>>()
  const store = yield* makeCodeStore({
    source: Stream.fromQueue(changes),
    initial: new Map<StockCode, A | undefined>(),
  })
  // The codes that hold figures once every queued change has applied, so a
  // replacement knows which codes to drop.
  let held = new Set<StockCode>()
  const offer = (updates: ReadonlyArray<CodeUpdate<A | undefined>>) =>
    void Queue.offerAllUnsafe(changes, updates)
  const replace = (all: ReadonlyArray<A>) => {
    const arriving = new Set(all.map((each) => each.code))
    const dropped = [...held].filter((code) => !arriving.has(code))
    held = arriving
    offer([
      ...all.map((each) => ({ code: each.code, value: each })),
      ...dropped.map((code) => ({ code, value: undefined })),
    ])
  }
  const update = (some: ReadonlyArray<A>) => {
    for (const each of some) held.add(each.code)
    offer(some.map((each) => ({ code: each.code, value: each })))
  }
  const drop = (codes: ReadonlyArray<StockCode>) => {
    for (const code of codes) held.delete(code)
    offer(codes.map((code) => ({ code, value: undefined })))
  }
  return { store, replace, update, drop }
})

// The Day state of each code the page watches, in @workspace/client's code
// store: a watchlist row re-renders only when its own code changes, at most
// once a frame. Its source is the page's own changes: the viewer socket's
// messages (`apply`) and a recorded day's rows at the cursor (`replace`).
export interface DayStateStore extends CodeStore<HeldDayState> {
  // A snapshot replaces every code's state; a delta's replace theirs.
  readonly apply: (message: ViewerDown) => void
  // Every code's state at once: a recorded day's rows at the cursor.
  readonly replace: (states: ReadonlyArray<DayState>) => void
}

// Its server snapshot is empty: the page's route loader has no Day state to
// give it (selected-code-day.tsx says why).
export const makeDayStateStore = Effect.fnUntraced(function* () {
  const states = yield* makeQueuedStore<DayState>()
  const marketLive: DayStateStore = {
    ...states.store,
    apply: (message) => {
      if (message._tag === "Snapshot") states.replace(message.dayStates ?? [])
      else states.update(message.dayStates ?? [])
    },
    replace: states.replace,
  }
  return marketLive
})

// Whether any code's figures are Ajaib's fallback.
const isFallback = Effect.fnUntraced(function* (
  snapshot: CodeSnapshot<HeldDayState>
) {
  for (const state of snapshot.values())
    if (state?.provenance === "Ajaib") return true
  return false
})

// One code's Day state; undefined while it has no figures yet.
export function useDayState(store: DayStateStore, code: StockCode) {
  return useSyncExternalStore(
    store.subscribe,
    () => Effect.runSync(selectCode(store.getSnapshot(), code)),
    () => Effect.runSync(selectCode(store.getServerSnapshot(), code))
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
