// The Holder map's one frame loop: every ease of the map (its viewport, its
// nodes' places, its emphasis) is a tween of it, stepped in one animation
// frame and painted once at its end.
// Decision: ui-sdk's Canvas behaviours draw the Holder map as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-the-holder-map-as-one-svg.md)
import { Effect } from "effect"

// How far an ease is, from 0 as it starts to 1, its end, always the last.
type Step = (done: number) => void

interface Run {
  readonly step: Step
  readonly ms: number
  began: number | undefined
}

// The most nodes drawn that each ease is run at; over it, the map jumps. The
// owner's, 29 Nov 2026, from `vp run bench:holder-map` on synthetic hubs, whose
// figures are on apinrdw/kumora#777: about 30 frames a second, and at least 3
// frames an ease with the CPU 4x slower.
export const MOST_EASED = {
  // A new layout's, whose nodes glide.
  glide: 300,
  // The Off list toggle's.
  fade: 1_000,
  // The hovered, focused or searched node's.
  emphasis: 700,
} as const
// The most an ease is in at its first frame, in ms.
const FIRST = 32

const reducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches

const easeOut = (time: number) => 1 - (1 - time) ** 3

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
    const reduced = reducedMotion()
    for (const [key, run] of runs) {
      // From the frame before, so one started anew each frame, as by a
      // window's resize, still moves, but no longer ago than FIRST: what led
      // to it may have held the page up.
      run.began ??= Math.max(last ?? now, now - FIRST)
      const time = reduced ? 1 : Math.min(1, (now - run.began) / run.ms)
      if (time === 1) runs.delete(key)
      run.step(easeOut(time))
    }
    stepping = false
    const going = runs.size > 0
    last = going ? now : undefined
    frame = going ? requestAnimationFrame(tick) : undefined
    if (stale) paint()
    stale = false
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
        const key = Symbol()
        return {
          running: () => runs.has(key),
          // Ends it where it is shown.
          stop: Effect.sync(() => {
            runs.delete(key)
          }),
          // `jump`, and reduced motion, step to the end at once.
          start: (step: Step, jump = false) =>
            Effect.sync(() => {
              if (jump || reducedMotion()) {
                runs.delete(key)
                step(1)
                return
              }
              runs.set(key, { step, ms, began: undefined })
              frame ??= requestAnimationFrame(tick)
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
