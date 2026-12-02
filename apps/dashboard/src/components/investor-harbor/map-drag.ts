// A drag of one of Investor Harbor's nodes (spec apinrdw/kumora#790, "Drag and
// animation"): the node stays under the pointer and where it is dropped, what
// circles it follows on springs, and its other neighbours sway. The places
// it gives lie over the layout's, which never changes. It is the canvas's
// (map-canvas.ts), which draws what it says and tells it of the pointer; its
// springs are the frame loop's to step (frame-loop.ts).
// Decision: ui-sdk's Canvas behaviours draw Investor Harbor as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-investor-harbor-as-one-svg.md)
import { Effect } from "effect"

import { type FrameLoop, jumps, reducedMotion } from "./frame-loop"
import type { Place } from "./map-paint"
import { dotRadius, type Scene, type SceneNode } from "./map-scene"

// A spring's decay and swing, a second: the prototype's pull of 0.14 and drag
// of 0.78 a frame of 60 a second.
const DECAY = 7.5
const SWING = 18
// The speed a neighbour takes of a move, a second.
const SWAY = 3
// A spring nearer its rest than this, in px, and slower, in px a second, is at
// rest.
const REST_WITHIN = 0.1
const REST_SPEED = 3

// How far from its rest, and how fast, in layout units and theirs a second.
interface Spring {
  readonly x: number
  readonly y: number
  readonly vx: number
  readonly vy: number
}

const STILL: Spring = { x: 0, y: 0, vx: 0, vy: 0 }

// A press on a node, and where in its dot: from its centre, in the dot's radii,
// so it stays on the dot however the zoom sizes it.
interface Hold {
  readonly id: string
  readonly x: number
  readonly y: number
}

// The helpers below are plain functions: a frame asks both of each spring
// going, 3,000 in 0.06 ms a frame against 1.7 with an Effect each, or 0.5 with
// the frame's loop in one Effect (Node).

// `seconds` on, exactly: a frame's length changes nothing of the swing.
const swung = ({ x, y, vx, vy }: Spring, seconds: number): Spring => {
  const decay = Math.exp(-DECAY * seconds)
  const cos = Math.cos(SWING * seconds)
  const sin = Math.sin(SWING * seconds)
  const along = (from: number, speed: number) => {
    const swing = (speed + DECAY * from) / SWING
    return {
      at: decay * (from * cos + swing * sin),
      speed:
        decay *
        ((SWING * swing - DECAY * from) * cos -
          (SWING * from + DECAY * swing) * sin),
    }
  }
  const [across, down] = [along(x, vx), along(y, vy)]
  return { x: across.at, y: down.at, vx: across.speed, vy: down.speed }
}

const atRest = ({ x, y, vx, vy }: Spring, zoom: number) =>
  Math.hypot(x, y) * zoom < REST_WITHIN &&
  Math.hypot(vx, vy) * zoom < REST_SPEED

// A node a drag moves: one drawn, or one the filters hide.
type Satellite = Pick<SceneNode, "id" | "x" | "y" | "hangs">

// All that circles `lead`, shown or not; nothing round the focus, which moves
// alone.
const satellitesOf = (scene: Scene, lead: SceneNode) =>
  Effect.sync(() => {
    const children = new Map<string, Array<Satellite>>()
    for (const node of [...scene.nodes, ...(scene.hidden ?? [])]) {
      if (node.hangs === undefined) continue
      const of = children.get(node.hangs)
      if (of === undefined) children.set(node.hangs, [node])
      else of.push(node)
    }
    const all = (id: string): ReadonlyArray<Satellite> =>
      (children.get(id) ?? []).flatMap((node) => [node, ...all(node.id)])
    return lead.focus ? [] : all(lead.id)
  })

// What sways with `lead`: the other ends of its links, its satellites aside.
const neighboursOf = (
  scene: Scene,
  lead: SceneNode,
  satellites: ReadonlyArray<Satellite>
) =>
  Effect.sync(() => {
    const ends = new Set<string>()
    if (lead.focus) return ends
    for (const { source, target } of scene.links) {
      if (source === lead.id) ends.add(target)
      if (target === lead.id) ends.add(source)
    }
    for (const { id } of satellites) ends.delete(id)
    return ends
  })

