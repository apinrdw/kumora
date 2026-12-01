// The largest register reports the reader takes, and files made to take the
// most memory under its caps.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { MAX_PDF_BYTES, MAX_STREAM_BYTES } from "@/server/holdings/pdf"
import {
  MAX_PAGE_TEXT,
  MAX_RULES,
  MAX_RUNS,
} from "@/server/holdings/pdf-content"
import {
  MAX_OWNER_ROWS,
  MAX_TEXT_LENGTH,
} from "@/server/holdings/register-report"

import { inBoundedHeap, PARSE_HEAP_MIB } from "./bounded-heap.ts"
import { pdfOf, pdfOfObjects, streamObject } from "./pdf-of.ts"

const text = (x: number, y: number, words: string, size = 8) =>
  `BT 1 0 0 1 ${x} ${y} Tm /F1 ${size} Tf (${words}) Tj ET\n`

const SENTENCE = text(
  10,
  900,
  "Laporan Bulanan Registrasi Pemegang Efek yang berakhir pada akhir bulan Oktober - 2026"
)
const HEADING = text(
  10,
  880,
  "Pemilik manfaat \\(pengendali tingkat individu\\) yang terdiri dari satu pihak atau kelompok yang terorganisasi dari Contoh Tbk"
)
const END = text(10, 5, "* Persentase Kepemilikan,")

const EDGES = [10, 100, 200, 300, 400, 500, 600]
const LABELS = [
  "Nomor",
  "Nama Pemilik Manfaat",
  "Alamat",
  "Pemegang Saham Langsung Perseroan",
  "Nama Pemegang Saham Langsung",
  "% Kepemilikan Saham*",
]

// A table row of `cells` between y `top` and `bottom`, its borders drawn, in a
// size that fits the longest text in its cell.
const row = (top: number, bottom: number, cells: ReadonlyArray<string>) =>
  [
    ...EDGES.map((x) => `${x} ${bottom} m ${x} ${top} l S\n`),
    ...[top, bottom].map((y) => `10 ${y} m 600 ${y} l S\n`),
    ...cells.map((words, column) =>
      text((EDGES[column] ?? 0) + 5, (top + bottom) / 2, words, 0.4)
    ),
  ].join("")

const ROWS_A_PAGE = 50
const LONGEST = "AB ".repeat(MAX_TEXT_LENGTH / 2).slice(0, MAX_TEXT_LENGTH)

// Pages of a table of `rows` rows, every text at its longest.
const tablePages = (rows: number) =>
  Array.from({ length: Math.ceil(rows / ROWS_A_PAGE) }, (_, page) =>
    [
      row(870, 850, LABELS),
      ...Array.from(
        { length: Math.min(ROWS_A_PAGE, rows - page * ROWS_A_PAGE) },
        (_row, index) =>
          row(850 - 16 * index, 834 - 16 * index, [
            String(page * ROWS_A_PAGE + index + 1),
            LONGEST,
            LONGEST,
            "Tidak",
            LONGEST,
            "41,096 %",
          ])
      ),
    ].join("")
  )

const table = (rows: number) => {
  const pages = tablePages(rows)
  return pdfOf(
    pages.map(
      (page, index) =>
        (index === 0 ? SENTENCE + HEADING : "") +
        page +
        (index === pages.length - 1 ? END : "")
    )
  )
}

// `unit`, as often as a stream takes.
const stream = (unit: string, head = "") =>
  head + unit.repeat(Math.floor((MAX_STREAM_BYTES - head.length) / unit.length))

// `unit` as one object of a file at its largest.
const objectOf = (unit: string, open: string, close: string) =>
  pdfOfObjects([
    `<</Type/Catalog/Pages 2 0 R/Filler ${open}${unit.repeat(Math.floor((MAX_PDF_BYTES - 4096) / unit.length))}${close}>>`,
    "<</Type/Pages/Kids[]/Count 0>>",
  ])

// A font whose ToUnicode map is `map`, shown on one page.
const mapped = (map: string) =>
  pdfOfObjects([
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/Contents 6 0 R/Resources<</Font<</F1 4 0 R>>>>>>",
    "<</Type/Font/Subtype/Type0/Encoding/Identity-H/ToUnicode 5 0 R>>",
    streamObject(map),
    streamObject("BT /F1 8 Tf <0041> Tj ET"),
  ])

