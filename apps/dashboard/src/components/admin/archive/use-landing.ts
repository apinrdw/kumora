import { type RefObject, useCallback, useLayoutEffect, useRef } from "react"

/** Gives the focus to `landing` when an update takes the focused element
 * away. Call what it returns just before the update. */
export function useLanding(landing: RefObject<HTMLElement | null>) {
  const focused = useRef<Element | null>(null)
  useLayoutEffect(() => {
    if (
      focused.current?.isConnected === false &&
      document.activeElement === document.body
    )
      landing.current?.focus({ preventScroll: true })
    focused.current = null
  })
  return useCallback(() => {
    focused.current = document.activeElement
  }, [])
}
