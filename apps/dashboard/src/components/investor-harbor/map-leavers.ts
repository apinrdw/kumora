// The elements of what leaves Investor Harbor while it fades out. React has
// dropped them by then, so they are copies that only show: no node, focus or
// name, in the groups `map-drawing.tsx` keeps empty for them.
// Decision: ui-sdk's Canvas behaviours draw Investor Harbor as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-investor-harbor-as-one-svg.md)
import { Effect } from "effect"

import type { MapParts } from "./map-paint"
import type { Scene } from "./map-scene"

// A copy of `el` with nothing but what it draws.
const copyOf = (el: SVGElement) =>
  Effect.sync(() => {
    // `cloneNode` is typed as any node's.
    const copy = el.cloneNode(true) as SVGElement
    for (const name of el.getAttributeNames())
      if (/^(id|role|tabindex|class|data-.*|aria-.*)$/.test(name))
        copy.removeAttribute(name)
    return copy
  })

// Puts up the copies of `leaving`, in place of the last ones, from the
// elements it was drawn on, live or copies themselves.
export const putUpLeavers = Effect.fnUntraced(function* (
  map: Element,
  leaving: Scene,
  drawnOn: ReadonlyArray<MapParts>
) {
  const put = Effect.fnUntraced(function* (
    kind: "circle" | "caption" | "node" | "code" | "label" | "link",
    parts: "circles" | "captions" | "nodes" | "codes" | "labels" | "links",
    drawn: ReadonlyArray<{ readonly id: string }>
  ) {
    const copies = new Map<string, SVGElement>()
    for (const { id } of drawn) {
      // Its name, its own or the spare lent to it.
      const el = drawnOn
        .map(
          (on) =>
            on[parts].get(id) ??
            (parts === "labels" ? on.lent?.get(id) : undefined)
        )
        .find(Boolean)
      if (el !== undefined) copies.set(id, yield* copyOf(el))
    }
    map
      .querySelector(`[data-leaving="${kind}"]`)
      ?.replaceChildren(...copies.values())
    return copies
  })
  return {
    circles: yield* put("circle", "circles", leaving.rings),
    captions: yield* put("caption", "captions", leaving.rings),
    nodes: yield* put("node", "nodes", leaving.nodes),
    codes: yield* put("code", "codes", leaving.nodes),
    labels: yield* put("label", "labels", leaving.nodes),
    links: yield* put("link", "links", leaving.links),
    ring: null,
  } satisfies MapParts as MapParts
})
