import { Link } from "@tanstack/react-router"
import { Effect } from "effect"

import { NAV, visibleNav } from "@/lib/nav"
import type { Feature } from "@/server/auth/policy"

/** Its height, the room a page leaves it at its end. */
export const NAV_HEIGHT = "4rem"

/** Below 768px the sidebar gives way to a bottom bar: monitoring and alerts first. */
export function MobileNav({ features }: { features: ReadonlyArray<Feature> }) {
  const items = Effect.runSync(visibleNav(NAV, features))
    .flatMap((g) => g.items)
    .filter((i) => i.mobile)
  if (items.length === 0) return null
  return (
    <nav
      aria-label="Main navigation"
      className="fixed inset-x-0 bottom-0 z-30 grid h-(--nav-h) border-t border-border bg-sidebar pb-[env(safe-area-inset-bottom)] md:hidden"
      style={{ gridTemplateColumns: `repeat(${items.length}, 1fr)` }}
    >
      {items.map((item) => {
        const Icon = item.icon
        return (
          <Link
            key={item.label}
            {...item.link}
            // By its page alone: a link that names a search, as Investor Harbor's
            // names a stock, stays the active one on any other.
            activeOptions={{
              includeHash: Boolean(item.link.hash),
              includeSearch: false,
            }}
            className="flex flex-col items-center justify-center gap-1 text-[11px] font-medium text-muted-foreground data-[status=active]:text-primary"
          >
            <Icon aria-hidden className="size-5" />
            {item.shortLabel}
          </Link>
        )
      })}
    </nav>
  )
}
