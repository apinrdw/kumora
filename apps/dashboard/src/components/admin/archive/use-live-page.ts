// Follows an archive page's runs while one is in progress.
import { isRedirect } from "@tanstack/react-router"
import { clientRuntime } from "@workspace/client"
import type { LoaderError } from "@workspace/server/loader"
import { Cause, Clock, Effect, Fiber } from "effect"
import { type RefObject, useEffect, useEffectEvent, useState } from "react"

import { signInAgain } from "@/components/market-live/sign-in-again"

import { useLanding } from "./use-landing"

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

// Once `ms` pass in a visible tab: true, or false as soon as it is hidden.
const passesVisible = (ms: number) =>
  Effect.raceFirst(
    Effect.as(becomes("hidden"), false),
    Effect.as(Effect.sleep(ms), true)
  )

// Once the next refresh of a page in progress is due: after the interval, or
// for a tab hidden meanwhile, as soon as it shows.
const soon = Effect.gen(function* () {
  if (!(yield* passesVisible(5_000))) yield* becomes("visible")
})

/** When a schedule next starts a run after `now`. */
export type NextRun = (now: Date) => Effect.Effect<Date>

// How long after its time a scheduled run shows: a cron fires a little late,
// and its run takes a moment to start.
const STARTED_MS = 30_000

// Once a run of the schedule after now has started, or for a tab hidden then,
// as soon as it shows.
const afterNext = Effect.fnUntraced(function* (nextRun: NextRun) {
  const now = yield* Clock.currentTimeMillis
  const next = yield* nextRun(new Date(now - STARTED_MS))
  const at = next.getTime() + STARTED_MS
  let left = at - now
  while (left > 0) {
    if (!(yield* passesVisible(left))) yield* becomes("visible")
    left = at - (yield* Clock.currentTimeMillis)
  }
})

/** Runs `refresh` every 5 seconds while `active` and the tab is visible, and
 * at once when it becomes visible. While not active, once shortly after each
 * of `nextRun`'s times, or when the tab becomes visible after one. A slow one
 * holds off the next. */
export function useRefresh(
  active: boolean,
  refresh: () => Effect.Effect<void>,
  nextRun?: NextRun
) {
  const latest = useEffectEvent(refresh)
  useEffect(() => {
    const due = active
      ? soon
      : nextRun === undefined
        ? undefined
        : afterNext(nextRun)
    if (due === undefined) return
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
  }, [active, nextRun])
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
 * a run of it is `inProgress`, and shortly after each `nextRun` its schedule
 * has. A failed refresh keeps the last, and is tried again in 5 seconds.
 *
 * It reads beside the loader: a `router.invalidate()` that fails shows the
 * error page in this one's place, and what the admin opened is lost.
 */
export function useLivePage<Page extends { readonly now: string }>(
  loaded: Page,
  {
    inProgress,
    nextRun,
    load,
    landing,
  }: {
    inProgress: (page: Page) => boolean
    // Stable functions: a new one starts the wait again. None without a
    // schedule.
    nextRun?: (page: Page) => NextRun | undefined
    load: Effect.Effect<Page, LoaderError>
    // Takes the focus from an element that a refresh takes away.
    landing: RefObject<HTMLElement | null>
  }
): Page {
  const [refreshed, setRefreshed] = useState<Page>()
  // Whether the last refresh failed with no run in progress.
  const [failed, setFailed] = useState(false)
  const beforeRemoval = useLanding(landing)
  // Either may be the newer: starting a run reloads the loader's.
  const page =
    refreshed !== undefined && refreshed.now > loaded.now ? refreshed : loaded
  useRefresh(
    inProgress(page) || failed,
    () =>
      load.pipe(
        Effect.map((next) => {
          beforeRemoval()
          setRefreshed(next)
          setFailed(false)
        }),
        Effect.catchCause((cause) =>
          Effect.andThen(
            refreshFailed("Page", cause),
            Effect.sync(() => setFailed(!inProgress(page)))
          )
        )
      ),
    nextRun?.(page)
  )
  return page
}
