// What an admin button's server function call said, for its OutcomeLine:
// Done in `done`'s words, or Failed in a Conflict's own words, else in
// `failed`'s. A call after the session ended signs in again.
import type { LoaderError } from "@workspace/server/loader"
import { Effect, Exit } from "effect"

import type { Outcome } from "@/components/account/account-section"
import { orSignInAgain } from "@/components/market-live/sign-in-again"

export const callOutcome = <A>(
  call: Effect.Effect<A, LoaderError>,
  done: (value: A) => string,
  failed: string
): Effect.Effect<Outcome> =>
  Effect.map(Effect.exit(orSignInAgain(call)), (exit) =>
    Exit.match(exit, {
      onSuccess: (value) => ({ _tag: "Done", message: done(value) }),
      onFailure: (cause) => ({
        _tag: "Failed",
        message:
          cause.reasons.flatMap((reason) =>
            reason._tag === "Fail" && reason.error._tag === "Conflict"
              ? [reason.error.message]
              : []
          )[0] ?? failed,
      }),
    })
  )
