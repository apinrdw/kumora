import type { CSSProperties, ReactNode } from "react"

import type { Viewer } from "@/server/auth/gate"

import { AppHeader, HEADER_HEIGHT } from "./app-header"
import { AppSidebar } from "./app-sidebar"
import { BANNER_HEIGHT, ImpersonationBanner } from "./impersonation-banner"
import { MobileNav } from "./mobile-nav"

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
  } as CSSProperties
  return (
    <div style={offset} className="flex min-h-svh flex-col">
      {viewer.impersonating && <ImpersonationBanner email={viewer.email} />}
      <div className="flex flex-1">
        <AppSidebar viewer={viewer} />
        <div className="flex min-w-0 flex-1 flex-col">
          <AppHeader viewer={viewer} />
          {/* A page marked `data-edge-to-edge` has no padding but the room the
              phone's nav (h-16) takes. */}
          <main className="flex-1 p-4 pb-20 has-data-edge-to-edge:p-0 has-data-edge-to-edge:pb-16 md:p-6 md:has-data-edge-to-edge:p-0">
            {children}
          </main>
        </div>
        <MobileNav features={viewer.features} />
      </div>
    </div>
  )
}
