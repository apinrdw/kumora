import type { Locator } from "@playwright/test"

import { DAY_PROFILES_LOOK } from "../../dashboard/src/lib/day-profiles-look.ts"

// In the page: a sheet the size of the chart, `ground` its colour if it has
// one, with canvases of the chart laid over each other on it as the page does.
const sheetsOf = (chart: Locator) =>
  chart.evaluateHandle((host) => ({
    layered: (canvases: Iterable<HTMLCanvasElement>, ground?: string) => {
      const box = host.getBoundingClientRect()
      const sheet = document.createElement("canvas")
      sheet.width = Math.ceil(box.width)
      sheet.height = Math.ceil(box.height)
      const context = sheet.getContext("2d", { willReadFrequently: true })!
      if (ground !== undefined) {
        context.fillStyle = ground
        context.fillRect(0, 0, sheet.width, sheet.height)
      }
      for (const canvas of canvases) {
        const { left, top, width, height } = canvas.getBoundingClientRect()
        if (canvas.width > 0 && canvas.height > 0)
          context.drawImage(
            canvas,
            left - box.left,
            top - box.top,
            width,
            height
          )
      }
      return context
    },
  }))

/**
 * The candle chart's strip of day profile columns as a viewer sees it, in CSS
 * px from the chart's top left: every canvas of the chart, laid over each
 * other as the page does. A column that is off has no bars, rows or blocks.
 *
 * - `plot`: the plot's width, and `strip`, how much of it the strip covers;
 * - `bars`: the Volume column's bars, bottom one first, `dim` for one drawn
 *   as outside the value area;
 * - `outline`: the box of the strip's POC outline, its lines included;
 * - `barsAt`: the bars' left edge;
 * - `deltas`: the Delta column's, `length` below 0 for a red one, left of the
 *   column's middle;
 * - `blocks`: the TPO column's rows, and how many blocks each has;
 * - `showing`: the green and red pixels that show on the strip but for the
 *   Delta column, over the candles, the volume pane and the time axis, and
 *   `left`, those left of it;
 * - `under`: those on the strip before what covers them is drawn.
 */
