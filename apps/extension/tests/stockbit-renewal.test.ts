import { assert, describe, it } from "@effect/vitest"
import { DateTime, Effect, Option } from "effect"

import type { Answer, TabRequest, Window } from "../src/worker/broker.ts"
import { ACCESS_COOKIE, REFRESH_COOKIE } from "../src/worker/stockbit.ts"
import {
  makeStockbitRenewal,
  REFRESH_URL,
  type StockbitSignIn,
  type TokenPair,
} from "../src/worker/stockbit-renewal.ts"

const base64Url = (value: unknown) =>
  btoa(JSON.stringify(value))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "")

const at = (iso: string) => DateTime.makeUnsafe(iso)
const millis = (iso: string) => DateTime.toEpochMillis(at(iso))

// A Stockbit JWT issued at `iat` that expires at `exp`, both ISO instants.
const token = (iat: string, exp: string) =>
  `${base64Url({ alg: "RS256" })}.${base64Url({ data: { uid: 4242 }, iat: millis(iat) / 1000, exp: millis(exp) / 1000 })}.c2ln`

// A sign-in as the live test saw one: the access token for 24 h, the
// refresh token for 7 days.
const pairFrom = (iso: string, days: number) => {
  const issued = at(iso)
  const plus = (amount: { days: number }) =>
    DateTime.formatIso(DateTime.add(issued, amount))
  return {
    access: token(iso, plus({ days: days + 1 })),
    refresh: token(iso, plus({ days: days + 7 })),
  }
}

// Signed in Thursday 15:47 WIB: the access token expires Friday 15:47,
// inside Friday's window.
const SIGNED_IN = pairFrom("2026-12-10T08:47:54Z", 0)
const SIGNED_IN_EXPIRY = millis("2026-12-11T08:47:54Z")
// Thursday after the close: the next window ends Friday 16:35 WIB.
const THURSDAY_EVENING = at("2026-12-10T17:00:00+07:00")

const answer = (status: number, body = ""): Option.Option<Answer> =>
  Option.some({ _tag: "answer", id: 0, status, body })

// What Stockbit's refresh answers at `now`: a new pair issued then.
const renewedAt = (now: DateTime.Utc) => {
  const pair = pairFrom(DateTime.formatIso(now), 0)
  return answer(
    200,
    JSON.stringify({
      message: "Successfully refresh token",
      data: {
        access: { token: pair.access },
        refresh: { token: pair.refresh },
      },
    })
  )
}

// A Stockbit tab signed in with these cookies, whose refresh call answers
// `refreshed` (by default a new pair issued at the tick), recording what the
// renewal did to it. A written pair lands in its cookies.
const signedInTab = (options: {
  readonly cookies?: Readonly<Record<string, string>>
  readonly refreshed?: (now: DateTime.Utc) => Option.Option<Answer>
  readonly written?: boolean
  readonly stored?: StockbitSignIn
}) => {
  const cookies: Record<string, string> = {
    ...(options.cookies ?? {
      [ACCESS_COOKIE]: SIGNED_IN.access,
      [REFRESH_COOKIE]: SIGNED_IN.refresh,
    }),
  }
  const calls: Array<TabRequest> = []
  const writes: Array<TokenPair> = []
  const saved: Array<StockbitSignIn> = []
  let reloads = 0
  let now = THURSDAY_EVENING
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
        return (options.refreshed ?? renewedAt)(now)
      }),
  }
  return {
    tab,
    write: (pair: TokenPair) =>
      Effect.sync(() => {
        writes.push(pair)
        if (options.written === false) return false
        cookies[ACCESS_COOKIE] = pair.access.token
        cookies[REFRESH_COOKIE] = pair.refresh.token
        return true
      }),
    save: (signIn: StockbitSignIn) =>
      Effect.sync(() => void saved.push(signIn)),
    stored: Option.fromUndefinedOr(options.stored),
    calls,
    writes,
    saved,
    reloads: () => reloads,
    setNow: (instant: DateTime.Utc) => {
      now = instant
    },
  }
}

type Fake = ReturnType<typeof signedInTab>

// Ticks one renewal at each of `instants`, in `window`.
const ticks = Effect.fnUntraced(function* (
  fake: Fake,
  window: Window,
  ...instants: ReadonlyArray<DateTime.Utc>
) {
  const renewal = yield* makeStockbitRenewal(fake)
  for (const instant of instants) {
    fake.setNow(instant)
    yield* renewal.tick(window, instant)
  }
})

const refreshCalls = (fake: Fake) =>
  fake.calls.filter((call) => call._tag === "fetch")

