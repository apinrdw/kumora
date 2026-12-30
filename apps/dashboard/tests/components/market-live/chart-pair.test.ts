// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest"
import type {
  IChartApi,
  ISeriesApi,
  MouseEventParams,
  SeriesType,
  Time,
} from "lightweight-charts"
import { vi } from "vitest"

import {
  StockCode,
  type BookEvent,
  type OrderFlowEvent,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { makeBookEventStore } from "@/components/market-live/book-event-store"
import {
  landOnPicked,
  makeChartPair,
} from "@/components/market-live/chart-pair"
import type { ChartStrip } from "@/components/market-live/chart-strip"
import { eventKey } from "@/lib/book-events"
import type { BarRange } from "@/lib/chart-nav"

import { chartTable } from "./chart-table"

type TouchedPart = "plot" | "timeAxis"

// The mouse's buttons that are down.
const held = new Set<number>()

// A chart as the pair sees one of Lightweight Charts 5.2.1's:
// - it reports a changed range at its next paint, or sooner to whoever reads
//   the range, and only to the handlers subscribed by then;
// - a range set on it applies at its next paint;
// - its own handlers hear a wheel after the page's capturing listeners and
//   before its bubbling ones, and scroll at once;
// - a time's bar is the first of its `drawn` minutes (epoch ms) at or after
//   it, else the last, and none while it has drawn no bar.
const chartShowing = (
  opening: BarRange | null,
  drawn: { minutes: ReadonlyArray<number> } = { minutes: MINUTES }
) => {
  let shown = opening
  let reported = opening
  let queued: BarRange | undefined
  const handlers = new Set<(range: BarRange | null) => void>()
  const report = () => {
    if (reported === shown) return
    reported = shown
    for (const handler of handlers) handler(shown)
  }
  const shift = (bars: number) => {
    if (shown !== null) shown = { from: shown.from + bars, to: shown.to + bars }
  }
  const element = document.body.appendChild(document.createElement("div"))
  Object.defineProperty(element, "clientWidth", {
    get: () => WIDTH.now,
    configurable: true,
  })
  Object.defineProperty(element, "clientHeight", { value: 400 })
  const table = chartTable(element)
  const own = table.plot
  const crosshairs = new Set<(at: MouseEventParams<Time>) => void>()
  const clicks = new Set<(at: MouseEventParams<Time>) => void>()
  // The time the pair put the crosshair on; none once it cleared it.
  let crosshair: Time | undefined
  own.addEventListener("wheel", (event) => {
    // A vertical wheel zooms: the width changes, then the range shifts to
    // keep the bar under the pointer.
    if (event.deltaY !== 0 && shown !== null) {
      shown = { from: shown.from + 2, to: shown.to }
      report()
      shift(-0.5)
    }
    shift(event.deltaX)
  })
  const fire = (target: EventTarget, event: Event) =>
    void target.dispatchEvent(event)
  // A browser sends a mouse event for each button, but a pointer event only for
  // the first one down and the last one up.
  const button = (goes: "down" | "up", target: EventTarget, which: number) => {
    const init = { button: which, bubbles: true }
    held.delete(which)
    if (held.size === 0)
      fire(
        target,
        new PointerEvent(`pointer${goes}`, { ...init, pointerType: "mouse" })
      )
    if (goes === "down") held.add(which)
    fire(target, new MouseEvent(`mouse${goes}`, init))
  }
  // happy-dom's TouchEvent takes no plain touches. The fingers on the chart,
  // each on the bars but the ones said to be on the time axis.
  const touching = (type: string, on: number | ReadonlyArray<TouchedPart>) =>
    Object.assign(new Event(type, { bubbles: true }), {
      touches: (typeof on === "number"
        ? Array.from({ length: on }, () => "plot" as const)
        : on
      ).map((part) => ({ clientY: 0, target: table[part] })),
    })
  const chart = {
    chartElement: table.chartElement,
    panes: table.panes,
    timeScale: () => ({
      // The time axis, along the chart's bottom.
      height: () => 30,
      // 10 px a minute.
      timeToCoordinate: (time: number) => time / 6,
      getVisibleLogicalRange: () => {
        report()
        return shown
      },
      setVisibleLogicalRange: (range: BarRange) => {
        queued = range
      },
      subscribeVisibleLogicalRangeChange: (
        handler: (range: BarRange | null) => void
      ) => handlers.add(handler),
      unsubscribeVisibleLogicalRangeChange: (
        handler: (range: BarRange | null) => void
      ) => handlers.delete(handler),
      timeToIndex: (time: number) => {
        const index = drawn.minutes.findIndex((minute) => minute >= time * 1000)
        if (drawn.minutes.length === 0) return null
        return index === -1 ? drawn.minutes.length - 1 : index
      },
    }),
    subscribeCrosshairMove: (heard: (at: MouseEventParams<Time>) => void) =>
      crosshairs.add(heard),
    unsubscribeCrosshairMove() {},
    subscribeClick: (heard: (at: MouseEventParams<Time>) => void) =>
      clicks.add(heard),
    unsubscribeClick() {},
    setCrosshairPosition: (_price: number, time: Time) => {
      crosshair = time
    },
    clearCrosshairPosition: () => {
      crosshair = undefined
    },
  }
  const series = {
    attachPrimitive() {},
    detachPrimitive() {},
    coordinateToPrice: () => 1000,
  }
  // A minute's bar, 10 px a minute.
  const at = (minute: number) =>
    ({
      logical: minute,
      time: minute * 60,
      point: { x: minute * 10, y: 50 },
      paneIndex: 0,
    }) as unknown as MouseEventParams<Time>
  const sourceEvent = {} as NonNullable<MouseEventParams<Time>["sourceEvent"]>
  const tell = (parameter: MouseEventParams<Time>) => {
    for (const heard of crosshairs) heard(parameter)
  }
  return {
    side: {
      chart: chart as unknown as IChartApi,
      series: series as unknown as ISeriesApi<SeriesType, Time>,
      element,
    },
    // The range drawn, without reading it as the page would.
    range: () => shown,
    paint: () => {
      if (queued !== undefined) shown = queued
      queued = undefined
      report()
    },
    // The range moves by `bars`, its width kept: a step of a drag, or data.
    shift,
    show: (range: BarRange) => {
      shown = range
    },
    rest: () => {
      fire(own, new PointerEvent("pointerenter", { pointerType: "mouse" }))
      fire(
        own,
        new PointerEvent("pointermove", { pointerType: "mouse", bubbles: true })
      )
    },
    press: (which = 0) => button("down", own, which),
    pressTimeAxis: () => button("down", table.timeAxis, 0),
    // The pointer moves to a minute's bar, and leaves the chart.
    hover: (minute: number) => tell({ ...at(minute), sourceEvent }),
    leave: () => tell({ seriesData: new Map() }),
    // The chart's data changes, or its range, under the crosshair the pair put
    // on a minute's bar.
    redraw: (minute: number) => tell(at(minute)),
    click: (minute: number) => {
      for (const heard of clicks) heard(at(minute))
    },
    crosshair: () => crosshair,
    // The button comes up wherever the pointer is by then: off the chart.
    release: (which = 0) => button("up", document.body, which),
    wheel: (delta: { readonly x?: number; readonly y?: number }) =>
      fire(
        own,
        new WheelEvent("wheel", {
          deltaX: delta.x ?? 0,
          deltaY: delta.y ?? 0,
          bubbles: true,
        })
      ),
    // A finger comes down, `fingers` with those already there.
    touch: (fingers: number | ReadonlyArray<TouchedPart> = 1) => {
      fire(
        own,
        new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true })
      )
      fire(own, touching("touchstart", fingers))
    },
    // A step of a pinch, as Lightweight Charts reports it: the width changes,
    // then the range shifts to keep the bar between the fingers.
    pinch: () => {
      if (shown === null) return
      shown = { from: shown.from + 2, to: shown.to }
      report()
      shift(-0.5)
    },
    // A finger lifts, and `fingers` stay.
    lift: (fingers: number | ReadonlyArray<TouchedPart> = 0) => {
      fire(own, touching("touchend", fingers))
      fire(
        document.body,
        new PointerEvent("pointerup", { pointerType: "touch", bubbles: true })
      )
    },
  }
}
type FakeChart = ReturnType<typeof chartShowing>

