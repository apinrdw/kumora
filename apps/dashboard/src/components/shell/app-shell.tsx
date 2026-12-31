import type { CSSProperties, ReactNode } from "react"

import type { Viewer } from "@/server/auth/gate"

import { AppHeader, HEADER_HEIGHT } from "./app-header"
import { AppSidebar } from "./app-sidebar"
import {
  BANNER_HEIGHT,
  ImpersonationBanner,
} from "@/components/impersonation-banner"
import { MobileNav, NAV_HEIGHT } from "./mobile-nav"

export function AppShell({
  viewer,
  children,
}: {
  viewer: Viewer
  children: ReactNode
}) {
  // The sticky header and sidebar sit below the banner, and a page that fills
  // the screen below both.
  const offset = {
    "--banner-h": viewer.impersonating ? BANNER_HEIGHT : "0px",
    "--header-h": HEADER_HEIGHT,
    "--nav-h": NAV_HEIGHT,
  } as CSSProperties
  return (
    <div style={offset} className="flex min-h-svh flex-col">
      {viewer.impersonating && <ImpersonationBanner email={viewer.email} />}
      <div className="flex flex-1">
        <AppSidebar viewer={viewer} />
        <div className="flex min-w-0 flex-1 flex-col">
          <AppHeader viewer={viewer} />
          {/* A page marked `data-edge-to-edge` (investor-harbor/investor-harbor.tsx) has
              no padding but the room the phone's nav takes. */}
          <main className="flex-1 p-4 pb-[calc(var(--nav-h)+1rem)] has-data-edge-to-edge:p-0 has-data-edge-to-edge:pb-(--nav-h) md:p-6 md:has-data-edge-to-edge:p-0">
            {children}
          </main>
        </div>
        <MobileNav features={viewer.features} />
      </div>
    </div>
  )
}
