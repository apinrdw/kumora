// Attachments for the ownership-change parse run's test world: a PDF whose text
// our reader finds as a fixture's (fixtures/<name>.txt, trimmed and
// anonymised from the reader's text of a real disclosure's), and a scan's, a PDF
// with no text. Each fixture line is drawn 12 below the one before, its runs,
// two spaces apart in the fixture, side by side; `--- page ---` breaks pages.
// A line written `@<y> <x>:<run>  <x>:<run>` is drawn where the real PDF drew
// it, at height y, each run at its x, in the real form's small type: an AKSes
// table, whose cells are read by the column they sit under.
import { assert } from "@effect/vitest"

import { pdfOf } from "../holdings/pdf-of.ts"

const FIXTURES = import.meta.glob<string>("./fixtures/*.txt", {
  query: "?raw",
  import: "default",
  eager: true,
})

// The text of fixtures/<name>.txt, its placed lines' places kept (readerText).
export const fixtureText = (name: string) => {
  const text = FIXTURES[`./fixtures/${name}.txt`]
  assert.isDefined(text, name)
  return text.trimEnd()
}

const PAGE_BREAK = "\n\n--- page ---\n\n"

const escaped = (text: string) => text.replaceAll(/[\\()]/g, (c) => `\\${c}`)

const PLACED = /^@(-?[\d.]+) (.*)$/
const PLACED_RUN = /^(-?[\d.]+):(.*)$/

const drawn = (x: number, y: number, size: number, run: string) =>
  `BT 1 0 0 1 ${x} ${y} Tm /F1 ${size} Tf (${escaped(run)}) Tj ET\n`

const pageOf = (page: string) => {
  let y = 812
  return page
    .split("\n")
    .flatMap((line) => {
      const placed = PLACED.exec(line)
      if (placed === null) {
        y -= 12
        return line
          .split("  ")
          .map((run, column) => drawn(20 + column * 200, y, 8, run))
      }
      y = Number(placed[1])
      return (placed[2] ?? "").split("  ").map((run) => {
        const [, x = "0", text = run] = PLACED_RUN.exec(run) ?? []
        return drawn(Number(x), y, 4.6, text)
      })
    })
    .join("")
}

// The reader's text of a fixture's `text`: its placed lines' runs without
// their places.
export const readerText = (text: string) =>
  text
    .split("\n")
    .map((line) => {
      const placed = PLACED.exec(line)
      return placed === null
        ? line
        : (placed[2] ?? "")
            .split("  ")
            .map((run) => PLACED_RUN.exec(run)?.[2] ?? run)
            .join("  ")
    })
    .join("\n")

// A PDF whose reader text is `text`.
export const textPdf = (text: string) =>
  pdfOf(text.split(PAGE_BREAK).map(pageOf))

// A scan: a page that draws no text.
export const scanPdf = () => pdfOf(["0 0 m 100 100 l S\n"])
