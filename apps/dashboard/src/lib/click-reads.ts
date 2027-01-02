import type { AnyRouter } from "@tanstack/react-router"
import { Effect } from "effect"

import type { Feature } from "@/server/auth/policy"

// The pages that show permissions, sessions and run states.
const READ_AT_CLICK: ReadonlySet<Feature | undefined> = new Set<Feature>([
  "account",
  "admin",
])

/**
 * Has a click on a link to an admin page, or to one of the account's own, read
 * the page again though its hover just did. Any other page's click uses what
 * the hover read, for the router's default of 30 seconds.
 *
 * Set here for every such page, because a route doesn't take the setting from
 * the one it sits under.
 */
export const readAtClick = (router: AnyRouter): Effect.Effect<void> =>
  Effect.sync(() => {
    // On the server the routes outlive a request's router, and nothing hovers.
    if (router.isServer) return
    for (const route of Object.values(router.routesById))
      if (READ_AT_CLICK.has(route.options.staticData?.feature))
        route.update({ preloadStaleTime: 0 })
  })
