// PDFs for tests, in the one shape the register report fixtures and these
// helpers write: numbered objects, their streams deflated with a direct
// length, and a classic cross-reference table.
import { deflateSync, inflateSync } from "node:zlib"

import { Effect } from "effect"

const latin1 = (text: string) => new Uint8Array(Buffer.from(text, "latin1"))

// A stream object's body.
export const streamObject = (content: string, level = 9) => {
  const deflated = deflateSync(latin1(content), { level }).toString("latin1")
  return `<</Length ${deflated.length}/Filter/FlateDecode>>stream\n${deflated}\nendstream`
}

// A PDF of `objects`, numbered from 1, the first its catalog.
export const pdfOfObjects = (
  objects: ReadonlyArray<string>,
  trailer = ""
): Uint8Array<ArrayBuffer> => {
  let file = "%PDF-1.4\n"
  const offsets = objects.map((object, index) => {
    const offset = file.length
    file += `${index + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  const entries = offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("")
  return latin1(
    `${file}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}` +
      `trailer\n<</Size ${objects.length + 1}/Root 1 0 R${trailer}>>\n` +
      `startxref\n${file.length}\n%%EOF\n`
  )
}

// The font every page of pdfOf calls /F1.
const HELVETICA =
  "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>"

// A PDF of pages with `contents`, each in Helvetica as /F1.
export const pdfOf = (contents: ReadonlyArray<string>, font = HELVETICA) => {
  const first = 4
  const pages = contents.map(
    (_, index) =>
      `<</Type/Page/Parent 2 0 R/Contents ${first + 2 * index} 0 R` +
      "/Resources<</Font<</F1 3 0 R>>>>>>"
  )
  return pdfOfObjects([
    "<</Type/Catalog/Pages 2 0 R>>",
    `<</Type/Pages/Kids[${pages.map((_, index) => `${first + 2 * index + 1} 0 R`).join(" ")}]/Count ${pages.length}>>`,
    font,
    ...contents.flatMap((content, index) => [
      streamObject(content),
      pages[index] ?? "",
    ]),
  ])
}

// The objects of a PDF written as here.
const objectsOf = (bytes: Uint8Array) =>
  Buffer.from(bytes)
    .toString("latin1")
    .split(/(?:^|\n)\d+ 0 obj\n/)
    .slice(1)
    .map((object) => object.slice(0, object.lastIndexOf("\nendobj")))

// `bytes` with each stream's content passed through `edit`.
export const editPdf = (bytes: Uint8Array, edit: (content: string) => string) =>
  Effect.sync(() =>
    pdfOfObjects(
      objectsOf(bytes).map((object) => {
        const [, deflated] =
          /^<<[^>]*>>stream\n([\s\S]*)\nendstream$/.exec(object) ?? []
        return deflated === undefined
          ? object
          : streamObject(
              edit(
                inflateSync(Buffer.from(deflated, "latin1")).toString("latin1")
              )
            )
      })
    )
  )