export const stripOf = async (chart: Locator) =>
  chart.evaluate(
    (host, { sheets, look }) => {
      const box = host.getBoundingClientRect()
      const canvases = [...host.querySelectorAll("canvas")]
      const plot = Math.max(
        ...canvases.map((canvas) => canvas.getBoundingClientRect().width)
      )
      const strip = Number(host.dataset.stripWidth)
      const layered = (from: ReadonlyArray<HTMLCanvasElement>) => {
        const context = sheets.layered(from)
        const { data, width } = context.getImageData(
          0,
          0,
          context.canvas.width,
          context.canvas.height
        )
        return (x: number, y: number) => {
          const at = (y * width + x) * 4
          return [
            data[at]!,
            data[at + 1]!,
            data[at + 2]!,
            data[at + 3]!,
          ] as const
        }
      }
      const height = Math.floor(box.height)
      const coloured = (
        pixel: ReturnType<typeof layered>,
        from: number,
        to: number
      ) => {
        let count = 0
        for (let y = 0; y < height; y++)
          for (let x = from; x < to; x++) {
            const [red, green, , alpha] = pixel(x, y)
            if (alpha >= 128 && Math.abs(green - red) > 60) count++
          }
        return count
      }
      const seen = layered(canvases)
      // Each pane's lower canvas: the one the library puts first in its cell.
      const lower = layered(
        canvases.filter((canvas) => canvas.previousElementSibling === null)
      )
      const start = Math.round(plot - strip)
      const end = Math.floor(plot)

      // A token's colour at `alpha` over the canvas ground, matched closely: the
      // line between the panes is nearly a dimmed bar's gray.
      const inked = (token: string, alpha = 1) => {
        const swatch = document.createElement("canvas").getContext("2d")!
        const css = getComputedStyle(host)
        swatch.fillStyle = css.getPropertyValue("--bg-canvas")
        swatch.fillRect(0, 0, 1, 1)
        swatch.globalAlpha = alpha
        swatch.fillStyle = css.getPropertyValue(token)
        swatch.fillRect(0, 0, 1, 1)
        const ink = swatch.getImageData(0, 0, 1, 1).data
        return (x: number, y: number) =>
          seen(x, y)
            .slice(0, 3)
            .every((channel, index) => Math.abs(channel - ink[index]!) < 4)
      }
      const full = inked("--chart-volume")
      const faint = inked("--chart-volume", look.dimmed)
      // Where each column starts, and its width: one that is off has none.
      const names = (host.dataset.stripColumns ?? "")
        .split(" ")
        .filter((name) => name !== "")
      const column = names.length === 0 ? 0 : strip / names.length
      const boxOf = (name: string) => {
        const at = names.indexOf(name)
        const from = Math.round(start + Math.max(0, at) * column)
        return { from, to: at === -1 ? from : Math.round(from + column) }
      }
      const [volume, delta, tpo] = [
        boxOf("Volume"),
        boxOf("Delta"),
        boxOf("TPO"),
      ]
      const bars: Array<{
        top: number
        bottom: number
        length: number
        dim: boolean
      }> = []
      if (volume.to > volume.from)
        for (let y = look.titlePx; y < height; y++) {
          const from = volume.from + look.barLeftPx
          const dim = faint(from, y)
          const isBar = dim ? faint : full
          let x = from
          while (x < volume.to && isBar(x, y)) x++
          const above = bars.at(-1)
          if (x === from) continue
          if (
            above?.bottom === y &&
            above.length === x - from &&
            above.dim === dim
          )
            above.bottom = y + 1
          else bars.push({ top: y, bottom: y + 1, length: x - from, dim })
        }
      // A column's rows, from what `read` finds in each line of pixels: 0 for
      // nothing.
      const rowsOf = (read: (y: number, alpha: 0 | 1) => number) => {
        const rows: Array<{
          top: number
          bottom: number
          value: number
          dim: boolean
        }> = []
        if (strip > 0)
          for (let y = look.titlePx; y < height; y++) {
            const bright = read(y, 0)
            const value = bright === 0 ? read(y, 1) : bright
            const dim = bright === 0
            const above = rows.at(-1)
            if (value === 0) continue
            if (
              above?.bottom === y &&
              above.value === value &&
              above.dim === dim
            )
              above.bottom = y + 1
            else rows.push({ top: y, bottom: y + 1, value, dim })
          }
        return rows.reverse()
      }
      // Each colour at full strength, then dimmed.
      const inks = (token: string) =>
        [inked(token), inked(token, look.dimmed)] as const
      const [ups, downs] = [inks("--semantic-up"), inks("--semantic-down")]
      const steps = inks("--text-secondary")
      // Half of what a full bar has, but for the line itself.
      const whole = column - look.barLeftPx - look.barRightPx
      const middle = delta.from + look.barLeftPx + Math.floor((whole - 1) / 2)
      const deltas = rowsOf((y, ink) => {
        const lengthOf = (step: 1 | -1, isSide: ReturnType<typeof inked>) => {
          let x = middle + step
          while (x > delta.from && x < delta.to && isSide(x, y)) x += step
          return Math.abs(x - middle) - 1
        }
        return lengthOf(1, ups[ink]) - lengthOf(-1, downs[ink])
      })
      const blocks = rowsOf((y, ink) => {
        let runs = 0
        for (let x = tpo.from + 2; x < tpo.to; x++)
          if (steps[ink](x, y) && !steps[ink](x - 1, y)) runs++
        return runs
      })
      const warned = inked("--semantic-warning")
      let outline:
        | { left: number; right: number; top: number; bottom: number }
        | undefined
      for (let y = look.titlePx; y < height; y++)
        for (let x = start; x < end; x++)
          if (warned(x, y))
            outline = {
              left: Math.min(outline?.left ?? x, x),
              right: Math.max(outline?.right ?? 0, x + 1),
              top: outline?.top ?? y,
              bottom: y + 1,
            }
      return {
        plot,
        strip,
        bars: bars.reverse(),
        barsAt: volume.from + look.barLeftPx,
        outline,
        deltas: deltas.map(({ value, ...row }) => ({ ...row, length: value })),
        blocks: blocks.map(({ value, ...row }) => ({ ...row, count: value })),
        showing:
          coloured(seen, start, delta.from) + coloured(seen, delta.to, end),
        under: coloured(lower, start, end),
        left: coloured(seen, 0, start),
      }
    },
    { sheets: await sheetsOf(chart), look: DAY_PROFILES_LOOK }
  )

/**
 * The band at the pointed price, over each of `xs`, CSS px from the chart's
 * left edge: its top and bottom there, wherever nothing else is drawn, or
 * undefined for none.
 */
