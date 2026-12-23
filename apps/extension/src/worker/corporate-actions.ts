// Stockbit's corporate actions as the relay fetches them (spec
// apinrdw/kumora#1113, "Source"): each list fetched from the Stockbit tab
// once a WIB day with the tab's own access token, and its reply sent up raw.
// Decision: corporate actions come from Stockbit through the relay
// (packages/relay/docs/adr/0037-corporate-actions-come-from-stockbit-through-the-relay.md)
import {
  CorporateActionType,
  EncodedIngestUp,
  IngestProtocolVersion,
  WibDate,
  encodeIngestUp,
  wibDateAt,
} from "@workspace/relay"
import {
  DateTime,
  Duration,
  Effect,
  type Fiber,
  Option,
  PubSub,
  Schema,
  Semaphore,
} from "effect"

import type { PacedTab } from "./pacer.ts"
import { claimsOf } from "./stockbit-renewal.ts"
import { tabCredential } from "./stockbit.ts"
import type { BrokerTab } from "./tab.ts"

// Stockbit's routes, without a parameter: about the past year and the dates
// to come (apinrdw/kumora#1119).
const CORPORATE_ACTION_URL = "https://exodus.stockbit.com/corpaction/"
const TYPES = CorporateActionType.literals

// Why the day's lists aren't all kept yet: no Stockbit tab, Stockbit signed
// out (no token, an expired one, or one Stockbit refused), no answer, or
// another status.
const FetchFailure = Schema.Struct({
  at: Schema.Finite,
  reason: Schema.Literals(["no-tab", "signed-out", "no-answer", "status"]),
  status: Schema.optionalKey(Schema.Int),
})
type FetchFailure = typeof FetchFailure.Type

// What the relay holds, in chrome.storage.local (settings.ts): the day's
// replies as the envelopes they went up as, so a worker that restarts
// fetches none again and a target that connects later gets them; when every
// list of a day was last kept; and why the latest try failed, until a day's
// lists are all kept.
export const CorporateActionsRecord = Schema.Struct({
  date: WibDate,
  replies: Schema.Array(
    Schema.Struct({ type: CorporateActionType, envelope: EncodedIngestUp })
  ),
  fetchedAt: Schema.optionalKey(Schema.Finite),
  failure: Schema.optionalKey(FetchFailure),
})
export type CorporateActionsRecord = typeof CorporateActionsRecord.Type

export interface CorporateActionsStore {
  readonly load: Effect.Effect<Option.Option<CorporateActionsRecord>>
  readonly save: (record: CorporateActionsRecord) => Effect.Effect<void>
}

// A try that called Stockbit and missed waits this long before the next:
// three lists a day need no faster retry. Waiting on a sign-in or a tab
// calls nothing, so the first tick after either goes at once.
const RETRY = Duration.minutes(5)

const REFUSED = new Set([401, 403])

