// Where the bubbles' tooltip shows. ui-sdk flips a popup to the other side but
// moves it in along that side only, so a phone, with no room at either side of
// a bubble, cut it off.
import { Effect } from "effect"

interface Size {
  readonly width: number
  readonly height: number
}

// The gap to the bubble, and to the edges of the screen.
const OFFSET = 8
const EDGE = 8

const within = (value: number, least: number, most: number) =>
  Effect.succeed(Math.max(least, Math.min(value, most)))

// The top left corner of a `tip` beside a bubble's circle: right of it, else
// left, above or below, wherever it fits on the `screen`. Where it fits nowhere,
// over the bubble, from the roomier of its two sides.
export const tipPlace = Effect.fnUntraced(function* (
  circle: { readonly x: number; readonly y: number; readonly r: number },
  tip: Size,
  screen: Size & { readonly x: number; readonly y: number }
) {
  const leastX = screen.x + EDGE
  const mostX = screen.x + screen.width - EDGE - tip.width
  const leastY = screen.y + EDGE
  const mostY = screen.y + screen.height - EDGE - tip.height
  const off = circle.r + OFFSET
  const x = circle.x - tip.width / 2
  const y = circle.y - tip.height / 2
  const right = circle.x + off
  const left = circle.x - off - tip.width
  const above = circle.y - off - tip.height
  const below = circle.y + off
  const roomier = right - mostX <= leastX - left ? right : left
  const at = [
    { x: right, y },
    { x: left, y },
  ].find((side) => side.x >= leastX && side.x <= mostX) ??
    [
      { x, y: above },
      { x, y: below },
    ].find((side) => side.y >= leastY && side.y <= mostY) ?? { x: roomier, y }
  return {
    x: yield* within(at.x, leastX, mostX),
    y: yield* within(at.y, leastY, mostY),
  }
})
