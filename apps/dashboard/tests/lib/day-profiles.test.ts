import { StockCode, type Footprint } from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"

import { columnPx, dayProfiles, profileGroups } from "@/lib/day-profiles"
import { minuteTotals } from "@/lib/footprint"

const at = (wib: string) =>
  DateTime.toEpochMillis(DateTime.makeUnsafe(`2026-11-09T${wib}:00+07:00`))

// Cells as [price, sell, buy, none].
const footprint = (
  wib: string,
  cells: ReadonlyArray<readonly [number, number, number, number]>
): Footprint => ({
  code: StockCode.make("SINI"),
  minute: DateTime.makeUnsafe(at(wib)),
  cells: cells.map(([price, sell, buy, none]) => ({ price, sell, buy, none })),
})

const WHOLE_DAY = Number.POSITIVE_INFINITY
const MORNING = [
  // The opening match: no aggressor side.
  footprint("08:58", [[505, 0, 0, 54]]),
  footprint("09:00", [
    [500, 1, 4, 0],
    [510, 0, 2, 0],
  ]),
  footprint("09:01", [[505, 9, 0, 1]]),
]
const lotsOf = (
  rows: ReadonlyArray<{ readonly price: number; readonly lots: number }>
) => rows.map(({ price, lots }) => [price, lots])

describe("the day's volume profile", () => {
  it.effect(
    "adds up each price's lots over the day, auction matches included, ascending",
    () =>
      Effect.gen(function* () {
        const rows = yield* dayProfiles(MORNING, WHOLE_DAY)
        expect(lotsOf(rows)).toEqual([
          [500, 5],
          [505, 64],
          [510, 2],
        ])
        const day = yield* minuteTotals(MORNING)
        expect(rows.reduce((sum, row) => sum + row.lots, 0)).toBe(
          day.reduce((sum, minute) => sum + minute.volume, 0)
        )
      })
  )

  it.effect("stops at the last minute given, that minute whole", () =>
    Effect.gen(function* () {
      expect(lotsOf(yield* dayProfiles(MORNING, at("09:00")))).toEqual([
        [500, 5],
        [505, 54],
        [510, 2],
      ])
      expect(yield* dayProfiles(MORNING, at("08:57"))).toEqual([])
    })
  )

  it.effect("drops a price once a late trade empties its only minute", () =>
    Effect.gen(function* () {
      const emptied = [MORNING[0]!, footprint("09:00", []), MORNING[2]!]
      expect(lotsOf(yield* dayProfiles(emptied, WHOLE_DAY))).toEqual([
        [505, 64],
      ])
      const zeroed = [footprint("09:00", [[500, 0, 0, 0]])]
      expect(yield* dayProfiles(zeroed, WHOLE_DAY)).toEqual([])
    })
  )

  it.effect("has no rows before the day's first trade", () =>
    Effect.gen(function* () {
      expect(yield* dayProfiles([], WHOLE_DAY)).toEqual([])
    })
  )
})

describe("the rows a column draws", () => {
  const groupsOf = Effect.fnUntraced(function* (
    prices: ReadonlyArray<number>,
    pxPerPrice: number
  ) {
    const rows = yield* dayProfiles(
      [
        footprint(
          "09:00",
          prices.map((price) => [price, 0, 1, 0] as const)
        ),
      ],
      WHOLE_DAY
    )
    return yield* profileGroups(rows, pxPerPrice)
  })

  it.effect(
    "are one IDX tick tall, each at its own price, from 3 px a tick",
    () =>
      Effect.gen(function* () {
        // Rp5 ticks at 0.6 px a rupiah: exactly 3 px.
        const drawn = yield* groupsOf([500, 505, 515], 0.6)
        expect(drawn.groups).toEqual([
          { price: 500, bottom: 497.5, top: 502.5, lots: 1 },
          { price: 505, bottom: 502.5, top: 507.5, lots: 1 },
          { price: 515, bottom: 512.5, top: 517.5, lots: 1 },
        ])
        expect(drawn.most).toBe(1)
        // The chart's own scale is a rounding error short of it.
        expect(yield* groupsOf([500, 505, 515], 0.6 - 1e-12)).toEqual(drawn)
      })
  )

  it.effect(
    "merge into the smallest group of ticks that isn't under 3 px",
    () =>
      Effect.gen(function* () {
        // 2.9 px a tick: pairs. 1.25 px a tick: threes, 3.75 px.
        expect((yield* groupsOf([500, 505, 510], 0.58)).groups).toEqual([
          { price: 500, bottom: 497.5, top: 507.5, lots: 2 },
          { price: 510, bottom: 507.5, top: 517.5, lots: 1 },
        ])
        const threes = yield* groupsOf([500, 505, 510, 515], 0.25)
        expect(threes.groups).toEqual([
          { price: 500, bottom: 497.5, top: 512.5, lots: 3 },
          { price: 515, bottom: 512.5, top: 527.5, lots: 1 },
        ])
        expect(threes.most).toBe(3)
      })
  )

  it.effect("keep their groups when a price below them trades", () =>
    Effect.gen(function* () {
      const before = yield* groupsOf([520, 525], 0.3)
      const after = yield* groupsOf([505, 520, 525], 0.3)
      expect(after.groups.slice(1)).toEqual(before.groups)
    })
  )

  it.effect(
    "never merge across a price band, nor leave a thin rest under one",
    () =>
      Effect.gen(function* () {
        // Rp2 ticks up to 500 at 0.25 px a rupiah: 0.5 px a tick, sixes, 150
        // ticks from 200. Rp5 ticks from 500: threes.
        const drawn = yield* groupsOf([486, 498, 500, 510], 0.25)
        expect(drawn.groups).toEqual([
          { price: 476, bottom: 475, top: 487, lots: 1 },
          { price: 488, bottom: 487, top: 499, lots: 1 },
          { price: 500, bottom: 497.5, top: 512.5, lots: 2 },
        ])
        // Sevens leave a rest of 3 ticks under 500, which the last group takes.
        const rest = yield* groupsOf([480, 498], 0.22)
        expect(rest.groups).toEqual([
          { price: 480, bottom: 479, top: 499, lots: 2 },
        ])
      })
  )
})

describe("a column's width", () => {
  it.effect("is 12% of the plot, from 38 to 150 px", () =>
    Effect.gen(function* () {
      expect(yield* Effect.forEach([288, 512, 1247, 3000], columnPx)).toEqual([
        38, 61, 150, 150,
      ])
    })
  )
})
