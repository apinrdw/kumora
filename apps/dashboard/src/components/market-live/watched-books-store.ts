import type { StockCode, ViewerDown, WatchedBook } from "@workspace/relay"
import { Effect } from "effect"

export interface WatchedBooksStore {
  // A watched code's latest best levels and previous close, or none yet.
  readonly bookOf: (code: StockCode) => WatchedBook | undefined
  readonly apply: (message: ViewerDown) => void
  readonly subscribe: (listener: () => void) => () => void
}

// Each watched code's latest watched book from the viewer socket, outside
// React, for the watchlist's order book cards. A snapshot carries its own
// watchlist's, so it replaces them all; a delta carries every viewer's
// watched codes that changed, and its books replace theirs.
// Decision: watched codes' best 5 levels ride every viewer message
// (apps/dashboard/docs/adr/0171-watched-codes-best-5-levels-ride-every-viewer-message.md)
export const makeWatchedBooksStore = Effect.sync((): WatchedBooksStore => {
  let held = new Map<StockCode, WatchedBook>()
  const listeners = new Set<() => void>()
  const tell = () => {
    for (const listener of listeners) listener()
  }
  return {
    bookOf: (code) => held.get(code),
    apply: (message) => {
      const arriving = message.watchedBooks ?? []
      if (message._tag === "Snapshot") {
        held = new Map(arriving.map((book) => [book.code, book]))
        return tell()
      }
      if (arriving.length === 0) return
      for (const book of arriving) held.set(book.code, book)
      tell()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
})
