import { viewerMessages, type Answered } from "@workspace/client"
import {
  IHSG,
  MarketLivePath,
  type StockCode,
  ViewerProtocolVersion,
  type ViewerDown,
  type ViewerUp,
} from "@workspace/relay"
import { Effect, Fiber, Stream, SubscriptionRef } from "effect"
import * as Socket from "effect/socket/Socket"
import { useEffect, useRef, useState } from "react"

import { marketRuntime } from "@/components/market-runtime"
import {
  applyConditions,
  conditionsReconnecting,
  resetConditions,
} from "./market-conditions"
import { signInAgain } from "@/components/sign-in-again"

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
 * message handed to `hear` after the market conditions take it, a snapshot
 * with what it answers (`Answered`, market-live-socket.ts): its Select, and
 * whether it is the first on its socket. A new selection goes down the open
 * socket; it never reopens it. A 4401 close
 * sends the visitor to sign in and back; a 4426 close calls `onNewVersion`;
 * any other close reconnects from a fresh snapshot. A new `reopenOn`
 * closes the socket and opens another, for a page that needs a fresh
 * snapshot, such as a new day's; the logs name the socket by it.
 */
// Decision: Market Ocean opens one viewer socket
// (apps/dashboard/docs/adr/0171-market-ocean-opens-one-viewer-socket.md)
export function useViewerSocket(
  selection: ViewerSelection | undefined,
  hear: (message: ViewerDown, answered: Answered | undefined) => void,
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
    marketRuntime.runFork(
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
    const messages = viewerMessages({
      url: `${scheme}://${window.location.host}${MarketLivePath.live}`,
      select,
      onReconnecting: conditionsReconnecting,
    })
    const fiber = marketRuntime.runFork(
      Stream.runForEach(messages, ({ message, answered }) =>
        applyConditions(message).pipe(
          Effect.andThen(Effect.sync(() => heard.current(message, answered)))
        )
      ).pipe(
        Effect.catchTags({
          SignInRequired: () => signInAgain,
          NewVersion: () => Effect.sync(() => outdated.current()),
        }),
        // Not Effect's own layer: Effect.provide would add to every page's file.
        Effect.provideService(
          Socket.WebSocketConstructor,
          (url) => new WebSocket(url)
        ),
        Effect.annotateLogs("connection", reopenOn)
      )
    )
    return () => {
      marketRuntime.runFork(
        Fiber.interrupt(fiber).pipe(Effect.andThen(resetConditions))
      )
    }
  }, [open, select, reopenOn])
}
