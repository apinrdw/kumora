// Market Bubbles' physics (spec apinrdw/kumora#427, "Motion" and "Drag"): where
// each bubble is and how it moves, with no DOM and no canvas. Bubbles collide,
// each is pulled to its sector's anchor, and their radii and tones ease to what
// the last recompute set.
import type { SectorName, StockCode } from "@workspace/relay"
import { Effect } from "effect"

import {
  RETURN_DAMPING,
  RETURN_MAX_SPEED,
  RETURN_PULL,
} from "@/lib/bubble-drag"
import { packSectors } from "@/lib/bubble-sectors"
import { bubbleScale, type BubbleFigures } from "@/lib/bubbles"

import type { BubbleLabels } from "./bubble-labels"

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
  // The radius drawn: r, or the hover's 1.7×, eased.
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
export interface Held {
  readonly code: StockCode
  readonly x: number
  readonly y: number
}

// What a step reads of the pointer: the bubble it grows and the one it holds.
interface Touch {
  readonly hovered: StockCode | undefined
  readonly held: Held | undefined
}

// Motion (spec apinrdw/kumora#427, "Cadence"): radius and tone ease 12 % and
// 10 % of the way to their targets each frame.
const RADIUS_EASE = 0.12
const TONE_EASE = 0.1
const HOVER_EASE = 0.25
const HOVER_SCALE = 1.7
const HOVER_MIN_RADIUS = 34
const GAP = 1.5
// Cluster centres ease 2 % of the way to their targets each frame, and pull
// their bubbles in.
const ANCHOR_EASE = 0.02
const ANCHOR_PULL = 0.012
const DAMPING = 0.75
// Room above the bubbles for the top clusters' sector labels: two lines in
// 28 px, 4 px over the cluster. The pack and the bubbles keep below it.
const LABEL_BAND = 32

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
  near: { readonly x: number; readonly y: number }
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

  // One body's radius, tone and hover ease.
  const ease = (body: Body, hovered: StockCode | undefined) => {
    body.r += ((body.leaving ? 0 : body.targetR) - body.r) * RADIUS_EASE
    body.tone += (body.targetTone - body.tone) * TONE_EASE
    const shown =
      body.code === hovered
        ? Math.max(body.r * HOVER_SCALE, HOVER_MIN_RADIUS)
        : body.r
    body.shownR += (shown - body.shownR) * HOVER_EASE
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

  // A recompute, or a resize: new targets, joining bubbles in, the ones not in
  // `targets` on their way out. False, with nothing changed, without room.
  const retarget = Effect.fnUntraced(function* (
    targets: ReadonlyArray<BubbleTarget>,
    room: Room
  ) {
    if (!(yield* hasRoom(room))) return false
    const { width, height } = room
    const { k, minRadius } = yield* bubbleScale(
      targets.map(({ figures }) => figures.size),
      width,
      height - LABEL_BAND
    )
    const shown = new Set<StockCode>()
    for (const target of targets) {
      shown.add(target.code)
      yield* retargetOne(
        bodies,
        target,
        Math.max(minRadius, k * Math.sqrt(target.figures.size)),
        anchors.get(target.sector) ?? { x: width / 2, y: height / 2 }
      )
    }
    for (const [code, body] of bodies) if (!shown.has(code)) body.leaving = true
    yield* placeSectors(anchors, bodies, room)
    return true
  })

  // One frame: every body stepped, by its left edge, or undefined without room,
  // when they wait where they are.
  const step = (room: Room, touch: Touch) =>
    Effect.gen(function* () {
      if (!(yield* hasRoom(room))) return undefined
      const { width, height } = room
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
        if (body.code !== held) {
          body.x = Math.min(Math.max(body.x, body.r), width - body.r)
          body.y = Math.min(
            Math.max(body.y, body.r + LABEL_BAND),
            height - body.r
          )
        }
        if (body.leaving && body.r < 0.5) bodies.delete(body.code)
      }
      return list
    })

  const shown: ReadonlyMap<StockCode, Body> = bodies
  return { bodies: shown, retarget, step }
})
