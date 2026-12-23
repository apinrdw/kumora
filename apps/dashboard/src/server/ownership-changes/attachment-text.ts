// The text our PDF reader (../holdings/pdf.ts) finds in an attachment, as the
// probe's rules and Workers AI read it (docs/research/xai-ownership-changes/
// extract-text.mts.txt): each page's runs grouped into lines from the top
// down, and from the left in a line, two spaces between runs.
import { Effect } from "effect"

import type { TextRun } from "../holdings/pdf-content.ts"
import { openPdf } from "../holdings/pdf.ts"

// The line between two pages, blank lines around it, as the probe sent
// Workers AI.
export const PAGE_MARK = "--- page ---"
const PAGE_BREAK = `\n\n${PAGE_MARK}\n\n`

// Runs this close in height are one line.
const SAME_LINE = 1

// Fewer characters than this is no text: a scan's reader text is its
// producer's stamp at most, ~50 characters in the probe's.
const MIN_TEXT = 100

const linesOf = Effect.fnUntraced(function* (runs: ReadonlyArray<TextRun>) {
  const sorted = [...runs].sort((a, b) =>
    Math.abs(a.y - b.y) <= SAME_LINE ? a.x - b.x : b.y - a.y
  )
  const lines: Array<{ y: number; texts: Array<string> }> = []
  for (const run of sorted) {
    const last = lines.at(-1)
    if (last !== undefined && Math.abs(last.y - run.y) <= SAME_LINE)
      last.texts.push(run.text.trim())
    else lines.push({ y: run.y, texts: [run.text.trim()] })
  }
  return lines
    .map(({ texts }) => texts.filter((text) => text !== "").join("  "))
    .filter((line) => line !== "")
})

// The text of `bytes`; undefined when the reader finds none to speak of, as
// in a scan, or can't open the file.
export const attachmentText = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const text = yield* Effect.gen(function* () {
    const pdf = yield* openPdf(bytes)
    const pages: Array<string> = []
    for (let index = 0; index < pdf.pages; index++)
      pages.push((yield* linesOf((yield* pdf.page(index)).runs)).join("\n"))
    return pages.join(PAGE_BREAK)
  }).pipe(Effect.orElseSucceed(() => ""))
  return text.replaceAll(/\s/g, "").length < MIN_TEXT ? undefined : text
})
