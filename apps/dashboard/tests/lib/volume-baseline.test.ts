import { StockCode } from "@workspace/relay"
import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"

import {
  baselineVolumeAt,
  makeBaselineFold,
  wibMinuteOf,
  type MinuteVolumes,
} from "@/lib/volume-baseline"

const UNTR = StockCode.make("UNTR")
const BBCA = StockCode.make("BBCA")

// A seeded generator, so a failure replays.
const random = (seed: number) => () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31
  return seed / 2 ** 31
}

// 09:00 WIB, as a minute of the day.
const OPEN = 9 * 60

// A day's volume of one code: lots at some minutes from 08:58 to 16:00, or
// none at all when `traded` is false.
const dayOf = (next: () => number, traded: boolean): MinuteVolumes => {
  if (!traded) return []
  const minutes: Array<readonly [number, number]> = []
  for (let minute = OPEN - 2; minute <= 16 * 60; minute++)
    if (next() < 0.3) minutes.push([minute, 1 + Math.floor(next() * 50)])
  return minutes
}

// The rule the glossary states: the mean, over the newest 20 days the code
// traded on, of each day's volume up to `minute`; none with fewer than 5.
const expected = (
  daysNewestFirst: ReadonlyArray<MinuteVolumes>,
  minute: number
) => {
  const traded = daysNewestFirst.filter((day) => day.length > 0).slice(0, 20)
  if (traded.length < 5) return undefined
  const upTo = traded.map((day) =>
    day.reduce((sum, [at, lots]) => (at <= minute ? sum + lots : sum), 0)
  )
  const mean = upTo.reduce((sum, lots) => sum + lots, 0) / traded.length
  return mean > 0 ? mean : undefined
}

describe("a volume baseline", () => {
  it.effect(
    "at every minute is the mean volume up to it over the newest 20 days the code traded on, past days it didn't",
    () =>
      Effect.gen(function* () {
        for (const seed of [1, 7, 42, 99, 2026]) {
          const next = random(seed)
          // Up to 40 recorded days, newest first, some without a trade.
          const count = 1 + Math.floor(next() * 40)
          const days = Array.from({ length: count }, () =>
            dayOf(next, next() < 0.7)
          )
          const fold = yield* makeBaselineFold
          for (const day of days) yield* fold.add([[UNTR, day]])
          const baseline = (yield* fold.baselines).get(UNTR)
          for (let minute = 0; minute < 24 * 60; minute++) {
            const want = expected(days, minute)
            const got =
              baseline === undefined
                ? undefined
                : yield* baselineVolumeAt(baseline, minute)
            if (want === undefined) expect(got, `seed ${seed}`).toBeUndefined()
            else expect(got, `seed ${seed} minute ${minute}`).toBeCloseTo(want)
          }
        }
      })
  )

  it.effect("has none with fewer than 5 traded days, and stops at 20", () =>
    Effect.gen(function* () {
      const fold = yield* makeBaselineFold
      for (let day = 0; day < 4; day++) {
        yield* fold.add([[UNTR, [[OPEN, 10]]]])
        yield* fold.add([[BBCA, []]])
      }
      expect((yield* fold.baselines).has(UNTR)).toBe(false)
      yield* fold.add([[UNTR, [[OPEN, 10]]]])
      // 25 more days with 1,000 lots: the newest 20 count, 15 of them.
      for (let day = 0; day < 25; day++)
        yield* fold.add([[UNTR, [[OPEN, 1_000]]]])
      const untr = (yield* fold.baselines).get(UNTR)!
      expect(untr.days).toBe(20)
      expect(yield* baselineVolumeAt(untr, OPEN)).toBe(
        (5 * 10 + 15 * 1_000) / 20
      )
      expect((yield* fold.baselines).has(BBCA)).toBe(false)
    })
  )

  it.effect("is none before its first lot", () =>
    Effect.gen(function* () {
      const fold = yield* makeBaselineFold
      for (let day = 0; day < 5; day++) yield* fold.add([[UNTR, [[OPEN, 10]]]])
      const untr = (yield* fold.baselines).get(UNTR)!
      expect(yield* baselineVolumeAt(untr, OPEN - 1)).toBeUndefined()
      expect(yield* baselineVolumeAt(untr, OPEN)).toBe(10)
    })
  )

  it.effect("reads the minute of the WIB day an instant falls in", () =>
    Effect.gen(function* () {
      expect(yield* wibMinuteOf(Date.parse("2026-11-10T09:00:59+07:00"))).toBe(
        OPEN
      )
      expect(yield* wibMinuteOf(Date.parse("2026-11-10T00:00:00+07:00"))).toBe(
        0
      )
      expect(yield* wibMinuteOf(Date.parse("2026-11-10T23:59:00+07:00"))).toBe(
        24 * 60 - 1
      )
    })
  )
})
