// Market Summary's server side, /market-summary (spec apinrdw/kumora#1045):
// the latest sealed trading day's parts, each in its own state, open to
// every signed-in member through the access policy's `market-summary`
// feature.
import {
  isTradingDay,
  sealInstant,
  wibDateAt,
  type WibDate,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"

import {
  breadthOf,
  gainersAndLosersOf,
  ihsgOf,
  mostActiveOf,
  sectorsOf,
  type MarketSummary,
  type Part,
} from "@/lib/market-summary"
import { Auth } from "@/server/auth/auth"
import { decide } from "@/server/auth/policy"
import { refusal } from "@/server/auth/refusal"
import { accountOf } from "@/server/auth/session-account"
import { readLatestDayClose } from "@/server/day-close/db"
import { withMarketClock } from "@/server/market-live/market-clock"
import { readSectorMap } from "@/server/sectors/map"

const ready = <A>(value: A): Part<A> => ({ state: "ready", value })

const partOf = <A>(value: A | undefined): Part<A> =>
  value === undefined ? { state: "unavailable" } : ready(value)

// Decision: the day strip reloads past day-index.ts's 17:01 WIB cache
// (apps/dashboard/docs/adr/0027-the-day-strip-reloads-after-the-market-shuts.md)
const SEAL_SETTLED_MS = 60_000

// The ms from `now` to the next 17:01 WIB, a minute past a seal, when the
// seal has written its Day close.
const nextSealSettled = Effect.fnUntraced(function* (
  now: DateTime.Utc,
  today: WibDate
) {
  const at = DateTime.toEpochMillis(now)
  const settled =
    DateTime.toEpochMillis(yield* sealInstant(today)) + SEAL_SETTLED_MS
  return settled > at ? settled - at : settled + 86_400_000 - at
})

// Whether today's summary is still to come: today trades and has no Day
// close yet.
const pendingToday = (today: WibDate, shown: WibDate) =>
  shown === today
    ? Effect.succeed(false)
    : isTradingDay(today).pipe(
        Effect.catchTag("ScheduleYearMissing", () => Effect.succeed(false))
      )

// The page's read at `now`: the newest day with a Day close.
export const marketSummaryRead = Effect.fnUntraced(function* (
  now: DateTime.Utc
) {
  const today = yield* wibDateAt(now)
  const refreshIn = yield* nextSealSettled(now, today)
  const latest = yield* readLatestDayClose
  if (latest === undefined)
    return { _tag: "NoDayClose", refreshIn } satisfies MarketSummary
  const [ihsg, breadth, todayPending, sectors] = yield* Effect.all([
    ihsgOf(latest.day, latest.ihsgClose, latest.before),
    breadthOf(latest.closes),
    pendingToday(today, latest.day),
    Effect.flatMap(readSectorMap, (map) =>
      sectorsOf(latest.closes, (code) => map.sectors[code]?.sector)
    ),
  ])
  const gainersAndLosers = yield* gainersAndLosersOf(latest.closes)
  const mostActive = yield* mostActiveOf(latest.closes)
  return {
    _tag: "Day",
    day: latest.day,
    todayPending,
    refreshIn,
    parts: {
      ihsg: partOf(ihsg),
      breadth: ready(breadth),
      gainersAndLosers: ready(gainersAndLosers),
      mostActive: ready(mostActive),
      sectors: ready(sectors),
    },
  } satisfies MarketSummary
})

const authorize = Effect.fnUntraced(function* (headers: Headers) {
  const session = yield* (yield* Auth).getSession(headers)
  const decision = yield* decide(
    yield* accountOf(session),
    "market-summary.view",
    { feature: "market-summary" }
  )
  if (decision._tag === "Deny")
    return yield* refusal(decision.reason, "/market-summary")
})

// /market-summary's read, on Market Live Waves' clock, so the Test stage's
// shifted clock decides which day it shows.
export const marketSummaryView = Effect.fn("marketSummaryView")(function* (
  headers: Headers
) {
  yield* authorize(headers)
  return yield* withMarketClock(Effect.flatMap(DateTime.now, marketSummaryRead))
})