const MALFORMED = "The PDF is malformed"
const PAGE_MALFORMED = "A page of the PDF is malformed"
const TOO_MUCH = "A page of the PDF draws more than the reader takes"

const SHAPES: ReadonlyArray<{
  readonly shape: string
  readonly file: () => Uint8Array
  readonly posts: string
}> = [
  {
    shape: `${MAX_OWNER_ROWS} rows of ${MAX_TEXT_LENGTH}-character texts`,
    file: () => table(MAX_OWNER_ROWS),
    posts: `Read ${MAX_OWNER_ROWS} rows`,
  },
  {
    shape: "one row more",
    file: () => table(MAX_OWNER_ROWS + 1),
    posts: `The ultimate-beneficial-owner table has over ${MAX_OWNER_ROWS} rows`,
  },
  {
    shape: "8 pages, each drawing the most runs",
    file: () =>
      pdfOf(
        Array.from({ length: 8 }, () => text(10, 10, "A").repeat(MAX_RUNS))
      ),
    posts: "Other",
  },
  {
    shape: "a page drawing the most lines",
    file: () => pdfOf(["0 0 m 9 0 l S\n".repeat(MAX_RULES)]),
    posts: "Other",
  },
  {
    shape: "a page drawing the most text",
    file: () => pdfOf([text(10, 10, "A".repeat(MAX_PAGE_TEXT))]),
    posts: "Other",
  },
  {
    shape: "a page of text past it",
    file: () => pdfOf([stream("(AAAA)Tj ", "BT /F1 8 Tf ")]),
    posts: TOO_MUCH,
  },
  {
    shape: "a page of lines past it, on one path",
    file: () => pdfOf([stream("9 0 l ", "0 0 m ")]),
    posts: TOO_MUCH,
  },
  {
    shape: "a page of one string as long as a stream",
    file: () => pdfOf([stream("A", "BT /F1 8 Tf (")]),
    posts: PAGE_MALFORMED,
  },
  {
    shape: "a page of one word as long as a stream",
    file: () => pdfOf([stream("A")]),
    posts: PAGE_MALFORMED,
  },
  {
    shape: "a page of one array of empty dictionaries",
    file: () => pdfOf([stream("<<>>", "[")]),
    posts: PAGE_MALFORMED,
  },
  {
    shape: "a page of arrays in arrays",
    file: () => pdfOf([stream("[")]),
    posts: PAGE_MALFORMED,
  },
  {
    shape: "a page that inflates past a stream's most",
    file: () => pdfOf([" ".repeat(64 * MAX_STREAM_BYTES)]),
    posts: `A stream of the PDF inflates past ${MAX_STREAM_BYTES} bytes`,
  },
  {
    shape: "pages that inflate past a file's most",
    file: () => pdfOf(Array.from({ length: 9 }, () => stream(" "))),
    posts: "A stream of the PDF inflates past 0 bytes",
  },
  {
    shape: "a font that maps codes over and over",
    file: () =>
      mapped(
        `1 beginbfrange ${stream("<0000><0fff><0041>").slice(0, -64)} endbfrange`
      ),
    posts: MALFORMED,
  },
  {
    shape: "a font that maps every code",
    file: () => mapped("1 beginbfrange <0000><ffff><0041> endbfrange"),
    posts: "A font of the PDF maps its codes in a way the reader doesn't know",
  },
  {
    shape: "a file of one array of names",
    file: () => objectOf("/a", "[", "]"),
    posts: MALFORMED,
  },
  {
    shape: "a file of one dictionary",
    file: () => objectOf("/a 1 ", "<<", ">>"),
    posts: MALFORMED,
  },
]

describe(`the largest register report, read in ${PARSE_HEAP_MIB} MiB of heap`, () => {
  for (const { shape, file, posts } of SHAPES)
    it.effect(
      shape,
      () =>
        Effect.gen(function* () {
          assert.strictEqual(
            yield* inBoundedHeap(
              new URL("./register-report-worker.ts", import.meta.url),
              { bytes: file() },
              PARSE_HEAP_MIB
            ),
            posts
          )
        }),
      { timeout: 30_000 }
    )
})
