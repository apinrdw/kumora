// The Broker inventory chart's line tags (spec apinrdw/kumora#938, "Line
// tags on the net axis"): each plotted line's tag sits on the left net axis
// at its last visible value, `AK [F] +2.37K`, and tags that would overlap
// are pushed apart.
import { Effect } from "effect"

import { type Line, lineName } from "@/lib/broker-inventory"
import { compact, sign } from "@/lib/format"

/**
 * A tag against an axis is this many px tall, 11 px type and its padding:
 * a line's on the net axis and an Avg line's label on the price axis.
 */
export const TAG_HEIGHT = 17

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
