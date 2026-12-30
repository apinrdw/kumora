// Market Ocean Bubbles' physics (spec apinrdw/kumora#427, "Motion" and "Drag"): where
// each bubble is and how it moves, with no DOM and no canvas. Bubbles collide,
// each is pulled to its sector's anchor, and their radii and tones ease to what
// the last recompute set. Under reduced motion they are settled there at once
// instead (spec apinrdw/kumora#780, "Reduced motion").
import type { SectorName, StockCode } from "@workspace/relay"
import { Effect } from "effect"

import {
  releaseVelocity,
  RETURN_DAMPING,
  RETURN_FRAMES,
  RETURN_MAX_SPEED,
  RETURN_PULL,
  type Velocity,
} from "@/lib/bubble-drag"
import { packSectors } from "@/lib/bubble-sectors"
import {
  bubbleRadius,
  bubbleScale,
  THREE_LINE_RADIUS,
  type BubbleFigures,
} from "@/lib/bubbles"
import type { SizeMetric } from "@/lib/bubble-view"

import { LABEL_BAND, type BubbleLabels } from "./bubble-labels"

// A place on the map, or on the page, in CSS px.
export interface Point {
  readonly x: number
  readonly y: number
}

// The map's size, in CSS px.
export interface Room {
  readonly width: number
  readonly height: number
}

// What a recompute says of one bubble: its sector, its tone, and the figures
// and labels its body carries, whose `size` gives its radius.
export interface BubbleTarget {
  readonly code: StockCode
  readonly sector: SectorName
  readonly tone: number
  readonly figures: BubbleFigures
  readonly labels: BubbleLabels
}

// One bubble on the map: where it is and moves, its radius and tone now
// and the targets they ease to, and the figures it shows.
export interface Body {
  readonly code: StockCode
  sector: SectorName
  x: number
  y: number
  vx: number
  vy: number
  r: number
  targetR: number
  tone: number
  targetTone: number
  // The radius drawn: r, or the hover's grown radius, eased.
  shownR: number
  figures: BubbleFigures
  labels: BubbleLabels
  leaving: boolean
  // Frames left of its soft return home after a drag; 0 when not returning.
  returning: number
}

// A sector's cluster centre, easing toward where the last pack put it.
interface Anchor {
  x: number
  y: number
  tx: number
  ty: number
}

// A dragged bubble, and where the pointer has it.
export interface Held extends Point {
  readonly code: StockCode
}

// What a step reads of the pointer: the bubble it grows and the one it holds.
interface Touch {
  readonly hovered: StockCode | undefined
  readonly held: Held | undefined
}

// Motion (spec apinrdw/kumora#427, "Cadence"): radius and tone ease 12 % and
// 10 % of the way to their targets each frame.
const RADIUS_EASE = 0.12
// Within this of its target (px), a radius is at it.
const RADIUS_LANDED = 0.01
const TONE_EASE = 0.1
const HOVER_EASE = 0.25
// Copied as HOVER_SCALE in apps/e2e/tests/market-ocean-map-small-bubbles.spec.ts.
const HOVER_SCALE = 1.7
const GAP = 1.5
// Cluster centres ease 2 % of the way to their targets each frame, and pull
// their bubbles in.
const ANCHOR_EASE = 0.02
const ANCHOR_PULL = 0.012
const DAMPING = 0.75

// Settling a layout unseen. The moving map's frame, pull against two passes of
// collisions, never rests at All, nor does one of 30 passes: the pull pushes in
// more than they part. So the pull fades to nothing over a bounded count of steps,
// with more passes in each: every layout ends, at rest and apart.
// Decision: under reduced motion the map draws a settled layout
// (apps/dashboard/docs/adr/0146-under-reduced-motion-the-bubble-map-draws-a-settled-layout.md)
const SETTLE_STEPS = 120
const SETTLE_PASSES = 8
// A step that moves no bubble further, in px, is the last.
const SETTLED = 0.05
// What a frame of the moving map moves a bubble at rest by its pull alone.
const SETTLE_PULL = (ANCHOR_PULL * DAMPING) / (1 - DAMPING)
// The pull's first share: least for a layout that barely changed, whose
// bubbles would otherwise wander, and up to all of it as the radii change more.
const SETTLE_HEAT = 0.2
const SETTLE_HEAT_OF_CHANGE = 5
// Pairs of bubbles this near, in px, may touch within one step.
const SETTLE_REACH = 4
// A sector this near its place, in px, is there. A pack relaxes by about half of
// what is left: packed again until no sector moves further, and no more often
// than this.
const PACKED = 0.5
const PACKS = 12
// Joining bubbles start on a spiral round their sector's centre.
const SPIRAL_STEP = 12
const SPIRAL_ANGLE = Math.PI * (3 - Math.sqrt(5))

