// Market Ocean Bubbles' painter (spec apinrdw/kumora#427): draws the bubbles the
// physics placed, and the sector labels, on one canvas.
// Decision: the bubble map is a canvas with ui-sdk nodes over it
// (apps/dashboard/docs/adr/0145-the-bubble-map-is-a-canvas-with-ui-sdk-nodes-over-it.md)
import type { SectorName, StockCode } from "@workspace/relay"
import { Effect } from "effect"

import { bubbleLabel, LABEL_LINES, type LabelLine } from "@/lib/bubbles"

import {
  LABEL_EDGE,
  LABEL_GAP,
  LABEL_HEIGHT,
  type LabelBox,
  type SectorLabel,
} from "./bubble-labels"
import { liftedCircle, type Body, type Room } from "./bubble-physics"
import type { SearchMatch } from "./bubble-search"

// What a frame shows: the bodies, the smallest first, the sectors' labels and
// where `place` put them, the active bubble, what else the focus rings (a
// bubble or a label), what the search matches, and the selected code, if any.
interface Frame {
  readonly bodies: ReadonlyArray<Body>
  readonly labels: ReadonlyMap<SectorName, SectorLabel>
  readonly boxes: ReadonlyArray<LabelBox>
  readonly active: StockCode | undefined
  readonly focusRing: Body | LabelBox | undefined
  readonly matches: SearchMatch
  readonly selected: StockCode | undefined
}

type Rgb = readonly [number, number, number]

interface Palette {
  readonly up: Rgb
  readonly down: Rgb
  readonly neutral: Rgb
  readonly core: Rgb
  readonly ring: string
  readonly label: string
  readonly labelSecondary: string
  readonly labelMuted: string
  readonly font: string
}

// Only this many of the largest bubbles glow.
const GLOWING = 120
// What a search leaves of a code that doesn't match it.
const DIMMED = 0.18

// A bell curve's area over its height, for a sigma of 1: a blurred line's
// height is its width over this and its sigma.
const SPREAD = Math.sqrt(2 * Math.PI)

// Each line's weight and colour: the code, its metric %, its size figure.
const LINE_STYLES = {
  code: { weight: 800, colour: "label" },
  metric: { weight: 700, colour: "labelSecondary" },
  figure: { weight: 600, colour: "labelMuted" },
} as const satisfies Record<LabelLine, unknown>

// How many measured widths the painter keeps before it starts over: three
// lines for each of All's 900-odd codes, with room for the figures that
// change as the day moves.
const WIDTHS_KEPT = 8192
const FONT_EVENTS = ["loadingdone", "loadingerror"] as const

