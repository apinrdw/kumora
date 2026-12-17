import { useCallback, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"

// Chrome 133+'s atomic move, which keeps a node's scroll offsets, focus
// and running animations; any other browser reinserts, which resets them.
type Moves = { moveBefore: (node: Node, child: Node | null) => void }
const moves = (place: Element): place is Element & Moves =>
  "moveBefore" in place

/**
 * One DOM node that lives in one of several places, by width: `at(place)`
 * holds it while `place` is the window's, such as a tab panel and a fixed
 * grid cell. `into` portals content into it, so a move never remounts that
 * content. It exists because ui-sdk hides an unselected tab panel with a
 * layered `display:none !important` that no class can undo (spec
 * apinrdw/kumora#983, "Panes that are tabs only at some widths").
 *
 * `place` is undefined on the server and while the page hydrates, which
 * can't know the width: nothing is portalled then. Keep every place
 * rendered: the node stays in the one it left until another takes it. Both
 * the place and the node are `display: contents`, so what it holds lays
 * out in the place's parent.
 */
export function useHome<P extends string>({ place }: { place: P | undefined }) {
  const [node] = useState(() => {
    if (typeof document === "undefined") return undefined
    const holder = document.createElement("div")
    holder.style.display = "contents"
    return holder
  })
  const home = useCallback(
    (at: HTMLDivElement) => {
      if (node === undefined) return
      if (node.isConnected && at.isConnected && moves(at))
        at.moveBefore(node, null)
      else at.appendChild(node)
      // Left where it is: the next place moves it from there in one step.
      return () => {}
    },
    [node]
  )
  return {
    at: (where: P, inline?: ReactNode) => (
      <div ref={where === place ? home : undefined} className="contents">
        {inline}
      </div>
    ),
    into: (content: ReactNode) =>
      place === undefined || node === undefined
        ? undefined
        : createPortal(content, node),
  }
}

/**
 * A pane rendered once in a `useHome` node. The server, and the page while
 * it hydrates, render it inline in `at(serverPlace)`; the client then
 * moves it into its node, the one time it mounts again. Render `portal`
 * once, after every place, so the node is in the page before the pane's
 * layout effects run.
 */
export function useRehomed<P extends string>(
  pane: ReactNode,
  { place, serverPlace }: { place: P | undefined; serverPlace: P }
) {
  const home = useHome({ place })
  return {
    at: (where: P) =>
      home.at(where, place === undefined && where === serverPlace && pane),
    portal: home.into(pane),
  }
}
