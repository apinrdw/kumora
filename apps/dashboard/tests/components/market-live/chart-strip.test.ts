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

import { chartTable } from "./chart-table"

type Range = { readonly from: number; readonly to: number }

// A 600 px plot over a 30 px time axis, as Lightweight Charts 5.2.1's time
// scale behaves: 100 bars, 6 px each, the latest `offset` bars left of the
// plot's right edge; a zoom reports its range at once, and an offset set on it
// applies at the next paint.
const chartOf = (offset = 4) => {
  const state = { width: 600, spacing: 6, offset, shift: true, stays: false }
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
  const table = chartTable(element)
  const own = table.chartElement()
  // The library's zoom about `x`, held to its plot: the spacing first, then, unless
  // `rightBarStaysOnScroll`, the shift that puts the bar at `x` back there.
  const zoomAbout = (pointed: number, times: number) => {
    const x = Math.max(1, Math.min(pointed, state.width))
    const past = () => (state.width - 1 - x) / state.spacing
    const at = state.offset - past()
    state.spacing *= times
    report()
    if (state.stays) return
    state.offset = at + past()
    report()
  }
  // Its wheel: down or up zooms about the pointer, sideways scrolls.
  own.addEventListener("wheel", (event) => {
    if (event.deltaY !== 0) zoomAbout(event.clientX, 1.1)
    state.offset += (event.deltaX * 0.8) / state.spacing
    report()
  })
  // Its pinch, about the middle of where the two fingers came down.
  let pinched: { readonly x: number; readonly gap: number } | undefined
  const gapOf = ([one, two]: TouchList) =>
    Math.hypot(one!.clientX - two!.clientX, one!.clientY - two!.clientY)
  table.plot.addEventListener("touchstart", ({ touches }) => {
    if (touches.length === 2)
      pinched = {
        x: (touches[0]!.clientX + touches[1]!.clientX) / 2,
        gap: gapOf(touches),
      }
  })
  table.plot.addEventListener("touchmove", ({ touches }) => {
    if (pinched === undefined || touches.length !== 2) return
    zoomAbout(pinched.x, gapOf(touches) / pinched.gap)
    pinched = { ...pinched, gap: gapOf(touches) }
  })
  // Its time axis, stretched from the plot's right edge by a finger on it, 10 px
  // for each of the spacing's.
  let stretched: number | undefined
  table.timeAxis.addEventListener("touchmove", ({ changedTouches }) => {
    const { clientX } = changedTouches[0]!
    if (stretched !== undefined) state.spacing += (stretched - clientX) / 10
    stretched = clientX
    report()
  })
  const chart = {
    chartElement: table.chartElement,
    panes: table.panes,
    timeScale: () => ({
      width: () => state.width,
      height: () => 30,
      options: () => ({
        barSpacing: state.spacing,
        shiftVisibleRangeOnNewBar: state.shift,
      }),
      applyOptions: (options: {
        shiftVisibleRangeOnNewBar?: boolean
        rightBarStaysOnScroll?: boolean
      }) => {
        state.shift = options.shiftVisibleRangeOnNewBar ?? state.shift
        state.stays = options.rightBarStaysOnScroll ?? state.stays
      },
      scrollPosition: () => state.offset,
      scrollToPosition: (position: number) => {
        queued = position
      },
      getVisibleLogicalRange: () => {
        report()
        return range()
      },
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
  // A mouse's event, as a browser sends it: the pointer's, then its own.
  const fire = (
    type: "down" | "move" | "up",
    x: number,
    y: number,
    target = table.plot,
    button = 0
  ) => {
    const at = { clientX: x, clientY: y, bubbles: true, button }
    target.dispatchEvent(new PointerEvent(`pointer${type}`, at))
    target.dispatchEvent(new MouseEvent(`mouse${type}`, at))
  }
  const root = document.documentElement
  // Hears a held mouse's steps where the library does, until it is let go.
  const whileHeld = (step: (event: MouseEvent) => void) => {
    root.addEventListener("mousemove", step)
    // It hears the main button alone.
    const up = ({ button }: MouseEvent) => {
      if (button !== 0) return
      root.removeEventListener("mousemove", step)
      root.removeEventListener("mouseup", up)
    }
    root.addEventListener("mouseup", up)
  }
  type Finger = readonly [x: number, y: number, on?: "timeAxis"]
  // The last of the fingers is the one that changed.
  const touch = (
    type: "touchstart" | "touchmove" | "touchend",
    ...at: ReadonlyArray<Finger>
  ) => {
    const touches = at.map(([clientX, clientY, on]) => ({
      clientX,
      clientY,
      target: table[on ?? "plot"],
    }))
    const changed = touches.at(-1)
    ;(changed?.target ?? table.plot).dispatchEvent(
      Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        touches,
        changedTouches: changed === undefined ? [] : [changed],
      })
    )
  }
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
    zoomTo: (spacing: number) => {
      state.spacing = spacing
      report()
    },
    // The time axis pressed, and a step of its drag to a spacing of `y - 1000`:
    // the library zooms about the plot's right edge.
    pressAxis: () => {
      fire("down", 300, 390, table.timeAxis)
      whileHeld(({ clientY }) => {
        state.spacing = clientY - 1_000
        report()
      })
    },
    stretchTo: (spacing: number) => fire("move", 300, 1_000 + spacing),
    release: () => fire("up", 300, 0),
    rightClick: () => {
      fire("down", 300, 0, table.plot, 2)
      fire("up", 300, 0, table.plot, 2)
    },
    touch,
    // A drag's steps. From 5 px on the library pans from where the chart was
    // as the drag began, whatever has moved it since.
    grab: (x: number) => {
      fire("down", x, 100)
      let from: { readonly x: number; readonly offset: number } | undefined
      whileHeld((event) => {
        if (from === undefined && Math.abs(event.clientX - x) < 5) return
        from ??= { x: event.clientX, offset: state.offset }
        state.offset = from.offset + (from.x - event.clientX) / state.spacing
        report()
      })
    },
    dragTo: (x: number) => fire("move", x, 100),
    // Two fingers come down 20 px either side of `x` and spread to 30.
    pinch: (x: number) => {
      touch("touchstart", [x - 20, 100])
      touch("touchstart", [x - 20, 100], [x + 20, 100])
      touch("touchmove", [x - 25, 100], [x + 25, 100])
      touch("touchmove", [x - 30, 100], [x + 30, 100])
      touch("touchend")
    },
    // happy-dom's WheelEvent has no pointer position.
    wheel: (x: number, deltaX = 0) =>
      table.plot.dispatchEvent(
        Object.assign(new MouseEvent("wheel", { clientX: x, bubbles: true }), {
          deltaX,
          deltaY: -100,
        })
      ),
    // The bar at `x`, as a position among the bars.
    barAt: (x: number) => range().to - (state.width - 1 - x) / state.spacing,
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
      const edge = fake.barAt(539)

      columns.push({ title: "Delta", draw() {} })
      strip.relayout()
      fake.paint()
      expect(strip.share()).toBe(0.2)
      expect(fake.barAt(479)).toBeCloseTo(edge, 6)

      columns.length = 0
      strip.relayout()
      fake.paint()
      expect(strip.share()).toBe(0)
      expect(fake.barAt(599)).toBeCloseTo(edge, 6)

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

  // Two columns of 60 px, 10 bars each, the second turned on and off.
  const toggled = () => {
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
    return {
      fake,
      strip,
      toggle: () => {
        if (columns.length === 1) columns.push({ title: "Delta", draw() {} })
        else columns.pop()
        strip.relayout()
        fake.paint()
      },
    }
  }

  it("takes up a column turned on or off during a drag once the drag is over, whatever other button is clicked, and keeps the bar at its edge", () => {
    for (const meanwhile of [
      ["toggle"],
      ["rightClick", "toggle"],
      ["toggle", "rightClick"],
    ] as const) {
      const { fake, strip, toggle } = toggled()
      fake.grab(200)
      for (const x of [210, 240]) {
        fake.dragTo(x)
        fake.paint()
      }
      const edge = fake.barAt(539)
      for (const each of meanwhile)
        if (each === "toggle") toggle()
        else fake.rightClick()
      expect(fake.barAt(539)).toBeCloseTo(edge, 6)
      expect(strip.share()).toBe(0.1)
      fake.dragTo(300)
      fake.paint()
      expect(fake.barAt(539)).toBeCloseTo(edge - 10, 6)
      fake.release()
      fake.paint()
      expect(strip.share()).toBe(0.2)
      expect(fake.barAt(479)).toBeCloseTo(edge - 10, 6)
    }
  })

  it("takes up a column turned on during a pinch once no finger is on the chart", () => {
    const { fake, strip, toggle } = toggled()
    const bar = fake.barAt(500)
    fake.touch("touchstart", [480, 100])
    fake.touch("touchstart", [480, 100], [520, 100])
    fake.touch("touchmove", [480, 100], [530, 100])
    toggle()
    fake.touch("touchmove", [480, 100], [540, 100])
    fake.paint()
    expect(fake.barAt(500)).toBeCloseTo(bar, 6)
    const edge = fake.barAt(539)
    fake.touch("touchend", [480, 100])
    expect(strip.share()).toBe(0.1)
    fake.touch("touchend")
    fake.paint()
    expect(strip.share()).toBe(0.2)
    expect(fake.barAt(479)).toBeCloseTo(edge, 6)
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
      const detach = strip.attach([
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
      detach()
      return written
    }
    expect(titlesAt(38)).toEqual(["Vol", "TPO"])
    expect(titlesAt(61)).toEqual(["Volume", "TPO"])
  })

  it("zooms about the strip's edge on a time axis drag, panned back or not", () => {
    for (const offset of [4, -30]) {
      const fake = chartOf(offset)
      stripOn(fake)
      const edge = fake.barAt(479)
      fake.pressAxis()
      // Two steps in one paint, then another.
      fake.stretchTo(8)
      fake.stretchTo(10)
      fake.paint()
      expect(fake.barAt(479)).toBeCloseTo(edge, 6)
      fake.stretchTo(3)
      fake.paint()
      expect(fake.barAt(479)).toBeCloseTo(edge, 6)
      fake.release()
      // The next zoom, in no gesture of the time axis, is left alone.
      const { offset: rested } = fake.state
      fake.zoomTo(6)
      fake.paint()
      expect(fake.state.offset).toBe(rested)
    }
  })

  it("zooms about the strip's edge by a finger on the time axis, another on the bars or not", () => {
    for (const others of [[], [[100, 100]]] as ReadonlyArray<
      ReadonlyArray<readonly [number, number]>
    >) {
      const fake = chartOf(-30)
      stripOn(fake)
      const edge = fake.barAt(479)
      const { spacing } = fake.state
      for (const at of others) fake.touch("touchstart", at)
      fake.touch("touchstart", ...others, [300, 390, "timeAxis"])
      for (const x of [300, 290, 270]) {
        fake.touch("touchmove", ...others, [x, 390, "timeAxis"])
        fake.paint()
      }
      expect(fake.state.spacing).toBeGreaterThan(spacing)
      expect(fake.barAt(479)).toBeCloseTo(edge, 6)
    }
  })

  it("zooms about its own place by a wheel during a time axis drag", () => {
    const fake = chartOf(-30)
    stripOn(fake)
    fake.pressAxis()
    fake.stretchTo(8)
    fake.paint()
    const bar = fake.barAt(200)
    fake.wheel(200)
    fake.paint()
    expect(fake.barAt(200)).toBeCloseTo(bar, 6)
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
        return fake.barAt(479)
      }
      expect(panTo(least + 5)).toBeCloseTo(least + 5, 6)
      expect(panTo(least - 1)).toBeCloseTo(least, 6)
      expect(panTo(least - 15)).toBeCloseTo(least, 6)
      detach()
    }
  })

  it("zooms about the strip's edge wherever on the strip or the price axis a gesture zooms, and about the gesture's place left of it", () => {
    for (const zoom of ["wheel", "pinch"] as const)
      for (const [x, kept] of [
        [650, 479],
        [560, 479],
        [480, 479],
        [200, 200],
      ] as const) {
        const fake = chartOf(-30)
        stripOn(fake)
        // Another gesture's place doesn't stay with the next.
        fake.pinch(550)
        fake.paint()
        const bar = fake.barAt(kept)
        const { spacing } = fake.state
        // Twice in one paint.
        fake[zoom](x)
        fake[zoom](x)
        fake.paint()
        expect(fake.state.spacing).toBeGreaterThan(spacing)
        expect(fake.barAt(kept)).toBeCloseTo(bar, 6)
      }
  })

  it("scrolls by a slanted wheel's sideways part, besides its zoom", () => {
    for (const [x, kept] of [
      [560, 479],
      [200, 200],
    ] as const) {
      const fake = chartOf(-30)
      stripOn(fake)
      const bar = fake.barAt(kept)
      fake.wheel(x, 50)
      fake.wheel(x, 50)
      fake.paint()
      // 40 px each, the first at 6.6 px a bar and the second at 7.26.
      expect(fake.barAt(kept)).toBeCloseTo(bar + 40 / 6.6 + 40 / 7.26, 6)
    }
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
