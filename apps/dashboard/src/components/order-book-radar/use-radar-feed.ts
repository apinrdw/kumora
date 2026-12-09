import type { ViewerDown } from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { useCallback, useRef, useState } from "react"

import type { BookReadingsStore } from "@/components/market-live/book-readings-store"
import type { ListenerStatus } from "@/components/market-live/use-viewer-socket"

import { makeFiguresStore } from "./figures-store"
import { makeRadarEventsStore } from "./radar-events-store"

/**
 * What the scanner ranks, fed by whichever viewer socket the page holds:
 * every code's readings (into `readings`), figures and book events, and how
 * far the market clock runs ahead of the browser's, from each message's
 * sent instant. `hear` takes each message.
 */
export function useRadarListener(readings: BookReadingsStore) {
  const [figures] = useState(() => Effect.runSync(makeFiguresStore))
  const [events] = useState(() => Effect.runSync(makeRadarEventsStore))
  const [status, setStatus] = useState<ListenerStatus>("connecting")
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
