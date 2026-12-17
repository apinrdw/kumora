import { clientRuntime, viewerMessages } from "@workspace/client"
import {
  IHSG,
  MarketLivePath,
  type StockCode,
  ViewerProtocolVersion,
  type ViewerDown,
  type ViewerUp,
} from "@workspace/relay"
import { Effect, Fiber, Stream, SubscriptionRef } from "effect"
import { useEffect, useRef, useState } from "react"

import {
  applyConditions,
  conditionsReconnecting,
  resetConditions,
} from "./market-conditions"
import { signInAgain } from "./sign-in-again"

// What a viewer socket asks the trading-day object for.
export interface ViewerSelection {
  readonly selected: StockCode
  readonly watchlist: ReadonlyArray<StockCode>
}

// Held while closed: an index, which has no book to send.
const CLOSED: ViewerSelection = { selected: IHSG, watchlist: [] }

const selectOf = ({ selected, watchlist }: ViewerSelection) =>
  Effect.succeed<ViewerUp>({
    _tag: "Select",
    protocolVersion: ViewerProtocolVersion,
    selected,
    watchlist,
  })

/**
 * A listener's state, the map's and the Sonar's alike: `connecting` until
 * its first snapshot, then `live`; `new-version` when the Worker runs a
 * newer viewer protocol and the page must reload.
 */
export type ListenerStatus = "connecting" | "live" | "new-version"

/**
 * A viewer socket that only listens: open while `selection` is set, each
 * message handed to `hear` after the market conditions take it, with
 * whether it is the first snapshot on its socket: on open and after each
 * drop (tape-snapshots.ts). A new
 * selection goes down the open socket; it never reopens it. A 4401 close
 * sends the visitor to sign in and back; a 4426 close calls `onNewVersion`;
 * any other close reconnects from a fresh snapshot. A new `reopenOn`
 * closes the socket and opens another, for a page that needs a fresh
 * snapshot, such as a new day's; the logs name the socket by it.
 */
// Decision: Market Ocean opens one viewer socket
// (apps/dashboard/docs/adr/0171-market-ocean-opens-one-viewer-socket.md)
export function useViewerSocket(
  selection: ViewerSelection | undefined,
  hear: (message: ViewerDown, firstOnSocket: boolean) => void,
  onNewVersion: () => void,
  reopenOn = ""
) {
  const [select] = useState(() =>
    Effect.runSync(
      Effect.flatMap(selectOf(selection ?? CLOSED), SubscriptionRef.make)
    )
  )
  useEffect(() => {
    if (selection === undefined) return
    clientRuntime.runFork(
      Effect.flatMap(selectOf(selection), (up) =>
        SubscriptionRef.set(select, up)
      )
    )
  }, [select, selection])
  // The latest listeners, so a new one doesn't reopen the socket.
  const heard = useRef(hear)
  useEffect(() => {
    heard.current = hear
  }, [hear])
  const outdated = useRef(onNewVersion)
  useEffect(() => {
    outdated.current = onNewVersion
  }, [onNewVersion])
  const open = selection !== undefined
  useEffect(() => {
    if (!open) return
    const scheme = window.location.protocol === "https:" ? "wss" : "ws"
    let firstOnSocket = true
    const messages = viewerMessages({
      url: `${scheme}://${window.location.host}${MarketLivePath.live}`,
      select,
      onReconnecting: Effect.andThen(
        Effect.sync(() => {
          firstOnSocket = true
        }),
        conditionsReconnecting
      ),
    })
    const fiber = clientRuntime.runFork(
      Stream.runForEach(messages, (message) => {
        // Read and cleared at once: a drop in between sets it for the next
        // socket, whose mark must not be cleared here.
        const first = firstOnSocket
        if (message._tag === "Snapshot") firstOnSocket = false
        return applyConditions(message).pipe(
          Effect.andThen(Effect.sync(() => heard.current(message, first)))
        )
      }).pipe(
        Effect.catchTags({
          SignInRequired: () => signInAgain,
          NewVersion: () => Effect.sync(() => outdated.current()),
        }),
        Effect.annotateLogs("connection", reopenOn)
      )
    )
    return () => {
      clientRuntime.runFork(
        Fiber.interrupt(fiber).pipe(Effect.andThen(resetConditions))
      )
    }
  }, [open, select, reopenOn])
}
