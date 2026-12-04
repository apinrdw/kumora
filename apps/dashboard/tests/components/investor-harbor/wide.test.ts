import { describe, expect, test } from "vitest"

// Investor Harbor's files as written: Tailwind reads a class only as its
// literal text, so the wide screen's steps can't be imported, and wide.ts
// names each file that writes them (CODING_STANDARDS.md, "One definition
// per shared value").
const sources: Record<string, string> = import.meta.glob(
  "/src/components/investor-harbor/*.{ts,tsx}",
  { query: "?raw", import: "default", eager: true }
)

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1)

describe("The wide screen's steps", () => {
  test("are named in wide.ts by each file that writes them", () => {
    const wide = sources["/src/components/investor-harbor/wide.ts"] ?? ""
    const writers = Object.entries(sources)
      .filter(
        ([path, text]) =>
          !path.endsWith("/wide.ts") && /min-\[(150|225)rem\]:/.test(text)
      )
      .map(([path]) => nameOf(path))
    expect(writers.length).toBeGreaterThan(0)
    expect(writers.filter((name) => !wide.includes(name))).toEqual([])
  })
})
