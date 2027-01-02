import { useMatch, useRouter } from "@tanstack/react-router"
import { useEffect } from "react"

// Decision: the day strip reloads past day-index.ts's 17:01 WIB cache
// (apps/dashboard/docs/adr/0027-the-day-strip-reloads-after-the-market-shuts.md)
//
// Asked again when the loader's answer may change: 08:40, the 17:00 seal,
// midnight. `changesIn` counts from the page's read, which can be a hover's,
// some seconds before the page opens. Each read arms the next ask, even one
// that answers the same delay as the read before.
export function useLoaderRefresh(changesIn: number) {
  const router = useRouter()
  const readAt = useMatch({
    strict: false,
    select: ({ updatedAt }) => updatedAt,
  })
  useEffect(() => {
    // The server's clock stamps a full page load's read. One ahead of this
    // browser's makes the ask no later than the whole delay.
    const age = Math.max(0, Date.now() - readAt)
    const timer = setTimeout(
      () => void router.invalidate(),
      changesIn + 1000 - age
    )
    return () => clearTimeout(timer)
  }, [router, changesIn, readAt])
}
