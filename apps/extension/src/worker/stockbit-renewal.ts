// Stockbit renewal (apinrdw/kumora#959): the relay keeps a Google sign-in
// alive past its 24 h access token while the streaming window is closed.
import { nextOpenAfter, streamingEndOf, wibDateAt } from "@workspace/relay"
import { DateTime, Effect, Option, Schema, Semaphore } from "effect"

import type { BrokerCodesProgress } from "./broker-codes/run-queue.ts"
import type { Window } from "./broker.ts"
import { jwtPayloadText } from "./jwt.ts"
import type { RequestingTab } from "./pacer.ts"
import { ACCESS_COOKIE, REFRESH_COOKIE, tabCredential } from "./stockbit.ts"

// Decision: the relay is Stockbit's only renewer, and writes the new pair into the tab's cookies
// (apps/extension/docs/adr/0028-the-relay-renews-the-stockbit-sign-in-and-writes-its-cookies.md)
export const REFRESH_URL = "https://exodus.stockbit.com/login/refresh"

// A sign-in that would expire this soon is renewed whenever the window is
// closed, so it outlasts a weekend or a holiday, when the next window is
// more than a renewed token's lifetime away.
const KEEP_ALIVE_MS = 60 * 60_000

// One JWT and its expiry, in epoch seconds as the JWT gives it.
export interface Token {
  readonly token: string
  readonly exp: number
}
export interface TokenPair {
  readonly access: Token
  readonly refresh: Token
}

// The Stockbit sign-in as the options page and badge show it: when its
// access token expires, and whether the relay may no longer use it. Kept in
// session storage, it also keeps a refused renewal from being tried again
// after a worker restart.
export const StockbitSignIn = Schema.Struct({
  expiresAt: Schema.optional(Schema.Finite),
  signedOut: Schema.Boolean,
})
export type StockbitSignIn = typeof StockbitSignIn.Type

// Whether the owner must sign in to Stockbit again: its walk waits on a
// signed-out tab, or its renewal could not keep the sign-in.
export const stockbitSignedOut = (stored: {
  readonly progress: Option.Option<BrokerCodesProgress>
  readonly signIn: Option.Option<StockbitSignIn>
}) =>
  Option.exists(
    stored.progress,
    (progress) => progress.state === "paused" && progress.cause === "signed-out"
  ) || Option.exists(stored.signIn, (signIn) => signIn.signedOut)

const Claims = Schema.fromJsonString(
  Schema.Struct({ exp: Schema.Finite, iat: Schema.optional(Schema.Finite) })
)
const decodeClaims = Schema.decodeUnknownOption(Claims)

export const claimsOf = Effect.fnUntraced(function* (token: string) {
  return Option.flatMap(yield* jwtPayloadText(token), decodeClaims)
})

const JWTS = /eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g

// The new pair in the refresh's answer. Its layout was never seen, only that
// its `data` holds two JWTs (the live test of 2026-12-11), so the access
// token is told from the refresh token by its shorter lifetime.
const pairOf = Effect.fnUntraced(function* (body: string) {
  const tokens: Array<Token & { readonly lifetime: number }> = []
  for (const token of new Set(body.match(JWTS) ?? [])) {
    const claims = yield* claimsOf(token)
    if (Option.isNone(claims) || claims.value.iat === undefined)
      return Option.none<TokenPair>()
    const { exp, iat } = claims.value
    tokens.push({ token, exp, lifetime: exp - iat })
  }
  const [access, refresh] = tokens.sort((a, b) => a.lifetime - b.lifetime)
  if (tokens.length !== 2 || access === undefined || refresh === undefined)
    return Option.none<TokenPair>()
  return Option.some<TokenPair>({
    access: { token: access.token, exp: access.exp },
    refresh: { token: refresh.token, exp: refresh.exp },
  })
})

