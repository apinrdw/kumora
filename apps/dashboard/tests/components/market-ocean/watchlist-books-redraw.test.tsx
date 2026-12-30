// @vitest-environment happy-dom
// Market Ocean's watchlist on @workspace/client's Day state store: which
// watched books an update re-renders, and what the server renders.
import { describe, expect, it } from "@effect/vitest"
import { FrameScheduler } from "@workspace/client"
import { manualFrames } from "@workspace/client/testing"
import { StockCode, type DayState, type ViewerDown } from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { act, useSyncExternalStore } from "react"
import { createRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { vi } from "vitest"

import { makeBookFiguresStore } from "@/components/market-live/book-figures-store"
import { makeBookReadingsStore } from "@/components/market-live/book-readings-store"
import {
  makeDayStateStore,
  type DayStateStore,
} from "@/components/market-live/day-state-store"
import { makeWatchedBooksStore } from "@/components/market-live/watched-books-store"
import { WatchlistBooks } from "@/components/market-ocean/watchlist-books"
import type * as Format from "@/lib/format"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

// A watched book with a Day state formats its prices as it renders, so the
// prices formatted say which watched books rendered.
const priced = vi.hoisted((): Array<number> => [])
vi.mock("@/lib/format", (importOriginal) =>
  importOriginal<typeof Format>().then((actual) => ({
    ...actual,
    price: (n: number) => {
      priced.push(n)
      return actual.price(n)
    },
  }))
)

const BBCA = StockCode.make("BBCA")
const TLKM = StockCode.make("TLKM")
const ASII = StockCode.make("ASII")
const CODES = [BBCA, TLKM, ASII]

// A Day state whose every price is `last`, so a price names its code.
const stateOf = (code: StockCode, last: number): DayState => ({
  code,
  last,
  change: { amount: 10, percent: 0.5 },
  open: last,
  high: last,
  low: last,
  volume: 1_000,
  value: 3_000,
  frequency: 10,
  asOf: DateTime.makeUnsafe("2026-11-09T09:00:00+07:00"),
  provenance: "Stockbit",
})

const INITIAL = [
  stateOf(BBCA, 9_800),
  stateOf(TLKM, 3_100),
  stateOf(ASII, 5_000),
]

// Lets the store's source fiber drain what the test queued.
const settle = Effect.repeat(Effect.yieldNow, { times: 10 })

// An async act around `effect`, so React flushes the renders it schedules.
const inAct = (effect: Effect.Effect<void>) =>
  Effect.promise(() => act(() => Effect.runPromise(effect)))

const ignore = () => {}

const makeStores = Effect.gen(function* () {
  const frames = yield* manualFrames
  const [dayStates, bookFigures] = yield* Effect.all([
    makeDayStateStore(),
    makeBookFiguresStore(),
  ]).pipe(Effect.provideService(FrameScheduler, frames.scheduler))
  const readings = yield* makeBookReadingsStore
  const books = yield* makeWatchedBooksStore
  return { frames, stores: { dayStates, bookFigures, readings, books } }
})

type Stores = Effect.Success<typeof makeStores>["stores"]

// The watchlist under a parent that re-renders it on every store
// notification. Each watched book listens for its own code, so under a still
// parent only one would render even without the memo on them.
function EveryNotification({ stores }: { stores: Stores }) {
  const { subscribe, getSnapshot, getServerSnapshot }: DayStateStore =
    stores.dayStates
  useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
  return (
    <WatchlistBooks
      codes={CODES}
      pinned={[]}
      list={{ _tag: "Loading" }}
      recorded={false}
      {...stores}
      onAdd={ignore}
      onRemove={ignore}
      onTogglePin={ignore}
      onSelect={ignore}
    />
  )
}

// The watchlist over stores whose frames the test steps, showing INITIAL.
const mounted = Effect.gen(function* () {
  const { frames, stores } = yield* makeStores
  const store = stores.dayStates
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  yield* inAct(
    Effect.sync(() => root.render(<EveryNotification stores={stores} />))
  )
  // One message through the store, shown at the next frame.
  const send = (message: ViewerDown) =>
    Effect.gen(function* () {
      priced.length = 0
      store.apply(message)
      yield* settle
      yield* inAct(frames.step)
    })
  const update = (states: ReadonlyArray<DayState>) =>
    send({
      _tag: "Delta",
      at: DateTime.makeUnsafe(0),
      tape: [],
      candles: [],
      dayStates: states,
    })
  store.replace(INITIAL)
  yield* settle
  yield* inAct(frames.step)
  const unmount = inAct(Effect.sync(() => root.unmount()))
  return { container, update, unmount }
})

describe("Market Ocean's watchlist on the Day state store", () => {
  it.effect("updating one stock code re-renders only its watched book", () =>
    Effect.gen(function* () {
      const { container, update, unmount } = yield* mounted
      yield* update([stateOf(BBCA, 9_825)])
      expect(new Set(priced)).toEqual(new Set([9_825]))
      expect(
        container.querySelector('[data-code="BBCA"]')?.textContent
      ).toContain("9,825")
      yield* unmount
    })
  )

  it.effect(
    "the server render has no Day state, and the source never starts",
    () =>
      Effect.gen(function* () {
        const { stores } = yield* makeStores
        // Queued before the render: only a started source would apply it.
        stores.dayStates.apply({
          _tag: "Delta",
          at: DateTime.makeUnsafe(0),
          tape: [],
          candles: [],
          dayStates: INITIAL,
        })
        const html = renderToString(<EveryNotification stores={stores} />)
        yield* settle
        expect(html).toContain('data-code="BBCA"')
        expect(html).not.toContain("9,800")
        expect(stores.dayStates.getSnapshot().has(BBCA)).toBe(false)
      })
  )
})
