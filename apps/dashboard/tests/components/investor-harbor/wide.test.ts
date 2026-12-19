import { describe, expect, test } from "vitest"

// Investor Harbor's files as written: Tailwind reads a class only as its
// literal text, so the wide screen's step is written whole in wide.ts alone
// (CODING_STANDARDS.md, "One definition per shared value").
const sources: Record<string, string> = import.meta.glob(
  "/src/components/investor-harbor/*.{ts,tsx}",
  { query: "?raw", import: "default", eager: true }
)

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1)

describe("The wide screen's step", () => {
  test("is written in wide.ts alone", () => {
    const writers = Object.entries(sources)
      .filter(([, text]) => /(?<!@)min-\[\d+rem\]:/.test(text))
      .map(([path]) => nameOf(path))
    expect(writers).toEqual(["wide.ts"])
  })

  test("is written in rem, as is every breakpoint", () => {
    const inPx = Object.entries(sources)
      .filter(([, text]) => /(min|max)-\[[\d.]+px\]:/.test(text))
      .map(([path]) => nameOf(path))
    expect(inPx).toEqual([])
  })
})
