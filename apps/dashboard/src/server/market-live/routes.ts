// What the Worker (entry.ts, live-viewers.ts) and the trading-day Durable
// Object (trading-day-object.ts) agree on when they talk.
import { Effect, Schema } from "effect"

// The object's own paths. The entry builds a new request to them, so no
// header a client sent reaches the object.
// A recorded day GET reaches the object at its own path under
// `/market-live/days/`, with no header the client sent.
export const ObjectPath = {
  ingest: "/ingest",
  live: "/live",
  endSessions: "/end-sessions",
  // A broker codes batch (POST) or the day's status (GET), the token already
  // checked by the entry (broker-codes-route.ts).
  brokerCodes: "/broker-codes",
  // The day's held order numbers, a page by trade number (GET), the admin
  // already checked by the entry (order-numbers-route.ts).
  orderNumbers: "/order-numbers",
  // A sealed day's trades of some stocks with their broker codes, a page of
  // chunks at a time (GET), asked by the inferred broker run
  // (coded-trades.ts). No Worker route reaches it.
  codedTrades: "/coded-trades",
  // The reconcile cron's poke (POST) to build the day's broker totals
  // (src/server/broker-totals/reconcile.ts). No Worker route reaches it.
  brokerTotals: "/broker-totals",
  // A newer day's seal, or the reconcile cron (cold-moves.ts), asks the day
  // to move to R2 (POST): 202 when it moves, else 204. No Worker route
  // reaches it.
  move: "/move",
  // A sealed day's every code's value (GET), asked by the next trading
  // day's object (previous-values.ts). No Worker route reaches it.
  dayValues: "/day-values",
  // A sealed day's every code's regular-board lots by minute (GET), asked by
  // a later day's object for its volume baselines (volume-baselines.ts). No
  // Worker route reaches it.
  // Decision: today's volume baselines fold at most 40 recorded days, once a day
  // (packages/relay/docs/adr/0031-today-s-object-keeps-every-code-s-volume-baseline.md)
  dayVolumes: "/day-volumes",
  // Whether the sealed day was found unbuildable (GET), asked by Market
  // Summary while the day is unbuilt past the reconcile. No Worker route
  // reaches it.
  // Decision: a sealed day records that it is unbuildable; Market Summary asks it
  // (apps/dashboard/docs/adr/0185-a-sealed-day-records-that-it-is-unbuildable-for-market-summary-to-ask.md)
  unbuildable: "/unbuildable",
} as const

const Unbuildable = Schema.fromJsonString(
  Schema.Struct({ unbuildable: Schema.Boolean })
)

// The day's answer to ObjectPath.unbuildable.
export const unbuildableAnswer = Effect.fnUntraced(function* (
  unbuildable: boolean
) {
  const body = yield* Schema.encodeEffect(Unbuildable)({ unbuildable })
  return new Response(body, {
    headers: { "Content-Type": "application/json" },
  })
})

// An answer's body to ObjectPath.unbuildable, decoded.
export const decodeUnbuildable = Schema.decodeUnknownEffect(Unbuildable)

// The index Durable Object (day-index-object.ts): one, by this name. A day's
// object POSTs its row to its path at the seal; the Worker GETs the strip
// from it.
export const DAY_INDEX = "index"
export const DayIndexPath = "/days"
// A day's move to R2 POSTs its date here once its manifest is written
// (cold-days.ts): the strip then carries it as cold.
export const DayIndexColdPath = "/cold"

// An account's id and one of its sessions' ids, as Better Auth names them.
export const AccountId = Schema.NonEmptyString.pipe(Schema.brand("AccountId"))
export type AccountId = typeof AccountId.Type
export const SessionId = Schema.NonEmptyString.pipe(Schema.brand("SessionId"))
export type SessionId = typeof SessionId.Type

// The gated viewer's account, session and the session's end; the object tags
// the socket with them. The end is epoch ms on Market Live Waves' clock, the one
// the object compares it against (market-clock.ts).
export const ViewerHeader = {
  userId: "x-kumora-user-id",
  sessionId: "x-kumora-session-id",
  sessionEnd: "x-kumora-session-end",
} as const
export const SessionEnd = Schema.FiniteFromString

// Sent to ObjectPath.endSessions after a ban, revoke or delete: the sessions
// the user still holds. The object closes the user's viewer sockets on every
// other session.
export const HeldSessions = Schema.Struct({
  userId: AccountId,
  sessionIds: Schema.Array(SessionId),
})
export type HeldSessions = typeof HeldSessions.Type

// A sealed day's answers are kept by the browser for good (spec
// apinrdw/kumora#138, "Recorded day loads"), those a walk may still correct
// once its day takes no more batches (recorded-answers.ts).
export const SEALED_CACHE = "private, max-age=31536000, immutable"

// A sealed day's tape, candles and sweeps are kept a minute while a walk's
// batch may still correct them, then for good, as its other answers are.
export const CORRECTABLE_CACHE = "private, max-age=60"

// A recorded-day answer's caching: kept for good once its day is sealed,
// never before, when the next flush may change it.
export const recordedCache = (sealed: boolean) =>
  Effect.succeed(sealed ? SEALED_CACHE : "no-store")
