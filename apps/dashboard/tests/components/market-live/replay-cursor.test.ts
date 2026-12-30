import { WibDate, marketPhases } from "@workspace/relay"
import { Effect } from "effect"
import { beforeEach, describe, expect, test, vi } from "vitest"

import { makeReplayCursor } from "@/components/market-live/replay-cursor"
import { replayDay } from "@/lib/replay"

const DAY = WibDate.make("2026-12-02")
let frame: FrameRequestCallback | undefined
let now = 0

beforeEach(() => {
  now = 0
  frame = undefined
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frame = callback
    return 1
  })
  vi.stubGlobal("cancelAnimationFrame", () => {
    frame = undefined
  })
  vi.spyOn(performance, "now").mockImplementation(() => now)
})

// Runs `count` animation frames of 16 ms.
const frames = (count: number) => {
  for (let i = 0; i < count; i++) {
    now += 16
    const run = frame
    frame = undefined
    run?.(now)
  }
}

const opened = Effect.gen(function* () {
  const day = yield* replayDay(DAY, yield* marketPhases(DAY))
  const cursor = yield* makeReplayCursor(day)
  cursor.seek(day.start)
  let heard = 0
  cursor.subscribe(() => heard++)
  return { cursor, day, heard: () => heard }
})

describe("the replay cursor", () => {
  test("Play at 1x tells its listeners once a quarter second", () => {
    const { cursor, day, heard } = Effect.runSync(opened)
    cursor.toggle()
    const before = heard()
    frames(125)
    expect(heard() - before).toBe(8)
    expect(cursor.state().at).toBe(day.start + 2_000)
  })

  test("a pause between two steps keeps the time played", () => {
    const { cursor, day } = Effect.runSync(opened)
    cursor.toggle()
    frames(20)
    cursor.pause()
    expect(cursor.state()).toMatchObject({
      at: day.start + 320,
      playing: false,
    })
    cursor.toggle()
    frames(20)
    cursor.pause()
    expect(cursor.state().at).toBe(day.start + 640)
  })

  test("a change of speed between two steps keeps the time played", () => {
    const { cursor, day } = Effect.runSync(opened)
    cursor.toggle()
    frames(10)
    cursor.setSpeed(10)
    frames(10)
    cursor.pause()
    expect(cursor.state().at).toBe(day.start + 160 + 1_600)
  })

  test("a seek during Play shows at once, and Play carries on from there", () => {
    const { cursor, day } = Effect.runSync(opened)
    cursor.toggle()
    frames(10)
    cursor.seek(day.start + 60_100)
    expect(cursor.state()).toMatchObject({
      at: day.start + 60_100,
      playing: true,
    })
    frames(5)
    cursor.pause()
    expect(cursor.state().at).toBe(day.start + 60_180)
  })

  test("a candle picked during Play pauses at the end of its minute", () => {
    const { cursor, day } = Effect.runSync(opened)
    cursor.toggle()
    frames(10)
    cursor.pickMinute(day.start + 120_000)
    frames(10)
    expect(cursor.state()).toMatchObject({
      at: day.start + 179_999,
      playing: false,
    })
  })

  test("Play ends at the close", () => {
    const { cursor, day } = Effect.runSync(opened)
    cursor.seek(day.close - 100)
    cursor.toggle()
    frames(10)
    expect(cursor.state()).toMatchObject({ at: day.close, playing: false })
  })
})