describe("Stockbit renewal", () => {
  it.effect(
    "renews a token that would expire in the next window: the refresh token as the Bearer, the new pair written, then the tab reloaded, once",
    () =>
      Effect.gen(function* () {
        const fake = signedInTab({})
        yield* ticks(
          fake,
          "closed",
          THURSDAY_EVENING,
          at("2026-12-10T17:00:10+07:00")
        )
        assert.deepStrictEqual(refreshCalls(fake), [
          {
            _tag: "fetch",
            method: "POST",
            url: REFRESH_URL,
            headers: { authorization: `Bearer ${SIGNED_IN.refresh}` },
          },
        ])
        assert.strictEqual(fake.writes.length, 1)
        assert.strictEqual(
          fake.writes[0]?.access.exp,
          millis("2026-12-11T17:00:00+07:00") / 1000
        )
        assert.notStrictEqual(
          fake.writes[0]?.access.token,
          fake.writes[0]?.refresh.token
        )
        assert.strictEqual(fake.reloads(), 1)
        assert.deepStrictEqual(fake.saved.at(-1), {
          expiresAt: millis("2026-12-11T17:00:00+07:00"),
          signedOut: false,
        })
      })
  )

  it.effect(
    "keeps a sign-in alive over a weekend: no renewal Friday evening, one in the hour before it would expire",
    () =>
      Effect.gen(function* () {
        // Renewed Friday 17:00: it expires Saturday 17:00, and Monday's
        // window is more than a day away.
        const friday = pairFrom("2026-12-11T10:00:00Z", 0)
        const fake = signedInTab({
          cookies: {
            [ACCESS_COOKIE]: friday.access,
            [REFRESH_COOKIE]: friday.refresh,
          },
        })
        yield* ticks(
          fake,
          "closed",
          at("2026-12-11T17:10:00+07:00"),
          at("2026-12-12T15:30:00+07:00"),
          at("2026-12-12T16:05:00+07:00"),
          at("2026-12-12T16:05:10+07:00")
        )
        assert.deepStrictEqual(
          refreshCalls(fake).map((call) =>
            call._tag === "fetch" ? call.headers.authorization : ""
          ),
          [`Bearer ${friday.refresh}`]
        )
        assert.deepStrictEqual(fake.saved.at(-1), {
          expiresAt: millis("2026-12-13T16:05:00+07:00"),
          signedOut: false,
        })
      })
  )

  it.effect(
    "leaves the token alone while the market is open or in an auction, and while it outlives the next window, but shows its expiry",
    () =>
      Effect.gen(function* () {
        const open = signedInTab({})
        yield* ticks(open, "open", at("2026-12-10T15:00:00+07:00"))
        const auction = signedInTab({})
        yield* ticks(auction, "auction", at("2026-12-10T16:20:00+07:00"))
        // Thursday 07:00: the next window ends at 16:35 that day, before the
        // token expires on Friday.
        const outlives = signedInTab({})
        yield* ticks(outlives, "closed", at("2026-12-10T07:00:00+07:00"))
        for (const fake of [open, auction, outlives]) {
          assert.deepStrictEqual(refreshCalls(fake), [])
          assert.strictEqual(fake.reloads(), 0)
          assert.deepStrictEqual(fake.saved, [
            { expiresAt: SIGNED_IN_EXPIRY, signedOut: false },
          ])
        }
      })
  )

  it.effect(
    "shows Stockbit signed out when the renewal is refused or unreadable, and tries no other renewal with the same token",
    () =>
      Effect.gen(function* () {
        for (const refreshed of [
          answer(401, '{"message":"UNAUTHORIZED"}'),
          answer(200, '{"message":"ok","data":{}}'),
        ]) {
          const fake = signedInTab({ refreshed: () => refreshed })
          yield* ticks(fake, "closed", THURSDAY_EVENING, THURSDAY_EVENING)
          assert.strictEqual(refreshCalls(fake).length, 1)
          assert.deepStrictEqual(fake.writes, [])
          assert.strictEqual(fake.reloads(), 0)
          assert.deepStrictEqual(fake.saved.at(-1), {
            expiresAt: SIGNED_IN_EXPIRY,
            signedOut: true,
          })
        }
      })
  )

  it.effect(
    "keeps a refusal across a worker restart: the stored sign-in's refused token is not sent again",
    () =>
      Effect.gen(function* () {
        const fake = signedInTab({
          stored: { expiresAt: SIGNED_IN_EXPIRY, signedOut: true },
        })
        yield* ticks(fake, "closed", THURSDAY_EVENING)
        assert.deepStrictEqual(refreshCalls(fake), [])
        assert.isTrue(fake.saved.at(-1)?.signedOut)
      })
  )

  it.effect(
    "tries again on the next tick when the refresh got no answer or a server error, since nothing was retired",
    () =>
      Effect.gen(function* () {
        for (const refreshed of [Option.none(), answer(503), answer(429)]) {
          const fake = signedInTab({ refreshed: () => refreshed })
          yield* ticks(fake, "closed", THURSDAY_EVENING, THURSDAY_EVENING)
          assert.strictEqual(refreshCalls(fake).length, 2)
          assert.isFalse(fake.saved.at(-1)?.signedOut)
        }
      })
  )

  it.effect(
    "reloads nothing when the new pair could not be written, and shows Stockbit signed out",
    () =>
      Effect.gen(function* () {
        const fake = signedInTab({ written: false })
        yield* ticks(fake, "closed", THURSDAY_EVENING, THURSDAY_EVENING)
        assert.strictEqual(refreshCalls(fake).length, 1)
        assert.strictEqual(fake.reloads(), 0)
        assert.isTrue(fake.saved.at(-1)?.signedOut)
      })
  )

  it.effect(
    "shows Stockbit signed out, with no renewal, once the access token has expired or the tab holds none",
    () =>
      Effect.gen(function* () {
        const expired = signedInTab({})
        yield* ticks(expired, "closed", at("2026-12-11T16:40:00+07:00"))
        assert.deepStrictEqual(refreshCalls(expired), [])
        assert.deepStrictEqual(expired.saved, [
          { expiresAt: SIGNED_IN_EXPIRY, signedOut: true },
        ])
        const none = signedInTab({ cookies: {} })
        yield* ticks(none, "closed", THURSDAY_EVENING)
        assert.deepStrictEqual(refreshCalls(none), [])
        assert.deepStrictEqual(none.saved, [{ signedOut: true }])
      })
  )

  it.effect(
    "renews nothing without a refresh cookie, as with a credentialStorage sign-in",
    () =>
      Effect.gen(function* () {
        const fake = signedInTab({
          cookies: { [ACCESS_COOKIE]: SIGNED_IN.access },
        })
        yield* ticks(fake, "closed", THURSDAY_EVENING)
        assert.deepStrictEqual(refreshCalls(fake), [])
        assert.isFalse(fake.saved.at(-1)?.signedOut)
      })
  )
})