// With no room, as behind a hidden tab, the clamps would stack every bubble on
// one point that no collision can part.
const hasRoom = ({ width, height }: Room) =>
  Effect.succeed(width > 0 && height > LABEL_BAND)

// A bubble's circle as drawn in `room`, grown: its centre moved in so all of it
// shows. The painter draws it and the pointer hits it here.
export const liftedCircle = (
  body: Pick<Body, "x" | "y" | "shownR">,
  { width, height }: Room
) =>
  Effect.sync(() => {
    const r = body.shownR
    return {
      x: Math.min(Math.max(body.x, r), width - r),
      y: Math.min(Math.max(body.y, r), height - r),
      r,
    }
  })

// A recompute's figures for one bubble: its new targets, or a new body that
// grows in near its sector's centre, where its neighbours make room.
const retargetOne = Effect.fnUntraced(function* (
  held: Map<StockCode, Body>,
  { code, sector, tone, figures, labels }: BubbleTarget,
  targetR: number,
  near: Point
) {
  const body = held.get(code)
  if (body === undefined) {
    const angle = Math.random() * Math.PI * 2
    held.set(code, {
      code,
      sector,
      x: near.x + Math.cos(angle) * 12,
      y: near.y + Math.sin(angle) * 12,
      vx: 0,
      vy: 0,
      r: 0,
      shownR: 0,
      targetR,
      tone,
      targetTone: tone,
      figures,
      labels,
      leaving: false,
      returning: 0,
    })
    return
  }
  body.sector = sector
  body.targetR = targetR
  body.targetTone = tone
  body.figures = figures
  body.labels = labels
  body.leaving = false
})

// Packs the sectors of the staying bodies by their target areas, from the
// targets the last pack left, and sets each anchor's new target. A new
// sector's anchor starts at its target.
const placeSectors = Effect.fnUntraced(function* (
  anchors: Map<SectorName, Anchor>,
  bodies: ReadonlyMap<StockCode, Body>,
  { width, height }: Room
) {
  const areas = new Map<SectorName, number>()
  for (const body of bodies.values())
    if (!body.leaving)
      areas.set(
        body.sector,
        (areas.get(body.sector) ?? 0) + Math.PI * body.targetR ** 2
      )
  const previous = new Map(
    [...anchors].map(([sector, { tx, ty }]) => [
      sector,
      { x: tx, y: ty - LABEL_BAND },
    ])
  )
  // The pack fills the canvas under the label band.
  const circles = yield* packSectors(
    [...areas].map(([sector, area]) => ({ sector, area })),
    width,
    height - LABEL_BAND,
    previous
  )
  for (const { sector, x, y: packed } of circles) {
    const y = packed + LABEL_BAND
    const anchor = anchors.get(sector)
    if (anchor === undefined) anchors.set(sector, { x, y, tx: x, ty: y })
    else {
      anchor.tx = x
      anchor.ty = y
    }
  }
})

export type BubblePhysics = Effect.Success<typeof makeBubblePhysics>

