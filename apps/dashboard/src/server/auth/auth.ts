import { WorkerEnv, waitUntilLive } from "@workspace/server"
import { betterAuth, getCurrentAdapter, type Session } from "better-auth"
import { Context, Effect, Layer } from "effect"
import type { UnknownError } from "effect/Cause"

import { LiveViewers } from "../market-live/live-viewers.ts"
import { Accounts } from "./accounts.ts"
import { AdminEmails } from "./admin-emails.ts"
import {
  authorizeAdminAction,
  authorizeEmailChange,
  authorizeOwnAction,
  grantAdmin,
  makeCallbackRunner,
  sendChangeEmailConfirmation,
  sendDeleteAccountLink,
  sendNewEmailVerification,
  sendResetPassword,
  sendSetPassword,
  sendVerificationEmail,
  verifyByPasswordReset,
  type CallbackRunner,
} from "./callbacks.ts"
import { googleClient } from "./google.ts"
import { MailCap } from "./mail-cap.ts"
import { Mailer } from "./mailer.ts"
import { authOptions, type AuthOptionsInput } from "./options.ts"
import {
  authSessionOf,
  type AuthSession,
  type BetterAuthSession,
} from "./session-account.ts"

export type AuthConfig = Omit<
  AuthOptionsInput,
  | "sendVerificationEmail"
  | "sendResetPassword"
  | "sendSetPassword"
  | "verifyByPasswordReset"
  | "sendChangeEmailConfirmation"
  | "sendNewEmailVerification"
  | "sendDeleteAccountLink"
  | "authorizeOwnAction"
  | "authorizeEmailChange"
  | "authorizeAdminAction"
  | "grantAdmin"
  | "endLiveSessions"
>

// An admin viewing as the account: Better Auth's own session list leaves it
// out, and so do ours.
const impersonation = (
  session: Session & { readonly impersonatedBy?: unknown }
) => Effect.succeed(Boolean(session.impersonatedBy))

// What Better Auth answers of a request's session.
type Found = BetterAuthSession | null

// A request's pending or answered session reads, by its Headers, so that the
// gate and the page's own server functions share one. Here and not in
// `Auth.make`, since each server function builds an Auth of its own. An entry
// goes away with its request: nothing passes to another one.
const sessionReads = new WeakMap<
  Headers,
  { fresh?: Promise<Found>; cached?: Promise<Found> }
>()

// The request's read, or `start`'s when it has none to share. A cached ask may
// use a fresh answer, and a fresh ask never a cached one: admin and account
// pages need what the database holds now. A promise, so that a caller
// interrupted while it waits leaves the read to the others.
const sharedRead = (
  headers: Headers,
  fresh: boolean,
  start: () => Promise<Found>
): Promise<Found> => {
  const reads = sessionReads.get(headers) ?? {}
  const pending = fresh ? reads.fresh : (reads.fresh ?? reads.cached)
  if (pending !== undefined) return pending
  const kind = fresh ? "fresh" : "cached"
  const read = start()
  reads[kind] = read
  sessionReads.set(headers, reads)
  // One failed read isn't the whole page's: the next ask reads again.
  read.catch(() => {
    delete reads[kind]
  })
  return read
}

export class Auth extends Context.Service<
  Auth,
  {
    readonly handler: (
      request: Request
    ) => Effect.Effect<Response, UnknownError>
    // `fresh` skips the 5-minute cookie cache and reads the database, which
    // also rewrites the cache cookie. Asked again with the same Headers, it
    // answers what this request already read.
    readonly getSession: (
      headers: Headers,
      options?: { readonly fresh?: boolean }
    ) => Effect.Effect<AuthSession | null, UnknownError>
    // The account's own sessions that haven't expired, without an admin
    // viewing as it. Read past Better Auth's list-sessions route, which
    // refuses a session older than a day.
    readonly sessionsOf: (
      userId: string
    ) => Effect.Effect<ReadonlyArray<Session>, UnknownError>
    // Better Auth's provider ids: `credential` for a password, `google`.
    readonly providersOf: (
      userId: string
    ) => Effect.Effect<ReadonlyArray<string>, UnknownError>
  }
