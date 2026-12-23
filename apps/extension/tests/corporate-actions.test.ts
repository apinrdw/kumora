// Seam 4 of spec apinrdw/kumora#1113: the relay's daily fetch of Stockbit's
// corporate actions, from the Stockbit tab with the tab's own token, each
// reply sent up raw.
import { assert, describe, it } from "@effect/vitest"
import { type EncodedIngestUp, WibDate, decodeIngestUp } from "@workspace/relay"
import { DateTime, Effect, Fiber, Option, PubSub } from "effect"
import { TestClock } from "effect/testing"

import type { Answer, TabRequest } from "../src/worker/broker.ts"
import {
  makeCorporateActions,
  type CorporateActionsRecord,
} from "../src/worker/corporate-actions.ts"
import type { PacedTab } from "../src/worker/pacer.ts"
import { ACCESS_COOKIE } from "../src/worker/stockbit.ts"
import { REFRESH_URL } from "../src/worker/stockbit-renewal.ts"

// An instant written as a WIB wall-clock time.
const wib = (dateTime: string) => DateTime.makeUnsafe(`${dateTime}+07:00`)

const base64Url = (value: unknown) =>
  btoa(JSON.stringify(value))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "")

// A Stockbit access token that expires at `exp`, a WIB wall-clock time.
const token = (exp: string, uid = 4242) =>
  `${base64Url({ alg: "RS256" })}.${base64Url({ data: { uid }, exp: DateTime.toEpochMillis(wib(exp)) / 1000 })}.c2ln`

const LIVE = token("2026-12-24T23:00:00")
const URLS = [
  "https://exodus.stockbit.com/corpaction/stocksplit",
  "https://exodus.stockbit.com/corpaction/reversesplit",
  "https://exodus.stockbit.com/corpaction/rightissue",
]
const bodyOf = (url: string) =>
  `{"data":{"${url.split("/").at(-1)}":[]},"message":"ok"}`

const answer = (status: number, body = ""): Option.Option<Answer> =>
  Option.some({ _tag: "answer", id: 0, status, body })

// A Stockbit tab whose access cookie holds `cookie` and whose corporate-action
// routes answer by `answers` (a 200 with the route's own body by default),
// a store in memory, and every envelope published.
const harness = Effect.fnUntraced(function* (options: {
  readonly cookie?: string
  readonly attached?: boolean
  readonly held?: CorporateActionsRecord
  readonly answers?: (url: string) => Option.Option<Answer>
}) {
  let cookie = options.cookie ?? LIVE
  let answers = options.answers ?? ((url: string) => answer(200, bodyOf(url)))
  let stored = Option.fromNullishOr(options.held)
  const fetches: Array<Extract<TabRequest, { _tag: "fetch" }>> = []
  const envelopes = yield* PubSub.sliding<EncodedIngestUp>(16)
  const published = yield* PubSub.subscribe(envelopes)
  const corporateActions = yield* makeCorporateActions({
    store: {
      load: Effect.sync(() => stored),
      save: (record) =>
        Effect.sync(() => {
          stored = Option.some(record)
        }),
    },
    envelopes,
  })
  const tab = {
    attached: Effect.succeed(options.attached ?? true),
    request: (request: TabRequest) =>
      Effect.sync(() => {
        if (request._tag === "cookie")
          return answer(200, request.name === ACCESS_COOKIE ? cookie : "")
        if (request._tag !== "fetch") return Option.none()
        fetches.push(request)
        return answers(request.url)
      }),
  } as PacedTab & { readonly attached: Effect.Effect<boolean> }
  // A tick at `dateTime`, run to the end of its fetch.
  const tick = Effect.fnUntraced(function* (dateTime: string) {
    const fiber = yield* corporateActions.tick(tab, wib(dateTime))
    if (Option.isSome(fiber)) yield* Fiber.await(fiber.value)
  })
  const sent = Effect.gen(function* () {
    const messages = []
    for (const text of yield* PubSub.takeUpTo(published, 16))
      messages.push(yield* decodeIngestUp(text))
    return messages
  })
  return {
    corporateActions,
    tick,
    fetches,
    sent,
    stored: () => Option.getOrUndefined(stored),
    signIn: (next: string) => {
      cookie = next
    },
    answer: (next: (url: string) => Option.Option<Answer>) => {
      answers = next
    },
  }
})

