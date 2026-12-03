import { StockCode, type ViewerDown } from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { useCallback, useMemo, useRef, useState } from "react"

import { useBookAlerts } from "@/components/book-alerts/use-book-alerts"
import {
  makeBookReadingsStore,
  type BookReadingsStore,
} from "@/components/market-live/book-readings-store"
import { makeOrderBookStore } from "@/components/market-live/order-book-store"
import { useViewerSocket } from "@/components/market-live/use-viewer-socket"

import { makeFiguresStore } from "./figures-store"
import { makeRadarEventsStore } from "./radar-events-store"

// The scanner selects its unfolded code, so the object sends that
// code's whole book (deltas carry whole books only for selected codes), and
// IHSG, which has no book, while none is unfolded. It sends the watchlist
// too: those codes stay live through Ajaib's book while Stockbit is stale.
// See spec apinrdw/kumora#517, "Data" and "The scanner".
const IHSG = StockCode.make("IHSG")

type FeedStatus = "connecting" | "live" | "new-version"

/**
 * What the scanner ranks, fed by whichever viewer socket the page holds:
 * every code's readings (into `readings`), figures and book events, and how
 * far the market clock runs ahead of the browser's, from each message's
 * sent instant. `hear` takes each message.
 */
export function useRadarListener(readings: BookReadingsStore) {
  const [figures] = useState(() => Effect.runSync(makeFiguresStore))
  const [events] = useState(() => Effect.runSync(makeRadarEventsStore))
  const [status, setStatus] = useState<FeedStatus>("connecting")
  const clockOffset = useRef(0)
  const hear = useCallback(
    (message: ViewerDown) => {
      clockOffset.current = DateTime.toEpochMillis(message.at) - Date.now()
      readings.apply(message)
      figures.apply(message)
      events.apply(message)
      if (message._tag === "Snapshot") setStatus("live")
    },
    [readings, figures, events]
  )
  const outdated = useCallback(() => setStatus("new-version"), [])
  return { readings, figures, events, status, clockOffset, hear, outdated }
}

// The scanner's own viewer socket: the listener's figures, the unfolded
// code's book, the market conditions. Every message feeds the browser's book
// event alerts too.
export function useRadarFeed(
  unfolded: StockCode | undefined,
  watchlist: ReadonlyArray<StockCode>
) {
  const [readings] = useState(() => Effect.runSync(makeBookReadingsStore))
  const listener = useRadarListener(readings)
  const book = useMemo(
    () =>
      unfolded === undefined
        ? undefined
        : Effect.runSync(makeOrderBookStore(unfolded)),
    [unfolded]
  )
  const tellAlerts = useBookAlerts()
  const { hear: listen, outdated } = listener
  const hear = useCallback(
    (message: ViewerDown) => {
      listen(message)
      book?.apply(message)
      tellAlerts(message)
    },
    [listen, book, tellAlerts]
  )
  const selection = useMemo(
    () => ({ selected: unfolded ?? IHSG, watchlist }),
    [unfolded, watchlist]
  )
  useViewerSocket(selection, hear, outdated)
  const { figures, events, status, clockOffset } = listener
  return { readings, figures, events, book, status, clockOffset }
}
