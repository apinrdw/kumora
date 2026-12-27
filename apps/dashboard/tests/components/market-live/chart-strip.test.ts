// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import type {
  AutoscaleInfo,
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  SeriesType,
  Time,
} from "lightweight-charts"
import { vi } from "vitest"

import { makeChartStrip } from "@/components/market-live/chart-strip"

type Range = { readonly from: number; readonly to: number }

// A 600 px plot over a 30 px time axis, as Lightweight Charts 5.2.1's time
// scale behaves: 100 bars, 6 px each, the latest `offset` bars left of the
// plot's right edge; a zoom reports its range at once, and an offset set on it
// applies at the next paint.
const chartOf = (offset = 4) => {
  const state = { width: 600, spacing: 6, offset, shift: true }
  let queued: number | undefined
  let reported = ""
  const sizes = new Set<(width: number) => void>()
  // The frame callbacks asked for, which run after the chart's own paint.
  let frames: Array<{ readonly id: number; readonly run: () => void }> = []
  let asked = 0
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => {
    frames.push({ id: ++asked, run })
    return asked
  })
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    frames = frames.filter((frame) => frame.id !== id)
  })
  const ranges = new Set<(range: Range) => void>()
  const range = (): Range => {
    const to = 99 + state.offset
    return { from: to - state.width / state.spacing + 1, to }
  }
  const report = () => {
    if (JSON.stringify(range()) === reported) return
    reported = JSON.stringify(range())
    for (const heard of ranges) heard(range())
  }
  const element = document.body.appendChild(document.createElement("div"))
  Object.defineProperty(element, "clientHeight", { value: 400 })
  const own = element.appendChild(document.createElement("div"))
  // The library's wheel zoom, about the pointer.
  own.addEventListener("wheel", (event) => {
    const past = () => (state.width - event.clientX) / state.spacing
    const at = state.offset - past()
    state.spacing *= 1.1
    state.offset = at + past()
    report()
  })
  const chart = {
    timeScale: () => ({
      width: () => state.width,
      height: () => 30,
      options: () => ({
        barSpacing: state.spacing,
        shiftVisibleRangeOnNewBar: state.shift,
      }),
      applyOptions: (options: { shiftVisibleRangeOnNewBar: boolean }) => {
        state.shift = options.shiftVisibleRangeOnNewBar
      },
      scrollPosition: () => state.offset,
      scrollToPosition: (position: number) => {
        queued = position
      },
      getVisibleLogicalRange: range,
      subscribeSizeChange: (heard: (width: number) => void) => sizes.add(heard),
      unsubscribeSizeChange() {},
      subscribeVisibleLogicalRangeChange: (heard: (range: Range) => void) =>
        ranges.add(heard),
      unsubscribeVisibleLogicalRangeChange() {},
    }),
    subscribeCrosshairMove() {},
    unsubscribeCrosshairMove() {},
    applyOptions() {},
  }
  const fire = (type: string, x: number, y: number) =>
    own.dispatchEvent(
      new PointerEvent(type, { clientX: x, clientY: y, bubbles: true })
    )
  return {
    chart: chart as unknown as IChartApi,
    element,
    state,
    paint: () => {
      if (queued !== undefined) state.offset = queued
      queued = undefined
      report()
      const due = frames
      frames = []
      for (const { run } of due) run()
    },
    resize: (width: number) => {
      for (const heard of sizes) heard(width)
      state.width = width
    },
    // A time axis drag's step: the library zooms about the plot's right edge.
    press: (y: number) => fire("pointerdown", 300, y),
    zoomTo: (spacing: number) => {
      state.spacing = spacing
      report()
    },
    release: () => {
      fire("pointerup", 300, 0)
      own.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }))
    },
    // A drag's steps. From 5 px on the library pans from where the chart was
    // as the drag began, whatever has moved it since.
    grab: (x: number) => {
      fire("pointerdown", x, 100)
      let from: { readonly x: number; readonly offset: number } | undefined
      const dragged = (event: MouseEvent) => {
        if (from === undefined && Math.abs(event.clientX - x) < 5) return
        from ??= { x: event.clientX, offset: state.offset }
        state.offset = from.offset + (from.x - event.clientX) / state.spacing
        report()
      }
      const root = document.documentElement
      root.addEventListener("mousemove", dragged)
      root.addEventListener(
        "mouseup",
        () => root.removeEventListener("mousemove", dragged),
        { once: true }
      )
    },
    dragTo: (x: number) => {
      fire("pointermove", x, 100)
      own.dispatchEvent(
        new MouseEvent("mousemove", {
          clientX: x,
          clientY: 100,
          bubbles: true,
        })
      )
    },
    // happy-dom's WheelEvent has no pointer position.
    wheel: (x: number) =>
      own.dispatchEvent(
        Object.assign(new MouseEvent("wheel", { clientX: x, bubbles: true }), {
          deltaX: 0,
          deltaY: -100,
        })
      ),
    // The bar at `x`, as a position among the bars.
    barAt: (x: number) => range().to - (state.width - x) / state.spacing,
  }
}

