import { isRedirect } from "@tanstack/react-router"
import { Cause, Effect } from "effect"

import { withRedirect } from "@/lib/redirect"

// A 4401 close or a 401 recorded day answer: a full load of the sign-in page,
// which reads its own session state, and back here after.
export const signInAgain = Effect.gen(function* () {
  const { pathname, search } = window.location
  const href = yield* withRedirect("/sign-in", `${pathname}${search}`)
  window.location.assign(href)
})

/**
 * `call`, of a server function outside a route loader, where no router
 * follows the redirect that an ended session is answered with: it signs in
 * again, and the call fails as it would have.
 */
export const orSignInAgain = <A, E, R>(call: Effect.Effect<A, E, R>) =>
  Effect.tapCause(call, (cause) =>
    isRedirect(Cause.squash(cause)) ? signInAgain : Effect.void
  )
