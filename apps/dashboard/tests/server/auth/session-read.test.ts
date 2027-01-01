// How often one request reads its session. Each read gets a layer of its own,
// as each server function provides one: with one layer around them all, these
// tests would pass even if nothing were shared between server functions.
import { assert, beforeEach, describe, it } from "@effect/vitest"
import {
  createServerEntry,
  getRequest,
  getResponseHeaders,
} from "@tanstack/react-start/server"
import { Unauthorized } from "@workspace/server"
import { Cause, Effect, Exit, Fiber } from "effect"
import { afterEach, vi } from "vitest"

import { accountPage } from "@/server/auth/account-page"
import { Auth } from "@/server/auth/auth"
import { gatePage } from "@/server/auth/gate"

import {
  ADMIN_EMAIL,
  cookiesAfter,
  cookiesFrom,
  countedDatabase,
  linkIn,
  seam,
  send,
  signUp,
  BASE_URL,
} from "./seam.ts"

const MINUTE = 60_000

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
})
afterEach(() => {
  vi.useRealTimers()
})

// An account back after some idle minutes: 6 are past the 5 of the cookie cache.
const returning = Effect.fnUntraced(function* (email: string, idle = 6) {
  const { database, statements, fail } = countedDatabase()
  const { layer, mails } = seam(
    undefined,
    // As on the Worker, whose reads are the session's own.
    { validateSchema: false },
    { database }
  )
  const cookie = yield* Effect.gen(function* () {
    yield* signUp(email)
    return cookiesFrom(yield* send(linkIn(mails.at(-1))))
  }).pipe(Effect.provide(layer))
  vi.setSystemTime(Date.now() + idle * MINUTE)
  statements.length = 0
  return {
    database,
    fail,
    statements,
    request: () => new Headers({ cookie }),
    gate: (headers: Headers) =>
      gatePage(headers, { href: "/stocks/BBCA", feature: "stocks" }).pipe(
        Effect.provide(layer)
      ),
    adminGate: (headers: Headers) =>
      gatePage(headers, { href: "/admin/users", feature: "admin" }).pipe(
        Effect.provide(layer)
      ),
    account: (headers: Headers) =>
      accountPage(headers, "/account").pipe(Effect.provide(layer)),
    read: (headers: Headers, options?: { readonly fresh?: boolean }) =>
      Effect.flatMap(Auth, (auth) => auth.getSession(headers, options)).pipe(
        Effect.provide(layer)
      ),
  }
})

const MEMBER = "ayu@example.com"
const FRESH = { fresh: true }

describe("one request's session reads", () => {
  it.effect("run one statement for the gate and the page's own read", () =>
    Effect.gen(function* () {
      const { gate, read, request, statements } = yield* returning(MEMBER)
      const headers = request()
      assert.strictEqual((yield* gate(headers))._tag, "Allowed")
      assert.strictEqual((yield* read(headers))?.user.email, MEMBER)
      assert.strictEqual(statements.length, 1, statements.join("\n"))
    })
  )

  it.effect("run one statement for reads that start side by side", () =>
    Effect.gen(function* () {
      const { adminGate, read, request, statements } =
        yield* returning(ADMIN_EMAIL)
      const headers = request()
      yield* Effect.all(
        [adminGate(headers), read(headers, FRESH), read(headers, FRESH)],
        { concurrency: "unbounded" }
      )
      assert.strictEqual(statements.length, 1, statements.join("\n"))
    })
  )

  it.effect("are not shared with another request's", () =>
    Effect.gen(function* () {
      const { gate, read, request, statements } = yield* returning(MEMBER)
      yield* gate(request())
      yield* read(request())
      assert.strictEqual(statements.length, 2, statements.join("\n"))
    })
  )

  it.effect("read anew for a fresh ask after a cached one", () =>
    Effect.gen(function* () {
      const { read, request, statements } = yield* returning(MEMBER)
      const headers = request()
      yield* read(headers)
      yield* read(headers, FRESH)
      assert.strictEqual(statements.length, 2, statements.join("\n"))
      // And a cached ask may use either.
      yield* read(headers)
      assert.strictEqual(statements.length, 2, statements.join("\n"))
    })
  )

  it.effect("let a cached ask use a fresh answer", () =>
    Effect.gen(function* () {
      const { read, request, statements } = yield* returning(MEMBER)
      const headers = request()
      yield* read(headers, FRESH)
      yield* read(headers)
      assert.strictEqual(statements.length, 1, statements.join("\n"))
    })
  )

  it.effect(
    "refuse the account page a session that ended, which the gate read from its cookie",
    () =>
      Effect.gen(function* () {
        const { account, database, gate, request } = yield* returning(MEMBER, 1)
        const headers = request()
        assert.strictEqual((yield* gate(headers))._tag, "Allowed")
        database.exec('DELETE FROM "session"')
        assert.instanceOf(yield* Effect.flip(account(headers)), Unauthorized)
      })
  )

  it.effect("try again after one that failed", () =>
    Effect.gen(function* () {
      const { fail, read, request } = yield* returning(MEMBER)
      const headers = request()
      fail()
      assert.isTrue(Exit.isFailure(yield* Effect.exit(read(headers))))
      assert.strictEqual((yield* read(headers))?.user.email, MEMBER)
    })
  )

  it.effect("outlive a caller that is interrupted", () =>
    Effect.gen(function* () {
      const { gate, read, request, statements } = yield* returning(MEMBER)
      const headers = request()
      const first = yield* Effect.forkChild(gate(headers), {
        startImmediately: true,
      })
      const second = yield* Effect.forkChild(read(headers), {
        startImmediately: true,
      })
      yield* Fiber.interrupt(first)
      const ended = yield* Fiber.await(first)
      assert.isTrue(
        Exit.isFailure(ended) && Cause.hasInterruptsOnly(ended.cause)
      )
      assert.strictEqual((yield* Fiber.join(second))?.user.email, MEMBER)
      assert.strictEqual(statements.length, 1, statements.join("\n"))
    })
  )

  it.effect("renew the cookie, so the next request reads nothing", () =>
    Effect.gen(function* () {
      const { gate, read, request, statements } = yield* returning(MEMBER)
      // The request as TanStack Start hands it to each server function.
      const entry = createServerEntry({
        fetch: () =>
          Effect.runPromise(
            Effect.gen(function* () {
              yield* gate(getRequest().headers)
              yield* read(getRequest().headers)
              return new Response("the page", {
                headers: new Headers([...getResponseHeaders()]),
              })
            })
          ),
      })
      const sent = new Request(BASE_URL, { headers: request() })
      const response = yield* Effect.promise(
        () => entry.fetch(sent) as Promise<Response>
      )
      const renewed = response.headers
        .getSetCookie()
        .filter((cookie) => cookie.startsWith("better-auth.session_data="))
      assert.strictEqual(renewed.length, 1)
      assert.strictEqual(statements.length, 1, statements.join("\n"))
      const next = new Headers({
        cookie: cookiesAfter(request().get("cookie") ?? "", response),
      })
      assert.strictEqual((yield* read(next))?.user.email, MEMBER)
      assert.strictEqual(statements.length, 1, statements.join("\n"))
    })
  )
})
