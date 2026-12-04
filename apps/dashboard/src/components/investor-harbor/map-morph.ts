// Investor Harbor's change from one scene to the next, a refocus's, a trading
// day's or a filter's: a node of both glides from where it is
// shown, what leaves fades out where it is, and what arrives fades in, growing
// out of what it hangs on when the layout is new, else where it is to be; a ring
// does as a node but grows out of nothing. It is the frame loop's to step
// (frame-loop.ts).
// Decision: ui-sdk's Canvas behaviours draw Investor Harbor as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-investor-harbor-as-one-svg.md)
import { Effect } from "effect"

import type { Place } from "./map-paint"
import type { Scene, SceneLink, SceneNode } from "./map-scene"

// What a frame of a morph shows: where each node and ring is, by id, and how
// far each of them and each link still fading is in, from 0 to 1, by id. One not in `presence`
// is wholly there.
export interface Shown {
  readonly places: ReadonlyMap<string, Place>
  readonly presence: ReadonlyMap<string, number>
}

export interface Morph {
  // What it animates: nodes moving, or nothing but what fades, or nothing.
  readonly change: "glide" | "fade" | "none"
  // What fades out, until the end.
  readonly leaving: Scene
  // At 0 what was shown, at 1 the new scene at rest.
  readonly at: (done: number) => Shown
}

// A refocus may turn a link round, so it is matched by its ends in either
// order.
const ends = ({ source, target }: SceneLink) =>
  Effect.succeed(
    source < target ? `${source}\n${target}` : `${target}\n${source}`
  )

const byEnds = (links: ReadonlyArray<SceneLink>) =>
  Effect.forEach(links, (link) =>
    Effect.map(ends(link), (key): [string, SceneLink] => [key, link])
  ).pipe(Effect.map((entries) => new Map(entries)))

// Where each node of `scene` starts: where it is shown, else, if arrivals grow,
// where what it hangs on starts, so it is in line with that as it moves.
const startsOf = (scene: Scene, { places }: Shown, grow: boolean) =>
  Effect.sync(() => {
    const nodes = new Map(scene.nodes.map((node) => [node.id, node]))
    const starts = new Map<string, Place>()
    const startOf = (node: SceneNode): Place => {
      const known = starts.get(node.id) ?? places.get(node.id)
      if (known !== undefined) return known
      const on = grow ? nodes.get(node.hangs ?? "") : undefined
      const start = on === undefined ? { x: node.x, y: node.y } : startOf(on)
      starts.set(node.id, start)
      return start
    }
    return new Map(scene.nodes.map((node) => [node.id, startOf(node)]))
  })

// From `was`, all that is drawn now, what still leaves included, as `shown`,
// to `scene`; whether what arrives grows out of what it hangs on.
export const morphOf = Effect.fnUntraced(function* (
  was: Scene,
  shown: Shown,
  scene: Scene,
  grow = false
) {
  const placed = [...scene.rings, ...scene.nodes]
  const before = new Set([...was.rings, ...was.nodes].map(({ id }) => id))
  const after = new Set(placed.map(({ id }) => id))
  const linkBefore = yield* byEnds(was.links)
  const linkAfter = yield* byEnds(scene.links)
  const leaving: Scene = {
    rings: was.rings.filter(({ id }) => !after.has(id)),
    nodes: was.nodes.filter(({ id }) => !after.has(id)),
    links: [...linkBefore]
      .filter(([key]) => !linkAfter.has(key))
      .map(([, link]) => link),
  }
  // The presence of each not wholly in throughout, from and to: a leaver not
  // yet in stays out of sight.
  const fades: Array<readonly [string, number, number]> = []
  const fade = (id: string, from: number, to: number) => {
    if (from < 1 || to < 1) fades.push([id, from, to])
  }
  const presenceOf = (id: string | undefined) =>
    id === undefined ? 0 : (shown.presence.get(id) ?? 1)
  const starts = yield* startsOf(scene, shown, grow)
  const glides: Array<readonly [string, Place, Place]> = []
  for (const { id, x, y } of placed) {
    const from = starts.get(id) ?? shown.places.get(id) ?? { x, y }
    glides.push([id, from, { x, y }])
    fade(id, presenceOf(before.has(id) ? id : undefined), 1)
  }
  for (const [key, { id }] of linkAfter)
    fade(id, presenceOf(linkBefore.get(key)?.id), 1)
  for (const each of [...leaving.rings, ...leaving.nodes]) {
    const at = shown.places.get(each.id) ?? each
    glides.push([each.id, at, at])
    fade(each.id, presenceOf(each.id), 0)
  }
  for (const { id } of leaving.links) fade(id, presenceOf(id), 0)

  const at = (done: number): Shown => ({
    places: new Map(
      glides
        .filter(([id]) => done < 1 || after.has(id))
        .map(([id, from, to]) => [
          id,
          // Its end to the last bit, which the sum may round off: the next
          // change would count it as a move.
          done === 1
            ? to
            : {
                x: from.x + (to.x - from.x) * done,
                y: from.y + (to.y - from.y) * done,
              },
        ])
    ),
    presence: new Map(
      done < 1
        ? fades.map(([id, from, to]) => [id, from + (to - from) * done])
        : []
    ),
  })
  // A ring alone that moves, as a band's annulus does as the band beyond it
  // is hidden, is no glide: no node passes under the pointer.
  const nodeIds = new Set(
    [...scene.nodes, ...leaving.nodes].map(({ id }) => id)
  )
  const moves = glides.filter(
    ([, from, to]) => from.x !== to.x || from.y !== to.y
  )
  const change = moves.some(([id]) => nodeIds.has(id))
    ? "glide"
    : moves.length > 0 || fades.some(([, from, to]) => from !== to)
      ? "fade"
      : "none"
  return { change, leaving, at } satisfies Morph as Morph
})