// Each chart's element width, and the observers watching it.
const WIDTH = { now: 800 }
const observers: Array<() => void> = []
const detaches: Array<() => void> = []

beforeEach(() => {
  held.clear()
  vi.useFakeTimers()
  WIDTH.now = 800
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(resized: () => void) {
        observers.push(resized)
      }
      observe() {}
      disconnect() {}
    }
  )
})

afterEach(() => {
  for (const detach of detaches.splice(0)) detach()
  observers.length = 0
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const COLORS = { shade: "#0001", edge: "#000" }
// The footprint chart draws 70 minutes, a bar each.
const MINUTES = Array.from({ length: 70 }, (_, index) => index * 60_000)

// The candle chart on 131 bars and the footprint chart on its 10 minutes,
// attached to one pair. The footprint chart's window is `window.minutes`
// wide, or the default.
const paired = (
  candles = chartShowing({ from: -65, to: 65 }),
  footprint = chartShowing({ from: 52, to: 61 }),
  window: { minutes: number | undefined } = { minutes: undefined }
) => {
  const pair = Effect.runSync(makeChartPair())
  detaches.push(
    pair.attachCandles(candles.side, COLORS),
    pair.attachFootprint({
      ...footprint.side,
      minutes: () => MINUTES,
      windowMinutes: () => window.minutes,
    })
  )
  // An animation frame: the pair's fit, then each chart's paint.
  const frame = () => {
    vi.advanceTimersToNextFrame()
    candles.paint()
    footprint.paint()
  }
  // A mouse drag of `chart`, a frame a step.
  const drag = (chart: FakeChart, ...steps: ReadonlyArray<number>) => {
    chart.press()
    for (const bars of steps) {
      chart.shift(bars)
      frame()
    }
    chart.release()
    frame()
  }
  return { pair, candles, footprint, frame, drag }
}

describe("a pan gesture on one chart moves the other by the same bars", () => {
  it("a mouse drag on the candle chart whose data arrived after it attached", () => {
    const { candles, footprint, frame, drag } = paired(chartShowing(null))
    candles.show({ from: -65, to: 65 })
    frame()

    drag(candles, -5, -3)

    expect(footprint.range()).toEqual({ from: 44, to: 53 })
  })

  it("a mouse drag on the candle chart, from its first bar, when the candle chart was drawn before it attached", () => {
    const { candles, footprint, drag } = paired()

    drag(candles, -5)

    expect(footprint.range()).toEqual({ from: 47, to: 56 })
  })

  it("a mouse drag with the right button held, until the main one is up", () => {
    const { candles, footprint, frame, drag } = paired()
    candles.press(2)

    drag(candles, -5)
    expect(footprint.range()).toEqual({ from: 47, to: 56 })

    candles.shift(1)
    frame()
    frame()
    expect(footprint.range()).toEqual({ from: 47, to: 56 })
  })

  it("the last step of a drag, painted after the button is up", () => {
    const { candles, footprint, frame } = paired()

    candles.press()
    candles.shift(-5)
    frame()
    candles.shift(-3)
    candles.release()
    frame()
    frame()

    expect(footprint.range()).toEqual({ from: 44, to: 53 })
  })

  it("a horizontal wheel on the candle chart, each notch before the last one is painted", () => {
    const { candles, footprint, frame } = paired()

    candles.wheel({ x: 2 })
    candles.wheel({ x: 2 })
    frame()
    candles.wheel({ x: 1 })
    frame()
    frame()

    expect(footprint.range()).toEqual({ from: 57, to: 66 })
  })

  it("a touch drag on the footprint chart, and its coast after the finger lifts", () => {
    const { candles, footprint, frame } = paired()

    footprint.touch()
    footprint.shift(-2)
    frame()
    footprint.lift()
    // Lightweight Charts keeps the chart moving for a second or two.
    for (const bars of [-1, -0.5, -0.25]) {
      vi.advanceTimersByTime(300)
      footprint.shift(bars)
      frame()
    }
    frame()

    expect(candles.range()).toEqual({ from: -68.75, to: 61.25 })
  })

  it("through a new minute that scrolls both charts mid-drag", () => {
    const { candles, footprint, frame } = paired()

    candles.press()
    candles.shift(-5)
    frame()
    candles.shift(1)
    footprint.shift(1)
    frame()
    candles.shift(-3)
    frame()
    candles.release()
    frame()

    expect(candles.range()).toEqual({ from: -72, to: 58 })
    expect(footprint.range()).toEqual({ from: 45, to: 54 })
  })
})

describe("a zoom", () => {
  it("by a vertical wheel on the footprint chart leaves the candle chart where it was", () => {
    const { candles, footprint, frame } = paired()

    footprint.wheel({ y: -100 })
    frame()
    frame()

    expect(footprint.range()).toEqual({ from: 53.5, to: 60.5 })
    expect(candles.range()).toEqual({ from: -65, to: 65 })
  })

  it("by a pinch on either chart leaves the other where it was, and the finger left on it pans both", () => {
    for (const by of ["candles", "footprint"] as const) {
      const charts = paired()
      const { frame } = charts
      const pinched = charts[by]
      const other = charts[by === "candles" ? "footprint" : "candles"]
      const { from } = other.range()!
      pinched.touch()
      pinched.touch(2)
      pinched.pinch()
      pinched.pinch()
      frame()
      pinched.pinch()
      pinched.lift(1)
      // The chart reports the pinch's last move as it paints it, a finger up by
      // then.
      pinched.shift(-1)
      frame()
      frame()
      expect(other.range()!.from).toBe(from)

      pinched.shift(-3)
      frame()
      frame()
      expect(other.range()!.from).toBe(from - 3)
      pinched.lift()

      // Both fingers up at once: it neither pans nor coasts.
      pinched.touch()
      pinched.touch(2)
      pinched.pinch()
      pinched.lift()
      pinched.shift(-1)
      frame()
      frame()
      expect(other.range()!.from).toBe(from - 3)
    }
  })

  it("isn't what a second finger down during a drag makes of it", () => {
    const { candles, footprint, frame } = paired()
    candles.touch()
    candles.shift(-2)
    frame()
    candles.touch(2)
    candles.shift(-3)
    frame()
    frame()
    expect(footprint.range()).toEqual({ from: 47, to: 56 })
  })
})

// What the pointer did last on the candle chart before the range changed.
const BEFORE: Record<string, (charts: ReturnType<typeof paired>) => void> = {
  "the pointer resting on the candle chart": ({ candles }) => candles.rest(),
  // Whose button the page may never hear come up.
  "a right click on the candle chart": ({ candles }) => candles.press(2),
  "a finished drag on the candle chart": ({ candles, drag }) =>
    drag(candles, -4),
  "a finished wheel pan on the candle chart": ({ candles, frame }) => {
    candles.wheel({ x: -4 })
    frame()
    frame()
  },
  "a touch pan on the candle chart that has coasted to a stop": ({
    candles,
    frame,
  }) => {
    candles.touch()
    candles.shift(-4)
    frame()
    candles.lift()
    frame()
    vi.advanceTimersByTime(3_000)
  },
}

// Each way the candle chart's range moves, its width kept, with no gesture on
// it.
const UNPANNED: Record<string, (candles: FakeChart) => void> = {
  "a new minute scrolls the candle chart a bar on": (candles) =>
    candles.shift(1),
  "a dropped minute redraws the candle chart a bar back": (candles) =>
    candles.shift(-1),
  "a relay gap's minutes appear in the candle chart": (candles) =>
    candles.shift(3),
  "a sweep picked in the log centres the candle chart on its minute": (
    candles
  ) => {
    const { from, to } = candles.range()!
    candles.side.chart
      .timeScale()
      .setVisibleLogicalRange({ from: from - 20, to: to - 20 })
  },
}

describe("a range change with no gesture moves its own chart alone", () => {
  for (const [before, pointer] of Object.entries(BEFORE))
    for (const [change, apply] of Object.entries(UNPANNED))
      it(`${change}, after ${before}: the footprint chart stays`, () => {
        const charts = paired()
        pointer(charts)
        const settled = charts.footprint.range()

        apply(charts.candles)
        charts.frame()
        charts.frame()

        expect(charts.footprint.range()).toEqual(settled)
      })

  it("a new minute scrolls both charts a bar on, the footprint chart having led last and the pointer resting on the candle chart: the footprint chart goes on one bar", () => {
    const { candles, footprint, frame, drag } = paired()
    drag(footprint, -3)
    candles.rest()

    candles.shift(1)
    footprint.shift(1)
    frame()
    frame()

    expect(footprint.range()).toEqual({ from: 50, to: 59 })
  })

  it("new minutes scrolled both charts on since the footprint chart's window was set: the next drag on the candle chart moves the footprint chart from where it is", () => {
    const { pair, candles, footprint, frame, drag } = paired()
    pair.jumpTo(57 * 60_000)
    frame()
    frame()
    for (const _minute of [1, 2]) {
      candles.shift(1)
      footprint.shift(1)
      frame()
    }

    drag(candles, -5)

    expect(footprint.range()).toEqual({ from: 50, to: 59 })
  })
})

describe("the footprint chart's own refit moves the footprint chart alone", () => {
  // Each with a gesture on the footprint chart just before, so the footprint
  // chart led last.
  const REFITS: Record<
    string,
    (charts: ReturnType<typeof paired>) => BarRange
  > = {
    "a jump to a picked sweep's minute": ({ pair }) => {
      pair.jumpTo(30 * 60_000)
      return { from: 26, to: 35 }
    },
    "a recorded day's cursor moving to another minute": ({ pair }) => {
      pair.showUpTo(() => 30 * 60_000)
      return { from: 21, to: 30 }
    },
    "a new width": () => {
      WIDTH.now = 600
      for (const resized of observers) resized()
      // Around the middle of 49 to 58, on whole minutes.
      return { from: 50, to: 59 }
    },
  }
  for (const [refit, apply] of Object.entries(REFITS))
    it(`${refit}, after a drag on the footprint chart: the candle chart stays`, () => {
      const charts = paired()
      charts.drag(charts.footprint, -3)
      const settled = charts.candles.range()

      const window = apply(charts)
      charts.frame()
      charts.frame()

      expect(charts.footprint.range()).toEqual(window)
      expect(charts.candles.range()).toEqual(settled)
    })

  it("a jump painted after the pointer went down on the footprint chart: the candle chart stays", () => {
    const { pair, candles, footprint, frame } = paired()
    pair.jumpTo(30 * 60_000)
    vi.advanceTimersToNextFrame()

    footprint.press()
    frame()
    footprint.release()
    frame()

    expect(footprint.range()).toEqual({ from: 26, to: 35 })
    expect(candles.range()).toEqual({ from: -65, to: 65 })
  })
})

describe("the footprint chart zoomed to 6 minutes", () => {
  const ZOOMED: Record<
    string,
    (charts: ReturnType<typeof paired>) => BarRange
  > = {
    "jumps to a picked sweep's minute at 6 minutes": ({ pair }) => {
      pair.jumpTo(30 * 60_000)
      return { from: 28, to: 33 }
    },
    "shows a recorded day's cursor at 6 minutes": ({ pair }) => {
      pair.showUpTo(() => 30 * 60_000)
      return { from: 25, to: 30 }
    },
    "keeps 6 minutes through a new width": () => {
      WIDTH.now = 600
      for (const resized of observers) resized()
      // Around the middle of 52 to 61, on whole minutes.
      return { from: 55, to: 60 }
    },
  }
  for (const [name, apply] of Object.entries(ZOOMED))
    it(`${name}, the candle chart staying`, () => {
      const charts = paired(undefined, undefined, { minutes: 6 })

      const window = apply(charts)
      charts.frame()
      charts.frame()

      expect(charts.footprint.range()).toEqual(window)
      expect(charts.candles.range()).toEqual({ from: -65, to: 65 })
    })

  it("goes back to 10 minutes around its middle on a refit once its zoom is gone", () => {
    const window = { minutes: 6 as number | undefined }
    const { pair, candles, footprint, frame } = paired(
      undefined,
      undefined,
      window
    )
    pair.refit()
    frame()
    expect(footprint.range()).toEqual({ from: 55, to: 60 })

    window.minutes = undefined
    pair.refit()
    frame()
    frame()

    // Around the middle of 55 to 60.
    expect(footprint.range()).toEqual({ from: 54, to: 63 })
    expect(candles.range()).toEqual({ from: -65, to: 65 })
  })
})

describe("a drag on the footprint chart begun before its jump is painted", () => {
  it("moves the candle chart by the drag alone, not by the jump", () => {
    const { pair, candles, footprint, frame } = paired()
    pair.jumpTo(30 * 60_000)
    vi.advanceTimersToNextFrame()

    footprint.press()
    frame()
    footprint.shift(-2)
    frame()
    footprint.release()
    frame()

    expect(footprint.range()).toEqual({ from: 24, to: 33 })
    expect(candles.range()).toEqual({ from: -67, to: 63 })
  })
})

describe("a picked event lands both charts on its minute", () => {
  it("the candle chart centred on it at its zoom, the footprint chart's window around it", () => {
    const { pair, candles, footprint, frame } = paired(
      chartShowing({ from: 36, to: 69 })
    )

    pair.landOn(30 * 60_000)
    frame()
    frame()

    expect(candles.range()).toEqual({ from: 13.5, to: 46.5 })
    // Its own window, not the candle chart's move passed on.
    expect(footprint.range()).toEqual({ from: 26, to: 35 })
  })

  it("a candle chart zoomed out past an hour shows half an hour around it", () => {
    const { pair, candles, frame } = paired()

    pair.landOn(30 * 60_000)
    frame()

    expect(candles.range()).toEqual({ from: 15, to: 45 })
  })

  it("a drag on the candle chart afterwards moves the footprint chart from its window", () => {
    const charts = paired(chartShowing({ from: 36, to: 69 }))
    charts.pair.landOn(30 * 60_000)
    charts.frame()
    charts.frame()

    charts.drag(charts.candles, -3)

    expect(charts.candles.range()).toEqual({ from: 10.5, to: 43.5 })
    expect(charts.footprint.range()).toEqual({ from: 23, to: 32 })
  })

  // A link lands on an event as its code's first snapshot arrives: the
  // charts may not have drawn the code yet.
  it("a candle chart attached after the pick centres on it once attached", () => {
    const pair = Effect.runSync(makeChartPair())
    const candles = chartShowing({ from: 36, to: 69 })
    pair.landOn(30 * 60_000)
    vi.advanceTimersToNextFrame()

    detaches.push(pair.attachCandles(candles.side, COLORS))
    vi.advanceTimersToNextFrame()
    candles.paint()

    expect(candles.range()).toEqual({ from: 13.5, to: 46.5 })
  })

  it("a candle chart with no bar yet centres on it once its bars are drawn", () => {
    const drawn = { minutes: [] as ReadonlyArray<number> }
    const { pair, candles, frame } = paired(chartShowing(null, drawn))
    pair.landOn(30 * 60_000)
    frame()
    expect(candles.range()).toBeNull()

    // Its code's candles arrive: it shows the latest ones.
    drawn.minutes = MINUTES
    candles.show({ from: 36, to: 69 })
    frame()
    frame()

    expect(candles.range()).toEqual({ from: 13.5, to: 46.5 })
  })

  it("a footprint chart with no minute yet opens on it, not on its latest minutes", () => {
    const pair = Effect.runSync(makeChartPair())
    const footprint = chartShowing(null)
    let minutes: ReadonlyArray<number> = []
    detaches.push(
      pair.attachFootprint({
        ...footprint.side,
        minutes: () => minutes,
        windowMinutes: () => undefined,
      })
    )
    pair.landOn(30 * 60_000)

    // Its code's minutes arrive, and it asks for its opening window.
    minutes = MINUTES
    pair.showUpTo(() => 69 * 60_000)
    vi.advanceTimersToNextFrame()
    footprint.paint()

    expect(footprint.range()).toEqual({ from: 26, to: 35 })
  })

  it("a landing still waiting goes with its charts: the next code's open their own way", () => {
    const pair = Effect.runSync(makeChartPair())
    const hidden = {
      candles: chartShowing(null, { minutes: [] }),
      footprint: chartShowing(null),
    }
    const detach = [
      pair.attachCandles(hidden.candles.side, COLORS),
      pair.attachFootprint({
        ...hidden.footprint.side,
        minutes: () => [],
        windowMinutes: () => undefined,
      }),
    ]
    pair.landOn(30 * 60_000)
    vi.advanceTimersToNextFrame()
    for (const each of detach) each()

    const next = {
      candles: chartShowing({ from: 36, to: 69 }),
      footprint: chartShowing(null),
    }
    detaches.push(
      pair.attachCandles(next.candles.side, COLORS),
      pair.attachFootprint({
        ...next.footprint.side,
        minutes: () => MINUTES,
        windowMinutes: () => undefined,
      })
    )
    pair.showUpTo(() => 69 * 60_000)
    for (let frames = 0; frames < 2; frames++) {
      vi.advanceTimersToNextFrame()
      next.candles.paint()
      next.footprint.paint()
    }

    expect(next.candles.range()).toEqual({ from: 36, to: 69 })
    expect(next.footprint.range()).toEqual({ from: 60, to: 69 })
  })
})

// The strip covers a quarter of the plot, and a point from minute 50 on is on it.
const stripped = (opening: BarRange) => {
  const candles = chartShowing(opening)
  const strip = {
    share: () => 0.25,
    onRoom: () => () => {},
    covers: ({ point }) => point !== undefined && point.x >= 500,
  } satisfies Partial<ChartStrip>
  Object.assign(candles.side, { strip })
  return paired(candles)
}

describe("the crosshair at the pointer's minute on the other chart", () => {
  it("goes when the pointer does, and is no pointer of that chart's", () => {
    const { candles, footprint } = paired()
    candles.hover(20)
    expect(footprint.crosshair()).toBe(20 * 60)

    footprint.redraw(20)
    expect(candles.crosshair()).toBeUndefined()

    candles.leave()
    expect(footprint.crosshair()).toBeUndefined()
  })

  it("isn't put on a chart the pointer is on, as a drag goes on over it", () => {
    const { candles, footprint } = paired()
    candles.press()
    candles.hover(60)
    candles.leave()
    footprint.hover(30)

    candles.hover(69)

    expect(footprint.crosshair()).toBeUndefined()
  })
})

describe("a drag on the candle chart's time axis", () => {
  // It zooms about the strip's edge, and holding that shifts the range.
  it("moves the footprint chart by nothing, though the range shifts", () => {
    const { candles, footprint, frame } = paired()
    candles.pressTimeAxis()
    candles.shift(-5)
    frame()
    frame()

    expect(footprint.range()).toEqual({ from: 52, to: 61 })
  })

  it("moves it by nothing by a finger either, one that panned the bars just lifted", () => {
    const { candles, footprint, frame } = stripped({ from: 0, to: 69 })
    candles.touch()
    candles.shift(-2)
    frame()
    candles.touch(["plot", "timeAxis"])
    candles.lift(["timeAxis"])
    frame()
    expect(footprint.range()).toEqual({ from: 50, to: 59 })
    // The chart coasts on, until the finger on the axis zooms it.
    candles.shift(-1)
    frame()
    frame()
    expect(footprint.range()).toEqual({ from: 49, to: 58 })
    candles.pinch()
    frame()
    frame()
    candles.shift(-5)
    frame()
    frame()
    expect(footprint.range()).toEqual({ from: 49, to: 58 })
  })
})

describe("a candle chart with a strip", () => {
  it("lands a picked event in the middle of the plot left of the strip", () => {
    const { pair, candles, frame } = stripped({ from: 30, to: 69 })
    pair.landOn(30 * 60_000)
    frame()
    frame()

    const { from, to } = candles.range()!
    expect(to - from).toBeCloseTo(39, 6)
    // 40 bars across the plot, 30 of them left of the strip.
    expect(30 - from).toBeCloseTo(14.5, 6)
  })

  it("puts no crosshair on the footprint chart from the strip, nor on a minute under it", () => {
    const { candles, footprint } = stripped({ from: 0, to: 69 })
    candles.hover(20)
    expect(footprint.crosshair()).toBe(20 * 60)
    candles.hover(55)
    expect(footprint.crosshair()).toBeUndefined()

    candles.leave()
    footprint.hover(20)
    expect(candles.crosshair()).toBe(20 * 60)
    footprint.hover(55)
    expect(candles.crosshair()).toBeUndefined()
  })

  it("keeps the charts paired when a column turned on or off moves the candle chart, in a drag's coast too", () => {
    const heard = new Set<(bars: number) => void>()
    const candles = chartShowing({ from: 0, to: 39 })
    const strip = {
      share: () => 0.25,
      onRoom: (listener) => {
        heard.add(listener)
        return () => heard.delete(listener)
      },
      covers: () => false,
    } satisfies Partial<ChartStrip>
    Object.assign(candles.side, { strip })
    const { footprint, frame, drag } = paired(candles)
    // As the strip does: it tells, and the chart moves at its next paint.
    const makeRoom = (bars: number) => {
      for (const listener of heard) listener(bars)
      candles.shift(bars)
      frame()
    }
    makeRoom(10)
    expect(footprint.range()).toEqual({ from: 52, to: 61 })

    // The finger is off the chart and on the toggle, the coast not yet over.
    candles.touch()
    candles.shift(-5)
    frame()
    candles.lift()
    frame()
    expect(footprint.range()).toEqual({ from: 47, to: 56 })
    makeRoom(-10)
    frame()
    expect(footprint.range()).toEqual({ from: 47, to: 56 })

    // The next drag of either moves the other by its own bars alone.
    drag(candles, -3)
    expect(footprint.range()).toEqual({ from: 44, to: 53 })
    drag(footprint, 2)
    expect(candles.range()).toEqual({ from: -6, to: 33 })

    // Room made before the candle chart painted the footprint chart's move.
    footprint.press()
    footprint.shift(4)
    footprint.release()
    for (const listener of heard) listener(10)
    candles.show({ from: 8, to: 47 })
    drag(footprint, 1)
    expect(candles.range()!.from).toBeCloseTo(9, 6)
  })

  it("moves the footprint chart on a click left of the strip, not on it", () => {
    const { candles, footprint, frame } = stripped({ from: 0, to: 69 })
    candles.click(55)
    frame()
    frame()
    expect(footprint.range()).toEqual({ from: 52, to: 61 })
    candles.click(20)
    frame()
    frame()
    expect(footprint.range()).not.toEqual({ from: 52, to: 61 })
  })
})

// A live day's newest minute can turn in the frame between the two.
describe("a window up to a minute", () => {
  it("ends on the minute it is up to as it moves, not as it was asked for", () => {
    const { pair, footprint, frame } = paired()
    let newest = 30 * 60_000
    pair.showUpTo(() => newest)
    newest = 31 * 60_000
    frame()

    expect(footprint.range()).toEqual({ from: 22, to: 31 })
  })
})

describe("a picked sweep's jump still waiting", () => {
  it("gives way to the footprint chart's opening window", () => {
    const pair = Effect.runSync(makeChartPair())
    const footprint = chartShowing(null)
    let minutes: ReadonlyArray<number> = []
    detaches.push(
      pair.attachFootprint({
        ...footprint.side,
        minutes: () => minutes,
        windowMinutes: () => undefined,
      })
    )
    pair.jumpTo(30 * 60_000)

    minutes = MINUTES
    pair.showUpTo(() => 69 * 60_000)
    vi.advanceTimersToNextFrame()
    footprint.paint()

    expect(footprint.range()).toEqual({ from: 60, to: 69 })
  })
})

describe("an event picked in the Book readout's list or by a link", () => {
  const BBCA = StockCode.make("BBCA")
  const at = (wib: string) => DateTime.makeUnsafe(`2026-11-09T${wib}+07:00`)
  const exhaustion: OrderFlowEvent = {
    kind: "exhaustion",
    code: BBCA,
    at: at("10:03:00"),
    side: "buy",
    price: 1250,
    lots: 900,
    peakLots: 2400,
    ticks: 1,
    widestTicks: 5,
  }
  const eaten: BookEvent = {
    kind: "eaten",
    code: BBCA,
    at: at("09:31:20"),
    side: "bid",
    price: 1245,
    lots: 50_000,
    orders: 12,
    share: 0.9,
  }
  const picking = () => {
    const store = Effect.runSync(makeBookEventStore(BBCA))
    store.load({ code: BBCA, events: [eaten], recorded: true })
    store.loadOrderFlow({ code: BBCA, events: [exhaustion], recorded: true })
    const landed: Array<number> = []
    const stop = landOnPicked(store, {
      landOn: (minute) => void landed.push(minute),
    })
    return { store, landed, stop }
  }
  const keyOf = (event: BookEvent | OrderFlowEvent) =>
    Effect.runSync(eventKey(event))
  const minuteOf = (wib: string) => DateTime.toEpochMillis(at(wib))

  it("lands the charts on an order flow event's minute", () => {
    const { store, landed } = picking()

    store.pick(keyOf(exhaustion))

    expect(landed).toEqual([minuteOf("10:03:00")])
  })

  it("lands the charts on the minute a book event fell in", () => {
    const { store, landed } = picking()

    store.pick(keyOf(eaten))

    expect(landed).toEqual([minuteOf("09:31:00")])
  })

  it("lands once a pick: the store's other changes and an unpick move nothing", () => {
    const { store, landed } = picking()
    store.pick(keyOf(exhaustion))

    store.loadOrderFlow({ code: BBCA, events: [exhaustion], recorded: true })
    store.pick(undefined)

    expect(landed).toEqual([minuteOf("10:03:00")])
  })

  it("lands on the event picked before it listened", () => {
    const store = Effect.runSync(makeBookEventStore(BBCA))
    store.loadOrderFlow({ code: BBCA, events: [exhaustion], recorded: true })
    store.pick(keyOf(exhaustion))
    const landed: Array<number> = []

    landOnPicked(store, { landOn: (minute) => void landed.push(minute) })()

    expect(landed).toEqual([minuteOf("10:03:00")])
  })

  it("lands on nothing once stopped", () => {
    const { store, landed, stop } = picking()
    stop()

    store.pick(keyOf(exhaustion))

    expect(landed).toEqual([])
  })
})

describe("a chart drawn before it attached", () => {
  // The e2e specs measure a pan from these marks.
  it("has its range marked on its element", () => {
    const { candles } = paired()

    expect(candles.side.element.dataset).toMatchObject({
      from: "-65.00",
      to: "65.00",
    })
  })
})
