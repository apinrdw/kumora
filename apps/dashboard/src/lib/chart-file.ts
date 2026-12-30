import { Effect } from "effect"

// What Chromium, Firefox and Safari say, in that order, when an import's file
// can't be loaded.
const MISSING_FILE = [
  "Failed to fetch dynamically imported module",
  "error loading dynamically imported module",
  "Importing a module script failed",
]

const isMissingFile = (error: unknown): error is Error =>
  error instanceof Error &&
  MISSING_FILE.some((words) => error.message.startsWith(words))

// Whether this tab has yet to reload for `error`'s file, which its message
// names (but not Safari's, so there one reload covers every file), and marks
// it as done. Without sessionStorage nothing would stop a loop, so no.
const firstReload = (error: Error) =>
  Effect.try(() => {
    const key = `kumora:chart-file-reload:${error.message}`
    if (window.sessionStorage.getItem(key) !== null) return false
    window.sessionStorage.setItem(key, "1")
    return true
  }).pipe(Effect.orElseSucceed(() => false))

/**
 * Loads a chart's file, for React's `lazy`, or a Stock page tab's. A page open
 * across a Release asks for a file the Release removed: the page reloads once
 * for it, and the load stays pending, so what is on screen stays until the page
 * goes. A file still missing after that fails.
 *
 * Not the router's `lazyRouteComponent`, which shows the error page until its
 * reload lands and has React log an error each time a chart loads.
 */
export const loadChartFile = Effect.fnUntraced(function* <A>(
  load: () => PromiseLike<A>
) {
  return yield* Effect.tryPromise({ try: load, catch: (error) => error }).pipe(
    Effect.catch((error) =>
      Effect.gen(function* () {
        if (!isMissingFile(error) || !(yield* firstReload(error)))
          return yield* Effect.fail(error)
        window.location.reload()
        return yield* Effect.never
      })
    )
  )
})
