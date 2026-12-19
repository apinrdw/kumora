// Investor Harbor's emphasis (spec apinrdw/kumora#770, "Animation"): the node
// hovered, focused from the keyboard or searched eases up with its links, and
// the rest down, so a reader can follow its holdings. Its other ends stay as
// they are. Its factors multiply what else a frame draws (map-paint.ts).
// Decision: ui-sdk's Canvas behaviours draw Investor Harbor as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-investor-harbor-as-one-svg.md)
import { Effect } from "effect"

import { EMPHASIS_EASE, type FrameLoop, jumps } from "./frame-loop"
import type { Scene, SceneLink } from "./map-scene"

// How faint the rest is drawn: a label's and a link's opacity. A dot's is
// `dotFill`'s (map-drawing.tsx).
const LOWERED_LABEL = 0.25
const LOWERED_LINK = 0.4
// How much of what a raised link lacks in opacity it gains, so that each stays
// over a fainter one; and its gain in width, and a raised dot's in radius, in
// px.
const RAISED_LINK = 0.8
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
  // From 0 to 1, as the node selected is ringed.
  readonly selected: ReadonlyMap<string, number>
  // From 0 to 1, as the satellites round any of them, or round what it
  // circles, are shown: those drawn only on demand appear (map-paint.ts).
  readonly revealed: ReadonlyMap<string, number>
  // From 0 to 1, as the satellites round the node selected alone, or round
  // what it circles, are named (spec apinrdw/kumora#1053, "Map labels").
  readonly named: ReadonlyMap<string, number>
}

// What is emphasised: the node hovered, else focused from the keyboard, the
// one a search picked, and the one selected.
export interface Picked {
  readonly active: string | null
  readonly searched: string | undefined
  readonly selected?: string | undefined
}

const NONE: ReadonlyMap<string, number> = new Map()
export const REST: Emphasis = {
  nodes: NONE,
  links: NONE,
  active: NONE,
  searched: NONE,
  selected: NONE,
  revealed: NONE,
  named: NONE,
}

// The satellites shown round `picked`: round each, or what it circles.
// Decision: Investor Harbor sizes a stake's dot by its value and names each ring in a gap
// (apps/dashboard/docs/adr/0166-investor-harbor-sizes-a-stakes-dot-by-its-value-and-names-each-ring-in-a-gap.md)
const revealedOf = (scene: Scene, picked: ReadonlyArray<string | undefined>) =>
  Effect.sync(() => {
    const byId = new Map(scene.nodes.map((node) => [node.id, node]))
    const hubs = new Set<string>()
    for (const id of picked) {
      const node = byId.get(id ?? "")
      const hub = node?.satellite ? node.hangs : node?.id
      if (hub !== undefined) hubs.add(hub)
    }
    if (hubs.size === 0) return NONE
    return new Map(
      scene.nodes.flatMap(({ id, satellite, hangs }) =>
        satellite && hubs.has(hangs ?? "") ? [[id, 1] as const] : []
      )
    )
  })

// The emphasis of `scene`'s links with those of `lead` and `kept` raised,
// and the ends of `lead`'s own.
const linksOf = (scene: Scene, lead: string, kept: string | undefined) =>
  Effect.sync(() => {
    const links = new Map<string, number>()
    const ends = new Set<string>()
    for (const { id, source, target } of scene.links) {
      const own = source === lead || target === lead
      const raised = own || source === kept || target === kept
      links.set(id, raised ? 1 : -1)
      if (own) ends.add(source).add(target)
    }
    return { links, ends }
  })

// The emphasis of `scene` once eased. The active node leads the searched one,
// which leads the selected one; neither of those is lowered, and the
// selected one's links stay drawn while another leads (spec
// apinrdw/kumora#893: the hovered or selected node's link to the focus is
// drawn).
export const emphasisOf = Effect.fnUntraced(function* (
  scene: Scene,
  { active, searched, selected }: Picked
) {
  const ids = scene.nodes.map(({ id }) => id)
  const on = ids.find((id) => id === active)
  const found = ids.find((id) => id === searched)
  const chosen = ids.find((id) => id === selected)
  const lead = on ?? found ?? chosen
  if (lead === undefined) return REST
  const { links, ends } = yield* linksOf(scene, lead, chosen)
  const lowered = ids.filter(
    (id) => id !== lead && id !== found && id !== chosen && !ends.has(id)
  )
  return {
    nodes: new Map([[lead, 1], ...lowered.map((id) => [id, -1] as const)]),
    links,
    active: on === undefined ? NONE : new Map([[on, 1]]),
    searched: found === undefined ? NONE : new Map([[found, 1]]),
    selected: chosen === undefined ? NONE : new Map([[chosen, 1]]),
    revealed: yield* revealedOf(scene, [on, found, chosen]),
    named: yield* revealedOf(scene, [chosen]),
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
    selected: yield* blendMap(from.selected, to.selected, done),
    revealed: yield* blendMap(from.revealed, to.revealed, done),
    named: yield* blendMap(from.named, to.named, done),
  } satisfies Emphasis as Emphasis
})

// What eases from emphasis to emphasis, in `loop`, and paints.
export const makeEmphasis = Effect.fnUntraced(function* (loop: FrameLoop) {
  const ease = yield* loop.tween(EMPHASIS_EASE)
  let shown = REST
  let aimed: (Picked & { readonly scene: Scene }) | undefined
  return {
    shown: () => shown,
    // Eases to `scene`'s, from what is shown of the scene before it; at once
    // when there was none.
    aim: Effect.fnUntraced(function* (scene: Scene, picked: Picked) {
      const was = aimed?.scene
      if (
        aimed?.scene === scene &&
        aimed.active === picked.active &&
        aimed.searched === picked.searched &&
        aimed.selected === picked.selected
      )
        return
      aimed = { scene, ...picked }
      const jump = was === undefined || (yield* jumps(was, scene, "emphasis"))
      const from = shown
      const to = yield* emphasisOf(scene, picked)
      if (to === REST && from === REST) {
        // One aimed at since the last frame has yet to step.
        yield* ease.stop
        return
      }
      yield* ease.start((done) => {
        shown = Effect.runSync(blend(from, to, done))
        Effect.runSync(loop.paint)
      }, jump)
    }),
  }
})

// The node a ring is round: the active or selected one, else the one it is
// fading out from, by `active`, its weights.
export const ringed = (
  active: ReadonlyMap<string, number>,
  on: string | null | undefined
) =>
  Effect.sync(() => {
    if (on !== null && on !== undefined) return on
    let last: string | undefined
    for (const [id, value] of active)
      if (value > (active.get(last ?? "") ?? 0)) last = id
    return last
  })

// The factors below are plain functions: a frame of `paintNodes` and
// `paintLinks` (map-paint.ts) asks each of every node or link, 3,000 in 0.03 ms
// a frame against 0.66 with an Effect each. `weight` is the emphasis's, 0 at
// rest.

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

// How far a node is shown: one drawn on demand as far as it is revealed.
export const shownBy = (
  { dormant }: { readonly dormant?: true },
  revealed: number | undefined
) => (dormant ? (revealed ?? 0) : 1)

// A link's opacity: raised to its own, where it has one.
export const linkOpacity = (
  { opacity, raised }: Pick<SceneLink, "opacity" | "raised">,
  weight: number
) =>
  weight > 0
    ? opacity +
      ((raised ?? opacity + (1 - opacity) * RAISED_LINK) - opacity) * weight
    : opacity * lowered(weight, LOWERED_LINK)
