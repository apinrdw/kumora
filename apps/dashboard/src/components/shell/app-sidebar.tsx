import {
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
} from "@tabler/icons-react"
import { Link, useHydrated } from "@tanstack/react-router"
import { Toggle, ToggleIcon } from "@ui-sdk/react/toggle"
import { clientRuntime } from "@workspace/client"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useSyncExternalStore } from "react"

import { kFocus } from "@/components/k/styles"

import { NAV, visibleNav } from "@/lib/nav"
import type { NavItem } from "@/lib/nav"
import { makeStoredValue } from "@/lib/stored-value"
import type { Viewer } from "@/server/auth/gate"

import { UserMenu } from "./user-menu"

// Decision: each browser keeps its own settings in localStorage
// (apps/dashboard/docs/adr/0021-each-browser-keeps-its-own-settings-in-localstorage.md)
const COLLAPSED = "collapsed"
const collapse = Effect.runSync(
  makeStoredValue({
    key: "kumora:shell:sidebar",
    parse: (raw) => Effect.succeed(raw === COLLAPSED),
    serialize: (collapsed) => Effect.succeed(collapsed ? COLLAPSED : null),
  })
)

/** 244px at ≥1280, 64px icon rail at 768–1279, hidden below (mobile uses the bottom nav). */
export function AppSidebar({ viewer }: { viewer: Viewer }) {
  const collapsed = useSyncExternalStore(
    collapse.subscribe,
    collapse.snapshot,
    () => false
  )
  return (
    <nav
      aria-label="Main navigation"
      data-collapsed={collapsed || undefined}
      className="nav-wide:w-[244px] sticky top-(--banner-h,0px) hidden h-[calc(100svh-var(--banner-h,0px))] w-16 shrink-0 flex-col border-r border-sidebar-border bg-sidebar md:flex"
    >
      {/* An <a>, not a Link: with no routes yet, `/` is not a typed target. As
          tall as the header beside it, whose border its own goes on. */}
      <a
        href="/"
        className="nav-wide:justify-start nav-wide:px-4 flex h-(--header-h) items-center justify-center gap-2.5 border-b border-sidebar-border px-0 no-underline"
      >
        <img
          src="/kumora-mark.png"
          alt="KUMORA AI"
          className="nav-wide:size-9 size-7"
        />
        <span className="nav-wide:flex hidden flex-col leading-[1.15]">
          <b className="text-[15px] font-extrabold tracking-[-0.01em] whitespace-nowrap text-foreground">
            KUMORA<i className="text-primary not-italic">Terminal</i>
          </b>
          <span className="num text-[9px] tracking-[0.18em] text-muted-foreground uppercase">
            IDX
          </span>
        </span>
      </a>

      <div className="nav-wide:px-2.5 flex-1 overflow-y-auto px-1.5 py-3">
        {Effect.runSync(visibleNav(NAV, viewer.features)).map((group) => (
          <div key={group.label} className="mb-3 flex flex-col gap-0.5">
            <span className="num nav-wide:block hidden px-2.5 pb-1.5 text-[10px] font-medium tracking-[0.16em] text-muted-foreground uppercase">
              {group.label}
            </span>
            {group.items.map((item) => (
              <SidebarLink key={item.label} item={item} />
            ))}
          </div>
        ))}
      </div>

      <CollapseToggle collapsed={collapsed} />

      <div className="bg-canvas nav-wide:flex mx-2.5 mb-2 hidden items-center justify-between gap-2 rounded-sm border border-border px-2.5 py-2">
        <span className="num inline-flex items-center gap-1.5 text-[10px] tracking-[0.12em] text-muted-foreground uppercase">
          <i aria-hidden className="bg-up size-1.5 rounded-full" />
          Market open
        </span>
        <span className="num text-[11px] text-muted-foreground">
          JK 09.00–15.50
        </span>
      </div>

      <div className="border-t border-sidebar-border">
        <UserMenu viewer={viewer} variant="rail" />
      </div>
      <p className="nav-wide:block hidden px-3 pb-3 text-[11px] leading-4 text-muted-foreground">
        Analisis AI adalah dukungan keputusan, bukan saran investasi individual.
      </p>
    </nav>
  )
}

// Below 1280px the sidebar is always the icon rail, so the toggle shows only
// from there up.
function CollapseToggle({ collapsed }: { collapsed: boolean }) {
  const hydrated = useHydrated()
  const Icon = collapsed
    ? IconLayoutSidebarLeftExpand
    : IconLayoutSidebarLeftCollapse
  return (
    <div className="nav-wide:justify-end nav-wide:px-2.5 hidden justify-center px-1.5 pb-2 xl:flex">
      <Toggle
        aria-label="Collapse navigation"
        title={collapsed ? "Expand navigation" : "Collapse navigation"}
        disabled={!hydrated}
        pressed={collapsed}
        onPressedChange={(pressed) =>
          clientRuntime.runSync(collapse.write(pressed))
        }
        className={cn(
          "hover:bg-elevated m-0 flex size-9 cursor-pointer items-center justify-center rounded-sm border-0 bg-transparent p-0 text-muted-foreground hover:text-foreground data-pressed:bg-transparent",
          kFocus
        )}
      >
        <ToggleIcon mirror>
          <Icon className="size-[18px]" />
        </ToggleIcon>
      </Toggle>
    </div>
  )
}

function SidebarLink({ item }: { item: NavItem }) {
  const Icon = item.icon
  return (
    <Link
      {...item.link}
      activeOptions={{ includeHash: Boolean(item.link.hash) }}
      title={item.label}
      className={cn(
        "group/nav text-secondary-text nav-wide:justify-start nav-wide:px-2.5 relative flex h-9 items-center justify-center gap-2.5 rounded-sm px-0 text-[13.5px] leading-[18px] font-medium whitespace-nowrap no-underline",
        "hover:bg-elevated hover:text-foreground",
        !item.alias &&
          "data-[status=active]:bg-selected data-[status=active]:font-semibold data-[status=active]:text-foreground"
      )}
    >
      <Icon
        className={cn(
          "size-[18px] text-muted-foreground group-hover/nav:text-foreground",
          !item.alias && "group-data-[status=active]/nav:text-primary"
        )}
      />
      <span className="nav-wide:inline hidden flex-1 text-left">
        {item.label}
      </span>
      {item.badge?.kind === "pill" && (
        <span className="num nav-wide:inline hidden rounded-xs bg-primary/12 px-1.5 py-px text-[9px] font-semibold tracking-[0.12em] text-primary uppercase">
          {item.badge.text}
        </span>
      )}
      {item.badge?.kind === "count" && (
        <span className="num nav-wide:inline hidden text-[11px] text-muted-foreground">
          {item.badge.value}
        </span>
      )}
      {item.badge?.kind === "dot" && (
        <span
          aria-label={item.badge.label}
          className="bg-warning max-nav-wide:absolute max-nav-wide:top-2 max-nav-wide:right-3 size-1.5 rounded-full"
        />
      )}
    </Link>
  )
}
