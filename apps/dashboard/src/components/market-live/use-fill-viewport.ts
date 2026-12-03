import { useEffect, useRef } from "react"

// The gap kept under the layout, the page's bottom padding.
const BOTTOM_GAP = 16

// The element's minimum height runs from its top to the viewport's bottom,
// measured again on each resize, as `--fill`.
export function useFillViewport<E extends HTMLElement>() {
  const ref = useRef<E>(null)
  useEffect(() => {
    const element = ref.current
    if (element === null) return
    const fit = () => {
      const top = element.getBoundingClientRect().top + window.scrollY
      element.style.setProperty(
        "--fill",
        `${Math.max(0, window.innerHeight - top - BOTTOM_GAP)}px`
      )
    }
    fit()
    window.addEventListener("resize", fit)
    return () => window.removeEventListener("resize", fit)
  }, [])
  return ref
}