export const makeBubblePhysics = Effect.sync(() => {
  const bodies = new Map<StockCode, Body>()
  const anchors = new Map<SectorName, Anchor>()
  // What the bodies last settled for: each one's sector, in which room. None
  // once a frame of the moving map has moved them.
  const settled = new Map<StockCode, SectorName>()
  let settledIn: Room = { width: 0, height: 0 }
  // The bubble drawn off its settled place, at the pointer, and that place.
  let displaced: { readonly body: Body; readonly from: Point } | undefined

  // A hovered bubble is drawn at least this large: the last recompute's Size
  // metric's three-line radius, where it writes its code, metric and figure.
  // The scale's floor may sit under it, as on a crowded phone Map.
  let hoverFloor = THREE_LINE_RADIUS.value

  // The radius a body is drawn at: 1.7 times its own when hovered, and never
  // under the three lines.
  const shownAt = (body: Body, hovered: StockCode | undefined) =>
    body.code === hovered ? Math.max(body.r * HOVER_SCALE, hoverFloor) : body.r

  // One frame of the hovered bubble's growth, or of the shrinking of one let go.
  const grow = (body: Body, hovered: StockCode | undefined) => {
    const to = shownAt(body, hovered)
    body.shownR += (to - body.shownR) * HOVER_EASE
    if (Math.abs(to - body.shownR) < RADIUS_LANDED) body.shownR = to
  }

  // One body's radius, tone and hover ease.
  const ease = (body: Body, hovered: StockCode | undefined) => {
    const toR = body.leaving ? 0 : body.targetR
    body.r += (toR - body.r) * RADIUS_EASE
    // Lands on its target: an ease alone stops a hair short, under the
    // radius a label starts at.
    if (Math.abs(toR - body.r) < RADIUS_LANDED) body.r = toR
    body.tone += (body.targetTone - body.tone) * TONE_EASE
    grow(body, hovered)
  }

  // A released bubble's way home: a soft, damped pull, capped in speed, so
  // it never swings round its cluster.
  const returnHome = (body: Body, pullX: number, pullY: number) => {
    body.returning--
    body.vx = (body.vx + pullX * RETURN_PULL) * RETURN_DAMPING
    body.vy = (body.vy + pullY * RETURN_PULL) * RETURN_DAMPING
    const speed = Math.hypot(body.vx, body.vy)
    if (speed <= RETURN_MAX_SPEED) return
    body.vx *= RETURN_MAX_SPEED / speed
    body.vy *= RETURN_MAX_SPEED / speed
  }

  // One body's frame: its eases, then the pull toward its sector's centre,
  // or the pointer while it is dragged.
  const move = (body: Body, room: Room, { hovered, held }: Touch) => {
    ease(body, hovered)
    if (held?.code === body.code) {
      body.x = held.x
      body.y = held.y
      body.vx = 0
      body.vy = 0
      return
    }
    const anchor = anchors.get(body.sector)
    const pullX = (anchor?.x ?? room.width / 2) - body.x
    const pullY = (anchor?.y ?? room.height / 2) - body.y
    if (body.returning > 0) returnHome(body, pullX, pullY)
    else {
      body.vx = (body.vx + pullX * ANCHOR_PULL) * DAMPING
      body.vy = (body.vy + pullY * ANCHOR_PULL) * DAMPING
    }
    body.x += body.vx
    body.y += body.vy
  }

  // How much of an overlap `a` takes: the smaller body moves further, and
  // the dragged one never yields.
  const yieldOf = (a: Body, b: Body, held: StockCode | undefined) => {
    if (a.code === held) return 0
    if (b.code === held) return 1
    return (b.r * b.r) / (a.r * a.r + b.r * b.r + 1e-6)
  }

  // Pushes two overlapping bodies apart, half the overlap a pass; a
  // dragged body's neighbours take all of it at once.
  const separate = (a: Body, b: Body, held: StockCode | undefined) => {
    const dx = b.x - a.x
    const dy = b.y - a.y
    const touching = a.r + GAP + b.r
    const squared = dx * dx + dy * dy
    if (squared >= touching * touching || squared === 0) return
    const distance = Math.sqrt(squared)
    const share = a.code === held || b.code === held ? 1 : 0.5
    const push = ((touching - distance) / distance) * share
    const weightA = yieldOf(a, b, held)
    a.x -= dx * push * weightA
    a.y -= dy * push * weightA
    b.x += dx * push * (1 - weightA)
    b.y += dy * push * (1 - weightA)
  }

  // Collisions, by sweep and prune on x.
  const collide = (list: Array<Body>, held: StockCode | undefined) => {
    list.sort((a, b) => a.x - a.r - (b.x - b.r))
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j]!
        if (b.x - b.r > a.x + a.r + GAP) break
        separate(a, b, held)
      }
    }
  }

  const keepIn = (body: Body, { width, height }: Room) => {
    body.x = Math.min(Math.max(body.x, body.r), width - body.r)
    body.y = Math.min(Math.max(body.y, body.r + LABEL_BAND), height - body.r)
  }

  // Whether the bodies are as they last settled, for the same targets.
  const isSettled = ({ width, height }: Room) => {
    if (width !== settledIn.width || height !== settledIn.height) return false
    if (settled.size !== bodies.size) return false
    for (const body of bodies.values())
      if (
        body.leaving ||
        body.r !== body.targetR ||
        settled.get(body.code) !== body.sector
      )
        return false
    return true
  }

  // Packs the sectors until they are at rest too.
  const packToRest = Effect.fnUntraced(function* (room: Room) {
    for (let pack = 0; pack < PACKS; pack++) {
      const from = [...anchors.values()].map((anchor) => ({
        anchor,
        x: anchor.tx,
        y: anchor.ty,
      }))
      yield* placeSectors(anchors, bodies, room)
      if (
        from.every(
          ({ anchor, x, y }) =>
            Math.hypot(anchor.tx - x, anchor.ty - y) < PACKED
        )
      )
        return
    }
  })

  // Jumps every body to its target radius, near its sector's centre: the
  // leaving ones go, the joining ones and those of another sector now start
  // round it, and the rest move as it does. How much of the radii changed, as a
  // share of them.
  const jump = () => {
    let changed = 0
    let total = 0
    const joined = new Map<SectorName, number>()
    for (const body of bodies.values()) {
      if (body.leaving) {
        changed += body.r
        bodies.delete(body.code)
        continue
      }
      const { sector, code, targetR } = body
      const anchor = anchors.get(sector)!
      const joins = body.r === 0 || (settled.get(code) ?? sector) !== sector
      changed += joins ? targetR : Math.abs(targetR - body.r)
      total += targetR
      if (joins) {
        const nth = (joined.get(sector) ?? 0) + 1
        joined.set(sector, nth)
        const from = SPIRAL_STEP * Math.sqrt(nth)
        body.x = anchor.tx + Math.cos(nth * SPIRAL_ANGLE) * from
        body.y = anchor.ty + Math.sin(nth * SPIRAL_ANGLE) * from
      } else {
        body.x += anchor.tx - anchor.x
        body.y += anchor.ty - anchor.y
      }
      body.r = targetR
      body.vx = 0
      body.vy = 0
      body.returning = 0
    }
    for (const anchor of anchors.values()) {
      anchor.x = anchor.tx
      anchor.y = anchor.ty
    }
    return total === 0 ? 0 : changed / total
  }

  // Every two bodies within reach of touching, by the same sweep as `collide`,
  // in turn: a step's passes go over these alone.
  const nearPairs = (list: Array<Body>) => {
    const pairs: Array<Body> = []
    list.sort((a, b) => a.x - a.r - (b.x - b.r))
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!
      const right = a.x + a.r + GAP + SETTLE_REACH
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j]!
        if (b.x - b.r > right) break
        const near = a.r + b.r + GAP + SETTLE_REACH
        if (Math.hypot(b.x - a.x, b.y - a.y) < near) pairs.push(a, b)
      }
    }
    return pairs
  }

  // One step of settling, at a share of the pull; the furthest it moved a body.
  const settleStep = (list: Array<Body>, room: Room, share: number) => {
    const from = list.map((body) => ({ body, x: body.x, y: body.y }))
    for (const body of list) {
      const { x, y } = anchors.get(body.sector)!
      body.x += (x - body.x) * SETTLE_PULL * share
      body.y += (y - body.y) * SETTLE_PULL * share
    }
    const pairs = nearPairs(list)
    for (let pass = 0; pass < SETTLE_PASSES; pass++) {
      for (let i = 0; i < pairs.length; i += 2)
        separate(pairs[i]!, pairs[i + 1]!, undefined)
      for (const body of list) keepIn(body, room)
    }
    let furthest = 0
    for (const { body, x, y } of from)
      furthest = Math.max(furthest, Math.hypot(body.x - x, body.y - y))
    return furthest
  }

  const settle = Effect.fnUntraced(function* (room: Room) {
    const fromLive = settled.size === 0
    yield* packToRest(room)
    const changed = jump()
    const heat = fromLive
      ? 1
      : Math.min(1, Math.max(SETTLE_HEAT, changed * SETTLE_HEAT_OF_CHANGE))
    const list = [...bodies.values()]
    for (let step = 0; step < SETTLE_STEPS; step++) {
      const share = heat * (1 - step / SETTLE_STEPS) ** 2
      if (settleStep(list, room, share) < SETTLED) break
    }
    settled.clear()
    for (const { code, sector } of list) settled.set(code, sector)
    settledIn = room
  })

  // A recompute, or a resize: new targets, sized by `metric`, joining bubbles
  // in, the ones not in `targets` on their way out. False, with nothing
  // changed, without room.
  const retarget = Effect.fnUntraced(function* (
    targets: ReadonlyArray<BubbleTarget>,
    room: Room,
    metric: SizeMetric
  ) {
    if (!(yield* hasRoom(room))) return false
    hoverFloor = THREE_LINE_RADIUS[metric]
    const { width, height } = room
    const scale = yield* bubbleScale(
      targets.map(({ figures }) => figures.size),
      width,
      height - LABEL_BAND,
      metric
    )
    const shown = new Set<StockCode>()
    for (const target of targets) {
      shown.add(target.code)
      yield* retargetOne(
        bodies,
        target,
        yield* bubbleRadius(scale, target.figures.size),
        anchors.get(target.sector) ?? { x: width / 2, y: height / 2 }
      )
    }
    for (const [code, body] of bodies) if (!shown.has(code)) body.leaving = true
    yield* placeSectors(anchors, bodies, room)
    return true
  })

  // A drag's bubble let go: it keeps a little of the drag's speed and eases home.
  const release = Effect.fnUntraced(function* (
    code: StockCode,
    drag: Velocity
  ) {
    const body = bodies.get(code)
    if (body === undefined) return
    const { vx, vy } = yield* releaseVelocity(drag)
    body.vx = vx
    body.vy = vy
    body.returning = RETURN_FRAMES
  })

  // One frame: every body stepped, by its left edge, or undefined without room,
  // when they wait where they are.
  const step = (room: Room, touch: Touch) =>
    Effect.gen(function* () {
      if (!(yield* hasRoom(room))) return undefined
      settled.clear()
      displaced = undefined
      const held = touch.held?.code
      const list = [...bodies.values()]
      for (const anchor of anchors.values()) {
        anchor.x += (anchor.tx - anchor.x) * ANCHOR_EASE
        anchor.y += (anchor.ty - anchor.y) * ANCHOR_EASE
      }
      for (const body of list) move(body, room, touch)
      collide(list, held)
      collide(list, held)
      // The held bubble stays under the pointer, past the canvas's edge too.
      for (const body of list) {
        if (body.code !== held) keepIn(body, room)
        if (body.leaving && body.r < 0.5) bodies.delete(body.code)
      }
      return list
    })

  // One frame of the map at rest, in `step`'s place: the hovered bubble grows, and
  // no body moves.
  // Decision: the bubble map comes to rest when nothing changes
  // (apps/dashboard/docs/adr/0207-the-bubble-map-comes-to-rest-when-nothing-changes.md)
  const mark = (room: Room, hovered: StockCode | undefined) =>
    Effect.gen(function* () {
      if (!(yield* hasRoom(room))) return undefined
      const list = [...bodies.values()]
      for (const body of list) grow(body, hovered)
      return list
    })

  // Whether a bubble is still growing or shrinking for the pointer.
  const growing = (hovered: StockCode | undefined) => {
    for (const body of bodies.values())
      if (body.shownR !== shownAt(body, hovered)) return true
    return false
  }

  // One frame under reduced motion, in `step`'s place: every body at rest at its
  // targets, settled anew when a recompute or a resize changed them. The held
  // bubble alone leaves its place, and is back once let go.
  const rest = (room: Room, { hovered, held }: Touch) =>
    Effect.gen(function* () {
      if (!(yield* hasRoom(room))) return undefined
      if (displaced) {
        const { body, from } = displaced
        Object.assign(body, { ...from, vx: 0, vy: 0, returning: 0 })
        displaced = undefined
      }
      if (!isSettled(room)) yield* settle(room)
      const dragged = held && bodies.get(held.code)
      if (held && dragged) {
        displaced = { body: dragged, from: { x: dragged.x, y: dragged.y } }
        dragged.x = held.x
        dragged.y = held.y
      }
      const list = [...bodies.values()]
      for (const body of list) {
        body.tone = body.targetTone
        body.shownR = shownAt(body, hovered)
      }
      return list
    })

  // Whether a sector is still on its way to where the last pack put it. A pack
  // goes on moving the sectors by a hair with the same figures: that counts only
  // once it adds up.
  // Decision: the bubble map comes to rest when nothing changes
  // (apps/dashboard/docs/adr/0207-the-bubble-map-comes-to-rest-when-nothing-changes.md)
  const adrift = () => {
    for (const { x, y, tx, ty } of anchors.values())
      if (Math.hypot(tx - x, ty - y) > PACKED) return true
    return false
  }

  const shown: ReadonlyMap<StockCode, Body> = bodies
  return { bodies: shown, retarget, release, step, mark, growing, rest, adrift }
})
