// The largest holders-above-5% list the parse takes as a PDF, and files made
// to take the most memory under its reader's caps.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { MAX_ROWS } from "@/server/holdings/above-5"
import { ABOVE_5_PDF } from "@/server/holdings/above-5-pdf"
import { MAX_PAGE_TEXT, MAX_RUNS } from "@/server/holdings/pdf-content"

import { FONT, type ListHolder, listPdf } from "./above-5-pdf-of.ts"
import { PARSE_HEAP_MIB, parseInBoundedHeap } from "./bounded-heap.ts"
import {
  packedPdfOfObjects,
  pdfOf,
  pdfOfObjects,
  streamObject,
} from "./pdf-of.ts"

const NAME = "ABCDEFGHIJKLMNO ".repeat(16).trimEnd().padEnd(256, "Z")
const HOLDERS_A_STOCK = 8

// The worker parses its list as of 30 Oct 2026, the day after 29 Oct.
const largest = (rows: number) =>
  listPdf({
    date: "2026-10-30",
    previousDay: "2026-10-29",
    rowsAPage: 100,
    size: 0.5,
    holders: Array.from({ length: rows }, (_, index): ListHolder => ({
      stock: `S${Math.floor(index / HOLDERS_A_STOCK)}`,
      name: NAME,
      previous: ["30,000,000", "30.00"],
      now: ["30,000,001", "30.00"],
      accounts: [
        {
          custodian: NAME,
          name: NAME,
          shares: ["30,000,000", "30,000,001", "1"],
        },
      ],
    })),
  })

const LETTER = "BT 1 0 0 1 10 10 Tm /F1 8 Tf (Surat) Tj ET"
const NO_BORDERS = "Page 2's table has 0 column borders, not 19"

const SHAPES: ReadonlyArray<{
  readonly shape: string
  readonly file: () => Effect.Effect<Uint8Array>
  readonly posts: string
}> = [
  {
    shape: `${MAX_ROWS} rows of 256-character names`,
    file: () => largest(MAX_ROWS),
    posts: `Parsed ${MAX_ROWS / HOLDERS_A_STOCK} stocks`,
  },
  {
    shape: "one row more",
    file: () => largest(MAX_ROWS + 1),
    posts: "The report lists more than 8,000 rows",
  },
  {
    shape: "a page of the most words",
    file: () =>
      Effect.succeed(
        pdfOf(
          [LETTER, "BT 1 0 0 1 10 10 Tm /F1 8 Tf (A ) Tj ET ".repeat(MAX_RUNS)],
          FONT
        )
      ),
    posts: NO_BORDERS,
  },
  {
    shape: "a page of the most text",
    file: () =>
      Effect.succeed(
        pdfOf(
          [
            LETTER,
            `BT 1 0 0 1 10 10 Tm /F1 8 Tf (${"A".repeat(MAX_PAGE_TEXT)}) Tj ET`,
          ],
          FONT
        )
      ),
    posts: NO_BORDERS,
  },
  {
    shape: "as many objects as its bytes take, in a table",
    file: () =>
      Effect.succeed(
        pdfOfObjects([
          "<</Type/Catalog/Pages 2 0 R>>",
          "<</Type/Pages/Kids[]/Count 0>>",
          ...Array.from({ length: 90_000 }, () => ""),
        ])
      ),
    posts: "The PDF has no page after its letter",
  },
  {
    shape: "as many objects as one stream takes",
    file: () =>
      Effect.succeed(
        packedPdfOfObjects([
          "<</Type/Catalog/Pages 2 0 R>>",
          "<</Type/Pages/Kids[]/Count 0>>",
          ...Array.from({ length: 60_000 }, () => "1"),
        ])
      ),
    posts: "The PDF has no page after its letter",
  },
  {
    shape: "a page that inflates past a stream's most",
    file: () =>
      Effect.succeed(
        pdfOf([LETTER, " ".repeat(64 * ABOVE_5_PDF.maxStreamBytes)], FONT)
      ),
    posts: `A stream of the PDF inflates past ${ABOVE_5_PDF.maxStreamBytes} bytes`,
  },
  {
    shape: "a file of one array of names",
    file: () =>
      Effect.succeed(
        pdfOfObjects([
          `<</Type/Catalog/Pages 2 0 R/Filler [${"/a".repeat(2_000_000)}]>>`,
          "<</Type/Pages/Kids[]/Count 0>>",
          streamObject(""),
        ])
      ),
    posts: "The PDF is malformed",
  },
]

describe(`the largest above-5% list's PDF, parsed in ${PARSE_HEAP_MIB} MiB of heap`, () => {
  for (const { shape, file, posts } of SHAPES)
    it.effect(
      shape,
      () =>
        Effect.gen(function* () {
          assert.strictEqual(
            yield* parseInBoundedHeap("above-5", yield* file()),
            posts
          )
        }),
      { timeout: 60_000 }
    )
})
