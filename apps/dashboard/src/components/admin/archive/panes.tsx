// An archive page's layout: one column, or three panes where the page is wide
// enough for all three without a sideways scroll.
import { cn } from "@workspace/ui/lib/utils"
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react"

import { useLanding } from "./use-landing"

/** The class of the page that PANES measures, and the Disclosures page's
 * columns. */
export const PANES_PAGE = "@container/page"

// 180rem: the left pane is past the width its tables stop stacking at, and
// the middle one past its 31-day grid's. A container query, so the server's
// HTML is laid out before it hydrates; `usePanes` reads what it decided from
// `display`, so no script holds it. `PANES_FROM` in
// apps/e2e/tests/shareholding-admin.spec.ts is this width in px.
const PANES =
  "flex flex-col gap-6 @min-[180rem]/page:grid @min-[180rem]/page:grid-cols-[minmax(0,1.15fr)_minmax(0,1.1fr)_minmax(0,1fr)] @min-[180rem]/page:grid-rows-[auto_1fr] @min-[180rem]/page:items-start"

const PANE = "min-w-0 @min-[180rem]/page:row-span-2"

/** Whether the panes at `ref` are three: undefined until measured, as on the
 * server. `landing` takes the focus from a control that a crossing takes
 * away. */
export function usePanes(landing: RefObject<HTMLElement | null>) {
  const ref = useRef<HTMLDivElement>(null)
  const [three, setThree] = useState<boolean>()
  const beforeRemoval = useLanding(landing)
  useEffect(() => {
    const panes = ref.current
    if (panes === null) return
    let last: boolean | undefined
    const observer = new ResizeObserver(() => {
      const next = getComputedStyle(panes).display === "grid"
      if (next === last) return
      last = next
      beforeRemoval()
      setThree(next)
    })
    observer.observe(panes)
    return () => observer.disconnect()
  }, [beforeRemoval])
  return { ref, three }
}

/**
 * `summary`, `parseCoverage` and `log`, left to right, with `footer` under the
 * summary. In one column there is no parse coverage pane, and the footer ends
 * the page.
 */
export function Panes({
  panes: { ref, three },
  summary,
  parseCoverage,
  log,
  footer,
}: {
  panes: ReturnType<typeof usePanes>
  summary: ReactNode
  parseCoverage: ReactNode
  log: ReactNode
  footer: ReactNode
}) {
  return (
    <div ref={ref} className={PANES}>
      <div className="flex min-w-0 flex-col gap-6">
        {summary}
        {three === true && footer}
      </div>
      {three !== false && (
        <div className={cn(PANE, "hidden @min-[180rem]/page:block")}>
          {parseCoverage}
        </div>
      )}
      <div className={PANE}>{log}</div>
      {three !== true && (
        <div className="@min-[180rem]/page:col-start-1 @min-[180rem]/page:row-start-2">
          {footer}
        </div>
      )}
    </div>
  )
}
