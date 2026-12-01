// Follows an archive page's runs while one is in progress.
import { isRedirect } from "@tanstack/react-router"
import { clientRuntime } from "@workspace/client"
import type { LoaderError } from "@workspace/server/loader"
import { Cause, Effect, Fiber } from "effect"
import { type RefObject, useEffect, useEffectEvent, useState } from "react"

import { signInAgain } from "@/components/market-live/sign-in-again"

import { useLanding, useLandingOn } from "./use-landing"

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

/** How often a page, or an opened run, is read again once a run of it has ended
 * but is `unrecorded`. Records are read before Workflow statuses, so a run that
 * ends in between still has its running record, and the next read has the end.
 * Not for ever: a run can also end without recording it. */
export const AWAITED_READS = 3

/**
 * The page as its loader read it, or as a refresh did since, refreshed while
 * a run of it is `inProgress`, and a few times while one is `unrecorded`. A
 * failed refresh keeps the last.
 *
 * It reads beside the loader: a `router.invalidate()` that fails shows the
 * error page in this one's place, and what the admin opened is lost.
 */
export function useLivePage<Page extends { readonly now: string }>(
  loaded: Page,
  {
    inProgress,
    unrecorded,
    load,
    landing,
  }: {
    inProgress: (page: Page) => boolean
    // Whether a run of it that has ended has a record that says running.
    unrecorded: (page: Page) => boolean
    load: Effect.Effect<Page, LoaderError>
    // Takes the focus from an element that a refresh or a reload takes away.
    landing: RefObject<HTMLElement | null>
  }
): Page {
  const [refreshed, setRefreshed] = useState<{
    readonly page: Page
    // The reads an unrecorded end has been awaited by.
    readonly awaited: number
  }>()
  const beforeRemoval = useLanding(landing)
  useLandingOn(loaded, landing)
  // Either may be the newer: starting a run reloads the loader's.
  const { page, awaited } =
    refreshed !== undefined && refreshed.page.now > loaded.now
      ? refreshed
      : { page: loaded, awaited: 0 }
  const running = inProgress(page)
  const awaits = !running && unrecorded(page)
  useRefresh(running || (awaits && awaited < AWAITED_READS), () =>
    load.pipe(
      Effect.map((next) => {
        beforeRemoval()
        setRefreshed({ page: next, awaited: awaits ? awaited + 1 : 0 })
      }),
      Effect.catchCause((cause) => refreshFailed("Page", cause))
    )
  )
  return page
}
