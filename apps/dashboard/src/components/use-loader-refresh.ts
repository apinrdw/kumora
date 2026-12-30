import { useRouter } from "@tanstack/react-router"
import { useEffect } from "react"

// Decision: the day strip reloads past day-index.ts's 17:01 WIB cache
// (apps/dashboard/docs/adr/0027-the-day-strip-reloads-after-the-market-shuts.md)
//
// Asked again when the loader's answer may change: 08:40, the 17:00 seal,
// midnight. Given the load itself, whose answer is a new object each time,
// each load arms the next ask, even one naming the same delay as the load
// before; a bare delay arms one only when it changes.
export function useLoaderRefresh(
  loaded: number | { readonly refreshIn: number }
) {
  const router = useRouter()
  useEffect(() => {
    const changesIn = typeof loaded === "number" ? loaded : loaded.refreshIn
    const timer = setTimeout(() => void router.invalidate(), changesIn + 1000)
    return () => clearTimeout(timer)
  }, [router, loaded])
}
