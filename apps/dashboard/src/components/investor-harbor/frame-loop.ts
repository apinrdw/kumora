// Investor Harbor's one frame loop: every ease of the map (its viewport, its
// nodes' places, its emphasis) is a tween of it, and the springs a drag sets
// going (map-drag.ts) a run of it, stepped in one animation frame and painted
// once at its end.
// Decision: ui-sdk's Canvas behaviours draw Investor Harbor as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-investor-harbor-as-one-svg.md)
import { Effect } from "effect"

import type { Scene } from "./map-scene"

// How far an ease is, from 0 as it starts to 1, its end, always the last.
type Step = (done: number) => void

// What steps in a frame at `now`, as long as it is in `runs`: `last` is the
// frame before's time, while the loop ran then.
type Run = (now: number, last: number | undefined, reduced: boolean) => void

// How long each takes, in ms: an ease of the viewport, and a morph; and the
// emphasis's, short, as a pointer crosses nodes on its way.
export const EASE = 300
export const EMPHASIS_EASE = 200

// The most nodes drawn that each of these eases is run at; over it, it jumps.
// The viewport's have none, but a glide or a fade that jumps takes its fit
// along. The
// owner's, 29 Nov 2026, from `vp run bench:investor-harbor` on synthetic hubs, whose
// figures are on apinrdw/kumora#777 and #798: about 30 frames a second, and at
// least 3 frames an ease with the CPU 4x slower. The bench's build
// (apps/dashboard/bench/investor-harbor/vite.config.ts) rewrites its numbers by a
// regex of this declaration.
export const MOST_EASED = {
  // A new layout's, whose nodes glide.
  glide: 300,
  // A filter's, the Off list toggle's with them.
  fade: 700,
  // The hovered, focused or searched node's: the fade's by measurement, not by
  // rule, as a fade draws leavers and an emphasis restyles what stays.
  emphasis: 700,
} as const

// Whether a change of `kind` between the two, drawn, has too many nodes to
// ease.
export const jumps = (
  was: Scene,
  scene: Scene,
  kind: keyof typeof MOST_EASED
) =>
  Effect.succeed(
    Math.max(was.nodes.length, scene.nodes.length) > MOST_EASED[kind]
  )

// The most an ease is in at its first frame, and a run goes on by in one, in
// ms; and what a run's first goes on by.
const FIRST = 32
const FRAME = 16

export const reducedMotion = Effect.sync(
  () => window.matchMedia("(prefers-reduced-motion: reduce)").matches
)

const easeOut = (time: number) => Effect.succeed(1 - (1 - time) ** 3)

export type FrameLoop = Effect.Success<ReturnType<typeof makeFrameLoop>>

// `paint` draws the map as it is.
export const makeFrameLoop = Effect.fnUntraced(function* (paint: () => void) {
  const runs = new Map<symbol, Run>()
  let frame: number | undefined
  let last: number | undefined
  let stepping = false
  let stale = false

  const tick = (now: number) => {
    stepping = true
    const reduced = Effect.runSync(reducedMotion)
    for (const run of runs.values()) run(now, last, reduced)
    stepping = false
    const going = runs.size > 0
    last = going ? now : undefined
    frame = going ? requestAnimationFrame(tick) : undefined
    if (stale) paint()
    stale = false
  }

  // One of `runs`.
  const named = () => {
    const key = Symbol()
    return {
      key,
      running: () => runs.has(key),
      // Ends it where it is shown.
      stop: Effect.sync(() => {
        runs.delete(key)
      }),
    }
  }
  const begin = (key: symbol, run: Run) => {
    runs.set(key, run)
    frame ??= requestAnimationFrame(tick)
  }

  return {
    // Paints, or within a step once the frame's steps are done.
    paint: Effect.sync(() => {
      if (stepping) stale = true
      else paint()
    }),
    // One thing that eases, over `ms`. Each start replaces the one before it:
    // its step goes from the value shown as it starts.
    tween: (ms: number) =>
      Effect.sync(() => {
        const { key, ...run } = named()
        return {
          ...run,
          // `jump`, and reduced motion, step to the end at once.
          start: (step: Step, jump = false) =>
            Effect.map(reducedMotion, (reduced) => {
              if (jump || reduced) {
                runs.delete(key)
                step(1)
                return
              }
              let began: number | undefined
              begin(key, (now, before, still) => {
                // From the frame before, so one started anew each frame, as by
                // a window's resize, still moves, but no longer ago than FIRST:
                // what led to it may have held the page up.
                began ??= Math.max(before ?? now, now - FIRST)
                const time = still ? 1 : Math.min(1, (now - began) / ms)
                if (time === 1) runs.delete(key)
                step(Effect.runSync(easeOut(time)))
              })
            }),
        }
      }),
    // One thing that goes on until its step, given how many ms it goes on by,
    // says it has come to rest. A start while it runs changes nothing.
    run: Effect.sync(() => {
      const { key, ...run } = named()
      return {
        ...run,
        start: (step: (ms: number) => boolean) =>
          Effect.sync(() => {
            if (runs.has(key)) return
            begin(key, (now, before) => {
              const by = before === undefined ? FRAME : now - before
              if (!step(Math.min(FIRST, by))) runs.delete(key)
            })
          }),
      }
    }),
    destroy: Effect.sync(() => {
      runs.clear()
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = undefined
    }),
  }
})