export const bandOf = async (chart: Locator, xs: ReadonlyArray<number>) =>
  chart.evaluate(
    (host, { sheets, look, across }) => {
      const css = getComputedStyle(host)
      const context = sheets.layered(
        host.querySelectorAll("canvas"),
        css.getPropertyValue("--bg-canvas")
      )
      const { height: tall } = context.canvas
      // The band's colour over `ground`.
      const swatch = document.createElement("canvas").getContext("2d")!
      const inkOver = (ground: string) => {
        swatch.globalAlpha = 1
        swatch.fillStyle = `rgb(${ground})`
        swatch.fillRect(0, 0, 1, 1)
        swatch.globalAlpha = Number.parseInt(look.bandAlpha, 16) / 255
        swatch.fillStyle = css.getPropertyValue("--text-primary")
        swatch.fillRect(0, 0, 1, 1)
        return swatch.getImageData(0, 0, 1, 1).data
      }
      return across.map((x) => {
        const { data } = context.getImageData(Math.round(x), 0, 1, tall)
        const colours = Array.from({ length: tall }, (_, y) =>
          data.slice(y * 4, y * 4 + 3).join()
        )
        // Most of the line has nothing on it but its ground: the canvas, or the
        // shade over the footprint chart's minutes.
        const counts = new Map<string, number>()
        for (const colour of colours)
          counts.set(colour, (counts.get(colour) ?? 0) + 1)
        const [ground] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a))
        const ink = inkOver(ground)
        let band: { top: number; bottom: number } | undefined
        colours.forEach((colour, y) => {
          const channels = colour.split(",").map(Number)
          if (channels.every((each, at) => Math.abs(each - ink[at]!) < 4))
            band = { top: band?.top ?? y, bottom: y + 1 }
        })
        return band
      })
    },
    { sheets: await sheetsOf(chart), look: DAY_PROFILES_LOOK, across: xs }
  )

/**
 * How far down the price pane the crosshair's dashed line across it is, in CSS
 * px; undefined for none.
 */
export const crosshairOf = (chart: Locator) =>
  chart.evaluate((host) => {
    // The library draws a pane on two canvases, the crosshair on the upper.
    const [upper] = [...host.querySelectorAll("canvas")].filter(
      (canvas) =>
        canvas.previousElementSibling !== null &&
        canvas.getBoundingClientRect().width > host.clientWidth / 2
    )
    if (upper === undefined || upper.width === 0) return undefined
    const { width, height } = upper
    const { data } = upper.getContext("2d")!.getImageData(0, 0, width, height)
    for (let y = 0; y < height; y++) {
      let dashes = 0
      for (let x = 0; x < width; x++)
        if (data[(y * width + x) * 4 + 3]! > 200) dashes++
      // Left of the columns, which are opaque all the way down.
      const columns = Number(host.dataset.stripWidth) * devicePixelRatio
      if (dashes - columns > (width - columns) * 0.3)
        return y / devicePixelRatio
    }
    return undefined
  })

/**
 * What a viewer sees on the chart's time axis, in CSS px from the chart's left
 * edge: `label`, the sides of the box that names the pointed minute's time, or
 * undefined for none, and `under`, how many pixels show anything below the
 * columns.
 */
export const timeAxisOf = async (chart: Locator) =>
  chart.evaluate(
    (host, sheets) => {
      const ground = getComputedStyle(host).getPropertyValue("--bg-canvas")
      const context = sheets.layered(host.querySelectorAll("canvas"), ground)
      const box = host.getBoundingClientRect()
      const axis = [...host.querySelectorAll("tr")].at(-1)!
      const { top, bottom } = axis.getBoundingClientRect()
      const plot = axis.children[1]!.getBoundingClientRect().width
      const strip = Number(host.dataset.stripWidth)
      const pixelsOf = (
        x: number,
        y: number,
        width: number,
        height: number
      ) => {
        const { data } = context.getImageData(x, y, width, height)
        return Array.from({ length: width * height }, (_, at) =>
          data.slice(at * 4, at * 4 + 3)
        )
      }
      const is = (colour: ArrayLike<number>) => (pixel: Uint8ClampedArray) =>
        pixel.every((channel, at) => Math.abs(channel - colour[at]!) < 4)
      // Below the axis' own top border and above the time's digits, a line of
      // the box in the library's own colour, #131722.
      const first = Math.round(top - box.top) + 1
      const line = pixelsOf(0, first + 2, Math.floor(plot), 1).map(
        is([0x13, 0x17, 0x22])
      )
      const [left, right] = [line.indexOf(true), line.lastIndexOf(true) + 1]
      const [blank] = pixelsOf(0, first, 1, 1)
      return {
        label: left === -1 ? undefined : { left, right },
        under: pixelsOf(
          Math.round(plot - strip),
          first,
          Math.round(strip),
          Math.floor(bottom - top) - 1
        ).filter((pixel) => !is(blank!)(pixel)).length,
      }
    },
    await sheetsOf(chart)
  )

/** What a column last drew: each row's lowest price and its figure. */
export const profileOf = async (
  chart: Locator,
  column: "volume" | "delta" | "tpo"
) =>
  ((await chart.getAttribute(`data-${column}-profile`)) ?? "")
    .split(" ")
    .filter((row) => row !== "")
    .map((row) => row.split(":").map(Number) as [number, number])