export const makeBubblePainter = Effect.fnUntraced(function* (
  surface: HTMLCanvasElement,
  context: CanvasRenderingContext2D
) {
  const css = getComputedStyle(document.documentElement)
  const token = (name: string) => css.getPropertyValue(name).trim()
  const rgb = (name: string): Rgb => {
    const hex = token(name).replace("#", "")
    return [0, 2, 4].map((at) =>
      Number.parseInt(hex.slice(at, at + 2), 16)
    ) as unknown as Rgb
  }
  const palette: Palette = {
    up: rgb("--bubble-up"),
    down: rgb("--bubble-down"),
    neutral: rgb("--bubble-neutral"),
    core: rgb("--bubble-core"),
    ring: token("--bubble-ring"),
    label: token("--bubble-label"),
    labelSecondary: token("--bubble-label-secondary"),
    labelMuted: token("--bubble-label-muted"),
    font: getComputedStyle(surface).fontFamily,
  }
  let room: Room = { width: 0, height: 0 }
  let ratio = 1
  // How often something came that a frame painted before it lacks.
  let arrivals = 0
  const arrive = () => {
    arrivals++
  }
  // Each code's logo once asked for: loading or loaded, or null once it
  // failed (no logo for the code), so it is asked for once a page.
  const logos = new Map<StockCode, HTMLImageElement | null>()

  // The tone's colour: neutral toward up or down, by |t|^0.6.
  const mix = (tone: number): Rgb => {
    const strength = Math.abs(tone) ** 0.6
    const to = tone >= 0 ? palette.up : palette.down
    return [0, 1, 2].map((i) =>
      Math.round(
        palette.neutral[i]! + (to[i]! - palette.neutral[i]!) * strength
      )
    ) as unknown as Rgb
  }

  // The code's logo, once it has loaded; the first ask starts the load.
  const logoOf = (code: StockCode) => {
    const held = logos
    if (!held.has(code)) {
      const image = new Image()
      image.addEventListener("error", () => held.set(code, null))
      image.addEventListener("load", arrive)
      // Served by the dashboard itself (src/routes/logos/$code.ts).
      // Same origin, so drawing it never taints the canvas and
      // the snapshot still exports. See apinrdw/kumora#432.
      image.src = `/logos/${encodeURIComponent(code)}`
      held.set(code, image)
    }
    const image = held.get(code)
    return image?.complete === true && image.naturalWidth > 0
      ? image
      : undefined
  }

  // Each text's width at a 1 px font, by weight and text, so a steady frame
  // measures nothing. A font that finishes loading, or fails to, starts it
  // over: a width measured in the fallback must not outlive it.
  const widths = new Map<string, number>()
  const forget = () => {
    widths.clear()
    arrive()
  }
  for (const type of FONT_EVENTS) document.fonts.addEventListener(type, forget)
  // The canvas lost its pixels, as when the GPU process dies, and is back, empty.
  surface.addEventListener("contextrestored", forget)

  // A line's width at a 1 px font in its weight, measured at 100 px for
  // precision.
  const widthAt = (weight: number, text: string) => {
    const key = `${weight} ${text}`
    const kept = widths.get(key)
    if (kept !== undefined) return kept
    context.font = `${weight} 100px ${palette.font}`
    const width = context.measureText(text).width / 100
    if (widths.size >= WIDTHS_KEPT) widths.clear()
    widths.set(key, width)
    return width
  }

  // The bubble's lines and logo, as bubbleLabel lays them out.
  const label = (body: Body, radius: number) => {
    const texts: Record<LabelLine, string> = {
      code: body.code,
      metric: body.labels.metric,
      figure: body.labels.size,
    }
    const lineWidths = Object.fromEntries(
      LABEL_LINES.map((line) => [
        line,
        widthAt(LINE_STYLES[line].weight, texts[line]),
      ])
    ) as Record<LabelLine, number>
    // A logo is asked for only once its bubble has room for it, so the
    // small bubbles load none.
    const withLogo = Effect.runSync(
      bubbleLabel(radius, lineWidths, { hasLogo: true })
    )
    const logo = withLogo.logo === undefined ? undefined : logoOf(body.code)
    const shown =
      withLogo.logo === undefined || logo !== undefined
        ? withLogo
        : Effect.runSync(bubbleLabel(radius, lineWidths, { hasLogo: false }))
    if (shown.logo !== undefined && logo !== undefined)
      context.drawImage(
        logo,
        body.x - shown.logo.size / 2,
        body.y + shown.logo.y,
        shown.logo.size,
        shown.logo.size
      )
    context.textAlign = "center"
    context.textBaseline = "middle"
    for (const { line, size, y } of shown.lines) {
      const { weight, colour } = LINE_STYLES[line]
      context.font = `${weight} ${size}px ${palette.font}`
      context.fillStyle = palette[colour]
      context.fillText(texts[line], body.x, body.y + y)
    }
  }

  // A disc and, with `glow`, the light round its rim, as a blurred shadow of
  // the rim would throw it. The light is in the disc's own gradient and fill: a
  // shadow for each bubble, or a second gradient, costs far more a frame.
  const disc = (body: Body, radius: number, glow: boolean) => {
    const [red, green, blue] = mix(body.tone)
    const strength = 0.35 + 0.65 * Math.abs(body.tone) ** 0.6
    const [coreRed, coreGreen, coreBlue] = palette.core
    const line = radius > 40 ? 3 : radius > 16 ? 2 : 1.2
    const rim = 0.55 + 0.45 * strength
    // The light's sigma in CSS px. A canvas blur is in device px, so the light
    // is as wide on the screen's own pixels at every ratio.
    const sigma = Math.min(22, radius * 0.3) / 2 / ratio
    const lit = glow
      ? 0.9 * strength * rim * Math.min(1, line / (sigma * SPREAD))
      : 0
    const reach = glow ? radius + 3 * sigma : radius
    const inner = radius * 0.2
    const fill = context.createRadialGradient(
      body.x,
      body.y,
      inner,
      body.x,
      body.y,
      reach
    )
    // A stop at a distance from the middle: the light over the disc's alpha.
    const stop = (at: number, under: number) => {
      const light = lit * Math.exp(-((at - radius) ** 2) / (2 * sigma ** 2))
      fill.addColorStop(
        (at - inner) / (reach - inner),
        `rgba(${red},${green},${blue},${light + under * (1 - light)})`
      )
    }
    fill.addColorStop(0, `rgba(${coreRed},${coreGreen},${coreBlue},0.95)`)
    stop(radius * 0.8, 0.08 * strength)
    if (glow) stop(radius * 0.9, 0.2 * strength)
    stop(radius, 0.32 * strength)
    if (glow)
      for (const by of [0, 0.7, 1.4, 2.1, 3]) stop(radius + by * sigma, 0)
    context.beginPath()
    context.arc(body.x, body.y, reach, 0, Math.PI * 2)
    context.fillStyle = fill
    context.fill()
    context.beginPath()
    context.arc(body.x, body.y, radius, 0, Math.PI * 2)
    context.lineWidth = line
    context.strokeStyle = `rgba(${red},${green},${blue},${rim})`
    context.stroke()
  }

  // Each sector's cluster: the mean x of its staying bubbles and their top.
  const clusterTops = (list: ReadonlyArray<Body>) => {
    const tops = new Map<SectorName, { sum: number; n: number; top: number }>()
    for (const body of list) {
      if (body.leaving || body.r < 0.6) continue
      const held = tops.get(body.sector) ?? { sum: 0, n: 0, top: Infinity }
      held.sum += body.x
      held.n += 1
      held.top = Math.min(held.top, body.y - body.r)
      tops.set(body.sector, held)
    }
    return [...tops].map(
      ([sector, { sum, n, top }]) => [sector, { x: sum / n, top }] as const
    )
  }

  // Where each sector's label goes: centred above its bubbles.
  const placeLabels = (
    list: ReadonlyArray<Body>,
    labels: Frame["labels"]
  ): ReadonlyArray<LabelBox> =>
    clusterTops(list).flatMap(([sector, { x, top }]) => {
      const heading = labels.get(sector)
      if (heading === undefined) return []
      const bottom = Math.max(LABEL_HEIGHT + LABEL_EDGE, top - LABEL_GAP)
      const half =
        Math.max(
          widthAt(700, heading.name) * 12,
          widthAt(600, heading.figures) * 11
        ) / 2
      return {
        sector,
        left: x - half,
        right: x + half,
        top: bottom - LABEL_HEIGHT,
        bottom,
      }
    })

  const drawSectorLabels = ({ labels, boxes }: Frame) => {
    for (const { sector, left, right, bottom } of boxes) {
      const heading = labels.get(sector)
      if (heading === undefined) continue
      const x = (left + right) / 2
      context.textAlign = "center"
      context.textBaseline = "bottom"
      context.font = `700 12px ${palette.font}`
      context.fillStyle = palette.labelSecondary
      context.fillText(heading.name, x, bottom - 13)
      context.font = `600 11px ${palette.font}`
      const [red, green, blue] =
        heading.sign > 0
          ? palette.up
          : heading.sign < 0
            ? palette.down
            : palette.neutral
      context.fillStyle = `rgb(${red},${green},${blue})`
      context.fillText(heading.figures, x, bottom)
    }
  }

  // A white ring round a bubble: the active one's, or a search match's.
  const ring = (x: number, y: number, radius: number, thickness: number) => {
    context.beginPath()
    context.arc(x, y, radius, 0, Math.PI * 2)
    context.lineWidth = thickness
    context.strokeStyle = palette.ring
    context.stroke()
  }

  // A bubble as the search leaves it: ringed when it matches, dimmed and unlit
  // when it doesn't, as it is with no search.
  const searched = (body: Body, matches: SearchMatch, glow: boolean) => {
    const match = matches?.(body.code)
    context.globalAlpha = match === false ? DIMMED : 1
    disc(body, body.r, glow && match !== false)
    if (match === true) ring(body.x, body.y, body.r, body.r > 16 ? 3 : 2)
    label(body, body.r)
  }

  // The active bubble, grown, ringed and over its neighbours, kept inside
  // the canvas; the layout under it doesn't move.
  const lifted = (body: Body) => {
    const { x, y, r: radius } = Effect.runSync(liftedCircle(body, room))
    const shown = { ...body, x, y }
    // Opaque, so the neighbours it covers don't show through.
    const [coreRed, coreGreen, coreBlue] = palette.core
    context.beginPath()
    context.arc(x, y, radius, 0, Math.PI * 2)
    context.fillStyle = `rgb(${coreRed},${coreGreen},${coreBlue})`
    context.fill()
    disc(shown, radius, true)
    ring(x, y, radius, 2.5)
    label(shown, radius)
  }

  // The selected code's mark: a ring off its bubble's edge, as the focus's is
  // a ring on it.
  const ringSelected = (on: Body) => ring(on.x, on.y, on.r + 4, 2)

  // Round what has the focus: a bubble, off its own edge, or a label.
  const ringFocus = (on: Body | LabelBox) => {
    if ("code" in on) return ring(on.x, on.y, on.r + 2, 2.5)
    context.beginPath()
    context.roundRect(
      on.left - 4,
      on.top - 2,
      on.right - on.left + 8,
      on.bottom - on.top + 4,
      4
    )
    context.lineWidth = 2
    context.strokeStyle = palette.ring
    context.stroke()
  }

  // Draws every body but the active one, too small ones skipped; the
  // active body, drawn last, lifted, and the selected one, to ring.
  const drawBodies = (
    bodies: ReadonlyArray<Body>,
    active: Frame["active"],
    matches: SearchMatch,
    selected: Frame["selected"]
  ) => {
    const glowFrom =
      bodies.length > GLOWING ? bodies[bodies.length - GLOWING]!.r : 0
    let top: Body | undefined
    let mark: Body | undefined
    for (const body of bodies) {
      if (body.code === active) {
        top = body
        continue
      }
      if (body.r < 0.6) continue
      searched(body, matches, body.r >= glowFrom && body.r > 14)
      if (body.code === selected) mark = body
    }
    return { top, mark }
  }

  const displayRatio = () => Math.min(2, window.devicePixelRatio || 1)
  // The canvas's pixels, for its size and the display's.
  const fit = () => {
    ratio = displayRatio()
    surface.width = Math.round(room.width * ratio)
    surface.height = Math.round(room.height * ratio)
  }

  return {
    // Stops listening for what arrives.
    dispose: Effect.sync(() => {
      surface.removeEventListener("contextrestored", forget)
      for (const type of FONT_EVENTS)
        document.fonts.removeEventListener(type, forget)
    }),
    resize: (size: Room) =>
      Effect.sync(() => {
        room = size
        fit()
      }),
    // A count that changes as a logo, a font or a lost canvas comes: what it
    // painted before is out of date then.
    arrivals: () => arrivals,
    place: (bodies: ReadonlyArray<Body>, labels: Frame["labels"]) =>
      Effect.sync(() => placeLabels(bodies, labels)),
    paint: (frame: Frame) =>
      Effect.sync(() => {
        const { bodies, active, focusRing, matches, selected } = frame
        // A window moved to another screen keeps its size in CSS px, so no
        // resize is heard. Before drawing: a new size clears the canvas.
        if (displayRatio() !== ratio) fit()
        context.setTransform(ratio, 0, 0, ratio, 0, 0)
        context.clearRect(0, 0, room.width, room.height)
        const { top, mark } = drawBodies(bodies, active, matches, selected)
        context.globalAlpha = 1
        drawSectorLabels(frame)
        if (mark !== undefined) ringSelected(mark)
        if (focusRing !== undefined) ringFocus(focusRing)
        if (top !== undefined) lifted(top)
      }),
  }
})
