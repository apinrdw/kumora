// The map fitted to its area, as production's reads draw it: a sparse stock
// (BBCA) fills a 5120 px screen's map, and a dense one (GOTO), a holder and a
// custodian fit a 1280 px screen's with nothing cut off (spec
// apinrdw/kumora#1053, #1058).
import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"

import { fitted } from "@/components/investor-harbor/map-fit"
import {
  dotRadius,
  labelReach,
  labelScale,
  mapScene,
} from "@/components/investor-harbor/map-scene"
import { drawnGraph, onDemandOf } from "@/lib/investor-harbor-filters"
import { fitExtent, investorHarborLayout } from "@/lib/investor-harbor-layout"

import { viewOf } from "./reads/reads"

// The map's area beside the side panel, under the chip bar, and what lies
// over its top (use-map-canvas.ts).
const AT_5120 = { width: 3436, height: 1300 }
const AT_1280 = { width: 556, height: 550 }
const AT_1920 = { width: 1040, height: 900 }
const TOP = 60

// The read's map as the page first draws it, fitted to `size`: where its
// band discs, dots and names are on screen.
const drawnAt = (
  name: Parameters<typeof viewOf>[0],
  size: { width: number; height: number }
) =>
  Effect.gen(function* () {
    const { graph } = viewOf(name).focus ?? {}
    expect(graph).toBeDefined()
    if (graph === undefined) return yield* Effect.die(`${name} draws no map`)
    const hidden = new Set([
      ...(yield* onDemandOf(graph)),
      "off list" as const,
      "owner" as const,
    ])
    const shown = yield* drawnGraph(graph, hidden)
    const layout = yield* investorHarborLayout(graph)
    const resting = shown.nodes.filter(({ id }) => !shown.dormant.has(id))
    const extent = yield* fitExtent(layout, resting)
    const scene = yield* mapScene(graph, layout, shown)
    const { x, y, zoom } = yield* fitted(
      extent,
      size,
      { top: TOP },
      scene.nodes,
      new Map()
    )
    const scale = labelScale(zoom)
    const disc = Math.max(
      ...scene.rings.flatMap((ring) => (ring.fill ? [-ring.y * zoom] : []))
    )
    const dots = scene.nodes
      .filter((node) => !node.dormant)
      .map((node) => {
        const radius = dotRadius(node, zoom)
        return {
          id: node.id,
          left: x + node.x * zoom - radius,
          right: x + node.x * zoom + radius,
          top: y + node.y * zoom - radius,
          bottom: y + node.y * zoom + radius,
        }
      })
    // A name's box: a line's half height above its first line's middle, to
    // its last line's bottom.
    const names = scene.nodes
      .filter(
        (node) => node.labelled && !node.dormant && node.label !== node.code
      )
      .map((node) => {
        const { half, below } = Effect.runSync(
          labelReach({ ...node, lines: node.lines ?? [node.label] }, scale)
        )
        const middle = y + node.y * zoom + dotRadius(node, zoom) + 12 * scale
        return {
          id: node.id,
          left: x + node.x * zoom - half,
          right: x + node.x * zoom + half,
          top: middle - 8 * scale,
          bottom: middle + below + 8 * scale,
        }
      })
    return {
      scale,
      disc: {
        left: x - disc,
        right: x + disc,
        top: y - disc,
        bottom: y + disc,
      },
      dots,
      names,
    }
  })

type Box = { left: number; right: number; top: number; bottom: number }
const outside = (
  boxes: ReadonlyArray<Box & { id?: string }>,
  { width, height }: { width: number; height: number }
) =>
  boxes
    .filter(
      (box) =>
        box.left < -0.5 ||
        box.right > width + 0.5 ||
        box.top < TOP - 0.5 ||
        box.bottom > height + 0.5
    )
    .map((box) => box.id ?? "disc")

describe("the map fitted to its area", () => {
  it.effect(
    "fills a 5120 px screen's map with a sparse stock's rings, its names drawn larger",
    () =>
      Effect.gen(function* () {
        const { disc, names, scale } = yield* drawnAt("bbca", AT_5120)
        expect(outside([disc], AT_5120)).toEqual([])
        const height = AT_5120.height - TOP
        const width = AT_5120.width
        const filled = Math.max(
          (disc.bottom - disc.top) / height,
          (disc.right - disc.left) / width
        )
        expect(filled).toBeGreaterThan(0.97)
        expect(names.length).toBeGreaterThan(0)
        expect(scale).toBeGreaterThan(1.25)
        const small = yield* drawnAt("bbca", AT_1280)
        expect(small.scale).toBe(1)
      })
  )

  it.effect.each([
    ["a sparse stock", "bbca", AT_1280],
    ["a dense stock", "goto", AT_1280],
    ["a dense stock", "goto", AT_1920],
    ["a dense stock", "goto", AT_5120],
    ["a holder", "dwimuria", AT_1280],
    ["a custodian", "bcaSekuritas", AT_1280],
    ["a custodian", "bcaSekuritas", AT_5120],
  ] as const)(
    "draws %s's (%s) every dot, name and band in a %o map",
    ([, name, size]) =>
      Effect.gen(function* () {
        const { disc, dots, names } = yield* drawnAt(name, size)
        expect(outside([disc], size)).toEqual([])
        expect(outside(dots, size)).toEqual([])
        expect(outside(names, size)).toEqual([])
      })
  )

  it.effect(
    "keeps names at their size on a map zoomed out, and grows them no more than twice",
    () =>
      Effect.gen(function* () {
        expect([0.2, 1, 1.5, 2, 8].map(labelScale)).toEqual([1, 1, 1.5, 2, 2])
      })
  )
})