export const makeCorporateActions = Effect.fnUntraced(function* (options: {
  readonly store: CorporateActionsStore
  readonly envelopes: PubSub.PubSub<EncodedIngestUp>
}) {
  let record = yield* options.store.load
  let lastTry = Number.NEGATIVE_INFINITY
  // The access token Stockbit refused: the relay is Stockbit's only renewer
  // and this fetch never renews, so it waits for another token.
  let refused: string | undefined

  const save = (next: CorporateActionsRecord) =>
    Effect.suspend(() => {
      record = Option.some(next)
      return options.store.save(next)
    })

  // The day's record, a fresh one when the held one is an earlier day's.
  const dayRecord = (today: WibDate): CorporateActionsRecord =>
    Option.match(record, {
      onNone: () => ({ date: today, replies: [] }),
      onSome: (held) =>
        held.date === today
          ? held
          : {
              date: today,
              replies: [],
              ...(held.fetchedAt === undefined
                ? {}
                : { fetchedAt: held.fetchedAt }),
              ...(held.failure === undefined ? {} : { failure: held.failure }),
            },
    })

  // Saved only when the reason changes, so a tick that waits writes nothing.
  const fail = Effect.fnUntraced(function* (
    today: WibDate,
    now: DateTime.Utc,
    failure: Omit<FetchFailure, "at">
  ) {
    const current = dayRecord(today)
    if (
      current.date === Option.getOrUndefined(record)?.date &&
      current.failure?.reason === failure.reason &&
      current.failure.status === failure.status
    )
      return
    yield* save({
      ...current,
      failure: { at: DateTime.toEpochMillis(now), ...failure },
    })
  })

  // The tab's access token, none when Stockbit is signed out for this fetch.
  const usableToken = Effect.fnUntraced(function* (
    tab: PacedTab,
    now: DateTime.Utc
  ) {
    const credential = yield* tabCredential(tab)
    if (Option.isNone(credential)) return Option.none<string>()
    const { accessToken } = credential.value
    const claims = yield* claimsOf(accessToken)
    const expired = Option.exists(
      claims,
      ({ exp }) => exp * 1000 <= DateTime.toEpochMillis(now)
    )
    if (expired || accessToken === refused) return Option.none<string>()
    return Option.some(accessToken)
  })

  // Each list the day still lacks, in turn; a miss ends the try.
  const fetchMissing = Effect.fnUntraced(function* (
    tab: PacedTab,
    today: WibDate,
    now: DateTime.Utc,
    accessToken: string
  ) {
    for (const type of TYPES) {
      const current = dayRecord(today)
      if (current.replies.some((reply) => reply.type === type)) continue
      const answer = yield* tab.request({
        _tag: "fetch",
        url: `${CORPORATE_ACTION_URL}${type}`,
        headers: { authorization: `Bearer ${accessToken}` },
      })
      if (Option.isNone(answer)) {
        yield* Effect.logWarning(`Corporate actions (${type}) got no answer`)
        return yield* fail(today, now, { reason: "no-answer" })
      }
      const { status, body } = answer.value
      if (REFUSED.has(status)) {
        refused = accessToken
        yield* Effect.logWarning(`Stockbit refused the token (${status})`)
        return yield* fail(today, now, { reason: "signed-out" })
      }
      if (status !== 200) {
        yield* Effect.logWarning(`Corporate actions (${type}) got ${status}`)
        return yield* fail(today, now, { reason: "status", status })
      }
      const envelope = yield* Effect.orDie(
        encodeIngestUp({
          _tag: "CorporateActionReply",
          protocolVersion: IngestProtocolVersion,
          receivedAt: yield* DateTime.now,
          type,
          body,
        })
      )
      const replies = [...current.replies, { type, envelope }]
      const { failure: _, ...kept } = current
      yield* save(
        replies.length === TYPES.length
          ? { ...kept, replies, fetchedAt: DateTime.toEpochMillis(now) }
          : { ...current, replies }
      )
      yield* PubSub.publish(options.envelopes, envelope)
    }
  })

  // A try waits on the pacer, which a throttle stops for longer than RETRY,
  // so a tick meanwhile starts none.
  const trying = yield* Semaphore.make(1)

  // On a tick: fetch what the day lacks, unless a try is under way or
  // called Stockbit within RETRY. Forked, since the tab's answers come in as
  // worker events; the tick gives its fiber, none when it fetched nothing.
  // A defect is logged.
  const tick = Effect.fnUntraced(function* (
    tab: PacedTab & Pick<BrokerTab, "attached">,
    now: DateTime.Utc
  ) {
    const none = Option.none<Fiber.Fiber<unknown>>()
    const today = yield* wibDateAt(now)
    if (dayRecord(today).replies.length === TYPES.length) return none
    const ms = DateTime.toEpochMillis(now)
    if (ms - lastTry < Duration.toMillis(RETRY)) return none
    if (!(yield* tab.attached)) {
      yield* fail(today, now, { reason: "no-tab" })
      return none
    }
    const token = yield* usableToken(tab, now)
    if (Option.isNone(token)) {
      yield* fail(today, now, { reason: "signed-out" })
      return none
    }
    lastTry = ms
    const fetched = fetchMissing(tab, today, now, token.value).pipe(
      Effect.catchCause((cause) =>
        Effect.logError("Corporate actions fetch failed", cause)
      ),
      trying.withPermitsIfAvailable(1)
    )
    return Option.some(yield* Effect.forkScoped(fetched))
  })

  // The day's replies, for a target's fresh socket of that day.
  const catchUp = (day: WibDate) =>
    Effect.sync(() =>
      Option.match(record, {
        onNone: () => [],
        onSome: (held) =>
          held.date === day ? held.replies.map(({ envelope }) => envelope) : [],
      })
    )

  return { tick, catchUp }
})
