// Market Ocean's market map, as its specs drive it: the map, a bubble, a
// bubble's figures and where a node has settled.
import type { Locator, Page } from "@playwright/test"

// The map's canvas and its nodes.
export const mapOf = (page: Page) =>
  page.getByRole("group", { name: /^Market Ocean Bubbles:/ })

export const bubbleOf = (page: Page, code: string) =>
  mapOf(page).getByRole("link", { name: new RegExp(`^${code} `) })

export const tipOf = (page: Page, code: string) =>
  page.getByRole("tooltip", { name: `${code} figures` })

// The viewport point of a link's or a label button's centre, once the layout
// has about stopped moving it: two recomputes running placed it within 8 px. A
// node keeps the place its last recompute gave it, so reading that twice on a
// timer agrees on a bubble already on its way.
export const settledAt = (node: Locator) =>
  node.evaluate(
    (el) =>
      new Promise<{ x: number; y: number }>((resolve, reject) => {
        let last: { x: number; y: number; at: number } | undefined
        const observer = new MutationObserver(() => {
          const box = el.getBoundingClientRect()
          const now = {
            x: box.x + box.width / 2,
            y: box.y + box.height / 2,
            at: performance.now(),
          }
          // A changed view or size recomputes at once, with no time to move.
          if (last !== undefined && now.at - last.at < 500) return
          const moved =
            last && box.width > 0
              ? Math.hypot(now.x - last.x, now.y - last.y)
              : Infinity
          last = now
          if (moved > 8) return
          observer.disconnect()
          resolve({ x: now.x, y: now.y })
        })
        // What a recompute writes to place a node, the same place or not.
        observer.observe(el, {
          attributes: true,
          attributeFilter: ["points", "style"],
          subtree: true,
        })
        setTimeout(() => reject(new Error("The node never settled.")), 15_000)
      })
  )