// `drawn` is what is drawn now, `changed` says that places are others now, and
// `rested` that the springs have come to rest with nothing held.
export const makeDrag = Effect.fnUntraced(function* (given: {
  readonly loop: FrameLoop
  readonly drawn: () =>
    | { readonly scene: Scene; readonly places: ReadonlyMap<string, Place> }
    | undefined
  readonly zoom: () => number
  readonly changed: () => void
  readonly rested: () => void
}) {
  const run = yield* given.loop.run
  let pressed: Hold | undefined
  let held: Hold | undefined
  let satellites: ReadonlyArray<Satellite> = []
  let neighbours: ReadonlySet<string> = new Set()
  // Where each moved by a drag is, or springs to, in layout units, by id.
  const moved = new Map<string, Place>()
  const springs = new Map<string, Spring>()

  const nodeOf = (id: string) =>
    given.drawn()?.scene.nodes.find((node) => node.id === id)

  // Whether its satellites and neighbours may not spring.
  const jump = () => {
    const scene = given.drawn()?.scene
    return (
      Effect.runSync(reducedMotion) ||
      (scene !== undefined && Effect.runSync(jumps(scene, scene, "glide")))
    )
  }

  const step = (ms: number) => {
    const { springing, zoom } = { springing: !jump(), zoom: given.zoom() }
    for (const [id, spring] of springs) {
      const next = swung(spring, ms / 1000)
      if (springing && !atRest(next, zoom)) springs.set(id, next)
      else springs.delete(id)
    }
    given.changed()
    Effect.runSync(given.loop.paint)
    if (springs.size === 0 && held === undefined) given.rested()
    return springs.size > 0
  }
  const go = () => Effect.runSync(run.start(step))

  const push = (id: string, by: Partial<Spring>) => {
    const { x, y, vx, vy } = springs.get(id) ?? STILL
    springs.set(id, {
      x: x + (by.x ?? 0),
      y: y + (by.y ?? 0),
      vx: vx + (by.vx ?? 0),
      vy: vy + (by.vy ?? 0),
    })
  }

  return {
    // Whether it has any node elsewhere than its own place.
    active: () => moved.size > 0 || springs.size > 0,
    // The node held.
    held: () => held?.id,
    // Takes note of a press on `node` at `at` in layout units, or on none.
    press(node: SceneNode | undefined, at: Place) {
      const place = node && given.drawn()?.places.get(node.id)
      const zoom = given.zoom()
      const radius = node && dotRadius(node, zoom) / zoom
      pressed =
        node && place && radius
          ? {
              id: node.id,
              x: (at.x - place.x) / radius,
              y: (at.y - place.y) / radius,
            }
          : undefined
    },
    // Takes hold of the node pressed, if any still drawn.
    take() {
      const node = pressed && nodeOf(pressed.id)
      const { scene, places } = given.drawn() ?? {}
      if (node === undefined || scene === undefined) return false
      held = pressed
      satellites = Effect.runSync(satellitesOf(scene, node))
      neighbours = Effect.runSync(neighboursOf(scene, node, satellites))
      springs.delete(node.id)
      // From its layout place, which a glide may be taking it to: its satellites go
      // by how far it has moved.
      if (!moved.has(node.id)) moved.set(node.id, { x: node.x, y: node.y })
      for (const each of satellites) {
        if (moved.has(each.id)) continue
        moved.set(each.id, { x: each.x, y: each.y })
        const shown = places?.get(each.id) ?? each
        const { vx, vy } = springs.get(each.id) ?? STILL
        springs.set(each.id, {
          x: shown.x - each.x,
          y: shown.y - each.y,
          vx,
          vy,
        })
      }
      return true
    },
    // Brings the node held to the pointer at `at`.
    carry(at: Place) {
      const node = held && nodeOf(held.id)
      const was = held && moved.get(held.id)
      if (held === undefined || node === undefined || was === undefined) return
      const radius = dotRadius(node, given.zoom()) / given.zoom()
      const now = { x: at.x - held.x * radius, y: at.y - held.y * radius }
      const by = { x: now.x - was.x, y: now.y - was.y }
      moved.set(held.id, now)
      const jumping = jump()
      for (const { id } of satellites) {
        const { x, y } = moved.get(id) ?? was
        moved.set(id, { x: x + by.x, y: y + by.y })
        if (jumping) springs.delete(id)
        else push(id, { x: -by.x, y: -by.y })
      }
      if (!jumping)
        for (const id of neighbours)
          push(id, { vx: by.x * SWAY, vy: by.y * SWAY })
      given.changed()
      go()
    },
    drop() {
      held = undefined
      satellites = []
      neighbours = new Set()
    },
    // Where each moved by a drag is, or springs to, by id.
    moved: (): ReadonlyMap<string, Place> => moved,
    // `places`, where the layout or a morph of it has them, with what a drag
    // moves over them.
    over(places: ReadonlyMap<string, Place>): ReadonlyMap<string, Place> {
      if (moved.size === 0 && springs.size === 0) return places
      const all = new Map(places)
      for (const id of new Set([...moved.keys(), ...springs.keys()])) {
        const on = moved.get(id) ?? places.get(id)
        if (on === undefined || !places.has(id)) continue
        const { x, y } = springs.get(id) ?? STILL
        all.set(id, { x: on.x + x, y: on.y + y })
      }
      return all
    },
    // Puts every node back, and lets go of the one held.
    clear: Effect.gen(function* () {
      yield* run.stop
      pressed = undefined
      held = undefined
      satellites = []
      neighbours = new Set()
      moved.clear()
      springs.clear()
    }),
  }
})
