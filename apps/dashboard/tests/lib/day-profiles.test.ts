import { StockCode, type Footprint } from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"

import {
  columnPx,
  dayFigures,
  dayProfiles,
  inValueArea,
  profileGroups,
} from "@/lib/day-profiles"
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

describe("the day's POC and value area", () => {
  // One minute with these lots at these prices.
  const figuresOf = Effect.fnUntraced(function* (
    lots: ReadonlyArray<readonly [price: number, lots: number]>
  ) {
    const cells = lots.map(([price, each]) => [price, 0, each, 0] as const)
    return yield* dayFigures(
      yield* dayProfiles([footprint("09:00", cells)], WHOLE_DAY)
    )
  })

  it.effect(
    "grow from the POC by the heavier next two prices to 70% of the lots",
    () =>
      Effect.gen(function* () {
        // 40 at the POC; then 515 and 520 (25) over 500 and 505 (20): 65. Then
        // 525 and 530 (3) under 500 and 505 (20): 85 of 100.
        expect(
          yield* figuresOf([
            [490, 5],
            [495, 7],
            [500, 8],
            [505, 12],
            [510, 40],
            [515, 15],
            [520, 10],
            [525, 1],
            [530, 2],
          ])
        ).toEqual({ lots: 100, poc: 510, low: 500, high: 520 })
      })
  )

  it.effect("stop at exactly 70%, and go on a lot short of it", () =>
    Effect.gen(function* () {
      expect(
        yield* figuresOf([
          [500, 30],
          [505, 70],
        ])
      ).toMatchObject({ low: 505, high: 505 })
      expect(
        yield* figuresOf([
          [500, 31],
          [505, 69],
        ])
      ).toMatchObject({ low: 500, high: 505 })
    })
  )

  it.effect("take the upper pair on a tie", () =>
    Effect.gen(function* () {
      expect(
        yield* figuresOf([
          [495, 8],
          [500, 7],
          [505, 60],
          [510, 5],
          [515, 10],
          [520, 10],
        ])
      ).toMatchObject({ poc: 505, low: 505, high: 515 })
    })
  )

  it.effect(
    "break a POC tie by the middle of the day's range, then by the lower price",
    () =>
      Effect.gen(function* () {
        // The middle of 500 to 540 is 520: 515 is nearer it than 530.
        const nearest = [
          [500, 1],
          [515, 9],
          [530, 9],
          [540, 1],
        ] as const
        expect(yield* figuresOf(nearest)).toMatchObject({ poc: 515 })
        // The range's middle, not the middle row: 520, though 505 is third of
        // five.
        expect(
          yield* figuresOf([
            [495, 1],
            [500, 9],
            [505, 1],
            [530, 9],
            [545, 1],
          ])
        ).toMatchObject({ poc: 530 })
        // 510 and 530 are as near 520.
        expect(
          yield* figuresOf([
            [500, 1],
            [510, 9],
            [530, 9],
            [540, 1],
          ])
        ).toMatchObject({ poc: 510 })
      })
  )

  it.effect("run on the other side alone from the edge of the range", () =>
    Effect.gen(function* () {
      expect(
        yield* figuresOf([
          [500, 10],
          [505, 10],
          [510, 10],
          [515, 10],
          [520, 40],
        ])
      ).toMatchObject({ poc: 520, low: 510, high: 520 })
      // The one price left above, 21 lots, outweighs the two below, 20.
      expect(
        yield* figuresOf([
          [485, 9],
          [490, 10],
          [495, 10],
          [500, 50],
          [505, 21],
        ])
      ).toMatchObject({ low: 500, high: 505 })
      expect(
        yield* figuresOf([
          [500, 40],
          [505, 10],
          [510, 10],
          [515, 10],
          [520, 10],
        ])
      ).toMatchObject({ poc: 500, low: 500, high: 510 })
    })
  )

  it.effect("skip the prices with no lots between two that traded", () =>
    Effect.gen(function* () {
      expect(
        yield* figuresOf([
          [500, 50],
          [550, 15],
          [600, 10],
          [650, 25],
        ])
      ).toMatchObject({ poc: 500, low: 500, high: 600 })
    })
  )

  it.effect(
    "are the one price of a one-price day, and none of an empty one",
    () =>
      Effect.gen(function* () {
        expect(yield* figuresOf([[505, 3]])).toEqual({
          lots: 3,
          poc: 505,
          low: 505,
          high: 505,
        })
        expect(yield* dayFigures([])).toBeUndefined()
      })
  )

  it.effect("are those of the day up to the last minute given", () =>
    Effect.gen(function* () {
      const day = [
        footprint("09:00", [[500, 0, 10, 0]]),
        footprint("10:00", [[505, 30, 0, 0]]),
        footprint("13:30", [[510, 0, 60, 0]]),
      ]
      const upTo = (wib: string) =>
        Effect.flatMap(dayProfiles(day, at(wib)), dayFigures)
      expect(yield* upTo("08:59")).toBeUndefined()
      expect(yield* upTo("09:59")).toEqual({
        lots: 10,
        poc: 500,
        low: 500,
        high: 500,
      })
      expect(yield* upTo("10:00")).toMatchObject({ lots: 40, poc: 505 })
      expect(yield* upTo("13:30")).toEqual({
        lots: 100,
        poc: 510,
        low: 500,
        high: 510,
      })
    })
  )

  it.effect(
    "stay per price when thin rows merge: a row holding one of its prices is in the value area",
    () =>
      Effect.gen(function* () {
        const rows = yield* dayProfiles(
          [
            footprint("09:00", [
              [500, 0, 10, 0],
              [505, 0, 11, 0],
              [510, 0, 70, 0],
              [515, 0, 5, 0],
              [520, 0, 4, 0],
            ]),
          ],
          WHOLE_DAY
        )
        const figures = yield* dayFigures(rows)
        expect(figures).toMatchObject({ poc: 510, low: 510, high: 510 })
        const insideAt = Effect.fnUntraced(function* (pxPerPrice: number) {
          const { groups } = yield* profileGroups(rows, pxPerPrice)
          return groups
            .filter((group) => Effect.runSync(inValueArea(group, figures)))
            .map(({ price }) => price)
        })
        expect(yield* insideAt(1)).toEqual([510])
        // Pairs: 500 and 505, 510 and 515, 520.
        expect(yield* insideAt(0.58)).toEqual([510])
        // Threes: 510 is the last of the first.
        expect(yield* insideAt(0.25)).toEqual([500])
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
