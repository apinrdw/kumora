// The Holder map's change from one scene to the next, a refocus's, a trading
// day's or the Off list toggle's: a node of both glides from where it is
// shown, what leaves fades out where it is, and what arrives fades in where it
// is to be. It is the frame loop's to step (frame-loop.ts).
// Decision: ui-sdk's Canvas behaviours draw the Holder map as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-the-holder-map-as-one-svg.md)
import { Effect } from "effect"

import { MOST_EASED } from "./frame-loop"
import type { Place } from "./map-paint"
import type { Scene, SceneLink } from "./map-scene"

// What a frame of a morph shows: where each node is, by id, and how far each
// node and link still fading is in, from 0 to 1, by id. One not in `presence`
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

// Whether a change of `kind` between the two, drawn, has too many nodes to
// animate.
export const jumps = (was: Scene, scene: Scene, kind: "glide" | "fade") =>
  Effect.succeed(
    Math.max(was.nodes.length, scene.nodes.length) > MOST_EASED[kind]
  )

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

// From `was`, all that is drawn now, what still leaves included, as `shown`,
// to `scene`.
export const morphOf = Effect.fnUntraced(function* (
  was: Scene,
  shown: Shown,
  scene: Scene
) {
  const before = new Set(was.nodes.map(({ id }) => id))
  const after = new Set(scene.nodes.map(({ id }) => id))
  const linkBefore = yield* byEnds(was.links)
  const linkAfter = yield* byEnds(scene.links)
  const leaving: Scene = {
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
  const glides: Array<readonly [string, Place, Place]> = []
  for (const { id, x, y } of scene.nodes) {
    glides.push([id, shown.places.get(id) ?? { x, y }, { x, y }])
    fade(id, presenceOf(before.has(id) ? id : undefined), 1)
  }
  for (const [key, { id }] of linkAfter)
    fade(id, presenceOf(linkBefore.get(key)?.id), 1)
  for (const node of leaving.nodes) {
    const at = shown.places.get(node.id) ?? node
    glides.push([node.id, at, at])
    fade(node.id, presenceOf(node.id), 0)
  }
  for (const { id } of leaving.links) fade(id, presenceOf(id), 0)

  const at = (done: number): Shown => ({
    places: new Map(
      glides
        .filter(([id]) => done < 1 || after.has(id))
        .map(([id, from, to]) => [
          id,
          {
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
  const change = glides.some(
    ([, from, to]) => from.x !== to.x || from.y !== to.y
  )
    ? "glide"
    : fades.some(([, from, to]) => from !== to)
      ? "fade"
      : "none"
  return { change, leaving, at } satisfies Morph as Morph
})
