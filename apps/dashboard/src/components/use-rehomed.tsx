import { useCallback, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"

// Chrome 133+'s atomic move, which keeps a node's scroll offsets, focus
// and running animations; any other browser reinserts, which resets them.
type Moves = { moveBefore?: (node: Node, child: Node | null) => void }

// What a component that puts part of itself in a home's node gets: `here`,
// a place inside it, and `into`, which portals that part to wherever the
// node is.
export interface HomeSlot {
  readonly here: ReactNode
  readonly into: (content: ReactNode) => ReactNode
}

/**
 * One DOM node that lives in one of several places, by width: `at(place)`
 * holds it while `place` is the window's, such as a tab panel and a fixed
 * grid cell. `into` portals content into it, so a move never remounts that
 * content.
 *
 * `place` is undefined on the server and while the page hydrates, which
 * can't know the width: nothing is portalled then. Keep every place
 * rendered: the node stays in the one it left until another takes it. Both
 * the place and the node are `display: contents`, so what it holds lays
 * out in the place's parent.
 */
// Decision: two stable tab groups, width-only tabs re-homed
// (apps/dashboard/docs/adr/0177-market-ocean-switches-two-stable-tab-groups.md)
export function useHome<P extends string>({ place }: { place: P | undefined }) {
  const [held] = useState(() => {
    if (typeof document === "undefined") return undefined
    const node = document.createElement("div")
    node.style.display = "contents"
    // Where each scroller in the node last scrolled to. Read at a move it
    // would be too late: a media query may already have hidden the place
    // it leaves, which reads every offset as 0.
    const scrolls = new Map<Element, readonly [number, number]>()
    node.addEventListener(
      "scroll",
      ({ target }) => {
        if (target instanceof Element)
          scrolls.set(target, [target.scrollLeft, target.scrollTop])
      },
      { capture: true, passive: true }
    )
    return { node, scrolls }
  })
  const home = useCallback(
    (at: HTMLDivElement) => {
      if (held === undefined) return
      const { node, scrolls } = held
      // Already here: a place in a tab that rested (React's Activity) attaches
      // again as it shows, and moving the node would lose its scrolls.
      if (node.parentNode === at) return () => {}
      const { moveBefore } = at as Moves
      if (moveBefore !== undefined && node.isConnected && at.isConnected)
        moveBefore.call(at, node, null)
      else {
        // A reinsert scrolls everything in the node back to its start: put
        // back where each scroller was once the new place shows, as a tab
        // panel shows only after this commit, trying for a few frames.
        for (const el of scrolls.keys())
          if (!node.contains(el)) scrolls.delete(el)
        const was = [...scrolls]
        at.appendChild(node)
        const restore = (frames: number) =>
          requestAnimationFrame(() => {
            for (const [el, [left, top]] of was) el.scrollTo(left, top)
            const missed = was.some(
              ([el, [left, top]]) =>
                el.scrollLeft !== left || el.scrollTop !== top
            )
            if (missed && frames > 1) restore(frames - 1)
          })
        restore(10)
      }
      // Left where it is: the next place moves it from there in one step.
      return () => {}
    },
    [held]
  )
  return {
    at: (where: P, inline?: ReactNode) => (
      <div ref={where === place ? home : undefined} className="contents">
        {inline}
      </div>
    ),
    into: (content: ReactNode) =>
      place === undefined || held === undefined
        ? undefined
        : createPortal(content, held.node),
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