// The end of the next streaming window after `now`; none past the baked
// schedule.
const nextWindowEnd = Effect.fnUntraced(function* (now: DateTime.Utc) {
  const open = yield* nextOpenAfter(now)
  if (open === undefined) return Option.none<number>()
  return Option.some(
    DateTime.toEpochMillis(yield* streamingEndOf(yield* wibDateAt(open)))
  )
})

// The access token as the tick reads it: its expiry, and how long a renewed
// one lasts (its own lifetime), both in milliseconds.
interface Access {
  readonly expiresAt: number
  readonly lifetime: Option.Option<number>
}

// Whether a closed window's tick renews now: the token would expire in the
// next window and one renewed now would not, or it would expire within the
// hour, as over a weekend.
const isDue = Effect.fnUntraced(function* (access: Access, now: DateTime.Utc) {
  const nowMs = DateTime.toEpochMillis(now)
  if (access.expiresAt - nowMs <= KEEP_ALIVE_MS) return true
  const end = yield* nextWindowEnd(now)
  if (Option.isNone(end) || access.expiresAt > end.value) return false
  return Option.exists(
    access.lifetime,
    (lifetime) => nowMs + lifetime > end.value
  )
})

// A refresh Stockbit refused for the token itself; any other failure retired
// nothing, so the next tick tries again.
const REFUSED = new Set([401, 403])

export const makeStockbitRenewal = Effect.fnUntraced(function* (options: {
  readonly tab: RequestingTab & {
    readonly attached: Effect.Effect<boolean>
    readonly reload: Effect.Effect<void>
  }
  // Writes the pair into the tab's cookies; false when it could not.
  readonly write: (pair: TokenPair) => Effect.Effect<boolean>
  readonly save: (signIn: StockbitSignIn) => Effect.Effect<void>
  // What an earlier worker saved, before a restart.
  readonly stored: Option.Option<StockbitSignIn>
}) {
  const { tab } = options
  // A tick that finds a renewal still running skips it: a second refresh
  // would send the refresh token the first just retired.
  const running = yield* Semaphore.make(1)

  // None until this worker saved a sign-in: session storage outlives a
  // worker restart, so the first is saved even when it is unchanged.
  let shown = Option.none<StockbitSignIn>()
  const show = (signIn: StockbitSignIn) =>
    Effect.suspend(() => {
      if (
        Option.isSome(shown) &&
        JSON.stringify(signIn) === JSON.stringify(shown.value)
      )
        return Effect.void
      shown = Option.some(signIn)
      return options.save(signIn)
    })

  // The expiry of the access token whose renewal failed for good: no renewal
  // is tried again until the tab holds another token.
  let refused = Option.getOrUndefined(
    Option.flatMap(
      Option.filter(options.stored, (signIn) => signIn.signedOut),
      (signIn) => Option.fromUndefinedOr(signIn.expiresAt)
    )
  )

  const signOut = (expiresAt: number) =>
    Effect.suspend(() => {
      refused = expiresAt
      return show({ expiresAt, signedOut: true })
    })

  // The tab's access token, shown as it stands; none when there is none the
  // relay may renew.
  const readSignIn = Effect.fnUntraced(function* (now: DateTime.Utc) {
    if (!(yield* tab.attached)) return Option.none<Access>()
    const credential = yield* tabCredential(tab)
    if (Option.isNone(credential)) {
      yield* show({ signedOut: true })
      return Option.none<Access>()
    }
    const claims = yield* claimsOf(credential.value.accessToken)
    if (Option.isNone(claims)) return Option.none<Access>()
    const { exp, iat } = claims.value
    const expiresAt = exp * 1000
    if (expiresAt <= DateTime.toEpochMillis(now) || refused === expiresAt) {
      yield* show({ expiresAt, signedOut: true })
      return Option.none<Access>()
    }
    yield* show({ expiresAt, signedOut: false })
    return Option.some<Access>({
      expiresAt,
      lifetime: Option.map(Option.fromUndefinedOr(iat), (issued) =>
        Math.max(0, (exp - issued) * 1000)
      ),
    })
  })

  const renew = Effect.fnUntraced(function* (access: Access) {
    const cookie = yield* tab.request({ _tag: "cookie", name: REFRESH_COOKIE })
    const refreshToken = Option.getOrElse(
      Option.map(cookie, (each) => each.body),
      () => ""
    )
    if (refreshToken === "") return
    const answer = yield* tab.request({
      _tag: "fetch",
      method: "POST",
      url: REFRESH_URL,
      headers: { authorization: `Bearer ${refreshToken}` },
    })
    if (Option.isNone(answer)) return
    const { status, body } = answer.value
    if (REFUSED.has(status)) {
      yield* Effect.logWarning(`Stockbit refused the renewal (${status})`)
      return yield* signOut(access.expiresAt)
    }
    if (status !== 200) return
    // A 200 retired the old pair: one that can't be read or written leaves
    // the tab signed out, and a reload would only show it.
    const pair = yield* pairOf(body)
    if (Option.isNone(pair)) {
      yield* Effect.logWarning("Stockbit's renewal answer held no pair")
      return yield* signOut(access.expiresAt)
    }
    if (!(yield* options.write(pair.value)))
      return yield* signOut(access.expiresAt)
    yield* show({ expiresAt: pair.value.access.exp * 1000, signedOut: false })
    yield* tab.reload
  })

  const tick = (window: Window, now: DateTime.Utc) =>
    running.withPermitsIfAvailable(1)(
      Effect.gen(function* () {
        const access = yield* readSignIn(now)
        if (Option.isNone(access) || window !== "closed") return
        if (yield* isDue(access.value, now)) yield* renew(access.value)
      })
    )

  return { tick }
})

