// The Holder map's emphasis (spec apinrdw/kumora#770, "Animation"): the node
// hovered, focused from the keyboard or searched eases up with its links, and
// the rest down, so a reader can follow its holdings. Its other ends stay as
// they are. Its factors multiply what else a frame draws (map-paint.ts).
// Decision: ui-sdk's Canvas behaviours draw the Holder map as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-the-holder-map-as-one-svg.md)
import { Effect } from "effect"

import type { FrameLoop } from "./frame-loop"
import type { Scene, SceneLink } from "./map-scene"

// An ease of it, in ms: short, as a pointer crosses nodes on its way.
const EASE = 200
// The most nodes it eases; over them it jumps to its end.
const MOST_EASED = 1_000
// How faint the rest is drawn: a label's and a link's opacity. A dot's is
// `dotFill`'s (map-drawing.tsx).
const LOWERED_LABEL = 0.6
const LOWERED_LINK = 0.5
// How much of what a raised link lacks in opacity it gains, so that a move
// stays over an unchanged holding, and that over the Off list's; and its gain
// in width, and a raised dot's in radius, in px.
const RAISED_LINK = 0.5
const RAISE_WIDTH = 1
const RAISE_RADIUS = 2

// How far each is emphasised, by id; one at rest isn't in it.
export interface Emphasis {
  // From 1, raised, to -1, lowered.
  readonly nodes: ReadonlyMap<string, number>
  readonly links: ReadonlyMap<string, number>
  // From 0 to 1, as the active node, hovered or focused, and the searched.
  readonly active: ReadonlyMap<string, number>
  readonly searched: ReadonlyMap<string, number>
}

// What is emphasised: the node hovered, else focused from the keyboard, and
// the one a search picked.
export interface Picked {
  readonly active: string | null
  readonly searched: string | undefined
}

const NONE: ReadonlyMap<string, number> = new Map()
export const REST: Emphasis = {
  nodes: NONE,
  links: NONE,
  active: NONE,
  searched: NONE,
}

// The emphasis of `scene`'s links with `lead` raised, and the ends of its own.
const linksOf = (scene: Scene, lead: string) =>
  Effect.sync(() => {
    const links = new Map<string, number>()
    const ends = new Set<string>()
    for (const { id, source, target } of scene.links) {
      const own = source === lead || target === lead
      links.set(id, own ? 1 : -1)
      if (own) ends.add(source).add(target)
    }
    return { links, ends }
  })

// The emphasis of `scene` once eased. The active node leads the searched one,
// which is never lowered.
export const emphasisOf = Effect.fnUntraced(function* (
  scene: Scene,
  { active, searched }: Picked
) {
  const ids = scene.nodes.map(({ id }) => id)
  const on = ids.find((id) => id === active)
  const found = ids.find((id) => id === searched)
  const lead = on ?? found
  if (lead === undefined) return REST
  const { links, ends } = yield* linksOf(scene, lead)
  const lowered = ids.filter(
    (id) => id !== lead && id !== found && !ends.has(id)
  )
  return {
    nodes: new Map([[lead, 1], ...lowered.map((id) => [id, -1] as const)]),
    links,
    active: on === undefined ? NONE : new Map([[on, 1]]),
    searched: found === undefined ? NONE : new Map([[found, 1]]),
  } satisfies Emphasis as Emphasis
})

const blendMap = (
  from: ReadonlyMap<string, number>,
  to: ReadonlyMap<string, number>,
  done: number
) =>
  Effect.sync(() => {
    const blended = new Map<string, number>()
    for (const id of new Set([...from.keys(), ...to.keys()])) {
      const start = from.get(id) ?? 0
      const value = start + ((to.get(id) ?? 0) - start) * done
      if (value !== 0) blended.set(id, value)
    }
    return blended
  })

export const blend = Effect.fnUntraced(function* (
  from: Emphasis,
  to: Emphasis,
  done: number
) {
  if (done === 1) return to
  return {
    nodes: yield* blendMap(from.nodes, to.nodes, done),
    links: yield* blendMap(from.links, to.links, done),
    active: yield* blendMap(from.active, to.active, done),
    searched: yield* blendMap(from.searched, to.searched, done),
  } satisfies Emphasis as Emphasis
})

// What eases from emphasis to emphasis, in `loop`, and paints.
export const makeEmphasis = Effect.fnUntraced(function* (loop: FrameLoop) {
  const ease = yield* loop.tween(EASE)
  let shown = REST
  let aimed: (Picked & { readonly scene: Scene }) | undefined
  return {
    shown: () => shown,
    // Eases to `scene`'s, from what is shown of the scene before it; at once
    // when there was none.
    aim: Effect.fnUntraced(function* (scene: Scene, picked: Picked) {
      const first = aimed === undefined
      if (
        aimed?.scene === scene &&
        aimed.active === picked.active &&
        aimed.searched === picked.searched
      )
        return
      aimed = { scene, ...picked }
      const from = shown
      const to = yield* emphasisOf(scene, picked)
      if (to === REST && from === REST) return
      yield* ease.start(
        (done) => {
          shown = Effect.runSync(blend(from, to, done))
          Effect.runSync(loop.paint)
        },
        first || scene.nodes.length > MOST_EASED
      )
    }),
    // The map is unmounted: the next picture starts at its end.
    clear: Effect.suspend(() => {
      aimed = undefined
      return ease.stop
    }),
  }
})

// The node the ring is round: the active, else the one it is fading out from.
export const ringed = ({ active }: Emphasis, on: string | null) =>
  Effect.sync(() => {
    if (on !== null) return on
    let last: string | undefined
    for (const [id, value] of active)
      if (value > (active.get(last ?? "") ?? 0)) last = id
    return last
  })

// The factors below are plain functions, as map-scene.ts's sizes are: a frame
// asks each of every node or link. `weight` is the emphasis's, 0 at rest.

const lowered = (weight: number, to: number) =>
  weight < 0 ? 1 + weight * (1 - to) : 1

// How far a dot and its code are lowered, in %, as the CSS variable the
// colours of both are mixed by (map-drawing.tsx).
export const LOWERED = "--lowered"
export const loweredBy = (weight: number) => Math.max(0, -weight) * 100

// What a label's opacity is multiplied by.
export const labelFactor = (weight: number) => lowered(weight, LOWERED_LABEL)

// What a dot gains in radius, and a link in width, in px.
export const nodeRaise = (weight: number) => Math.max(0, weight) * RAISE_RADIUS
export const linkRaise = (weight: number) => Math.max(0, weight) * RAISE_WIDTH

// A link's opacity.
export const linkOpacity = (
  { opacity }: Pick<SceneLink, "opacity">,
  weight: number
) =>
  weight > 0
    ? opacity + (1 - opacity) * RAISED_LINK * weight
    : opacity * lowered(weight, LOWERED_LINK)
