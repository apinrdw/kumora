import { selectCode, type CodeStore } from "@workspace/client"
import type { BookFigures, StockCode, ViewerDown } from "@workspace/relay"
import { Effect } from "effect"
import { useSyncExternalStore } from "react"

import { makeQueuedStore } from "./day-state-store"

// A code's book figures, or undefined once a snapshot, a delta or the cursor
// dropped them.
type HeldBookFigures = BookFigures | undefined

// The book figures of the selected and watched codes, in @workspace/client's
// code store, beside their Day state: a book re-renders only when its own
// code's figures change. Its source is the page's own changes: the viewer
// socket's messages (`apply`) and a recorded day's selected code at the
// cursor (`replace`).
export interface BookFiguresStore extends CodeStore<HeldBookFigures> {
  // A snapshot replaces every code's figures; a delta's replace theirs, and
  // the codes it drops lose theirs.
  readonly apply: (message: ViewerDown) => void
  // Every code's figures at once: a recorded day's at the cursor. Figures
  // left out are dropped.
  readonly replace: (figures: ReadonlyArray<BookFigures>) => void
}

// Its server snapshot is empty, as the Day state store's is.
export const makeBookFiguresStore = Effect.fnUntraced(function* () {
  const figures = yield* makeQueuedStore<BookFigures>()
  const marketLive: BookFiguresStore = {
    ...figures.store,
    apply: (message) => {
      if (message._tag === "Snapshot") {
        figures.replace(message.bookFigures ?? [])
        return
      }
      figures.update(message.bookFigures ?? [])
      figures.drop(message.droppedBookFigures ?? [])
    },
    replace: figures.replace,
  }
  return marketLive
})

// One code's book figures; undefined while it has none.
export function useBookFigures(store: BookFiguresStore, code: StockCode) {
  return useSyncExternalStore(
    store.subscribe,
    () => Effect.runSync(selectCode(store.getSnapshot(), code)),
    () => Effect.runSync(selectCode(store.getServerSnapshot(), code))
  )
}
