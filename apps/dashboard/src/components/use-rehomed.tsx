import { useCallback, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"

import { useMedia } from "@/components/use-media"

/**
 * A pane rendered once that lives in one of two places by width: `at(true)`
 * while `query` matches, `at(false)` while it doesn't, such as a tab panel
 * and a fixed grid cell. A width change moves its DOM node between the two
 * and never remounts it, so its state and subscriptions stay. It exists
 * because ui-sdk hides an unselected tab panel with a layered
 * `display:none !important` that no class can undo (spec
 * apinrdw/kumora#983, "Panes that are tabs only at some widths").
 *
 * Render `portal` once, after both places. The server, which can't know
 * the width, renders the pane in `at(serverMatches)`; the client moves it
 * into its node once hydrated, the one time it mounts again. A place that
 * isn't rendered leaves the pane out of the page, still mounted. Both the
 * place and the node that holds the pane are `display: contents`, so the
 * pane lays out in the place's parent.
 */
export function useRehomed(
  pane: ReactNode,
  { query, serverMatches }: { query: string; serverMatches: boolean }
) {
  const matches = useMedia(query)
  const [node] = useState(() => {
    if (typeof document === "undefined") return undefined
    const holder = document.createElement("div")
    holder.style.display = "contents"
    return holder
  })
  const home = useCallback(
    (place: HTMLDivElement) => {
      if (node === undefined) return
      place.appendChild(node)
      return () => {
        node.remove()
      }
    },
    [node]
  )
  const at = (when: boolean) => (
    <div ref={when === matches ? home : undefined} className="contents">
      {matches === undefined && when === serverMatches && pane}
    </div>
  )
  const portal =
    matches === undefined || node === undefined
      ? undefined
      : createPortal(pane, node)
  return { at, portal }
}
