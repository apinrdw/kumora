// Market Summary's server side, /market-summary (spec apinrdw/kumora#1045):
// the latest sealed trading day's parts, each in its own state, open to
// every signed-in member through the access policy's `market-summary`
// feature.
import { isTradingDay, wibDateAt, type WibDate } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import {
  breadthOf,
  foreignFlowOf,
  gainersAndLosersOf,
  ihsgOf,
  mostActiveOf,
  sectorsOf,
  topBrokersOf,
  type MarketSummary,
  type Part,
} from "@/lib/market-summary"
import { Auth } from "@/server/auth/auth"
import { decide } from "@/server/auth/policy"
import { refusal } from "@/server/auth/refusal"
import { accountOf } from "@/server/auth/session-account"
import {
  readDayTotalsByBroker,
  readDayTotalsByCode,
} from "@/server/broker-totals/db"
import { RECONCILE_UTC_HOUR } from "@/server/broker-totals/schedule"
import { readLatestDayClose } from "@/server/day-close/db"
import { nextSealSettled } from "@/server/market-live/day-index"
import { withMarketClock } from "@/server/market-live/market-clock"
import { readSectorMap } from "@/server/sectors/map"

const ready = <A>(value: A) =>
  Effect.succeed<Part<A>>({ state: "ready", value })

// Ready with `value`, unavailable without one.
const partOf = <A>(value: A | undefined) =>
  value === undefined
    ? Effect.succeed<Part<A>>({ state: "unavailable" })
    : ready(value)

// A part read from `day`'s broker totals (`read`, none unless a built day):
// ready on a built day, building on a sealed day until the reconcile has
// passed it (18:00 WIB that day, the build after the seal long done), and
// unavailable on a gap day past it.
const brokerTotalsPart = Effect.fnUntraced(function* <A, E, R>(
  day: WibDate,
  now: DateTime.Utc,
  read: Effect.Effect<A | undefined, E, R>
) {
  const totals = yield* read
  if (totals !== undefined) return yield* ready(totals)
  const reconciled = DateTime.add(DateTime.makeUnsafe(day), {
    hours: RECONCILE_UTC_HOUR,
  })
  return (
    DateTime.isLessThan(now, reconciled)
      ? { state: "building" }
      : { state: "unavailable" }
  ) satisfies Part<A>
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
  // Decision: the day strip reloads past day-index.ts's 17:01 WIB cache
  // (apps/dashboard/docs/adr/0027-the-day-strip-reloads-after-the-market-shuts.md)
  const refreshIn =
    DateTime.toEpochMillis(yield* nextSealSettled(now)) -
    DateTime.toEpochMillis(now)
  const latest = yield* readLatestDayClose
  if (latest === undefined)
    return { _tag: "NoDayClose", refreshIn } satisfies MarketSummary
  const [ihsg, breadth, todayPending, sectors, foreignFlow, topBrokers] =
    yield* Effect.all([
      ihsgOf(latest.day, latest.ihsgClose, latest.before),
      breadthOf(latest.closes),
      pendingToday(today, latest.day),
      Effect.flatMap(readSectorMap, (map) =>
        sectorsOf(latest.closes, (code) => map.sectors[code]?.sector)
      ),
      brokerTotalsPart(
        latest.day,
        now,
        Effect.flatMap(readDayTotalsByCode(latest.day), (totals) =>
          totals === undefined ? Effect.undefined : foreignFlowOf(totals)
        )
      ),
      brokerTotalsPart(
        latest.day,
        now,
        Effect.flatMap(readDayTotalsByBroker(latest.day), (totals) =>
          totals === undefined ? Effect.undefined : topBrokersOf(totals)
        )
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
      ihsg: yield* partOf(ihsg),
      breadth: yield* ready(breadth),
      gainersAndLosers: yield* ready(gainersAndLosers),
      mostActive: yield* ready(mostActive),
      sectors: yield* ready(sectors),
      foreignFlow,
      topBrokers,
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
