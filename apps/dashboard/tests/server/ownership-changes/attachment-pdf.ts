// Attachments for the ownership-change parse run's test world: a PDF whose text
// our reader finds as a fixture's (fixtures/<name>.txt, trimmed and
// anonymised from the reader's text of a real disclosure's), and a scan's, a PDF
// with no text. Each fixture line is drawn at its own height, its runs, two
// spaces apart in the fixture, side by side; `--- page ---` breaks pages.
import { assert } from "@effect/vitest"

import { pdfOf } from "../holdings/pdf-of.ts"

const FIXTURES = import.meta.glob<string>("./fixtures/*.txt", {
  query: "?raw",
  import: "default",
  eager: true,
})

// The text of fixtures/<name>.txt, as our reader gives it back.
export const fixtureText = (name: string) => {
  const text = FIXTURES[`./fixtures/${name}.txt`]
  assert.isDefined(text, name)
  return text.trimEnd()
}

const PAGE_BREAK = "\n\n--- page ---\n\n"

const escaped = (text: string) => text.replaceAll(/[\\()]/g, (c) => `\\${c}`)

const pageOf = (page: string) =>
  page
    .split("\n")
    .flatMap((line, row) =>
      line
        .split("  ")
        .map(
          (run, column) =>
            `BT 1 0 0 1 ${20 + column * 200} ${800 - row * 12} Tm /F1 8 Tf ` +
            `(${escaped(run)}) Tj ET\n`
        )
    )
    .join("")

// A PDF whose reader text is `text`.
export const textPdf = (text: string) =>
  pdfOf(text.split(PAGE_BREAK).map(pageOf))

// A scan: a page that draws no text.
export const scanPdf = () => pdfOf(["0 0 m 100 100 l S\n"])