// A 120 px strip from a plot 500 px wide, none on a narrower one.
const stripOn = (fake: ReturnType<typeof chartOf>) => {
  const strip = Effect.runSync(
    makeChartStrip({
      chart: fake.chart,
      element: fake.element,
      layout: (plot) => ({
        columns: plot >= 500 ? [{ title: "Volume", draw() {} }] : [],
        columnPx: 120,
      }),
      colors: { ground: "#000", edge: "#111", text: "#fff" },
    })
  )
  fake.paint()
  return strip
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe("a chart with a strip of columns", () => {
  it("rests its latest bar as far left of the strip as it was of the price axis", () => {
    const fake = chartOf(4)
    const strip = stripOn(fake)
    // 120 px is 20 bars.
    expect(fake.state.offset).toBe(24)
    expect(strip.share()).toBe(0.2)

    // Too narrow for a strip, the room goes back; wide again, it returns.
    fake.resize(480)
    fake.paint()
    expect(fake.state.offset).toBe(4)
    expect(strip.share()).toBe(0)
    fake.resize(600)
    fake.paint()
    expect(fake.state.offset).toBe(24)
  })

  it("keeps the bar at its edge there when a column is turned on or off, panned back or not, and says how far it moved the chart", () => {
    for (const offset of [4, -30]) {
      const fake = chartOf(offset)
      const columns = [{ title: "Volume", draw() {} }]
      const strip = Effect.runSync(
        makeChartStrip({
          chart: fake.chart,
          element: fake.element,
          layout: () => ({ columns: [...columns], columnPx: 60 }),
          colors: { ground: "#000", edge: "#111", text: "#fff" },
        })
      )
      fake.paint()
      const moves: Array<number> = []
      const stop = strip.onRoom((bars) => moves.push(bars))
      const edge = fake.barAt(540)

      columns.push({ title: "Delta", draw() {} })
      strip.relayout()
      fake.paint()
      expect(strip.share()).toBe(0.2)
      expect(fake.barAt(480)).toBeCloseTo(edge, 6)

      columns.length = 0
      strip.relayout()
      fake.paint()
      expect(strip.share()).toBe(0)
      expect(fake.barAt(600)).toBeCloseTo(edge, 6)

      // Laid out again the same: the chart stays.
      strip.relayout()
      // 60 px is 10 bars.
      expect(moves).toEqual([10, -20])
      stop()
      columns.push({ title: "TPO", draw() {} })
      strip.relayout()
      expect(moves).toHaveLength(2)
    }
  })

  it("keeps the bar at its edge there when a column is turned on or off during a drag, and through the rest of it", () => {
    const fake = chartOf(-30)
    const columns = [{ title: "Volume", draw() {} }]
    const strip = Effect.runSync(
      makeChartStrip({
        chart: fake.chart,
        element: fake.element,
        layout: () => ({ columns: [...columns], columnPx: 60 }),
        colors: { ground: "#000", edge: "#111", text: "#fff" },
      })
    )
    fake.paint()
    const dragTo = (x: number) => {
      fake.dragTo(x)
      fake.paint()
    }
    fake.grab(200)
    dragTo(210)
    dragTo(240)
    const edge = fake.barAt(540)
    columns.push({ title: "Delta", draw() {} })
    strip.relayout()
    fake.paint()
    for (const x of [241, 260, 300]) {
      dragTo(x)
      expect(fake.barAt(480)).toBeCloseTo(edge, 6)
    }
    fake.release()
    expect(fake.barAt(480)).toBeCloseTo(edge, 6)

    // The next drag moves it: 60 px is 10 bars. A column turned off before it
    // has begun leaves it to pan.
    fake.grab(200)
    dragTo(203)
    columns.pop()
    strip.relayout()
    fake.paint()
    dragTo(210)
    expect(fake.barAt(540)).toBeCloseTo(edge, 6)
    dragTo(270)
    expect(fake.barAt(540)).toBeCloseTo(edge - 10, 6)
    fake.release()
  })

  it("writes a column's short title where its title doesn't fit", () => {
    // Every letter 7 px wide, from 6 px in.
    const titlesAt = (columnPx: number) => {
      const fake = chartOf()
      const strip = Effect.runSync(
        makeChartStrip({
          chart: fake.chart,
          element: fake.element,
          layout: () => ({
            columns: [
              { title: "Volume", short: "Vol", draw() {} },
              { title: "TPO", draw() {} },
            ],
            columnPx,
          }),
          colors: { ground: "#000", edge: "#111", text: "#fff" },
        })
      )
      const written: Array<string> = []
      const context = {
        measureText: (text: string) => ({ width: text.length * 7 }),
        fillText: (text: string) => written.push(text),
        fillRect() {},
        save() {},
        restore() {},
        beginPath() {},
        rect() {},
        clip() {},
      }
      let views: ReadonlyArray<IPrimitivePaneView> = []
      strip.attach([
        {
          priceToCoordinate: () => null,
          attachPrimitive: (primitive: ISeriesPrimitive<Time>) => {
            views = primitive.paneViews?.() ?? []
          },
          detachPrimitive() {},
        } as unknown as ISeriesApi<SeriesType, Time>,
      ])
      for (const view of views)
        view.renderer()?.draw({
          useBitmapCoordinateSpace: (draw: (scope: object) => void) =>
            draw({
              context,
              bitmapSize: { width: 600, height: 400 },
              horizontalPixelRatio: 1,
              verticalPixelRatio: 1,
            }),
        } as unknown as Parameters<IPrimitivePaneRenderer["draw"]>[0])
      return written
    }
    expect(titlesAt(38)).toEqual(["Vol", "TPO"])
    expect(titlesAt(61)).toEqual(["Volume", "TPO"])
  })

  it("zooms about the strip's edge on a time axis drag, panned back or not", () => {
    for (const offset of [4, -30]) {
      const fake = chartOf(offset)
      stripOn(fake)
      const edge = fake.barAt(480)
      fake.press(390)
      // Two steps in one paint, then another.
      fake.zoomTo(8)
      fake.zoomTo(10)
      fake.paint()
      expect(fake.barAt(480)).toBeCloseTo(edge, 6)
      fake.zoomTo(3)
      fake.paint()
      expect(fake.barAt(480)).toBeCloseTo(edge, 6)
      fake.release()
      // The next zoom, in no gesture of the time axis, is left alone.
      const { offset: rested } = fake.state
      fake.zoomTo(6)
      fake.paint()
      expect(fake.state.offset).toBe(rested)
    }
  })

  it("rests there on a day with fewer bars than the strip covers, whatever moves before the paint", () => {
    const fake = chartOf(4)
    const strip = stripOn(fake)
    strip.attach([
      {
        dataByIndex: (at: number) => (at > 99 ? null : { time: at }),
        attachPrimitive() {},
        detachPrimitive() {},
      } as unknown as ISeriesApi<SeriesType, Time>,
    ])
    fake.resize(480)
    fake.paint()
    fake.zoomTo(0.5)
    fake.state.offset = 4
    fake.resize(600)
    // The room is asked for and not yet painted: a report of the range before
    // it and a new minute both come first.
    fake.zoomTo(0.5)
    strip.beforeData()
    expect(fake.state.shift).toBe(true)
    fake.paint()
    fake.paint()
    // 120 px is 240 bars.
    expect(fake.state.offset).toBe(244)
  })

  it("keeps the first two minutes left of the strip however far back it is panned", () => {
    // The day's candles, and the last minute kept: a relay gap's empty minutes
    // before the first count, as they do for the library's own limit.
    for (const [bars, least] of [
      [[0, 1, 2], 1],
      [[30, 31], 1],
      [[0], 0],
    ] as const) {
      const fake = chartOf(4)
      const strip = stripOn(fake)
      const detach = strip.attach([
        {
          dataByIndex: (at: number) => {
            const bar = bars.find((each) => each >= at)
            return bar === undefined ? null : { time: bar }
          },
          attachPrimitive() {},
          detachPrimitive() {},
        } as unknown as ISeriesApi<SeriesType, Time>,
      ])
      const panTo = (edge: number) => {
        fake.state.offset = edge + 20 - 99
        fake.paint()
        fake.paint()
        return fake.barAt(480)
      }
      expect(panTo(least + 5)).toBeCloseTo(least + 5, 6)
      expect(panTo(least - 1)).toBeCloseTo(least, 6)
      expect(panTo(least - 15)).toBeCloseTo(least, 6)
      detach()
    }
  })

  it("zooms about the strip's edge under a wheel on the strip, and about the pointer left of it", () => {
    const fake = chartOf(-30)
    stripOn(fake)
    const edge = fake.barAt(480)
    fake.wheel(560)
    fake.wheel(560)
    fake.paint()
    expect(fake.barAt(480)).toBeCloseTo(edge, 6)

    const pointed = fake.barAt(200)
    fake.wheel(200)
    fake.paint()
    expect(fake.barAt(200)).toBeCloseTo(pointed, 6)
  })

  it("scrolls on to a new minute only while the latest bar shows left of the strip", () => {
    const fake = chartOf(4)
    const strip = stripOn(fake)
    strip.beforeData()
    expect(fake.state.shift).toBe(true)
    // Panned back 10 bars, the latest is under the strip.
    fake.state.offset = 14
    strip.beforeData()
    expect(fake.state.shift).toBe(false)
    fake.state.offset = 20
    strip.beforeData()
    expect(fake.state.shift).toBe(true)
  })

  it("fits prices and volumes to the bars left of the strip", () => {
    const fake = chartOf(4)
    const strip = stripOn(fake)
    // Panned back: bars 0 to 99 across the plot, 80 to 99 under the strip.
    fake.state.offset = 0
    const seriesOf = (bar: (at: number) => object) =>
      ({
        dataByIndex: (at: number) => (at < 0 || at > 99 ? null : bar(at)),
      }) as unknown as ISeriesApi<SeriesType, Time>
    const whole: AutoscaleInfo = {
      priceRange: { minValue: 1, maxValue: 9_999 },
    }
    const candles = seriesOf((at) =>
      at < 80 ? { low: 500 - at, high: 510 } : { low: 1, high: 9_999 }
    )
    const volume = seriesOf((at) => ({ value: at < 80 ? 40 : 9_999 }))
    expect(strip.fit(candles)(() => whole)).toEqual({
      priceRange: { minValue: 421, maxValue: 510 },
    })
    expect(strip.fit(volume)(() => whole)).toEqual({
      priceRange: { minValue: 0, maxValue: 40 },
    })
    // Every bar under the strip: the axis keeps its range.
    expect(strip.fit(seriesOf(() => ({})))(() => whole)).toEqual({
      priceRange: null,
    })
    // No strip: the library's own fit.
    fake.resize(480)
    expect(strip.fit(candles)(() => whole)).toBe(whole)
  })

  it("covers a point on it, and none left of it or on the price axis", () => {
    const strip = stripOn(chartOf())
    const covers = [479, 480, 599, 600].map((x) =>
      strip.covers({ point: { x } })
    )
    expect(covers).toEqual([false, true, true, false])
    expect(strip.covers({})).toBe(false)
  })
})
