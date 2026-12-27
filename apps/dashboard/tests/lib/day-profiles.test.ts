import { StockCode, type Footprint } from "@workspace/relay"
import { DateTime, Effect, Random } from "effect"
import { describe, expect, it } from "@effect/vitest"

import {
  columnPx,
  dayFigures,
  dayProfiles,
  drawnRowAt,
  inValueArea,
  pointedFigures,
  profileGroups,
  shownColumns,
  ticksPerRow,
  type BlockMinutes,
} from "@/lib/day-profiles"
import { IDX_BANDS, minuteTotals } from "@/lib/footprint"
import { snapToTick } from "@/lib/price-axis"

const MONDAY = "2026-11-09"
const FRIDAY = "2026-11-13"
const at = (wib: string, date = MONDAY) =>
  DateTime.toEpochMillis(DateTime.makeUnsafe(`${date}T${wib}:00+07:00`))

// Cells as [price, sell, buy, none].
const footprint = (
  wib: string,
  cells: ReadonlyArray<readonly [number, number, number, number]>,
  date?: string
): Footprint => ({
  code: StockCode.make("SINI"),
  minute: DateTime.makeUnsafe(at(wib, date)),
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

describe("the day's delta profile", () => {
  it.effect(
    "is each price's buy lots less its sell lots, and adds up to the CVD at the same minute",
    () =>
      Effect.gen(function* () {
        const deltas = Effect.fnUntraced(function* (last: number) {
          const rows = yield* dayProfiles(MORNING, last)
          return rows.map(({ price, delta }) => [price, delta])
        })
        // 505's 55 lots with no aggressor side count for neither.
        expect(yield* deltas(WHOLE_DAY)).toEqual([
          [500, 3],
          [505, -9],
          [510, 2],
        ])
        expect(yield* deltas(at("09:00"))).toEqual([
          [500, 3],
          [505, 0],
          [510, 2],
        ])
        for (const { minute, cvd } of yield* minuteTotals(MORNING))
          expect(
            (yield* deltas(minute)).reduce((sum, [, delta]) => sum + delta!, 0)
          ).toBe(cvd)
      })
  )
})

describe("the day's TPO", () => {
  // How many blocks of `block` minutes 500 has, traded in `minutes`.
  const blocks = Effect.fnUntraced(function* (
    minutes: ReadonlyArray<string>,
    block: BlockMinutes,
    date = MONDAY
  ) {
    const rows = yield* dayProfiles(
      minutes.map((wib) => footprint(wib, [[500, 0, 1, 0]], date)),
      WHOLE_DAY,
      block
    )
    return rows[0]!.periods.size
  })

  it.effect(
    "is one block for each period a price traded in, however often, on the clock",
    () =>
      Effect.gen(function* () {
        const minutes = ["09:00", "09:04", "09:05", "09:29", "09:30", "10:59"]
        expect(yield* blocks(minutes, 5)).toBe(5)
        expect(yield* blocks(minutes, 15)).toBe(4)
        expect(yield* blocks(minutes, 30)).toBe(3)
      })
  )

  it.effect("is 30-minute blocks unless told otherwise", () =>
    Effect.gen(function* () {
      const [row] = yield* dayProfiles(
        ["09:00", "09:29", "09:30"].map((wib) =>
          footprint(wib, [[500, 0, 1, 0]])
        ),
        WHOLE_DAY
      )
      expect(row!.periods.size).toBe(2)
    })
  )

  it.effect("has none for a period whose moves skipped the price", () =>
    Effect.gen(function* () {
      const rows = yield* dayProfiles(
        [
          footprint("09:00", [
            [500, 0, 1, 0],
            [510, 0, 1, 0],
          ]),
          footprint("10:00", [[505, 0, 1, 0]]),
        ],
        WHOLE_DAY
      )
      // The 09:00 period's range holds 505 too.
      expect(rows.map(({ price, periods }) => [price, periods.size])).toEqual([
        [500, 1],
        [505, 1],
        [510, 1],
      ])
    })
  )

  it.effect(
    "puts the minute a session closes in into that session's last block, Monday and Friday",
    () =>
      Effect.gen(function* () {
        for (const [date, before, close, reopen] of [
          [MONDAY, "11:59", "12:00", "13:30"],
          [FRIDAY, "11:29", "11:30", "14:00"],
        ] as const)
          for (const block of [5, 15, 30] as const) {
            expect(yield* blocks([close], block, date)).toBe(1)
            expect(yield* blocks([before, close], block, date)).toBe(1)
            expect(yield* blocks([before, close, reopen], block, date)).toBe(2)
          }
        // Friday's 11:30 is a minute of Monday's session 1 like any other.
        expect(yield* blocks(["11:29", "11:30"], 30, MONDAY)).toBe(2)
        // Session 2's last whole minute, 15:49, is in the block of 15:45.
        expect(yield* blocks(["15:45", "15:49"], 5)).toBe(1)
      })
  )

  it.effect(
    "has none for a price that traded only in an auction or post-trading, which keeps its lots",
    () =>
      Effect.gen(function* () {
        const rows = yield* dayProfiles(
          [
            footprint("08:58", [[505, 0, 0, 54]]),
            footprint("09:00", [[500, 0, 1, 0]]),
            footprint("16:00", [[510, 0, 0, 70]]),
            footprint("16:05", [
              [500, 0, 0, 3],
              [510, 0, 0, 2],
            ]),
          ],
          WHOLE_DAY
        )
        expect(
          rows.map(({ price, lots, periods }) => [price, lots, periods.size])
        ).toEqual([
          [500, 4, 1],
          [505, 54, 0],
          [510, 72, 0],
        ])
      })
  )

  it.effect("stops at the last minute given, and drops an emptied one", () =>
    Effect.gen(function* () {
      const day = [
        footprint("09:00", [[500, 0, 1, 0]]),
        footprint("09:30", [[500, 0, 1, 0]]),
        footprint("10:00", [[500, 0, 0, 0]]),
      ]
      const [early] = yield* dayProfiles(day, at("09:29"))
      expect(early!.periods.size).toBe(1)
      const [late] = yield* dayProfiles(day, WHOLE_DAY)
      expect(late!.periods.size).toBe(2)
    })
  )

  it.effect("adds none on a day the exchange doesn't trade", () =>
    Effect.gen(function* () {
      // A Sunday, and a year with no baked schedule.
      expect(yield* blocks(["09:00"], 30, "2026-11-08")).toBe(0)
      expect(yield* blocks(["09:00"], 30, "2099-11-09")).toBe(0)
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
        ).toEqual({ lots: 100, poc: 510, low: 500, high: 520, mostTpos: 1 })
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
          mostTpos: 1,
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
        mostTpos: 1,
      })
      expect(yield* upTo("10:00")).toMatchObject({ lots: 40, poc: 505 })
      expect(yield* upTo("13:30")).toEqual({
        lots: 100,
        poc: 510,
        low: 500,
        high: 510,
        mostTpos: 1,
      })
    })
  )

  it.effect(
    "have the most blocks one price holds, not those of a merged row",
    () =>
      Effect.gen(function* () {
        const mostOf = Effect.fnUntraced(function* (block: BlockMinutes) {
          const rows = yield* dayProfiles(
            [
              footprint("08:58", [[505, 0, 0, 90]]),
              footprint("09:00", [[500, 0, 1, 0]]),
              footprint("09:20", [[500, 0, 1, 0]]),
              footprint("09:40", [[505, 0, 1, 0]]),
              footprint("10:00", [[505, 0, 1, 0]]),
            ],
            WHOLE_DAY,
            block
          )
          return (yield* dayFigures(rows))?.mostTpos
        })
        expect(yield* mostOf(30)).toBe(2)
        expect(yield* mostOf(15)).toBe(2)
        // Traded in an auction alone: lots, and no block.
        const auction = [footprint("08:58", [[505, 0, 0, 90]])]
        expect(
          yield* dayFigures(yield* dayProfiles(auction, WHOLE_DAY))
        ).toMatchObject({ lots: 90, mostTpos: 0 })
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
          const { groups } = yield* profileGroups(
            rows,
            yield* ticksPerRow(pxPerPrice)
          )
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

describe("a pointed price's figures", () => {
  it.effect(
    "are its own lots, both sides, Delta and blocks, and none where nothing traded",
    () =>
      Effect.gen(function* () {
        const rows = yield* dayProfiles(
          [...MORNING, footprint("09:30", [[505, 0, 2, 0]])],
          WHOLE_DAY
        )
        expect(yield* pointedFigures(rows, 505)).toEqual({
          price: 505,
          traded: { lots: 66, buy: 2, sell: 9, delta: -7, tpos: 2 },
        })
        expect(yield* pointedFigures(rows, 515)).toEqual({
          price: 515,
          traded: undefined,
        })
        expect(yield* pointedFigures([], 505)).toEqual({
          price: 505,
          traded: undefined,
        })
      })
  )

  it.effect(
    "are at the row its bars are in, merged or not, traded or not",
    () =>
      Effect.gen(function* () {
        const spanAt = Effect.fnUntraced(function* (
          price: number,
          pxPerPrice: number
        ) {
          const row = yield* drawnRowAt(price, yield* ticksPerRow(pxPerPrice))
          return [row.bottom, row.top]
        })
        expect(yield* spanAt(505, 1)).toEqual([502.5, 507.5])
        // Pairs from 500 up: 510 and 515.
        expect(yield* spanAt(510, 0.58)).toEqual([507.5, 517.5])
        expect(yield* spanAt(515, 0.58)).toEqual([507.5, 517.5])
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
    const { groups, most } = yield* profileGroups(
      rows,
      yield* ticksPerRow(pxPerPrice)
    )
    return {
      groups: groups.map(({ price, bottom, top, lots }) => ({
        price,
        bottom,
        top,
        lots,
      })),
      most,
    }
  })

  it.effect(
    "are one IDX tick tall, each at its own price, from 3 px a tick",
    () =>
      Effect.gen(function* () {
        // Rp5 ticks at 0.6 px a rupiah: exactly 3 px.
        const drawn = yield* groupsOf([500, 505, 515], 0.6)
        expect(drawn.groups).toEqual([
          { price: 500, bottom: 499, top: 502.5, lots: 1 },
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
          { price: 500, bottom: 499, top: 507.5, lots: 2 },
          { price: 510, bottom: 507.5, top: 517.5, lots: 1 },
        ])
        const threes = yield* groupsOf([500, 505, 510, 515], 0.25)
        expect(threes.groups).toEqual([
          { price: 500, bottom: 499, top: 512.5, lots: 3 },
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
          { price: 500, bottom: 499, top: 512.5, lots: 2 },
        ])
        // Sevens leave a rest of 3 ticks under 500, which the last group takes.
        const rest = yield* groupsOf([480, 498], 0.22)
        expect(rest.groups).toEqual([
          { price: 480, bottom: 479, top: 499, lots: 2 },
        ])
      })
  )
})

describe("the rows across a tick size change", () => {
  // The lots at each price, and the prices of the rows not dimmed.
  const litOf = Effect.fnUntraced(function* (
    lots: ReadonlyArray<readonly [price: number, lots: number]>,
    pxPerPrice: number
  ) {
    const rows = yield* dayProfiles(
      [
        footprint(
          "09:00",
          lots.map(([price, each]) => [price, 0, each, 0] as const)
        ),
      ],
      WHOLE_DAY,
      30
    )
    const figures = yield* dayFigures(rows)
    const { groups } = yield* profileGroups(
      rows,
      yield* ticksPerRow(pxPerPrice)
    )
    const lit = yield* Effect.filter(groups, (group) =>
      inValueArea(group, figures)
    )
    return lit.map(({ price }) => price)
  })

  it.effect("dim the first price over it that the value area leaves out", () =>
    Effect.gen(function* () {
      expect(
        yield* litOf(
          [
            [498, 90],
            [500, 10],
          ],
          3
        )
      ).toEqual([498])
      expect(
        yield* litOf(
          [
            [494, 10],
            [496, 20],
            [498, 50],
            [500, 15],
            [505, 5],
          ],
          3
        )
      ).toEqual([494, 496, 498])
      expect(
        yield* litOf(
          [
            [4_980, 10],
            [4_990, 80],
            [5_000, 10],
            [5_025, 5],
          ],
          3
        )
      ).toEqual([4_990])
    })
  )

  // Every valid price from 20 ticks under a change to 20 over it.
  const ladderAt = (index: number) => {
    const { from, tick } = IDX_BANDS[index]!
    const under = IDX_BANDS[index - 1]!.tick
    return Array.from({ length: 41 }, (_, step) =>
      step < 20 ? from - (20 - step) * under : from + (step - 20) * tick
    )
  }

  // A day of lots at some of the prices about change `index`, drawn at a zoom
  // from many ticks a row to one: what of it breaks the rule.
  const breaksOf = Effect.fnUntraced(function* (index: number) {
    const ladder = ladderAt(index)
    const pxPerPrice =
      (yield* Random.nextBetween(0.3, 5)) / IDX_BANDS[index - 1]!.tick
    const ticks = yield* ticksPerRow(pxPerPrice)
    const share = yield* Random.nextBetween(0.1, 1)
    // Most lots trade at a price or two about the change, so the value area
    // often ends at it.
    const busiest = yield* Random.nextIntBetween(18, 21)
    const cells: Array<readonly [number, number, number, number]> = []
    for (const [step, price] of ladder.entries())
      if (step === busiest || (yield* Random.next) < share) {
        const lots = yield* Random.nextIntBetween(1, 200)
        cells.push([price, 0, step === busiest ? 8_000 : lots, 0])
      }
    const breaks = new Set<string>()

    // The row each price is in, traded or not.
    const rowOf = new Map(
      yield* Effect.forEach(ladder, (price) =>
        Effect.map(drawnRowAt(price, ticks), (row) => [price, row] as const)
      )
    )
    let below = rowOf.get(ladder[0]!)!
    for (const [price, row] of rowOf) {
      if (row.bottom >= price || row.top <= price) breaks.add("holds its price")
      if (row.price === below.price) {
        if (row.bottom !== below.bottom || row.top !== below.top)
          breaks.add("one row for its prices")
      } else if (row.bottom !== below.top) breaks.add("rows meet")
      below = row
      // Pointing anywhere on the row is pointing at one of its prices.
      for (const place of [row.bottom, row.top - 1e-6]) {
        const pointed = yield* drawnRowAt(yield* snapToTick(place), ticks)
        if (pointed.price !== row.price) breaks.add("pointed at on it")
      }
    }

    const rows = yield* dayProfiles([footprint("09:00", cells)], WHOLE_DAY, 30)
    const figures = yield* dayFigures(rows)
    const { groups } = yield* profileGroups(rows, ticks)
    let dimmed = 0
    for (const [order, group] of groups.entries()) {
      if (order > 0 && group.bottom < groups[order - 1]!.top)
        breaks.add("bars never overlap")
      const holdsOne = ladder.some(
        (price) =>
          rowOf.get(price)!.price === group.price &&
          price >= figures!.low &&
          price <= figures!.high
      )
      if ((yield* inValueArea(group, figures)) !== holdsOne)
        breaks.add("dimmed by its prices")
      if (!holdsOne) dimmed++
    }
    return {
      about: `${IDX_BANDS[index]!.from}: ${[...breaks].join(", ")}`,
      broken: breaks.size > 0,
      merged: Math.max(ticks[index - 1]!, ticks[index]!) > 1,
      dimmed,
    }
  })

  it.effect(
    "meet without a gap or an overlap, and are dimmed exactly when none of their prices is in the value area",
    () =>
      Effect.gen(function* () {
        const days = yield* Effect.forEach(
          IDX_BANDS.slice(1).flatMap((_, below) =>
            Array.from({ length: 60 }, () => below + 1)
          ),
          breaksOf
        )
        expect(
          days.filter(({ broken }) => broken).map(({ about }) => about)
        ).toEqual([])
        // Enough of each kind to mean something.
        const merged = days.filter((day) => day.merged).length
        expect(merged).toBeGreaterThan(60)
        expect(days.length - merged).toBeGreaterThan(60)
        expect(
          days.reduce((sum, { dimmed }) => sum + dimmed, 0)
        ).toBeGreaterThan(300)
      }).pipe(Random.withSeed("kumora#1210"))
  )
})

describe("a merged row", () => {
  const DAY = [
    footprint("09:00", [
      [500, 0, 4, 0],
      [505, 9, 0, 0],
      [515, 0, 6, 1],
    ]),
    footprint("09:30", [[505, 1, 0, 0]]),
    footprint("10:00", [[500, 0, 1, 0]]),
  ]
  const drawnAt = Effect.fnUntraced(function* (pxPerPrice: number) {
    const drawn = yield* profileGroups(
      yield* dayProfiles(DAY, WHOLE_DAY),
      yield* ticksPerRow(pxPerPrice)
    )
    return {
      ...drawn,
      groups: drawn.groups.map(({ price, delta, periods }) => [
        price,
        delta,
        periods.size,
      ]),
    }
  })

  it.effect(
    "nets its prices' Delta, and counts each period any of them traded in once",
    () =>
      Effect.gen(function* () {
        const apart = yield* drawnAt(0.6)
        expect(apart.groups).toEqual([
          [500, 5, 2],
          [505, -10, 2],
          [515, 6, 1],
        ])
        // Pairs: 500 with 505, 510 with 515. 09:00, 09:30 and 10:00 are three.
        const pairs = yield* drawnAt(0.58)
        expect(pairs.groups).toEqual([
          [500, -5, 3],
          [510, 6, 1],
        ])
      })
  )

  it.effect(
    "is as long as its share of the largest drawn, either side of zero",
    () =>
      Effect.gen(function* () {
        const apart = yield* drawnAt(0.6)
        expect([apart.most, apart.mostDelta, apart.mostPeriods]).toEqual([
          10, 10, 2,
        ])
        const pairs = yield* drawnAt(0.58)
        expect([pairs.most, pairs.mostDelta, pairs.mostPeriods]).toEqual([
          15, 6, 3,
        ])
        const none = yield* profileGroups([], [])
        expect([none.most, none.mostDelta, none.mostPeriods]).toEqual([0, 0, 0])
      })
  )
})

describe("which columns show", () => {
  it.effect(
    "one never touched, from a plot of 480 px; one chosen, as chosen at every width",
    () =>
      Effect.gen(function* () {
        expect(yield* shownColumns({}, 480)).toEqual(["volume", "delta", "tpo"])
        expect(yield* shownColumns({}, 479)).toEqual([])
        const chosen = { volume: false, tpo: true }
        expect(yield* shownColumns(chosen, 1247)).toEqual(["delta", "tpo"])
        expect(yield* shownColumns(chosen, 288)).toEqual(["tpo"])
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
