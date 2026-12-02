// The shapes of Investor Harbor's dots. A dot's radius is how far it reaches
// from its centre, whatever its shape, so a layout that keeps two dots' radii
// apart keeps their corners apart: a square's rounded corners reach about it.

export type Shape = "circle" | "square" | "diamond" | "triangle"
type Cornered = Exclude<Shape, "circle" | "square">

const CORNERS: Record<Cornered, number> = {
  diamond: 4,
  triangle: 3,
}

// A square's half side, and its corners' radius, as parts of its dot's
// radius: its rounded corners reach 1.05 of it. Each corner's arc is drawn in
// so many steps.
const SQUARE_HALF = 0.8
const SQUARE_ROUND = 0.2
const ARC_STEPS = 4

// Plain functions: a frame asks `pointsOf` of each Off list dot, and a move of
// the mouse `edgeDistance` of every dot, 3,000 in 0.3 ms against 0.8 with an
// Effect each (Node).

// `+ 0`: no -0.
const rounded = (along: number) => Math.round(along * 1e3) / 1e3 + 0

// A rounded square's outline at `radius`, clockwise from its top right.
const squarePoints = (radius: number) => {
  const inner = (SQUARE_HALF - SQUARE_ROUND) * radius
  const round = SQUARE_ROUND * radius
  const corners = [
    [inner, -inner],
    [inner, inner],
    [-inner, inner],
    [-inner, -inner],
  ] as const
  return corners
    .flatMap(([x, y], at) =>
      Array.from({ length: ARC_STEPS + 1 }, (_, step) => {
        const turn = ((at - 1 + step / ARC_STEPS) * Math.PI) / 2
        return `${rounded(x + round * Math.cos(turn))},${rounded(y + round * Math.sin(turn))}`
      })
    )
    .join(" ")
}

// A dot's outline at `radius` as a polygon's `points`: a cornered shape's
// corners clockwise from its top, or a rounded square's.
export const pointsOf = (shape: Exclude<Shape, "circle">, radius: number) =>
  shape === "square"
    ? squarePoints(radius)
    : Array.from({ length: CORNERS[shape] }, (_, at) => {
        const turn = (at * 2 * Math.PI) / CORNERS[shape]
        return `${rounded(Math.sin(turn) * radius)},${rounded(-Math.cos(turn) * radius)}`
      }).join(" ")

// How far (x, y) from a square's centre is from its rounded edge.
const squareDistance = (x: number, y: number, radius: number) => {
  const round = SQUARE_ROUND * radius
  const inner = SQUARE_HALF * radius - round
  const qx = Math.abs(x) - inner
  const qy = Math.abs(y) - inner
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    round
  )
}

// How far (x, y) from a dot's centre is from its edge, less than 0 inside it.
export const edgeDistance = (
  shape: Shape,
  x: number,
  y: number,
  radius: number
) => {
  const away = Math.hypot(x, y)
  if (shape === "circle") return away - radius
  if (shape === "square") return squareDistance(x, y, radius)
  // Turned until it is off the middle of a side, which then faces right.
  const half = Math.PI / CORNERS[shape]
  const turn = Math.atan2(x, -y) - half
  const off = turn - 2 * half * Math.round(turn / (2 * half))
  const out = away * Math.cos(off) - radius * Math.cos(half)
  if (out <= 0) return out
  const past = Math.abs(away * Math.sin(off)) - radius * Math.sin(half)
  return past <= 0 ? out : Math.hypot(out, past)
}
