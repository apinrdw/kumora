import { clientRuntime } from "@workspace/client"
import { Effect } from "effect"
import {
  type RefObject,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react"

// Once an update took `focused`, the focused element before it, away.
const land = (
  focused: Element | null,
  landing: RefObject<HTMLElement | null>
) =>
  Effect.sync(() => {
    if (
      focused?.isConnected === false &&
      document.activeElement === document.body
    )
      landing.current?.focus({ preventScroll: true })
  })

/** Gives the focus to `landing` when an update takes the focused element
 * away. Call what it returns just before the update. */
export function useLanding(landing: RefObject<HTMLElement | null>) {
  const focused = useRef<Element | null>(null)
  useLayoutEffect(() => {
    clientRuntime.runSync(land(focused.current, landing))
    focused.current = null
  })
  return useCallback(() => {
    focused.current = document.activeElement
  }, [])
}

/** The same when a new `value`, one its caller is only given, does. */
export function useLandingOn(
  value: unknown,
  landing: RefObject<HTMLElement | null>
) {
  const [seen, setSeen] = useState<{
    readonly value: unknown
    readonly focused: Element | null
  }>({ value, focused: null })
  // Rendered, but not yet shown.
  if (seen.value !== value) setSeen({ value, focused: document.activeElement })
  useLayoutEffect(
    () => clientRuntime.runSync(land(seen.focused, landing)),
    [seen, landing]
  )
}