>()("dashboard/server/auth/Auth") {
  // Built per request: the database and secret are request-scoped bindings.
  static readonly make = (config: AuthConfig) =>
    Layer.effect(
      Auth,
      Effect.gen(function* () {
        const context = yield* Effect.context<
          Mailer | AdminEmails | Accounts | LiveViewers
        >()
        // The cap counts through Better Auth's adapter, joining the request's
        // transaction when there is one (a second connection would wait on
        // it forever). Callbacks run only once `auth` exists.
        const run: CallbackRunner<
          Mailer | AdminEmails | Accounts | LiveViewers | MailCap
        > = yield* makeCallbackRunner(
          Context.add(
            context,
            MailCap,
            yield* MailCap.make(
              Effect.promise(() =>
                auth.$context.then((ctx) => getCurrentAdapter(ctx.adapter))
              )
            )
          )
        )
        const adminEmails = Context.get(context, AdminEmails)
        const liveViewers = Context.get(context, LiveViewers)
        const auth = betterAuth(
          authOptions({
            ...config,
            sendVerificationEmail: ({ email, url }) =>
              run(sendVerificationEmail(email, url)),
            sendResetPassword: ({ email, url }) =>
              run(sendResetPassword(email, url)),
            sendSetPassword: ({ email, url }) =>
              run(sendSetPassword(email, url)),
            verifyByPasswordReset: (user) => run(verifyByPasswordReset(user)),
            sendChangeEmailConfirmation: ({ email, newEmail, url }) =>
              run(sendChangeEmailConfirmation(email, newEmail, url)),
            sendNewEmailVerification: ({ email, url }) =>
              run(sendNewEmailVerification(email, url)),
            sendDeleteAccountLink: ({ email, url }) =>
              run(sendDeleteAccountLink(email, url)),
            grantAdmin: (user) => run(grantAdmin(user)),
            endLiveSessions: (held) => run(liveViewers.endSessions(held)),
            authorizeOwnAction: ({ action, session }) =>
              run(authorizeOwnAction(action, session)),
            authorizeEmailChange: ({ user, session }) =>
              run(authorizeEmailChange(user, session)),
            authorizeAdminAction: ({ action, session, target }) =>
              run(authorizeAdminAction(action, session, target)),
          })
        )
        const authContext = Effect.tryPromise(() => auth.$context)
        return Auth.of({
          handler: (request) => Effect.tryPromise(() => auth.handler(request)),
          getSession: (headers, options) =>
            Effect.tryPromise(() => {
              const fresh = options?.fresh ?? false
              return sharedRead(headers, fresh, () =>
                auth.api.getSession({
                  headers,
                  query: { disableCookieCache: fresh },
                })
              )
            }).pipe(
              Effect.flatMap((found) =>
                found === null
                  ? Effect.succeed(null)
                  : authSessionOf(found, adminEmails)
              )
            ),
          sessionsOf: (userId) =>
            Effect.gen(function* () {
              const { internalAdapter } = yield* authContext
              const sessions = yield* Effect.tryPromise(() =>
                internalAdapter.listSessions(userId, {
                  onlyActiveSessions: true,
                })
              )
              const now = new Date()
              return yield* Effect.filter(sessions, (session) =>
                Effect.map(
                  impersonation(session),
                  (impersonated) => session.expiresAt > now && !impersonated
                )
              )
            }),
          providersOf: (userId) =>
            Effect.gen(function* () {
              const { internalAdapter } = yield* authContext
              const accounts = yield* Effect.tryPromise(() =>
                internalAdapter.findAccounts(userId)
              )
              return accounts.map((account) => account.providerId)
            }),
        })
      })
    )

  static readonly layer = Layer.unwrap(
    Effect.gen(function* () {
      const env = yield* WorkerEnv
      return Auth.make({
        database: env.AUTH_DB,
        baseURL: env.AUTH_BASE_URL,
        secret: env.BETTER_AUTH_SECRET,
        // No schema check on the Worker. It would introspect D1 on
        // every request, since Auth is built per request; the migration drift
        // check in CI and the handler test seam cover the schema.
        validateSchema: false,
        google: yield* googleClient(env),
        turnstileSecretKey: env.TURNSTILE_SECRET_KEY,
      }).pipe(Layer.provideMerge(Accounts.make(env.AUTH_DB)))
    })
  ).pipe(
    Layer.provideMerge(AdminEmails.layer),
    Layer.provide(Mailer.layer),
    Layer.provide(LiveViewers.layer),
    Layer.provide(waitUntilLive)
  )
}
