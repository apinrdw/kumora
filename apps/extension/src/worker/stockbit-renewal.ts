// Stockbit renewal (apinrdw/kumora#959): a Google sign-in's access token and
// `sb_is_social_logged_in` both end 24 h after sign-in, and the page then
// signs itself out though its refresh token lasts 7 days. So while the
// relay's streaming window is closed, the relay trades the refresh token for
// a new pair before the access token would expire during the next window,
// writes the pair into the tab's own cookies and reloads the tab.
import { nextOpenAfter, streamingEndOf, wibDateAt } from "@workspace/relay"
import { DateTime, Effect, Option, Schema, Semaphore } from "effect"

import type { Window } from "./broker.ts"
import { jwtPayloadText } from "./jwt.ts"
import type { RequestingTab } from "./pacer.ts"
import { tabCredential } from "./stockbit.ts"

// Decision: the relay is Stockbit's only refresher, and writes the new pair into the tab's cookies
// (apps/extension/docs/adr/0028-the-relay-renews-the-stockbit-sign-in-and-writes-its-cookies.md)
export const REFRESH_URL = "https://exodus.stockbit.com/login/refresh"
const REFRESH_COOKIE = "sb_social_refresh_token"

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
// access token expires, and whether the relay may no longer use it.
export const StockbitSession = Schema.Struct({
  expiresAt: Schema.optional(Schema.Finite),
  signedOut: Schema.Boolean,
})
export type StockbitSession = typeof StockbitSession.Type

const Claims = Schema.fromJsonString(
  Schema.Struct({ exp: Schema.Finite, iat: Schema.optional(Schema.Finite) })
)
const decodeClaims = Schema.decodeUnknownOption(Claims)

const claimsOf = Effect.fnUntraced(function* (token: string) {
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
  if (open === undefined) return Option.none<DateTime.Utc>()
  return Option.some(yield* streamingEndOf(yield* wibDateAt(open)))
})

export const makeStockbitRenewal = Effect.fnUntraced(function* (options: {
  readonly tab: RequestingTab & {
    readonly attached: Effect.Effect<boolean>
    readonly reload: Effect.Effect<void>
  }
  readonly write: (pair: TokenPair) => Effect.Effect<void>
  readonly save: (session: StockbitSession) => Effect.Effect<void>
}) {
  const { tab } = options
  // A tick that finds a renewal still running skips it: a second refresh
  // would send the refresh token the first just retired.
  const running = yield* Semaphore.make(1)

  // None until this worker saved a session: session storage outlives a
  // worker restart, so the first is saved even when it is unchanged.
  let shown = Option.none<StockbitSession>()
  const show = (session: StockbitSession) =>
    Effect.suspend(() => {
      if (
        Option.isSome(shown) &&
        JSON.stringify(session) === JSON.stringify(shown.value)
      )
        return Effect.void
      shown = Option.some(session)
      return options.save(session)
    })

  // The access token's expiry whose renewal Stockbit refused: no renewal is
  // tried again until the tab holds another token.
  let refused: number | undefined

  const renew = Effect.fnUntraced(function* (now: DateTime.Utc) {
    if (!(yield* tab.attached)) return
    const credential = yield* tabCredential(tab)
    if (Option.isNone(credential)) return yield* show({ signedOut: true })
    const claims = yield* claimsOf(credential.value.accessToken)
    if (Option.isNone(claims)) return
    const { exp } = claims.value
    const expiresAt = exp * 1000
    if (expiresAt <= DateTime.toEpochMillis(now) || refused === exp)
      return yield* show({ expiresAt, signedOut: true })
    yield* show({ expiresAt, signedOut: false })
    return { exp, expiresAt }
  })

  const tick = (window: Window, now: DateTime.Utc) =>
    running.withPermitsIfAvailable(1)(
      Effect.gen(function* () {
        const current = yield* renew(now)
        if (current === undefined || window !== "closed") return
        const end = yield* nextWindowEnd(now)
        if (
          Option.isNone(end) ||
          current.expiresAt > DateTime.toEpochMillis(end.value)
        )
          return
        const cookie = yield* tab.request({
          _tag: "cookie",
          name: REFRESH_COOKIE,
        })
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
        // No answer: nothing was retired, so the next tick tries again.
        if (Option.isNone(answer) || answer.value.status === 0) return
        const pair =
          answer.value.status === 200
            ? yield* pairOf(answer.value.body)
            : Option.none<TokenPair>()
        if (Option.isNone(pair)) {
          refused = current.exp
          yield* Effect.logWarning(
            `Stockbit refused the renewal (${answer.value.status})`
          )
          return yield* show({ expiresAt: current.expiresAt, signedOut: true })
        }
        yield* options.write(pair.value)
        yield* show({
          expiresAt: pair.value.access.exp * 1000,
          signedOut: false,
        })
        yield* tab.reload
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

// Decision: the relay is Stockbit's only refresher, and writes the new pair into the tab's cookies
// (apps/extension/docs/adr/0028-the-relay-renews-the-stockbit-sign-in-and-writes-its-cookies.md)
export const writeChromeCookies = (pair: TokenPair) =>
  Effect.gen(function* () {
    for (const [name, token] of [
      ["sb_social_access_token", pair.access],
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
    if (flag === null || flag === undefined) return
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
  }).pipe(
    Effect.tapError((error) =>
      Effect.logWarning("Stockbit cookie write failed", error)
    ),
    Effect.ignore
  )
