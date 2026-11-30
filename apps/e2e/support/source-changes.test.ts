import { describe, expect, it } from "vitest"

import { changedBetween, warning } from "./source-changes"

const BEFORE = new Map([
  ["apps/a.ts", 1],
  ["apps/b.ts", 1],
  ["apps/c.ts", 1],
])

describe("changedBetween", () => {
  it("names the files written, added and removed", () => {
    const after = new Map([
      ["apps/a.ts", 1],
      ["apps/b.ts", 2],
      ["apps/d.ts", 1],
    ])
    expect(changedBetween(BEFORE, after)).toEqual([
      "apps/b.ts",
      "apps/c.ts",
      "apps/d.ts",
    ])
  })

  it("names nothing on a still tree", () => {
    expect(changedBetween(BEFORE, new Map(BEFORE))).toEqual([])
  })
})

describe("warning", () => {
  it("is absent on a still tree", () => {
    expect(warning([])).toBeUndefined()
  })

  it("names at most ten files and counts the rest", () => {
    const text = warning(Array.from({ length: 12 }, (_, i) => `apps/${i}.ts`))
    expect(text).toContain("apps/9.ts")
    expect(text).not.toContain("apps/10.ts")
    expect(text).toContain("and 2 more")
  })
})
