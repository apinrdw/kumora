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

// The same objects with those that are no stream inside an object stream, and
// a cross-reference stream in place of the table: how the tools that join
// two PDFs save them.
export const packedPdfOfObjects = (
  objects: ReadonlyArray<string>
): Uint8Array<ArrayBuffer> => {
  const inside = objects
    .map((object, index) => ({ object, id: index + 1 }))
    .filter(({ object }) => !object.includes("stream\n"))
  const starts: Array<number> = []
  let body = ""
  for (const { object } of inside) {
    starts.push(body.length)
    body += `${object}\n`
  }
  const head = inside
    .map(({ id }, index) => `${id} ${starts[index] ?? 0} `)
    .join("")
  const packing = objects.length + 1
  const table = packing + 1
  let file = "%PDF-1.5\n"
  const entries = new Map<number, readonly [type: number, at: number]>()
  const add = (id: number, object: string) => {
    entries.set(id, [1, file.length])
    file += `${id} 0 obj\n${object}\nendobj\n`
  }
  objects.forEach((object, index) => {
    if (object.includes("stream\n")) add(index + 1, object)
  })
  add(
    packing,
    streamObject(head + body).replace(
      "<<",
      `<</Type/ObjStm/N ${inside.length}/First ${head.length}`
    )
  )
  inside.forEach(({ id }) => entries.set(id, [2, packing]))
  const at = file.length
  entries.set(table, [1, at])
  const rows = Array.from({ length: table + 1 }, (_, id) => {
    const [type, value] = entries.get(id) ?? [0, 0]
    return String.fromCharCode(
      type,
      (value >> 16) & 0xff,
      (value >> 8) & 0xff,
      value & 0xff
    )
  }).join("")
  const stream = streamObject(rows).replace(
    "<<",
    `<</Type/XRef/Size ${table + 1}/W[1 3 0]/Root 1 0 R`
  )
  return latin1(
    `${file}${table} 0 obj\n${stream}\nendobj\nstartxref\n${at}\n%%EOF\n`
  )
}

// `bytes` saved over: its object `id` replaced by a table's newer part.
export const savedOver = (bytes: Uint8Array, id: number, object: string) => {
  const file = Buffer.from(bytes).toString("latin1")
  const previous = /startxref\n(\d+)\n%%EOF\n$/.exec(file)?.[1] ?? ""
  const added = `${id} 0 obj\n${object}\nendobj\n`
  return latin1(
    `${file}${added}xref\n${id} 1\n${String(file.length).padStart(10, "0")} 00000 n \n` +
      `trailer\n<</Size ${id + 1}/Root 1 0 R/Prev ${previous}>>\n` +
      `startxref\n${file.length + added.length}\n%%EOF\n`
  )
}

// The font every page of pdfOf calls /F1.
const HELVETICA =
  "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>"

// The objects of a PDF of pages with `contents`, each in `font` as /F1.
export const pagesOf = (contents: ReadonlyArray<string>, font = HELVETICA) => {
  const first = 4
  const pages = contents.map(
    (_, index) =>
      `<</Type/Page/Parent 2 0 R/Contents ${first + 2 * index} 0 R` +
      "/Resources<</Font<</F1 3 0 R>>>>>>"
  )
  return [
    "<</Type/Catalog/Pages 2 0 R>>",
    `<</Type/Pages/Kids[${pages.map((_, index) => `${first + 2 * index + 1} 0 R`).join(" ")}]/Count ${pages.length}>>`,
    font,
    ...contents.flatMap((content, index) => [
      streamObject(content),
      pages[index] ?? "",
    ]),
  ]
}

// Those pages as a PDF.
export const pdfOf = (contents: ReadonlyArray<string>, font = HELVETICA) =>
  pdfOfObjects(pagesOf(contents, font))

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
