// The gate of the Worker entry's admin routes, ahead of TanStack Start: the
// held order numbers (order-numbers-route.ts) and the day volumes backfill
// (day-volumes-backfill.ts). Every answer is `private, no-store`.
import { Effect, Option } from "effect"

import { Auth } from "../auth/auth.ts"
import { decide, type AdminFeatureAction } from "../auth/policy.ts"
import { accountOf } from "../auth/session-account.ts"

const CACHE = "private, no-store"

export const adminAnswer = (status: number, body: unknown) =>
  Effect.sync(() =>
    Response.json(body, { status, headers: { "Cache-Control": CACHE } })
  )

export const refused = (status: number, error: string, message: string) =>
  adminAnswer(status, { error, message })

// Any method but `allowed`.
export const methodRefused = (allowed: string) =>
  Effect.sync(
    () =>
      new Response(null, {
        status: 405,
        headers: { Allow: allowed, "Cache-Control": CACHE },
      })
  )

// Read past the cookie cache, as the admin pages' server functions read it,
// so a demotion or ban bites at once. Answers the refusal, or none for an
// admin.
export const adminGate = Effect.fnUntraced(function* (
  request: Request,
  action: AdminFeatureAction
) {
  const auth = yield* Auth
  const session = yield* auth.getSession(request.headers, { fresh: true })
  const decision = yield* decide(yield* accountOf(session), action, {
    feature: "admin",
  })
  if (decision._tag === "Allow") return Option.none<Response>()
  const { reason } = decision
  return Option.some(
    yield* reason === "sign-in" || reason === "verify" || reason === "suspended"
      ? refused(401, "Unauthorized", "Sign in as an admin")
      : refused(403, "Forbidden", "Admins only")
  )
})
