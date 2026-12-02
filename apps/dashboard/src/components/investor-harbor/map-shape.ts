// The shapes of Investor Harbor's dots. A dot's radius is how far it reaches
// from its centre, whatever its shape, so a layout that keeps two dots' radii
// apart keeps their corners apart.

export type Shape = "circle" | "diamond" | "hexagon" | "triangle"
type Cornered = Exclude<Shape, "circle">

const CORNERS: Record<Cornered, number> = {
  diamond: 4,
  hexagon: 6,
  triangle: 3,
}

// Plain functions: a frame asks `pointsOf` of each Off list dot, and a move of
// the mouse `edgeDistance` of every dot, 3,000 in 0.3 ms against 0.8 with an
// Effect each (Node).

// A dot's corners at `radius`, clockwise from its top, as a polygon's `points`.
export const pointsOf = (shape: Cornered, radius: number) =>
  Array.from({ length: CORNERS[shape] }, (_, at) => {
    const turn = (at * 2 * Math.PI) / CORNERS[shape]
    // `+ 0`: no -0.
    const on = (along: number) => Math.round(along * radius * 1e3) / 1e3 + 0
    return `${on(Math.sin(turn))},${on(-Math.cos(turn))}`
  }).join(" ")

// How far (x, y) from a dot's centre is from its edge, less than 0 inside it.
export const edgeDistance = (
  shape: Shape,
  x: number,
  y: number,
  radius: number
) => {
  const away = Math.hypot(x, y)
  if (shape === "circle") return away - radius
  // Turned until it is off the middle of a side, which then faces right.
  const half = Math.PI / CORNERS[shape]
  const turn = Math.atan2(x, -y) - half
  const off = turn - 2 * half * Math.round(turn / (2 * half))
  const out = away * Math.cos(off) - radius * Math.cos(half)
  if (out <= 0) return out
  const past = Math.abs(away * Math.sin(off)) - radius * Math.sin(half)
  return past <= 0 ? out : Math.hypot(out, past)
}
