import type { AnyRouter, ParsedLocation } from "@tanstack/react-router"
import { Clock, Effect } from "effect"

import type { PageAccess } from "@/server/auth/gate"
import type { Feature } from "@/server/auth/policy"

// Decision: on one page the browser reuses the sign-in gate's answer for up to 60 s
// (apps/dashboard/docs/adr/0210-the-browser-reuses-the-gates-answer-on-one-page-for-60-seconds.md)
const KEPT_MS = 60_000

interface Kept {
  readonly access: PageAccess
  readonly askedAt: number
  readonly pathname: string
  // The address last loaded with it. A refresh loads that one again.
  readonly href: string
}

// This tab's router, and the gate's last answer for the page on screen.
// Replaced whole at each ask and each drop, so an answer on its way knows by
// it whether it may still be kept. Never set on the server, whose isolate
// answers many accounts.
let tab: { readonly router: AnyRouter; readonly kept?: Kept } | undefined

/** Lets this tab keep the gate's answer. */
export const keepGateAnswer = (router: AnyRouter): Effect.Effect<void> =>
  Effect.sync(() => {
    if (!router.isServer) tab = { router }
  })

/** Forgets the gate's answer, and the one still on its way. */
export const dropGateAnswer: Effect.Effect<void> = Effect.sync(() => {
  if (tab !== undefined) tab = { router: tab.router }
})

interface GatedPage {
  readonly location: ParsedLocation
  readonly feature: Feature
  // A hover's load, and not a navigation's.
  readonly preload: boolean
}

// The answer a load of `location` may reuse: one for the page on screen, which
// stays there and changes its address.
const reusable = (
  location: ParsedLocation,
  now: number
): Effect.Effect<Kept | undefined> =>
  Effect.sync(() => {
    const kept = tab?.kept
    const onScreen = tab?.router.state.resolvedLocation
    return kept !== undefined &&
      location.pathname === onScreen?.pathname &&
      location.pathname === kept.pathname &&
      location.href !== onScreen.href &&
      location.href !== kept.href &&
      // A clock set back doesn't lengthen the minute.
      now >= kept.askedAt &&
      now - kept.askedAt < KEPT_MS
      ? kept
      : undefined
  })

/**
 * Who may see `page`: the gate's kept answer, or what `ask` answers. A
 * navigation's ask replaces the kept answer; a hover's leaves it alone.
 */
export const accessTo = Effect.fnUntraced(function* <E>(
  page: GatedPage,
  ask: Effect.Effect<PageAccess, E>
) {
  const askedAt = yield* Clock.currentTimeMillis
  const { pathname, href } = page.location
  const kept = yield* reusable(page.location, askedAt)
  if (kept !== undefined) {
    if (tab !== undefined && !page.preload)
      tab = { router: tab.router, kept: { ...kept, href } }
    return kept.access
  }
  if (page.preload) return yield* ask
  yield* dropGateAnswer
  const asking = tab
  const access = yield* ask
  // Never for an admin page, which asks each time, nor for a page refused.
  if (
    asking !== undefined &&
    asking === tab &&
    page.feature !== "admin" &&
    access._tag === "Allowed"
  )
    tab = { router: tab.router, kept: { access, askedAt, pathname, href } }
  return access
})
