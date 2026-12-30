import { Effect } from "effect"
import { useSyncExternalStore } from "react"

import {
  advance,
  minuteEnd,
  playFrom,
  type ReplayDay,
  type Speed,
} from "@/lib/replay"

export type ReplayState = {
  readonly at: number
  readonly playing: boolean
  readonly speed: Speed
}

export interface ReplayCursor {
  readonly day: ReplayDay
  readonly state: () => ReplayState
  readonly subscribe: (listener: () => void) => () => void
  readonly toggle: () => void
  readonly pause: () => void
  // Moves the cursor, held inside the day; Play carries on from there.
  readonly seek: (at: number) => void
  readonly setSpeed: (speed: Speed) => void
  // A candle click: pause at the end of that candle's minute.
  readonly pickMinute: (minute: number) => void
  // Stops Play's animation frames for good.
  readonly dispose: () => void
}

// Play's step for its listeners, and the recorded order book's: the relay's
// book delta cadence, so every frame would redraw the page for the same
// figures.
export const REPLAY_STEP_MS = 250

// A recorded day's replay cursor, outside React: it opens paused at the
// close, and Play moves it by the real time elapsed, telling its listeners
// each REPLAY_STEP_MS of the day.
// Its methods stay plain: animation frames, React and the transport
// bar's handlers call them.
export const makeReplayCursor = (day: ReplayDay) =>
  Effect.sync((): ReplayCursor => {
    let state: ReplayState = { at: day.close, playing: false, speed: 1 }
    let frame = 0
    let last = 0
    // Where Play is, up to a step past the published `at`.
    let exact = day.close
    const listeners = new Set<() => void>()
    const set = (next: Partial<ReplayState>) => {
      state = { ...state, ...next }
      if (next.at !== undefined) exact = next.at
      for (const listener of listeners) listener()
    }
    const tick = (now: number) => {
      const moved = Effect.runSync(advance(day, exact, now - last, state.speed))
      last = now
      exact = moved.at
      frame = moved.ended ? 0 : requestAnimationFrame(tick)
      const stepped =
        Math.floor(exact / REPLAY_STEP_MS) !==
        Math.floor(state.at / REPLAY_STEP_MS)
      if (moved.ended || stepped) set({ at: exact, playing: !moved.ended })
    }
    const pause = () => {
      cancelAnimationFrame(frame)
      frame = 0
      if (state.playing) set({ at: exact, playing: false })
    }
    return {
      day,
      state: () => state,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
      toggle: () => {
        if (state.playing) return pause()
        last = performance.now()
        frame = requestAnimationFrame(tick)
        set({ at: Effect.runSync(playFrom(day, state.at)), playing: true })
      },
      pause,
      seek: (at) =>
        set({ at: Math.min(day.close, Math.max(day.start, Math.round(at))) }),
      setSpeed: (speed) => set({ speed }),
      pickMinute: (minute) => {
        pause()
        set({ at: Math.min(day.close, Effect.runSync(minuteEnd(minute))) })
      },
      dispose: pause,
    }
  })

// The instant a page's sweeps are read at: the end of the second a recorded
// day's cursor is in, so a sweep shows for the whole second it happened in
// and Play builds the lists again once a second; live, the end of time. The
// log, its tooltip, the bubbles and the watchlist's sweeps all read this one,
// so none shows a sweep that another leaves out. Plain, as a
// `useSyncExternalStore` snapshot.
export const sweepsUntil = (cursor: ReplayCursor | undefined) =>
  cursor === undefined
    ? Number.POSITIVE_INFINITY
    : Math.floor(cursor.state().at / 1_000) * 1_000 + 999

// One figure of the cursor, re-rendering only when it changes: select a
// coarse one (the minute, the second) where the finest isn't needed.
export function useReplay<A>(
  cursor: ReplayCursor,
  select: (state: ReplayState) => A
): A {
  return useSyncExternalStore(
    cursor.subscribe,
    () => select(cursor.state()),
    () => select(cursor.state())
  )
}
