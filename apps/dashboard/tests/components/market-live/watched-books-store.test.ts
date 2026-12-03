import { StockCode, type ViewerDown, type WatchedBook } from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"

import { makeWatchedBooksStore } from "@/components/market-live/watched-books-store"

const BBCA = StockCode.make("BBCA")
const TLKM = StockCode.make("TLKM")

const watched = (code: StockCode, bestBid: number): WatchedBook => ({
  code,
  bids: [{ price: bestBid, lots: 100, orders: 4 }],
  offers: [{ price: bestBid + 25, lots: 80, orders: 3 }],
  previousClose: 5000,
})

const snapshot = (watchedBooks?: ReadonlyArray<WatchedBook>): ViewerDown => ({
  _tag: "Snapshot",
  at: DateTime.makeUnsafe(0),
  selected: StockCode.make("ASII"),
  tape: [],
  candles: [],
  footprints: [],
  conditions: {
    phase: "session-1",
    relayOnline: true,
    feeds: { Stockbit: "live", Ajaib: "live" },
    gaps: [],
  },
  ...(watchedBooks === undefined ? {} : { watchedBooks }),
})

const delta = (watchedBooks?: ReadonlyArray<WatchedBook>): ViewerDown => ({
  _tag: "Delta",
  at: DateTime.makeUnsafe(0),
  tape: [],
  candles: [],
  ...(watchedBooks === undefined ? {} : { watchedBooks }),
})

describe("the watched books", () => {
  it.effect(
    "a snapshot replaces every code's; a delta's replace theirs and keep the rest",
    () =>
      Effect.gen(function* () {
        const store = yield* makeWatchedBooksStore
        let heard = 0
        store.subscribe(() => heard++)
        store.apply(snapshot([watched(BBCA, 5025)]))
        expect(store.bookOf(BBCA)?.bids[0]?.price).toBe(5025)
        store.apply(delta([watched(TLKM, 3000), watched(BBCA, 5050)]))
        expect(store.bookOf(BBCA)?.bids[0]?.price).toBe(5050)
        expect(store.bookOf(TLKM)?.bids[0]?.price).toBe(3000)
        // A later snapshot without TLKM drops it.
        store.apply(snapshot([watched(BBCA, 5000)]))
        expect(store.bookOf(TLKM)).toBeUndefined()
        expect(store.bookOf(BBCA)?.bids[0]?.price).toBe(5000)
        // A snapshot with none drops them all.
        store.apply(snapshot())
        expect(store.bookOf(BBCA)).toBeUndefined()
        expect(heard).toBe(4)
        // A delta without watched books changes nothing.
        store.apply(delta())
        expect(heard).toBe(4)
      })
  )
})
