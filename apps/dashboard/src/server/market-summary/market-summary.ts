// Market Summary's server side, /market-summary (spec apinrdw/kumora#1045):
// the latest sealed trading day's parts, each in its own state, open to
// every signed-in member through the access policy's `market-summary`
// feature.
import { isTradingDay, wibDateAt, type WibDate } from "@workspace/relay"
import { DateTime, Duration, Effect } from "effect"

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
import { readDayTotals } from "@/server/broker-totals/db"
import { RECONCILE_UTC_HOUR } from "@/server/broker-totals/schedule"
import { readLatestDayClose } from "@/server/day-close/db"
import { askUnbuildable } from "@/server/market-live/day-calls"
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

// When the reconcile passes `day`: 18:00 WIB that day, the build after the
// seal long done.
const reconcileOf = (day: WibDate) =>
  Effect.sync(() =>
    DateTime.add(DateTime.makeUnsafe(day), { hours: RECONCILE_UTC_HOUR })
  )

// Decision: a sealed day records that it is unbuildable; Market Summary asks it
// (apps/dashboard/docs/adr/0185-a-sealed-day-records-that-it-is-unbuildable-for-market-summary-to-ask.md)
//
// Whether `day`'s object says it is unbuildable. One that can't answer (an
// object reset, a deploy) leaves its parts building, as a day not yet
// decided does, and the next read, five minutes on, asks again.
const dayUnbuildable = (day: WibDate) =>
  askUnbuildable(day).pipe(
    Effect.catchCause((cause) =>
      Effect.logError("Day not asked whether unbuildable", cause).pipe(
        Effect.annotateLogs({ day }),
        Effect.as(false)
      )
    )
  )

// A part read from `day`'s broker totals (`read`, none unless a built day):
// ready on a built day; building on a sealed day until the reconcile has
// passed it, then while its object (`unbuildable`, asked only then) says
// it can still build; and unavailable once it says the day is a gap day.
const brokerTotalsPart = Effect.fnUntraced(function* <A, E, R, R2>(
  day: WibDate,
  now: DateTime.Utc,
  read: Effect.Effect<A | undefined, E, R>,
  unbuildable: Effect.Effect<boolean, never, R2>
) {
  const totals = yield* read
  if (totals !== undefined) return yield* ready(totals)
  return (
    DateTime.isLessThan(now, yield* reconcileOf(day)) || !(yield* unbuildable)
      ? { state: "building" }
      : { state: "unavailable" }
  ) satisfies Part<A>
})

// How often the page reads again while a part builds.
const BUILDING_REREAD = Duration.minutes(5)

// Decision: the day strip reloads past day-index.ts's 17:01 WIB cache
// (apps/dashboard/docs/adr/0027-the-day-strip-reloads-after-the-market-shuts.md)
//
// The ms until the page reads again: 17:01 WIB, once today's seal has
// written its Day close; sooner while a part of `building`'s day builds,
// five minutes on and a minute past its reconcile, so its figures, or its
// gap, show without a reload.
const refreshInAt = Effect.fnUntraced(function* (
  now: DateTime.Utc,
  building?: WibDate
) {
  let next = yield* nextSealSettled(now)
  if (building !== undefined) {
    next = DateTime.min(next, DateTime.addDuration(now, BUILDING_REREAD))
    const reconciled = DateTime.add(yield* reconcileOf(building), {
      minutes: 1,
    })
    if (DateTime.isLessThan(now, reconciled))
      next = DateTime.min(next, reconciled)
  }
  return DateTime.toEpochMillis(next) - DateTime.toEpochMillis(now)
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
  const latest = yield* readLatestDayClose
  if (latest === undefined)
    return {
      _tag: "NoDayClose",
      refreshIn: yield* refreshInAt(now),
    } satisfies MarketSummary
  const gainersAndLosers = yield* gainersAndLosersOf(latest.closes)
  const mostActive = yield* mostActiveOf(latest.closes)
  const listedCodes = new Set(
    [
      gainersAndLosers.gainers,
      gainersAndLosers.losers,
      ...Object.values(mostActive),
    ].flatMap((rows) => rows.map(({ code }) => code))
  )
  // Asked at most once a read, for both broker parts.
  const unbuildable = yield* Effect.cached(dayUnbuildable(latest.day))
  // Read once, for both broker parts.
  const dayTotals = yield* Effect.cached(readDayTotals(latest.day))
  const [ihsg, breadth, todayPending, sectors, foreignFlow, topBrokers] =
    // Side by side, so the sector map and the broker totals are one wait.
    yield* Effect.all(
      [
        ihsgOf(latest.day, latest.ihsgClose, latest.before),
        breadthOf(latest.closes),
        pendingToday(today, latest.day),
        Effect.flatMap(readSectorMap, (map) =>
          sectorsOf(latest.closes, (code) => map.sectors[code]?.sector)
        ),
        brokerTotalsPart(
          latest.day,
          now,
          Effect.flatMap(dayTotals, (totals) =>
            totals === undefined
              ? Effect.undefined
              : foreignFlowOf(totals.byCode, listedCodes)
          ),
          unbuildable
        ),
        brokerTotalsPart(
          latest.day,
          now,
          Effect.flatMap(dayTotals, (totals) =>
            totals === undefined
              ? Effect.undefined
              : topBrokersOf(totals.byBroker)
          ),
          unbuildable
        ),
      ],
      { concurrency: "unbounded" }
    )
  const building =
    foreignFlow.state === "building" || topBrokers.state === "building"
  return {
    _tag: "Day",
    day: latest.day,
    totalValue: latest.closes.reduce((sum, { value }) => sum + value, 0),
    todayPending,
    refreshIn: yield* refreshInAt(now, building ? latest.day : undefined),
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
