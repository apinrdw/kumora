// Why a call to a store failed, as every store's error says it.
import { Effect } from "effect"

// A failed Workflow step keeps no more than its error's message, and a run's
// record keeps that, so each store's error names its cause in its message.
// Pure, so an error's `message` getter runs it with runSync.
export const storeFailure = (call: string, cause: unknown) =>
  Effect.sync(
    () =>
      `${call} failed: ${cause instanceof Error ? cause.message : String(cause)}`
  )
