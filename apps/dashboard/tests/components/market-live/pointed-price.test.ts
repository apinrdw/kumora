// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import type {
  IChartApi,
  IPrimitivePaneRenderer,
  ISeriesApi,
  ISeriesPrimitive,
  MouseEventParams,
  SeriesType,
  Time,
} from "lightweight-charts"

import { attachPointedPrice } from "@/components/market-live/pointed-price"

type Move = Partial<MouseEventParams<Time>>

// A pane 400 px tall whose price axis shows `top` at its top edge, `px` px a
// rupiah, as Lightweight Charts 5.2.1 reports a pointer over it.
const paneOf = () => {
  const axis = { top: 600, px: 2 }
  const state = { shown: true }
  let heard = (_: Move) => {}
  let primitive: ISeriesPrimitive<Time> | undefined
  const element = document.createElement("div")
  const told: Array<number | undefined> = []
  // The price told by each time something was drawn on the band.
  const drawnOver: Array<number | undefined> = []
  const detach = Effect.runSync(
    attachPointedPrice({
      chart: {
        subscribeCrosshairMove: (handler: typeof heard) => {
          heard = handler
        },
        unsubscribeCrosshairMove: () => {
          heard = () => {}
        },
        chartElement: () => element,
      } as unknown as IChartApi,
      series: {
        getPane: () => ({ paneIndex: () => 0 }),
        coordinateToPrice: (y: number) => axis.top - y / axis.px,
        priceToCoordinate: (price: number) => (axis.top - price) * axis.px,
        attachPrimitive: (attached: typeof primitive) => {
          primitive = attached
        },
        detachPrimitive: () => {
          primitive = undefined
        },
      } as unknown as ISeriesApi<SeriesType, Time>,
      shown: () => state.shown,
      pointed: (price) => told.push(price),
      over: () => void drawnOver.push(told.at(-1)),
      color: "#fff",
      marks: element,
    })
  )
  // Paints the pane, 300 px wide, and gives the boxes filled.
  const paint = () => {
    const boxes: Array<ReadonlyArray<number>> = []
    const target = {
      useBitmapCoordinateSpace: (draw: (scope: unknown) => void) =>
        draw({
          context: {
            fillRect: (...box: ReadonlyArray<number>) => boxes.push(box),
          },
          bitmapSize: { width: 300, height: 400 },
          verticalPixelRatio: 1,
        }),
    } as unknown as Parameters<IPrimitivePaneRenderer["draw"]>[0]
    for (const view of primitive?.paneViews?.() ?? [])
      view.renderer()?.draw(target)
    return boxes
  }
  const sourceEvent = {} as NonNullable<Move["sourceEvent"]>
  return {
    axis,
    state,
    told,
    drawnOver,
    detach,
    paint,
    point: (y: number, paneIndex = 0) =>
      heard({ point: { x: 10, y } as Move["point"], paneIndex, sourceEvent }),
    // The library's own report, of no pointer's move.
    report: (y: number) =>
      heard({ point: { x: 10, y } as Move["point"], paneIndex: 0 }),
    leave: () => heard({}),
  }
}

describe("the band at the pointed price", () => {
  it("covers its row across the pane, and goes when the pointer does", () => {
    const pane = paneOf()
    expect(pane.paint()).toEqual([])
    // 503.5 is nearest 505, whose row is 502.5 to 507.5.
    pane.point(193)
    expect(pane.paint()).toEqual([[0, 185, 300, 10]])
    // 500's reaches down only to 499, halfway to 498.
    pane.point(201)
    expect(pane.paint()).toEqual([[0, 195, 300, 7]])
    pane.leave()
    expect(pane.paint()).toEqual([])
    expect(pane.told).toEqual([505, 500, undefined])
    expect(pane.drawnOver).toEqual([505, 500])
  })

  it("covers the whole of a merged row, and still tells the exact price", () => {
    const pane = paneOf()
    // Ticks of 1 px: rows of three from 500 up, the first from 499.
    Object.assign(pane.axis, { px: 0.2 })
    pane.point(19)
    expect(pane.paint()).toEqual([[0, 18, 300, 2]])
    pane.point(18)
    expect(pane.paint()).toEqual([[0, 18, 300, 2]])
    expect(pane.told).toEqual([505, 510])
  })

  it("moves to the price a new fit puts under a pointer that rests", () => {
    const pane = paneOf()
    pane.point(200)
    pane.paint()
    pane.axis.top = 610
    pane.report(200)
    pane.paint()
    expect(pane.told).toEqual([500, 510])
  })

  it("is for this chart's own pointer in the price pane, while a column shows", () => {
    const pane = paneOf()
    pane.report(200)
    expect(pane.paint()).toEqual([])
    pane.point(200, 1)
    expect(pane.paint()).toEqual([])
    pane.point(200)
    pane.state.shown = false
    expect(pane.paint()).toEqual([])
    expect(pane.told).toEqual([])
    pane.state.shown = true
    pane.paint()
    expect(pane.told).toEqual([500])
  })

  it("is at no price below the first tick", () => {
    const pane = paneOf()
    pane.axis.top = 100
    pane.point(300)
    expect(pane.paint()).toEqual([])
    expect(pane.told).toEqual([])
  })
})
