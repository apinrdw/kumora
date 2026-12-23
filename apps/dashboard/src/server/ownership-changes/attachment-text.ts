// The text our PDF reader (../holdings/pdf.ts) finds in an attachment, as the
// probe's rules and Workers AI read it (docs/research/xai-ownership-changes/
// extract-text.mts.txt): each page's runs grouped into lines from the top
// down, and from the left in a line, two spaces between runs. The lines keep
// their runs' places, by which the forms' rules tell a table's columns apart.
import { Effect, Schema } from "effect"

import type { TextRun } from "../holdings/pdf-content.ts"
import { openPdf } from "../holdings/pdf.ts"

// Why our reader can't read an attachment: its own reason, or the text's
// most past.
class AttachmentUnreadable extends Schema.TaggedError<AttachmentUnreadable>()(
  "AttachmentUnreadable",
  { message: Schema.String }
) {}

// The line between two pages, blank lines around it, as the probe sent
// Workers AI.
const PAGE_BREAK = "\n\n--- page ---\n\n"

// Runs this close in height are one line.
const SAME_LINE = 1

// The most text one attachment holds, over all its pages. Our reader bounds
// a page alone (pdf-content.ts), and a file can repeat a page's worth 100
// times. The largest of 150 real attachments, 62 AKSes forms, 50 e-reporting
// forms and 38 files of the probe's disclosures, has 1,465 runs and 11,192
// characters, on 10 pages: the most is ten times theirs.
// Decision: a report's parse is bounded to fit 48 MiB of the Worker's heap
// (apps/dashboard/docs/adr/0045-a-holdings-parse-fits-a-bounded-heap.md)
export const MAX_ATTACHMENT_RUNS = 15_000
export const MAX_ATTACHMENT_TEXT = 120_000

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
// speak of, as in a scan. Fails, saying why, when the reader can't open it
// or it holds more text than the most.
export const attachmentText = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const pdf = yield* openPdf(bytes).pipe(
    Effect.mapError(({ message }) => new AttachmentUnreadable({ message }))
  )
  const pages: Array<ReadonlyArray<TextLine>> = []
  let runs = 0
  let characters = 0
  for (let index = 0; index < pdf.pages; index++) {
    const page = yield* pdf
      .page(index)
      .pipe(
        Effect.mapError(({ message }) => new AttachmentUnreadable({ message }))
      )
    runs += page.runs.length
    for (const { text } of page.runs) characters += text.length
    if (runs > MAX_ATTACHMENT_RUNS)
      return yield* new AttachmentUnreadable({
        message: `The PDF draws over ${MAX_ATTACHMENT_RUNS.toLocaleString("en-US")} runs of text`,
      })
    if (characters > MAX_ATTACHMENT_TEXT)
      return yield* new AttachmentUnreadable({
        message: `The PDF draws over ${MAX_ATTACHMENT_TEXT.toLocaleString("en-US")} characters of text`,
      })
    pages.push(yield* linesOf(index, page.runs))
  }
  const text = pages
    .map((lines) => lines.map((line) => line.text).join("\n"))
    .join(PAGE_BREAK)
  return text.replaceAll(/\s/g, "").length < MIN_TEXT
    ? undefined
    : ({ text, lines: pages.flat() } satisfies AttachmentText)
})
