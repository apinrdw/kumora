// The text our PDF reader (../holdings/pdf.ts) finds in an attachment, as the
// probe's rules and Workers AI read it (docs/research/xai-ownership-changes/
// extract-text.mts.txt): each page's runs grouped into lines from the top
// down, and from the left in a line, two spaces between runs. The lines keep
// their runs' places, by which the forms' rules tell a table's columns apart.
import { Effect } from "effect"

import type { TextRun } from "../holdings/pdf-content.ts"
import { openPdf } from "../holdings/pdf.ts"

// The line between two pages, blank lines around it, as the probe sent
// Workers AI.
const PAGE_BREAK = "\n\n--- page ---\n\n"

// Runs this close in height are one line.
const SAME_LINE = 1

// Fewer characters than this is no text: a scan's reader text is its
// producer's stamp at most, ~50 characters in the probe's.
const MIN_TEXT = 100

/** A line of an attachment: its page, height, runs from the left, and text. */
export interface TextLine {
  // From 0.
  readonly page: number
  readonly y: number
  readonly runs: ReadonlyArray<TextRun>
  // The runs' text, trimmed, two spaces apart.
  readonly text: string
}

/** An attachment's text, and its lines, top down a page, page after page. */
export interface AttachmentText {
  readonly text: string
  readonly lines: ReadonlyArray<TextLine>
}

const linesOf = Effect.fnUntraced(function* (
  page: number,
  runs: ReadonlyArray<TextRun>
) {
  const sorted = [...runs].sort((a, b) =>
    Math.abs(a.y - b.y) <= SAME_LINE ? a.x - b.x : b.y - a.y
  )
  const lines: Array<{ y: number; runs: Array<TextRun> }> = []
  for (const run of sorted) {
    const last = lines.at(-1)
    if (last !== undefined && Math.abs(last.y - run.y) <= SAME_LINE)
      last.runs.push(run)
    else lines.push({ y: run.y, runs: [run] })
  }
  return lines.flatMap(({ y, runs: inLine }): Array<TextLine> => {
    const shown = inLine.filter(({ text }) => text.trim() !== "")
    return shown.length === 0
      ? []
      : [
          {
            page,
            y,
            runs: shown,
            text: shown.map(({ text }) => text.trim()).join("  "),
          },
        ]
  })
})

// The text of `bytes` and its lines; undefined when the reader finds none to
// speak of, as in a scan, or can't open the file.
export const attachmentText = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const pages = yield* Effect.gen(function* () {
    const pdf = yield* openPdf(bytes)
    const read: Array<ReadonlyArray<TextLine>> = []
    for (let index = 0; index < pdf.pages; index++)
      read.push(yield* linesOf(index, (yield* pdf.page(index)).runs))
    return read
  }).pipe(
    Effect.orElseSucceed((): ReadonlyArray<ReadonlyArray<TextLine>> => [])
  )
  const text = pages
    .map((lines) => lines.map((line) => line.text).join("\n"))
    .join(PAGE_BREAK)
  return text.replaceAll(/\s/g, "").length < MIN_TEXT
    ? undefined
    : ({ text, lines: pages.flat() } satisfies AttachmentText)
})
