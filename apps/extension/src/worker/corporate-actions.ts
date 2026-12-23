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

import { FIRST_HISTORY_DAY } from "./broker-codes/history.ts"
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

// The backfill (issue apinrdw/kumora#1118): every list of every calendar
// year from the year of the History walk's first day, the oldest day broker
// totals can ever be built for, through the current year. Each list kept is
// recorded here, under its own key (settings.ts), so a backfill a restart or
// a miss cut short goes on with only the lists it lacks. Its replies are
// sent once, never to a later socket: a fresh socket's catch-up is the day's
// lists alone.
export const BACKFILL_FIRST_YEAR = Number(FIRST_HISTORY_DAY.slice(0, 4))

export const CorporateActionsBackfill = Schema.Struct({
  kept: Schema.Array(
    Schema.Struct({ type: CorporateActionType, year: Schema.Int })
  ),
  // When the last list of the years asked for was kept.
  completedAt: Schema.optionalKey(Schema.Finite),
})
export type CorporateActionsBackfill = typeof CorporateActionsBackfill.Type

export interface CorporateActionsBackfillStore {
  readonly load: Effect.Effect<Option.Option<CorporateActionsBackfill>>
  readonly save: (record: CorporateActionsBackfill) => Effect.Effect<void>
}

// Each list the backfill lacks through `today`'s year, oldest year first.
export const backfillPending = (
  record: CorporateActionsBackfill | undefined,
  today: WibDate
) => {
  const through = Number(today.slice(0, 4))
  const pending: Array<{
    readonly type: CorporateActionType
    readonly year: number
  }> = []
  for (let year = BACKFILL_FIRST_YEAR; year <= through; year++)
    for (const type of TYPES)
      if (
        !record?.kept.some((kept) => kept.type === type && kept.year === year)
      )
        pending.push({ type, year })
  return pending
}

// A try that called Stockbit and missed waits this long before the next:
// three lists a day need no faster retry. Waiting on a sign-in or a tab
// calls nothing, so the first tick after either goes at once.
const RETRY = Duration.minutes(5)

const REFUSED = new Set([401, 403])

type CorporateActionType = typeof CorporateActionType.Type

export const makeCorporateActions = Effect.fnUntraced(function* (options: {
  readonly store: CorporateActionsStore
  readonly backfillStore: CorporateActionsBackfillStore
  // Whether Production's ingest socket is open. A backfill reply goes up
  // once, so the backfill fetches only while it is.
  readonly connected: Effect.Effect<boolean>
  readonly envelopes: PubSub.PubSub<EncodedIngestUp>
}) {
  let record = yield* options.store.load
  let backfill = Option.getOrUndefined(yield* options.backfillStore.load)
  // When the latest try that called Stockbit missed.
  let lastMiss = Number.NEGATIVE_INFINITY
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

  // One list from Stockbit, its reply as an envelope; none on a miss, which
  // is recorded and ends the try.
  const fetchList = Effect.fnUntraced(function* (
    tab: PacedTab,
    today: WibDate,
    now: DateTime.Utc,
    accessToken: string,
    list: { readonly type: CorporateActionType; readonly year?: number }
  ) {
    const { type, year } = list
    const missed = Effect.sync(() => {
      lastMiss = DateTime.toEpochMillis(now)
      return Option.none<EncodedIngestUp>()
    })
    const what = year === undefined ? type : `${type} ${year}`
    const answer = yield* tab.request({
      _tag: "fetch",
      url: `${CORPORATE_ACTION_URL}${type}${year === undefined ? "" : `?year=${year}`}`,
      headers: { authorization: `Bearer ${accessToken}` },
    })
    if (Option.isNone(answer)) {
      yield* Effect.logWarning(`Corporate actions (${what}) got no answer`)
      yield* fail(today, now, { reason: "no-answer" })
      return yield* missed
    }
    const { status, body } = answer.value
    if (REFUSED.has(status)) {
      refused = accessToken
      yield* Effect.logWarning(`Stockbit refused the token (${status})`)
      yield* fail(today, now, { reason: "signed-out" })
      return yield* missed
    }
    if (status !== 200) {
      yield* Effect.logWarning(`Corporate actions (${what}) got ${status}`)
      yield* fail(today, now, { reason: "status", status })
      return yield* missed
    }
    return Option.some(
      yield* Effect.orDie(
        encodeIngestUp({
          _tag: "CorporateActionReply",
          protocolVersion: IngestProtocolVersion,
          receivedAt: yield* DateTime.now,
          type,
          ...(year === undefined ? {} : { year }),
          body,
        })
      )
    )
  })

  // Each list the day still lacks, in turn; whether it kept them all.
  const fetchDay = Effect.fnUntraced(function* (
    tab: PacedTab,
    today: WibDate,
    now: DateTime.Utc,
    accessToken: string
  ) {
    for (const type of TYPES) {
      const current = dayRecord(today)
      if (current.replies.some((reply) => reply.type === type)) continue
      const envelope = yield* fetchList(tab, today, now, accessToken, { type })
      if (Option.isNone(envelope)) return false
      const replies = [...current.replies, { type, envelope: envelope.value }]
      const { failure: _, ...kept } = current
      yield* save(
        replies.length === TYPES.length
          ? { ...kept, replies, fetchedAt: DateTime.toEpochMillis(now) }
          : { ...current, replies }
      )
      yield* PubSub.publish(options.envelopes, envelope.value)
    }
    return true
  })

  // One list the backfill lacked, kept: recorded, and a failure left on the
  // day's record, the backfill's own, dropped.
  const keepBackfilled = Effect.fnUntraced(function* (
    today: WibDate,
    now: DateTime.Utc,
    list: { readonly type: CorporateActionType; readonly year: number }
  ) {
    const kept = [...(backfill?.kept ?? []), list]
    backfill = {
      kept,
      ...(backfillPending({ kept }, today).length === 0
        ? { completedAt: DateTime.toEpochMillis(now) }
        : {}),
    }
    yield* options.backfillStore.save(backfill)
    const { failure, ...rest } = dayRecord(today)
    if (failure !== undefined) yield* save(rest)
  })

  // The day's lists, then each the backfill lacks while Production's socket
  // is open; a miss ends the try.
  const fetchMissing = Effect.fnUntraced(function* (
    tab: PacedTab,
    today: WibDate,
    now: DateTime.Utc,
    accessToken: string
  ) {
    if (!(yield* fetchDay(tab, today, now, accessToken))) return
    for (const list of backfillPending(backfill, today)) {
      if (!(yield* options.connected)) return
      const envelope = yield* fetchList(tab, today, now, accessToken, list)
      if (Option.isNone(envelope)) return
      yield* PubSub.publish(options.envelopes, envelope.value)
      yield* keepBackfilled(today, now, list)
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
    const backfillDue =
      backfillPending(backfill, today).length > 0 && (yield* options.connected)
    if (dayRecord(today).replies.length === TYPES.length && !backfillDue)
      return none
    const ms = DateTime.toEpochMillis(now)
    if (ms - lastMiss < Duration.toMillis(RETRY)) return none
    if (!(yield* tab.attached)) {
      yield* fail(today, now, { reason: "no-tab" })
      return none
    }
    const token = yield* usableToken(tab, now)
    if (Option.isNone(token)) {
      yield* fail(today, now, { reason: "signed-out" })
      return none
    }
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
