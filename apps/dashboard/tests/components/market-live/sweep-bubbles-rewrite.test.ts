// The bubbles of random days, from the code the plain loop replaces and from
// `bubblesOf`. It goes with the old code, one commit after the swap.
import { describe, expect, it } from "@effect/vitest"
import {
  MINUTE_MS,
  SHARES_PER_LOT,
  TradeNumber,
  type Sweep,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { bubblesOf } from "@/components/market-live/sweep-bubbles"
import type { KeptSweep } from "@/lib/sweeps"

const oldPrice = (sweep: Sweep) =>
  Effect.sync(() => sweep.value / (sweep.lots * SHARES_PER_LOT))
const oldMinute = (sweep: Sweep) =>
  Effect.sync(
    () => Math.floor(DateTime.toEpochMillis(sweep.time) / MINUTE_MS) * MINUTE_MS
  )
const oldOffset = (sweep: Sweep, barSpacing: number) =>
  Effect.sync(() => {
    const second = Math.floor(
      (DateTime.toEpochMillis(sweep.time) % MINUTE_MS) / 1000
    )
    return (second / 60) * barSpacing
  })
const oldRadius = (lots: number) =>
  Effect.sync(() => Math.max(1.5, Math.min(24, 0.25 * Math.sqrt(lots))))
const oldBig = (sweep: Sweep) => Effect.sync(() => sweep.value >= 1_000_000_000)

const oldBubblesOf = Effect.fnUntraced(function* (
  sweeps: ReadonlyArray<KeptSweep>
) {
  const byMinute = new Map<number, Array<Record<string, unknown>>>()
  for (const sweep of sweeps) {
    if (sweep.side === "none") continue
    const minute = (yield* oldMinute(sweep)) / 1000
    let bubbles = byMinute.get(minute)
    if (bubbles === undefined) {
      bubbles = []
      byMinute.set(minute, bubbles)
    }
    bubbles.push({
      id: sweep.firstTrade,
      side: sweep.side,
      time: DateTime.toEpochMillis(sweep.time),
      lots: sweep.own,
      price: yield* oldPrice(sweep),
      radius: yield* oldRadius(sweep.own),
      big: yield* oldBig(sweep),
      offset: yield* oldOffset(sweep, 1),
    })
  }
  for (const bubbles of byMinute.values())
    bubbles.sort((a, b) => Number(b["lots"]) - Number(a["lots"]))
  return byMinute
})

// mulberry32: the same days each time.
const random = (seed: number) => {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

const OPEN = Date.parse("2026-12-03T09:00:00+07:00")

// Up to 3,000 sweeps in trade order: equal lots, shared milliseconds, blocks
// past the largest radius and Rp1 B, own lots below the sweep's, and auction
// matches among them.
const randomDay = (next: () => number): ReadonlyArray<KeptSweep> => {
  let time = OPEN
  return Array.from({ length: Math.floor(next() * 3_000) }, (_, index) => {
    time += Math.floor(next() * next() * 20_000)
    const lots = Math.ceil(5 / (next() + 0.05)) * (next() < 0.05 ? 1_000 : 1)
    const price = 50 + Math.floor(next() * 10_000)
    const kind = next()
    return {
      side: kind < 0.05 ? "none" : kind < 0.5 ? "buy" : "sell",
      firstTrade: TradeNumber.make(String(index + 1)),
      time: DateTime.makeUnsafe(time),
      first: price,
      last: price + 5,
      lots,
      value: Math.floor(lots * 100 * (price + next() * 5)),
      trades: 2,
      own: next() < 0.5 ? lots : Math.ceil(lots * next()) || 1,
    }
  })
}

describe("the plain loop", () => {
  it.effect("makes the old code's bubbles on 200 random days", () =>
    Effect.gen(function* () {
      let bubbles = 0
      let big = 0
      for (let seed = 1; seed <= 200; seed++) {
        const day = randomDay(random(seed))
        const now = [...(yield* bubblesOf(day))]
        expect({ seed, now }).toStrictEqual({
          seed,
          now: [...(yield* oldBubblesOf(day))],
        })
        const all = now.flatMap(([, held]) => held)
        bubbles += all.length
        big += all.filter((bubble) => bubble.big).length
      }
      expect(bubbles).toBeGreaterThan(200_000)
      expect(big).toBeGreaterThan(1_000)
    })
  )
})
