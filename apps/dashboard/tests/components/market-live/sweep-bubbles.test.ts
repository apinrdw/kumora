import {
  BrokerCode,
  TradeNumber,
  type Sweep,
  type SweepPiece,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { beforeEach, vi } from "vitest"
import type { SeriesAttachedParameter, Time } from "lightweight-charts"

import { bubblesOf, SweepBubbles } from "@/components/market-live/sweep-bubbles"
import { keptSweeps, splitSweeps } from "@/lib/sweeps"

const sell = (
  firstTrade: string,
  time: string,
  lots: number,
  price: number
): Sweep => ({
  side: "sell",
  firstTrade: TradeNumber.make(firstTrade),
  time: DateTime.makeUnsafe(`2026-11-09T${time}+07:00`),
  first: price,
  last: price,
  lots,
  value: price * lots * 100,
  trades: 1,
})

const piece = (sweep: Sweep, aggressor: string): SweepPiece => ({
  ...sweep,
  aggressor: [
    { code: BrokerCode.make(aggressor), investorType: "D", lots: sweep.lots },
  ],
  other: [],
})

describe("the candle chart's bubbles", () => {
  it.effect(
    "draw one bubble per piece at its own average price, largest first within its second",
    () =>
      Effect.gen(function* () {
        // 1's sell of FZ 4, XL 10 and AZ 6 lots in 09:00:20, and 9's in
        // 09:00:40.
        const whole = sell("1", "09:00:20.100", 20, 1_000)
        const later = sell("9", "09:00:40.000", 2, 990)
        const split = yield* splitSweeps(
          [whole, later],
          new Map([
            [
              whole.firstTrade,
              {
                firstTrade: whole.firstTrade,
                pieces: [
                  piece(sell("1", "09:00:20.100", 4, 1_000), "FZ"),
                  piece(sell("2", "09:00:20.200", 10, 995), "XL"),
                  piece(sell("3", "09:00:20.300", 6, 990), "AZ"),
                ],
              },
            ],
          ])
        )
        const byMinute = yield* bubblesOf(
          yield* keptSweeps(split.sweeps, split.pieces, undefined)
        )
        expect(
          [...byMinute.values()]
            .flat()
            .map((bubble) => [bubble.id, bubble.lots, bubble.price])
        ).toEqual([
          ["2", 10, 995],
          ["3", 6, 990],
          ["1", 4, 1_000],
          ["9", 2, 990],
        ])
      })
  )

  it.effect(
    "are placed by their second and sized by their own lots, with none for an auction match",
    () =>
      Effect.gen(function* () {
        const block = sell("5", "09:01:45.900", 20_000, 1_000)
        const byMinute = yield* bubblesOf([
          { ...sell("1", "08:59:00.000", 9, 1_000), side: "none", own: 9 },
          // A buy that walked from 1,000 to 1,010, 400 of its 800 lots the
          // picked broker's.
          {
            ...sell("2", "09:00:30.500", 800, 1_000),
            side: "buy",
            last: 1_010,
            value: 80_400_000,
            own: 400,
          },
          { ...block, own: 20_000 },
        ])
        const minute = (time: string) =>
          Date.parse(`2026-11-09T${time}+07:00`) / 1000
        expect([...byMinute]).toEqual([
          [
            minute("09:00:00"),
            [
              {
                id: "2",
                side: "buy",
                time: minute("09:00:30.500") * 1000,
                lots: 400,
                price: 1_005,
                radius: 5,
                big: false,
                offset: 0.5,
              },
            ],
          ],
          [
            minute("09:01:00"),
            [
              {
                id: "5",
                side: "sell",
                time: minute("09:01:45.900") * 1000,
                lots: 20_000,
                price: 1_000,
                radius: 24,
                big: true,
                offset: 0.75,
              },
            ],
          ],
        ])
      })
  )

  // 1's sell at 1,000 in 09:00:20 split into FZ's and XL's pieces, so their
  // bubbles share a centre, on a chart placing every minute at x 100 and
  // every price at y 200.
  const coincident = Effect.fnUntraced(function* (fz: number, xl: number) {
    const whole = sell("1", "09:00:20.100", fz + xl, 1_000)
    const split = yield* splitSweeps(
      [whole],
      new Map([
        [
          whole.firstTrade,
          {
            firstTrade: whole.firstTrade,
            pieces: [
              piece(sell("1", "09:00:20.100", fz, 1_000), "FZ"),
              piece(sell("2", "09:00:20.200", xl, 1_000), "XL"),
            ],
          },
        ],
      ])
    )
    const byMinute = yield* bubblesOf(
      yield* keptSweeps(split.sweeps, split.pieces, undefined)
    )
    const bubbles = new SweepBubbles(
      { buy: "", sell: "", big: "", selected: "" },
      {} as HTMLElement
    )
    bubbles.attached({
      chart: {
        timeScale: () => ({
          options: () => ({ barSpacing: 6 }),
          width: () => 600,
          timeToCoordinate: () => 100,
        }),
      },
      series: { priceToCoordinate: () => 200 },
      requestUpdate: () => {},
    } as unknown as SeriesAttachedParameter<Time>)
    bubbles.show({
      byMinute,
      threshold: 0,
      at: Number.POSITIVE_INFINITY,
      selected: undefined,
    })
    return bubbles
  })

  it.effect(
    "hover the small piece at a shared centre, and the large one in its ring",
    () =>
      Effect.gen(function* () {
        const bubbles = yield* coincident(16, 4_096)
        // 20 s into the minute at a bar spacing of 6 is 2 px past its centre.
        // FZ's bubble has a radius of 1.5 px, XL's 16.
        expect(bubbles.topmost(102, 200)?.id).toBe("1")
        expect(bubbles.topmost(112, 200)?.id).toBe("2")
        expect(bubbles.topmost(122, 200)).toBeUndefined()
      })
  )

  it.effect(
    "hover the piece of fewer lots when both bubbles are the smallest size",
    () =>
      Effect.gen(function* () {
        // FZ's 16 lots and XL's 30 both draw at the 1.5 px floor.
        const bubbles = yield* coincident(16, 30)
        expect(bubbles.topmost(102, 200)?.id).toBe("1")
      })
  )

  // A block of the largest radius, 24 px, at `time`, on a chart 600 px wide
  // whose 09:00 candle sits at `centre`; `drawn` is the bubbles it draws.
  const blockOn = Effect.fnUntraced(function* (options: {
    readonly time: string
    readonly spacing: number
    readonly centre: number
    readonly selected: boolean
  }) {
    const block = sell("1", options.time, 1_000_000, 1_000)
    const marks = { dataset: {} as DOMStringMap }
    const bubbles = new SweepBubbles(
      { buy: "", sell: "", big: "", selected: "" },
      marks as HTMLElement
    )
    bubbles.attached({
      chart: {
        timeScale: () => ({
          options: () => ({ barSpacing: options.spacing }),
          width: () => 600,
          timeToCoordinate: () => options.centre,
        }),
      },
      series: { priceToCoordinate: () => 200 },
      requestUpdate: () => {},
    } as unknown as SeriesAttachedParameter<Time>)
    bubbles.show({
      byMinute: yield* bubblesOf(
        yield* keptSweeps([block], new Map(), undefined)
      ),
      threshold: 0,
      at: Number.POSITIVE_INFINITY,
      selected: options.selected ? block.firstTrade : undefined,
    })
    const context = new Proxy({}, { get: () => () => {}, set: () => true })
    const renderer = bubbles.paneViews()[0]!.renderer()!
    renderer.draw({
      useBitmapCoordinateSpace: (draw: (scope: unknown) => void) =>
        draw({
          context,
          horizontalPixelRatio: 1,
          verticalPixelRatio: 1,
          bitmapSize: { width: 600, height: 400 },
        }),
    } as unknown as Parameters<typeof renderer.draw>[0])
    return { bubbles, drawn: Number(marks.dataset["bubbles"]) }
  })

  // The library's widest zoom is 0.5 px a minute, and its closest half the
  // chart's width.
  describe.each([
    ["widest", 0.5],
    ["default", 6],
    ["closest", 300],
  ])("at the %s zoom", (_zoom, spacing) => {
    beforeEach(() => {
      vi.stubGlobal(
        "Path2D",
        class {
          moveTo() {}
          arc() {}
        }
      )
      return () => vi.unstubAllGlobals()
    })

    // The selected ring's outer edge is 30.25 px from its bubble's centre: a
    // radius of 24, 5 px of gap and half of its 2.5 px line. The bubble's
    // own hit area is 26 px.
    it.effect.each([
      ["09:00:00", 0],
      ["09:00:59", 59 / 60],
    ] as const)(
      "draws and hovers the largest bubble, %s into its minute, for as long as any of it is in view",
      ([time, second]) =>
        Effect.gen(function* () {
          for (const [edge, out] of [
            [0, -1],
            [600, 1],
          ] as const)
            for (let past = 0; past < 30.25; past += 0.25) {
              const centre = edge + out * past - second * spacing
              const { bubbles, drawn } = yield* blockOn({
                time,
                spacing,
                centre,
                selected: true,
              })
              const hovered = bubbles.topmost(edge, 200)?.id
              expect({ edge, past, drawn, hovered }).toEqual({
                edge,
                past,
                drawn: 1,
                hovered: past <= 26 ? "1" : undefined,
              })
            }
        })
    )

    it.effect("skips a minute no bubble of which can reach the view", () =>
      Effect.gen(function* () {
        for (const centre of [-spacing - 32, 632]) {
          const { drawn } = yield* blockOn({
            time: "09:00:30",
            spacing,
            centre,
            selected: false,
          })
          expect({ centre, drawn }).toEqual({ centre, drawn: 0 })
        }
      })
    )
  })
})