// Where a Google sign-in keeps its pair: HttpOnly, Secure, SameSite=Lax
// cookies on `.api.stockbit.com`, each expiring with its JWT, and the page's
// `sb_is_social_logged_in` flag on `.stockbit.com`, which expires with the
// access token (the live test of 2026-12-11). The manifest's
// `https://*.stockbit.com/*` host permission covers both.
const API_COOKIES = {
  url: "https://exodus.api.stockbit.com/",
  domain: ".api.stockbit.com",
}
const SITE_URL = "https://stockbit.com/"
const SIGNED_IN_FLAG = "sb_is_social_logged_in"

// Decision: the relay is Stockbit's only renewer, and writes the new pair into the tab's cookies
// (apps/extension/docs/adr/0028-the-relay-renews-the-stockbit-sign-in-and-writes-its-cookies.md)
export const writeChromeCookies = (pair: TokenPair) =>
  Effect.gen(function* () {
    for (const [name, token] of [
      [ACCESS_COOKIE, pair.access],
      [REFRESH_COOKIE, pair.refresh],
    ] as const)
      yield* Effect.tryPromise(() =>
        chrome.cookies.set({
          ...API_COOKIES,
          name,
          value: token.token,
          path: "/",
          secure: true,
          httpOnly: true,
          sameSite: "lax",
          expirationDate: token.exp,
        })
      )
    const flag = yield* Effect.tryPromise(() =>
      chrome.cookies.get({ url: SITE_URL, name: SIGNED_IN_FLAG })
    )
    if (flag === null || flag === undefined) return true
    yield* Effect.tryPromise(() =>
      chrome.cookies.set({
        url: SITE_URL,
        name: flag.name,
        value: flag.value,
        domain: flag.domain,
        path: flag.path,
        secure: flag.secure,
        sameSite: flag.sameSite,
        expirationDate: pair.access.exp,
      })
    )
    return true
  }).pipe(
    Effect.tapError((error) =>
      Effect.logWarning("Stockbit cookie write failed", error)
    ),
    Effect.orElseSucceed(() => false)
  )
