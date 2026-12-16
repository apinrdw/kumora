// The volume baselines' bounds (CODING_STANDARDS.md, "Bounded memory on a
// Worker") at the largest day a store holds: about 900 stocks, each trading
// in every one of the day's 330 regular-board minutes. A sealed day answers
// every code's lots by minute, and today's object folds the newest 40 such
// days (packages/relay/docs/adr/0031-today-s-object-keeps-every-code-s-volume-baseline.md).
// Each runs in a worker thread whose heap stops at the bound.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { inBoundedHeap } from "../holdings/bounded-heap.ts"
import type { DayVolumesSeed } from "./day-volumes-worker.ts"

const CODES = 900
const MINUTES = 330
const DAYS = 40

const built = (build: DayVolumesSeed["build"], mib: number) =>
  inBoundedHeap(
    new URL("./day-volumes-worker.ts", import.meta.url),
    {
      build,
      codes: CODES,
      minutes: MINUTES,
      days: DAYS,
    } satisfies DayVolumesSeed,
    mib
  )

// The answer's text, as its format reads: each code with its minutes of the
// WIB day from 09:00 and their lots.
const answerText = () =>
  JSON.stringify({
    codes: Array.from({ length: CODES }, (_, code) => [
      `S${String(code).padStart(3, "0")}`,
      Array.from({ length: MINUTES }, (_unused, minute) => [
        9 * 60 + minute,
        1 + ((minute * 7) % 9_999),
      ]),
    ]),
  })

describe("a sealed day's lots by minute at the largest day", () => {
  // The worker's own modules and seeded store hold about 20 MiB, and the
  // answer fit 40 MiB on 16 Dec 2026; built from every candle at once it
  // took over 88 MiB. A worker thread's limit isn't exact, so the bound
  // leaves room.
  it.effect(
    "build within a 48 MiB heap, a code's candles at a time",
    () =>
      Effect.gen(function* () {
        assert.strictEqual(
          yield* built("answer", 48),
          `${answerText().length} bytes`
        )
      }),
    { timeout: 120_000 }
  )
})

describe("today's volume baselines at the largest day", () => {
  // Every code's 20 days by the minute of the day, one earlier day's answer
  // parsed at a time and one code's curve written out at a time: 72 MiB on
  // 16 Dec 2026, the answer's build and the parse of a day's 3 MB of JSON
  // most of it. Holding each code's minutes in a Map took over 128 MiB,
  // past the Worker's.
  it.effect(
    "fold 40 earlier days within an 80 MiB heap",
    () =>
      Effect.gen(function* () {
        // Every day traded the same: the mean is one day's lots by noon,
        // minutes 0 to 180 from 09:00.
        let byNoon = 0
        for (let minute = 0; minute <= 180; minute++)
          byNoon += 1 + ((minute * 7) % 9_999)
        assert.strictEqual(yield* built("fold", 80), `${byNoon} lots by noon`)
      }),
    { timeout: 120_000 }
  )
})
