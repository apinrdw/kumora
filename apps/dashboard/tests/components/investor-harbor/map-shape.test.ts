import { describe, expect, it } from "@effect/vitest"

import { edgeDistance, pointsOf } from "@/components/investor-harbor/map-shape"

describe("a dot's shape", () => {
  // Beside a dot of 10, at 45 degrees, and over it.
  const around = (shape: "circle" | "diamond" | "hexagon" | "triangle") =>
    [
      [0, 0],
      [13, 0],
      [0, -13],
      [7, 7],
      [9, 0],
    ].map(([x = 0, y = 0]) => edgeDistance(shape, x, y, 10))

  it("is as far as its nearest edge, less than 0 inside", () => {
    const circle = around("circle")
    expect(circle[0]).toBeCloseTo(-10)
    expect(circle[1]).toBeCloseTo(3)
    expect(circle[2]).toBeCloseTo(3)
    expect(circle[3]).toBeCloseTo(-0.1005, 3)
    expect(circle[4]).toBeCloseTo(-1)

    // A diamond reaches its radius along the axes, half of that between them.
    const diamond = around("diamond")
    expect(diamond[0]).toBeCloseTo(-7.0711, 3)
    expect(diamond[1]).toBeCloseTo(3)
    expect(diamond[2]).toBeCloseTo(3)
    expect(diamond[3]).toBeCloseTo(2.8284, 3)
    expect(diamond[4]).toBeCloseTo(-0.7071, 3)

    // A hexagon has a corner at its top and a flat side at its right.
    const hexagon = around("hexagon")
    expect(hexagon[0]).toBeCloseTo(-8.6603, 3)
    expect(hexagon[1]).toBeCloseTo(4.3397, 3)
    expect(hexagon[2]).toBeCloseTo(3)
    expect(hexagon[4]).toBeCloseTo(0.3397, 3)

    // A triangle has a corner at its top, and its sides half as far.
    const triangle = around("triangle")
    expect(triangle[0]).toBeCloseTo(-5)
    expect(triangle[2]).toBeCloseTo(3)
    expect(triangle[4]).toBeCloseTo(2.7942, 3)
  })

  it("has its corners at its radius", () => {
    expect(pointsOf("diamond", 10)).toBe("0,-10 10,0 0,10 -10,0")
    const corners = pointsOf("hexagon", 10)
      .split(" ")
      .map((corner) => corner.split(",").map(Number))
    expect(corners).toHaveLength(6)
    for (const [x = NaN, y = NaN] of corners)
      expect(Math.hypot(x, y)).toBeCloseTo(10, 2)
    expect(corners[0]).toEqual([0, -10])
  })
})
