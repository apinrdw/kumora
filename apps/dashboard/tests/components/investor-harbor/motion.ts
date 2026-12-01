// Investor Harbor's frames, motion preference and screen, as a test sets them.
import { vi } from "vitest"

import { PHONE } from "@/components/investor-harbor/phone"

// Well past an ease's end, in ms.
export const SETTLED = 2_000

const matches = (queries: ReadonlyArray<string>) =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: queries.includes(query),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))

const REDUCED = "(prefers-reduced-motion: reduce)"

export const prefersReducedMotion = (reduced: boolean) =>
  matches(reduced ? [REDUCED] : [])

// A phone's screen, its motion reduced.
export const onPhone = () => matches([REDUCED, PHONE])

// The frames run only as `passes` lets time by.
export const holdFrames = () => {
  prefersReducedMotion(false)
  vi.useFakeTimers({
    toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"],
  })
}

export const passes = (ms: number) => vi.advanceTimersByTime(ms)

export const releaseFrames = () => vi.useRealTimers()
