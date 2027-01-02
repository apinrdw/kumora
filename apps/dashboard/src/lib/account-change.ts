import type { AnyRouter } from "@tanstack/react-router"
import { Effect } from "effect"

import { authClient } from "./auth-client"
import { dropGateAnswer } from "./gate-answer"
import { withRedirect } from "./redirect"

/**
 * Drops the sign-in gate's answer and every page the router keeps of the
 * account before. Each path that changes this browser's account without
 * loading the document again runs it, once the server has answered and before
 * it moves on: sign-in, sign-up, sign-out, Viewing as started or stopped, and
 * a deleted account.
 *
 * The router keeps each page it leaves for some minutes, and shows it first
 * when the visitor returns. Clearing that cache also ends a hover's read still
 * on its way. The page on screen isn't in it yet: it enters as the next page
 * takes its place, so the cache is cleared once more right then.
 */
export const accountChanged = (router: AnyRouter): Effect.Effect<void> =>
  Effect.andThen(
    // Decision: a change of account drops the sign-in gate's kept answer
    // (apps/dashboard/docs/adr/0210-the-browser-reuses-the-gates-answer-on-one-page-for-60-seconds.md)
    //
    // Now, and not once more below: by then it is the next account's.
    dropGateAnswer,
    Effect.sync(() => {
      router.clearCache()
      const stop = router.subscribe("onLoad", () => {
        stop()
        router.clearCache()
      })
    })
  )

/** Signs out, then to sign-in, which returns to `href` on the next sign-in. */
export const signOut = Effect.fnUntraced(function* (
  router: AnyRouter,
  href: string
) {
  yield* Effect.promise(() => authClient.signOut())
  yield* accountChanged(router)
  const signIn = yield* withRedirect("/sign-in", href)
  yield* Effect.promise(() => router.navigate({ href: signIn }))
})
