// Follows an archive page's runs while one is in progress.
import { isRedirect } from "@tanstack/react-router"
import { clientRuntime } from "@workspace/client"
import type { LoaderError } from "@workspace/server/loader"
import { Cause, Effect, Fiber } from "effect"
import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react"

import { signInAgain } from "@/components/market-live/sign-in-again"

// Once the tab is in `state`.
const becomes = (state: DocumentVisibilityState) =>
  Effect.callback<void>((resume) => {
    const changed = () => {
      if (document.visibilityState === state) resume(Effect.void)
    }
    document.addEventListener("visibilitychange", changed)
    changed()
    return Effect.sync(() =>
      document.removeEventListener("visibilitychange", changed)
    )
  })

// Once the next refresh is due: after the interval, or for a tab hidden
// meanwhile, as soon as it shows.
const due = Effect.gen(function* () {
  const elapsed = yield* Effect.raceFirst(
    Effect.as(becomes("hidden"), false),
    Effect.as(Effect.sleep("5 seconds"), true)
  )
  if (!elapsed) yield* becomes("visible")
})

/** Runs `refresh` every 5 seconds while `active` and the tab is visible, and
 * at once when it becomes visible. A slow one holds off the next. */
export function useRefresh(
  active: boolean,
  refresh: () => Effect.Effect<void>
) {
  const latest = useEffectEvent(refresh)
  useEffect(() => {
    if (!active) return
    const fiber = clientRuntime.runFork(
      Effect.forever(
        Effect.andThen(
          due,
          Effect.suspend(() => latest())
        )
      )
    )
    return () => {
      clientRuntime.runFork(Fiber.interrupt(fiber))
    }
  }, [active])
}

/** A refresh that failed: an ended session signs in again, and anything else
 * is logged as `what` not refreshed. */
export const refreshFailed = Effect.fnUntraced(function* (
  what: string,
  cause: Cause.Cause<LoaderError>
) {
  yield* isRedirect(Cause.squash(cause))
    ? signInAgain
    : Effect.logWarning(`${what} not refreshed`, cause)
})

/**
 * The page as its loader read it, or as a refresh did since, refreshed while
 * a run of it is `inProgress`. A failed refresh keeps the last.
 *
 * It reads beside the loader: a `router.invalidate()` that fails shows the
 * error page in this one's place, and what the admin opened is lost.
 */
export function useLivePage<Page extends { readonly now: string }>(
  loaded: Page,
  {
    inProgress,
    load,
    landing,
  }: {
    inProgress: (page: Page) => boolean
    load: Effect.Effect<Page, LoaderError>
    // Takes the focus from an element that a refresh takes away.
    landing: RefObject<HTMLElement | null>
  }
): Page {
  const [refreshed, setRefreshed] = useState<Page>()
  const focused = useRef<Element | null>(null)
  // Either may be the newer: starting a run reloads the loader's.
  const page =
    refreshed !== undefined && refreshed.now > loaded.now ? refreshed : loaded
  useRefresh(inProgress(page), () =>
    load.pipe(
      Effect.map((next) => {
        focused.current = document.activeElement
        setRefreshed(next)
      }),
      Effect.catchCause((cause) => refreshFailed("Page", cause))
    )
  )
  useLayoutEffect(() => {
    if (
      focused.current?.isConnected === false &&
      document.activeElement === document.body
    )
      landing.current?.focus({ preventScroll: true })
    focused.current = null
  })
  return page
}
