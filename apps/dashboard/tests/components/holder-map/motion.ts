// The Holder map's frames and motion preference, as a test sets them.
import { vi } from "vitest"

// Well past an ease's end, in ms.
export const SETTLED = 2_000

export const prefersReducedMotion = (reduced: boolean) =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduced && query === "(prefers-reduced-motion: reduce)",
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))

// The frames run only as `passes` lets time by.
export const holdFrames = () => {
  prefersReducedMotion(false)
  vi.useFakeTimers({
    toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"],
  })
}

export const passes = (ms: number) => vi.advanceTimersByTime(ms)

export const releaseFrames = () => vi.useRealTimers()
