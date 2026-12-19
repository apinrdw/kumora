// The Broker inventory chart's line tags (spec apinrdw/kumora#938, "Line
// tags on the net axis"): each plotted line's tag sits on the right net axis
// at its last visible value, `AK [F] +2.37K`, and tags that would overlap
// are pushed apart.
import { Effect } from "effect"

import { type Line, lineName } from "@/lib/broker-inventory"
import { compact, sign } from "@/lib/format"

/**
 * The chart's axis type, px: its axes' labels and the lines' tags, no
 * smaller than 11.5 so they read on a 5120 px screen.
 */
export const AXIS_FONT_SIZE = 12

/**
 * How tall, in px, Lightweight Charts 5.2.1 draws a line's tag on the net
 * axis at `ratio` device pixels a px: the axis type with 2.5/12 of it
 * padding above and below (dist/lightweight-charts.development.mjs:312) and
 * 2/12 more for a primitive's label (:3285), rounded to device pixels and
 * made even or odd as its tick is (:874-877). 21 px at a ratio of 1 and at 2.
 */
export const lineTagHeight = (ratio: number) =>
  Effect.sync(() => {
    const tall = AXIS_FONT_SIZE * (1 + (2 * (2.5 + 2)) / 12)
    const tick = Math.max(1, Math.floor(ratio))
    const pixels = Math.round(tall * ratio)
    return (pixels % 2 === tick % 2 ? pixels : pixels + 1) / ratio
  })

/** +2.37K, −350: a net keeps its sign, as balances do. */
export const signedNet = Effect.fnUntraced(function* (net: number) {
  return `${yield* sign(net)}${(yield* compact(net)).replace(" ", "")}`
})

/** AK [F] +2.37K, YP −350 */
export const lineTag = Effect.fnUntraced(function* (
  line: Pick<Line, "broker" | "investorType">,
  net: number
) {
  return `${yield* lineName(line)} ${yield* signedNet(net)}`
})

// A run of tags a gap apart, from `start`, holding these tags' indexes.
interface Stack {
  readonly tags: Array<number>
  start: number
}

/**
 * Each tag's y, in the order given, no two closer than `gap`: a run of tags
 * that would overlap is spread a gap apart each around their mean, and kept
 * between `top` and `bottom` with half a gap to spare. A run too long for the
 * axis starts at its top and runs past its bottom.
 */
export const pushApart = (
  ys: ReadonlyArray<number>,
  { gap, top, bottom }: { gap: number; top: number; bottom: number }
) =>
  Effect.sync(() => {
    const [least, most] = [top + gap / 2, bottom - gap / 2]
    const place = (stack: Stack) => {
      const mean =
        stack.tags.reduce((sum, tag) => sum + (ys[tag] ?? 0), 0) /
        stack.tags.length
      const length = (stack.tags.length - 1) * gap
      stack.start = Math.max(least, Math.min(most - length, mean - length / 2))
    }
    const order = ys
      .map((_, tag) => tag)
      .sort((a, b) => (ys[a] ?? 0) - (ys[b] ?? 0))
    const stacks: Array<Stack> = []
    for (const tag of order) {
      const stack: Stack = { tags: [tag], start: 0 }
      place(stack)
      stacks.push(stack)
      for (;;) {
        const [above, below] = [stacks.at(-2), stacks.at(-1)]
        if (
          above === undefined ||
          below === undefined ||
          above.start + above.tags.length * gap <= below.start
        )
          break
        stacks.pop()
        above.tags.push(...below.tags)
        place(above)
      }
    }
    const placed: Array<number> = []
    for (const { tags, start } of stacks)
      tags.forEach((tag, at) => {
        placed[tag] = start + at * gap
      })
    return placed
  })

/**
 * Each label's column and y, in the order given, no two in a column closer
 * than `gap` and every one between `top` and `bottom`: as many columns as it
 * takes for each to hold its labels, dealt to them in order of y so each
 * column's sit near their own, and each column's pushed apart.
 */
export const stackApart = Effect.fnUntraced(function* (
  ys: ReadonlyArray<number>,
  bounds: { gap: number; top: number; bottom: number }
) {
  const holds = Math.max(
    1,
    Math.floor((bounds.bottom - bounds.top) / bounds.gap)
  )
  const columns = Math.max(1, Math.ceil(ys.length / holds))
  const order = ys
    .map((_, label) => label)
    .sort((a, b) => (ys[a] ?? 0) - (ys[b] ?? 0))
  const placed: Array<{ column: number; y: number }> = []
  for (let column = 0; column < columns; column++) {
    const dealt = order.filter((_, at) => at % columns === column)
    const apart = yield* pushApart(
      dealt.map((label) => ys[label] ?? 0),
      bounds
    )
    dealt.forEach((label, at) => {
      placed[label] = { column, y: apart[at] ?? 0 }
    })
  }
  return placed
})
