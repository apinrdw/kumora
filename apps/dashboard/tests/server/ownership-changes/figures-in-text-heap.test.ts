// The most text the parse run reads from one attachment, all of it digits,
// looked through for a share figure in the heap a register report's parse is
// bounded to.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { MAX_ATTACHMENT_TEXT } from "@/server/ownership-changes/attachment-text"

import { inBoundedHeap, PARSE_HEAP_MIB } from "../holdings/bounded-heap.ts"

// Decision: a report's parse is bounded to fit 48 MiB of the Worker's heap
// (apps/dashboard/docs/adr/0045-a-holdings-parse-fits-a-bounded-heap.md)
const filled = (words: string) =>
  words.repeat(Math.floor(MAX_ATTACHMENT_TEXT / words.length))

describe("a share figure looked for in the most text", () => {
  for (const [shape, text, figure, posts] of [
    ["single digits", filled("1 "), 111, "found"],
    ["single digits without it", filled("1 "), 2, "missing"],
    ["different digits", filled("7 3 9 1 8 2 6 4 5 "), 5738, "missing"],
    ["groups of three", filled("123. "), 456, "missing"],
  ] as const)
    it.live(
      `fits the parse's heap: ${shape}`,
      () =>
        Effect.gen(function* () {
          assert.strictEqual(
            yield* inBoundedHeap(
              new URL("./figures-in-text-worker.ts", import.meta.url),
              { figure, text },
              PARSE_HEAP_MIB
            ),
            posts
          )
        }),
      { timeout: 30_000 }
    )
})
