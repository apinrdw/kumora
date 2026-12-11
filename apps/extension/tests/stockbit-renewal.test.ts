import { assert, describe, it } from "@effect/vitest"
import { DateTime, Effect, Option } from "effect"

import type { Answer, TabRequest, Window } from "../src/worker/broker.ts"
import {
  makeStockbitRenewal,
  REFRESH_URL,
  type StockbitSession,
  type TokenPair,
} from "../src/worker/stockbit-renewal.ts"

const base64Url = (value: unknown) =>
  btoa(JSON.stringify(value))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "")

const at = (iso: string) => DateTime.makeUnsafe(iso)
const seconds = (iso: string) => DateTime.toEpochMillis(at(iso)) / 1000

// A Stockbit JWT issued at `iat` that expires at `exp`, both ISO instants.
const token = (iat: string, exp: string) =>
  `${base64Url({ alg: "RS256" })}.${base64Url({ data: { uid: 4242 }, iat: seconds(iat), exp: seconds(exp) })}.c2ln`

// The live test's sign-in: issued Friday 15:47 WIB, the access token for
// 24 h and the refresh token for 7 days.
const ACCESS = token("2026-12-11T15:47:54+07:00", "2026-12-12T15:47:54+07:00")
const REFRESH = token("2026-12-11T15:47:54+07:00", "2026-12-18T15:47:54+07:00")
// What a renewal at 17:00 hands back.
const NEW_ACCESS = token(
  "2026-12-11T17:00:13+07:00",
  "2026-12-12T17:00:13+07:00"
)
const NEW_REFRESH = token(
  "2026-12-11T17:00:13+07:00",
  "2026-12-18T17:00:13+07:00"
)
const RENEWED = JSON.stringify({
  message: "Successfully refresh token",
  data: { access: { token: NEW_ACCESS }, refresh: { token: NEW_REFRESH } },
})

// Friday after the close: the next window ends Monday 16:35 WIB.
const FRIDAY_EVENING = at("2026-12-11T17:00:00+07:00")

const answer = (status: number, body = ""): Option.Option<Answer> =>
  Option.some({ _tag: "answer", id: 0, status, body })

// A Stockbit tab signed in with these cookies, whose refresh call answers
// `refreshed`, recording what the renewal did to it.
const signedInTab = (options: {
  readonly cookies?: Readonly<Record<string, string>>
  readonly refreshed?: Option.Option<Answer>
}) => {
  const cookies = options.cookies ?? {
    sb_social_access_token: ACCESS,
    sb_social_refresh_token: REFRESH,
  }
  const calls: Array<TabRequest> = []
  const writes: Array<TokenPair> = []
  const saved: Array<StockbitSession> = []
  let reloads = 0
  const tab = {
    attached: Effect.succeed(true),
    reload: Effect.sync(() => {
      reloads++
    }),
    request: (request: TabRequest) =>
      Effect.sync(() => {
        calls.push(request)
        if (request._tag === "cookie")
          return answer(200, cookies[request.name] ?? "")
        return options.refreshed ?? answer(200, RENEWED)
      }),
  }
  return {
    tab,
    write: (pair: TokenPair) => Effect.sync(() => void writes.push(pair)),
    save: (session: StockbitSession) =>
      Effect.sync(() => void saved.push(session)),
    calls,
    writes,
    saved,
    reloads: () => reloads,
  }
}

const tickOnce = Effect.fnUntraced(function* (
  fake: ReturnType<typeof signedInTab>,
  window: Window,
  now: DateTime.Utc
) {
  const renewal = yield* makeStockbitRenewal(fake)
  yield* renewal.tick(window, now)
})

const refreshCalls = (fake: ReturnType<typeof signedInTab>) =>
  fake.calls.filter((call) => call._tag === "fetch")

