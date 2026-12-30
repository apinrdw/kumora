// @vitest-environment happy-dom
import { Effect } from "effect"
import type { IChartApi, MouseEventParams, Time } from "lightweight-charts"
import { afterEach, beforeEach, expect, it } from "vitest"

import { subscribeHover } from "@/components/market-live/chart-hover"

import { chartTable } from "./chart-table"

type Report = MouseEventParams<Time>

const heard = new Set<(report: Report) => void>()
let table: ReturnType<typeof chartTable>
let cleared = 0
// Where on the chart the pointer was said to be, px from its left, and none.
let told: Array<number | undefined> = []
let stop = () => {}
beforeEach(() => {
  table = chartTable(document.body.appendChild(document.createElement("div")))
  cleared = 0
  told = []
  const chart = {
    chartElement: table.chartElement,
    panes: table.panes,
    subscribeCrosshairMove: (each: (report: Report) => void) => heard.add(each),
    unsubscribeCrosshairMove: (each: (report: Report) => void) =>
      heard.delete(each),
    clearCrosshairPosition: () => void (cleared += 1),
  } as unknown as IChartApi
  stop = Effect.runSync(
    subscribeHover({ chart, hovered: ({ point }) => told.push(point?.x) })
  )
})
afterEach(() => {
  stop()
  document.body.innerHTML = ""
})

// What Lightweight Charts 5.2.1 reports: a pointer's move has its event, and a
// pointer that left has no point. The chart moving, or its data changing, under
// a crosshair has the point alone, whether a pointer or code put it there.
const report = (parameter: { x?: number; event?: boolean }) =>
  heard.forEach((each) =>
    each({
      seriesData: new Map(),
      ...(parameter.x === undefined ? {} : { point: { x: parameter.x, y: 0 } }),
      ...(parameter.event ? { sourceEvent: {} } : {}),
    } as Report)
  )
const pointAt = (x: number) => report({ x, event: true })
const moveUnder = (x: number) => report({ x })
const leave = () => report({})
const press = (target: EventTarget, button = 0) =>
  void target.dispatchEvent(
    new MouseEvent("mousedown", { button, bubbles: true })
  )
const release = (target: EventTarget, button = 0) =>
  void target.dispatchEvent(
    new MouseEvent("mouseup", { button, bubbles: true })
  )

it("tells where the pointer is, also as the chart moves under it, and that it left", () => {
  pointAt(10)
  pointAt(12)
  moveUnder(12)
  leave()
  expect(told).toEqual([10, 12, 12, undefined])
})

it("tells nothing of a crosshair set from code, before a pointer came and after it left", () => {
  moveUnder(300)
  expect(told).toEqual([])
  pointAt(10)
  leave()
  moveUnder(300)
  expect(told).toEqual([10, undefined])
})

it("tells that the pointer left once a drag ends off the plot, where the library keeps its crosshair", () => {
  for (const off of [table.priceAxis, table.timeAxis, document.body]) {
    press(table.plot)
    pointAt(20)
    release(off, 2)
    expect(told, "the drag goes on").toEqual([20])
    release(off)
    moveUnder(20)
    expect(told).toEqual([20, undefined])
    expect(cleared).toBe(1)
    told = []
    cleared = 0
  }
})

it("keeps the crosshair after a drag that ends on the plot, and a click elsewhere", () => {
  press(table.plot)
  pointAt(20)
  release(table.plot)
  // A finger's long press leaves its crosshair on the chart as it lifts, and a
  // tap makes a mouse's events too.
  press(document.body)
  release(document.body)
  expect(told).toEqual([20])
  expect(cleared).toBe(0)
})
