// The most text the parse run reads from one attachment, and files made to
// hold more under the reader's caps on a page, read in the heap a register
// report's parse is bounded to.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import {
  MAX_ATTACHMENT_RUNS,
  MAX_ATTACHMENT_TEXT,
} from "@/server/ownership-changes/attachment-text"

import { inBoundedHeap, PARSE_HEAP_MIB } from "../holdings/bounded-heap.ts"
import { pdfOf, pdfOfObjects, streamObject } from "../holdings/pdf-of.ts"

// `count` runs of `words`, each a line of its own.
const runs = (count: number, words: string) =>
  Array.from(
    { length: count },
    (_, at) => `BT 1 0 0 1 10 ${2 * at} Tm /F1 8 Tf (${words}) Tj ET\n`
  ).join("")

// Pages that all draw one stream.
const sharing = (pages: number, content: string) =>
  pdfOfObjects([
    "<</Type/Catalog/Pages 2 0 R>>",
    `<</Type/Pages/Kids[${Array.from({ length: pages }, (_, at) => `${at + 5} 0 R`).join(" ")}]/Count ${pages}>>`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>",
    streamObject(content),
    ...Array.from(
      { length: pages },
      () =>
        "<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F1 3 0 R>>>>>>"
    ),
  ])

// The longest runs a file of `count` runs takes within the text's most.
const longest = (count: number) =>
  "A".repeat(Math.floor(MAX_ATTACHMENT_TEXT / count))

const TOO_MANY_RUNS = `The PDF draws over ${MAX_ATTACHMENT_RUNS.toLocaleString("en-US")} runs of text`
const TOO_MUCH_TEXT = `The PDF draws over ${MAX_ATTACHMENT_TEXT.toLocaleString("en-US")} characters of text`

const SHAPES: ReadonlyArray<{
  readonly shape: string
  readonly file: () => Uint8Array
  readonly posts: string
}> = [
  {
    shape: "Codex's probe: 100 pages sharing a stream of 2,500 runs",
    file: () => sharing(100, runs(2500, "AAAAAAAA")),
    posts: TOO_MANY_RUNS,
  },
  {
    shape: "the most runs, over two pages, the most text among them",
    file: () =>
      pdfOf(
        Array.from({ length: 2 }, () =>
          runs(MAX_ATTACHMENT_RUNS / 2, longest(MAX_ATTACHMENT_RUNS))
        )
      ),
    posts: `${MAX_ATTACHMENT_RUNS} lines, another layout`,
  },
  {
    shape: "one run more",
    file: () =>
      pdfOf([
        runs(MAX_ATTACHMENT_RUNS / 2, "A"),
        runs(MAX_ATTACHMENT_RUNS / 2 + 1, "A"),
      ]),
    posts: TOO_MANY_RUNS,
  },
  {
    shape: "the most text, in one run",
    file: () => pdfOf([runs(1, longest(1))]),
    posts: "1 lines, another layout",
  },
  {
    shape: "one character more",
    file: () => pdfOf([runs(1, "A"), runs(1, longest(1))]),
    posts: TOO_MUCH_TEXT,
  },
]

describe(`the largest attachment, read in ${PARSE_HEAP_MIB} MiB of heap`, () => {
  for (const { shape, file, posts } of SHAPES)
    it.effect(
      shape,
      () =>
        Effect.gen(function* () {
          assert.strictEqual(
            yield* inBoundedHeap(
              new URL("./attachment-text-worker.ts", import.meta.url),
              { bytes: file() },
              PARSE_HEAP_MIB
            ),
            posts
          )
        }),
      { timeout: 30_000 }
    )
})