describe("Stockbit renewal", () => {
  it.effect(
    "renews a token that would expire before the next window ends: the refresh token as the Bearer, the new pair written, then the tab reloaded",
    () =>
      Effect.gen(function* () {
        const fake = signedInTab({})
        yield* tickOnce(fake, "closed", FRIDAY_EVENING)
        assert.deepStrictEqual(refreshCalls(fake), [
          {
            _tag: "fetch",
            method: "POST",
            url: REFRESH_URL,
            headers: { authorization: `Bearer ${REFRESH}` },
          },
        ])
        assert.deepStrictEqual(
          fake.writes.map((pair) => [pair.access.token, pair.refresh.token]),
          [[NEW_ACCESS, NEW_REFRESH]]
        )
        assert.strictEqual(
          fake.writes[0]?.access.exp,
          seconds("2026-12-12T17:00:13+07:00")
        )
        assert.strictEqual(fake.reloads(), 1)
        assert.deepStrictEqual(fake.saved.at(-1), {
          expiresAt: seconds("2026-12-12T17:00:13+07:00") * 1000,
          signedOut: false,
        })
      })
  )

  it.effect(
    "leaves the token alone while the market is open or in an auction, and while it outlives the next window, but shows its expiry",
    () =>
      Effect.gen(function* () {
        const open = signedInTab({})
        yield* tickOnce(open, "open", at("2026-12-11T15:00:00+07:00"))
        const auction = signedInTab({})
        yield* tickOnce(auction, "auction", at("2026-12-11T16:20:00+07:00"))
        // Friday 07:00: the next window ends at 16:35 today, before 15:47
        // tomorrow.
        const outlives = signedInTab({})
        yield* tickOnce(outlives, "closed", at("2026-12-11T07:00:00+07:00"))
        for (const fake of [open, auction, outlives]) {
          assert.deepStrictEqual(refreshCalls(fake), [])
          assert.strictEqual(fake.reloads(), 0)
          assert.deepStrictEqual(fake.saved, [
            {
              expiresAt: seconds("2026-12-12T15:47:54+07:00") * 1000,
              signedOut: false,
            },
          ])
        }
      })
  )

  it.effect(
    "shows Stockbit signed out when the renewal is refused, and tries no other renewal with the same token",
    () =>
      Effect.gen(function* () {
        for (const refreshed of [
          answer(401, '{"message":"UNAUTHORIZED"}'),
          answer(200, '{"message":"ok","data":{}}'),
        ]) {
          const fake = signedInTab({ refreshed })
          const renewal = yield* makeStockbitRenewal(fake)
          yield* renewal.tick("closed", FRIDAY_EVENING)
          yield* renewal.tick("closed", FRIDAY_EVENING)
          assert.strictEqual(refreshCalls(fake).length, 1)
          assert.deepStrictEqual(fake.writes, [])
          assert.strictEqual(fake.reloads(), 0)
          assert.deepStrictEqual(fake.saved.at(-1), {
            expiresAt: seconds("2026-12-12T15:47:54+07:00") * 1000,
            signedOut: true,
          })
        }
      })
  )

  it.effect(
    "tries again on the next tick when the refresh got no answer, since nothing was retired",
    () =>
      Effect.gen(function* () {
        const fake = signedInTab({ refreshed: Option.none() })
        const renewal = yield* makeStockbitRenewal(fake)
        yield* renewal.tick("closed", FRIDAY_EVENING)
        yield* renewal.tick("closed", FRIDAY_EVENING)
        assert.strictEqual(refreshCalls(fake).length, 2)
        assert.isFalse(fake.saved.at(-1)?.signedOut)
      })
  )

  it.effect(
    "shows Stockbit signed out, with no renewal, once the access token has expired or the tab holds none",
    () =>
      Effect.gen(function* () {
        const expired = signedInTab({})
        yield* tickOnce(expired, "closed", at("2026-12-12T16:00:00+07:00"))
        assert.deepStrictEqual(refreshCalls(expired), [])
        assert.deepStrictEqual(expired.saved, [
          {
            expiresAt: seconds("2026-12-12T15:47:54+07:00") * 1000,
            signedOut: true,
          },
        ])
        const none = signedInTab({ cookies: {} })
        yield* tickOnce(none, "closed", FRIDAY_EVENING)
        assert.deepStrictEqual(refreshCalls(none), [])
        assert.deepStrictEqual(none.saved, [{ signedOut: true }])
      })
  )

  it.effect(
    "renews nothing without a refresh cookie, as with a credentialStorage sign-in",
    () =>
      Effect.gen(function* () {
        const fake = signedInTab({
          cookies: { sb_social_access_token: ACCESS },
        })
        yield* tickOnce(fake, "closed", FRIDAY_EVENING)
        assert.deepStrictEqual(refreshCalls(fake), [])
        assert.isFalse(fake.saved.at(-1)?.signedOut)
      })
  )
})
