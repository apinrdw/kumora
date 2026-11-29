import { useCallback, useSyncExternalStore } from "react"

// Whether a media query matches: undefined on the server and while the page
// hydrates, which can't know.
export const useMedia = (query: string): boolean | undefined =>
  useSyncExternalStore(
    useCallback(
      (changed: () => void) => {
        const list = window.matchMedia(query)
        list.addEventListener("change", changed)
        return () => list.removeEventListener("change", changed)
      },
      [query]
    ),
    () => window.matchMedia(query).matches,
    () => undefined
  )
