import { clientRuntime, fetchBubbles } from "@workspace/client"
import {
  FLUSH_PAST_MINUTE,
  IHSG,
  MINUTE_MS,
  type ViewerDown,
  type WibDate,
} from "@workspace/relay"
import { Clock, Duration, Effect, Fiber, Option, Schedule } from "effect"
import { useCallback, useEffect, useRef, useState } from "react"

import { signInAgain } from "@/components/market-live/sign-in-again"
import { useViewerSocket } from "@/components/market-live/use-viewer-socket"
import {
  applyBubbles,
  applyMessage,
  makeMarketFlow,
  missingFromBackfill,
  type MarketFlow,
} from "@/lib/bubbles"

const BACKFILL_RETRY = Schedule.spaced("15 seconds")

// The market clock: its date, the live page's day, and how far it runs
// ahead of the browser's clock, in ms. They change together, from the loader.
export interface MarketClock {
  readonly today: WibDate
  readonly clockOffset: number
}

// `live` once a snapshot came; `new-version` when the Worker runs a newer
// viewer protocol and the page must reload.
export type FlowStatus = "connecting" | "live" | "new-version"

const noteIhsg = (message: ViewerDown, setIhsg: (last: number) => void) =>
  Effect.sync(() => {
    const state = message.dayStates?.find(({ code }) => code === IHSG)
    if (state !== undefined) setIhsg(state.last)
  })

// The backfill of `today` into `flow`, past the browser's copy when
// `fresh`; whether one came, none once the day is past. A failed ask
// retries; a 401 sends the visitor to sign in and back.
const loadBackfill = (flow: MarketFlow, today: WibDate, fresh: boolean) =>
  fetchBubbles(today, fresh).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed(false),
        onSome: (body) => Effect.as(applyBubbles(flow, body), true),
      })
    ),
    Effect.catchTag("SignInRequired", () => Effect.as(signInAgain, false)),
    Effect.tapError((error) =>
      Effect.logWarning("Bubbles backfill not loaded", error)
    ),
    Effect.retry(BACKFILL_RETRY)
  )

// The Worker builds the backfill at its flush; the page asks a second later.
const ASKED_PAST_MINUTE = FLUSH_PAST_MINUTE + 1000

// Until the next backfill build is out, on the market clock, `clockOffset`
// ms ahead of the browser's.
const untilBuilt = (clockOffset: number) =>
  Effect.flatMap(Clock.currentTimeMillis, (now) => {
    const past = (now + clockOffset - ASKED_PAST_MINUTE) % MINUTE_MS
    return Effect.sleep(
      Duration.millis(MINUTE_MS - ((past + MINUTE_MS) % MINUTE_MS))
    )
  })

// The page asks at most FRESH_ASKS fresh backfills in a row that
// leave it waiting, then stops until the next snapshot: each GETs up to
// about 3.5 MB, and no Worker state may make a page download one a minute
// all day. Until then its earlier socket's minutes stay as it left them.
// See apinrdw/kumora#436.
const FRESH_ASKS = 5

// The backfill into `flow` after a snapshot: the browser's copy, then a
// fresh one after each build while the flow waits for one
// (missingFromBackfill).
// The asks are timed by the browser's clock and `clockOffset`,
// and nothing rests on that timing: a body settled short of the snapshot or
// a recount (applyBubbles), as one asked for before its build, costs one
// more GET a minute later, never a trade. See apinrdw/kumora#436 and spec
// #427.
const followBackfill = Effect.fnUntraced(function* (
  flow: MarketFlow,
  today: WibDate,
  clockOffset: number
) {
  let following = yield* loadBackfill(flow, today, false)
  let unanswered = 0
  while (following && unanswered < FRESH_ASKS) {
    yield* untilBuilt(clockOffset)
    if (!(yield* missingFromBackfill(flow))) {
      unanswered = 0
      continue
    }
    following = yield* loadBackfill(flow, today, true)
    if (yield* missingFromBackfill(flow)) unanswered++
    else unanswered = 0
  }
})

// A fresh market flow for each day, so a page open overnight starts the new
// day empty.
function useDayFlow(today: WibDate): MarketFlow {
  const [held, setHeld] = useState(() => ({
    today,
    flow: Effect.runSync(makeMarketFlow()),
  }))
  if (held.today === today) return held.flow
  const next = { today, flow: Effect.runSync(makeMarketFlow()) }
  setHeld(next)
  return next.flow
}

/**
 * The live day's market flow, fed by whichever viewer socket the page holds:
 * `hear` takes each message, and after each snapshot, a reconnect's
 * included, the backfill follows, the last snapshot's ask dropped;
 * applyBubbles merges it without counting a minute twice. Also the feed's
 * status and IHSG's last price, none before its first Day state.
 */
export function useMarketFlowListener({ today, clockOffset }: MarketClock) {
  const flow = useDayFlow(today)
  const [status, setStatus] = useState<FlowStatus>("connecting")
  // IHSG's last price with the day it came from, so a page open overnight
  // shows none until the new day's own Day state.
  const [ihsg, setIhsgOf] = useState<
    { readonly today: WibDate; readonly last: number } | undefined
  >(undefined)
  // The day's listener, which follows one backfill at a time: a new
  // snapshot replaces it, and it stops with the page or its day.
  const heard = useRef<(message: ViewerDown) => void>(() => undefined)
  useEffect(() => {
    let backfill: Fiber.Fiber<void, unknown> | undefined
    const drop = () => {
      if (backfill !== undefined)
        clientRuntime.runFork(Fiber.interrupt(backfill))
    }
    heard.current = (message) => {
      clientRuntime.runSync(
        Effect.andThen(
          noteIhsg(message, (last) => setIhsgOf({ today, last })),
          applyMessage(flow, message)
        )
      )
      if (message._tag === "Delta") return
      setStatus("live")
      drop()
      backfill = clientRuntime.runFork(followBackfill(flow, today, clockOffset))
    }
    return () => {
      heard.current = () => undefined
      drop()
    }
  }, [flow, today, clockOffset])
  const hear = useCallback((message: ViewerDown) => heard.current(message), [])
  const outdated = useCallback(() => setStatus("new-version"), [])
  return {
    flow,
    status,
    ihsg: ihsg?.today === today ? ihsg.last : undefined,
    hear,
    outdated,
  }
}

// The page selects IHSG on its own viewer socket. Every delta carries
// every code's changed candles and the whole tape whatever is selected, and
// an index has no book or sweeps to send; the header strip reads IHSG's Day
// state from it (spec apinrdw/kumora#427, "The header strip").
const SELECTION = { selected: IHSG, watchlist: [] }

// The live day's market flow on its own viewer socket.
export function useMarketFlow(
  today: WibDate,
  clockOffset: number
): {
  readonly flow: MarketFlow
  readonly status: FlowStatus
  readonly ihsg: number | undefined
} {
  const { flow, status, ihsg, hear, outdated } = useMarketFlowListener({
    today,
    clockOffset,
  })
  // A new day or market clock reopens the socket, for that day's snapshot.
  useViewerSocket(SELECTION, hear, outdated, `${today} ${clockOffset}`)
  return { flow, status, ihsg }
}