describe("Stockbit's corporate actions", () => {
  it.effect(
    "are fetched once a WIB day from the Stockbit tab with its own token, and each reply goes up raw",
    () =>
      Effect.gen(function* () {
        const relay = yield* harness({})
        yield* relay.tick("2026-12-23T08:40:00")
        assert.deepStrictEqual(
          relay.fetches.map(({ url }) => url),
          URLS
        )
        for (const fetch of relay.fetches)
          assert.strictEqual(fetch.headers.authorization, `Bearer ${LIVE}`)
        const sent = yield* relay.sent
        assert.deepStrictEqual(
          sent.map((message) =>
            message._tag === "CorporateActionReply"
              ? [message.type, message.body, "year" in message]
              : message._tag
          ),
          [
            ["stocksplit", bodyOf(URLS[0]!), false],
            ["reversesplit", bodyOf(URLS[1]!), false],
            ["rightissue", bodyOf(URLS[2]!), false],
          ]
        )
        assert.strictEqual(
          relay.stored()?.fetchedAt,
          DateTime.toEpochMillis(wib("2026-12-23T08:40:00"))
        )
        assert.isUndefined(relay.stored()?.failure)

        yield* TestClock.adjust("1 hour")
        yield* relay.tick("2026-12-23T09:40:00")
        assert.lengthOf(relay.fetches, 3)

        yield* relay.tick("2026-12-24T08:40:00")
        assert.lengthOf(relay.fetches, 6)
      })
  )

  it.effect(
    "a fresh socket of the day gets the day's replies again, and an earlier day's none",
    () =>
      Effect.gen(function* () {
        const relay = yield* harness({})
        yield* relay.tick("2026-12-23T08:40:00")
        const sent = yield* relay.corporateActions.catchUp(
          WibDate.make("2026-12-23")
        )
        assert.lengthOf(sent, 3)
        assert.deepStrictEqual(
          yield* relay.corporateActions.catchUp(WibDate.make("2026-12-24")),
          []
        )
      })
  )

  it.effect(
    "a worker that restarts keeps the day's replies and fetches none",
    () =>
      Effect.gen(function* () {
        const first = yield* harness({})
        yield* first.tick("2026-12-23T08:40:00")
        const restarted = yield* harness({ held: first.stored()! })
        yield* restarted.tick("2026-12-23T10:00:00")
        assert.lengthOf(restarted.fetches, 0)
        assert.lengthOf(
          yield* restarted.corporateActions.catchUp(WibDate.make("2026-12-23")),
          3
        )
      })
  )

  it.effect(
    "waits while Stockbit is signed out, and goes once the owner signs in",
    () =>
      Effect.gen(function* () {
        const relay = yield* harness({ cookie: "" })
        yield* relay.tick("2026-12-23T08:40:00")
        assert.lengthOf(relay.fetches, 0)
        assert.strictEqual(relay.stored()?.failure?.reason, "signed-out")

        // An expired token is signed out too: it is never renewed here.
        relay.signIn(token("2026-12-23T08:00:00"))
        yield* TestClock.adjust("10 seconds")
        yield* relay.tick("2026-12-23T08:40:10")
        assert.lengthOf(relay.fetches, 0)

        relay.signIn(LIVE)
        yield* TestClock.adjust("10 seconds")
        yield* relay.tick("2026-12-23T08:40:20")
        assert.lengthOf(relay.fetches, 3)
        assert.lengthOf(yield* relay.sent, 3)
        assert.isUndefined(relay.stored()?.failure)
      })
  )

  it.effect(
    "a token Stockbit refuses is never renewed, and only a new sign-in fetches again",
    () =>
      Effect.gen(function* () {
        const relay = yield* harness({ answers: () => answer(401, "{}") })
        yield* relay.tick("2026-12-23T08:40:00")
        assert.lengthOf(relay.fetches, 1)
        assert.strictEqual(relay.stored()?.failure?.reason, "signed-out")
        assert.lengthOf(yield* relay.sent, 0)

        relay.answer((url) => answer(200, bodyOf(url)))
        yield* TestClock.adjust("1 hour")
        yield* relay.tick("2026-12-23T09:40:00")
        assert.lengthOf(relay.fetches, 1)

        relay.signIn(token("2026-12-24T23:00:00", 4243))
        yield* TestClock.adjust("10 seconds")
        yield* relay.tick("2026-12-23T09:40:10")
        assert.lengthOf(relay.fetches, 4)
        assert.isFalse(relay.fetches.some(({ url }) => url === REFRESH_URL))
      })
  )

  it.effect(
    "a failed reply is retried after five minutes, not before, and only the lists still missing",
    () =>
      Effect.gen(function* () {
        const relay = yield* harness({
          answers: (url) =>
            url.endsWith("rightissue")
              ? answer(500, "oops")
              : answer(200, bodyOf(url)),
        })
        yield* relay.tick("2026-12-23T08:40:00")
        assert.lengthOf(yield* relay.sent, 2)
        assert.deepStrictEqual(relay.stored()?.failure, {
          at: DateTime.toEpochMillis(wib("2026-12-23T08:40:00")),
          reason: "status",
          status: 500,
        })
        assert.isUndefined(relay.stored()?.fetchedAt)

        relay.answer((url) => answer(200, bodyOf(url)))
        yield* TestClock.adjust("4 minutes")
        yield* relay.tick("2026-12-23T08:44:00")
        assert.lengthOf(relay.fetches, 3)
        yield* TestClock.adjust("1 minute")
        yield* relay.tick("2026-12-23T08:45:00")
        assert.deepStrictEqual(
          relay.fetches.slice(3).map(({ url }) => url),
          [URLS[2]]
        )
        assert.lengthOf(yield* relay.sent, 1)
        assert.lengthOf(
          yield* relay.corporateActions.catchUp(WibDate.make("2026-12-23")),
          3
        )
        assert.isUndefined(relay.stored()?.failure)
        assert.isDefined(relay.stored()?.fetchedAt)
      })
  )

  it.effect("no answer from the tab is a failure the options page shows", () =>
    Effect.gen(function* () {
      const relay = yield* harness({ answers: () => Option.none() })
      yield* relay.tick("2026-12-23T08:40:00")
      assert.strictEqual(relay.stored()?.failure?.reason, "no-answer")
      assert.lengthOf(yield* relay.sent, 0)
    })
  )

  it.effect("waits for an open Stockbit tab", () =>
    Effect.gen(function* () {
      const relay = yield* harness({ attached: false })
      yield* relay.tick("2026-12-23T08:40:00")
      assert.lengthOf(relay.fetches, 0)
      assert.strictEqual(relay.stored()?.failure?.reason, "no-tab")
    })
  )
})
