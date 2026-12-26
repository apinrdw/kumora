// Reads the text and the drawn lines of a PDF's pages by hand: what IDX's two
// report generators write (iText's of JasperReports, and Skia's of a browser
// print), and nothing else. Its cross-reference table is a classic one, its
// streams are plain or deflated, its fonts are WinAnsi or carry a ToUnicode
// map. Anything else is refused.
// No dependency. unpdf (PDF.js) reads the real reports in 8 MiB of workerd's
// heap but can't stop a stream as it inflates: a 196 KB file took it past
// 128 MiB. See apinrdw/kumora#848.
import { inflateSync } from "node:zlib"

import { Effect, Schema } from "effect"

import {
  type Dict,
  isName,
  isRef,
  isWord,
  lexer,
  type Lexer,
  type Value,
} from "./pdf-lexer.ts"
import { interpret, type PdfPage, type TextDecode } from "./pdf-content.ts"

class PdfUnreadable extends Schema.TaggedError<PdfUnreadable>()(
  "PdfUnreadable",
  { message: Schema.String }
) {}

const unreadable = (message: string) => new PdfUnreadable({ message })

// The largest file read. The largest of 22 real reports has 293 KB, 24
// pages, 1,521 objects and 517 KB of streams inflated, 64 KB the largest.
// Decision: a report's parse is bounded to fit 40 MiB of the Worker's heap
// (apps/dashboard/docs/adr/0045-a-holdings-parse-fits-a-bounded-heap.md)
export const MAX_PDF_BYTES = 2 * 1024 * 1024
// Why a file over MAX_PDF_BYTES isn't read, wherever it is refused.
export const PDF_TOO_LARGE = `The PDF is over ${MAX_PDF_BYTES.toLocaleString("en-US")} bytes`
const MAX_OBJECTS = 20_000
const MAX_PAGES = 100
export const MAX_STREAM_BYTES = 1024 * 1024
const MAX_INFLATED_BYTES = 8 * 1024 * 1024
// The most fonts a file or a page has (real: 2), the most codes a font's
// ToUnicode map names (~90), and the most characters a code stands for (a
// ligature's 3).
const MAX_FONTS = 16
const MAX_CODES = 4_096
const MAX_CODE_TEXT = 8

const MALFORMED = "The PDF is malformed"

// Characters of `bytes` as Latin-1, from `start` to `end`.
const latin1 = new TextDecoder("latin1")

const winAnsi = new TextDecoder("windows-1252")

// Where the last `startxref` says the cross-reference table is.
const xrefOffset = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const tail = latin1.decode(bytes.subarray(-1024))
  const found = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail)
  if (!latin1.decode(bytes.subarray(0, 5)).startsWith("%PDF-") || !found)
    return yield* unreadable("The file isn't a PDF")
  return Number(found[1])
})

// One section of the table: the offsets of `count` objects from `start` on,
// those in use.
const section = Effect.fnUntraced(function* (
  tokens: Lexer,
  start: number,
  count: number,
  offsets: Map<number, number>
) {
  if (offsets.size + count > MAX_OBJECTS)
    return yield* unreadable(
      `The PDF has over ${MAX_OBJECTS.toLocaleString("en-US")} objects`
    )
  for (let index = 0; index < count; index++) {
    const offset = tokens.next()
    tokens.next()
    const kind = tokens.next()
    if (typeof offset !== "number" || !isWord(kind))
      return yield* unreadable(MALFORMED)
    if (kind.word === "n") offsets.set(start + index, offset)
  }
})

const trailerOf = Effect.fnUntraced(function* (value: Value | undefined) {
  if (!(value instanceof Map)) return yield* unreadable(MALFORMED)
  if (value.has("Encrypt") || value.has("Prev"))
    return yield* unreadable("The PDF is encrypted or was saved over")
  return value as Dict
})

// Each object's offset by number, and the trailer.
const crossReferences = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const tokens = lexer(bytes, yield* xrefOffset(bytes))
  const first = tokens.next()
  if (!isWord(first) || first.word !== "xref")
    return yield* unreadable("The PDF has no classic cross-reference table")
  const offsets = new Map<number, number>()
  for (;;) {
    const start = tokens.next()
    if (isWord(start) && start.word === "trailer")
      return { offsets, trailer: yield* trailerOf(tokens.next()) }
    const count = tokens.next()
    if (typeof start !== "number" || typeof count !== "number")
      return yield* unreadable(MALFORMED)
    yield* section(tokens, start, count, offsets)
  }
})

const over = (max: number) =>
  unreadable(`A stream of the PDF inflates past ${max} bytes`)

// `raw` inflated, refused once it passes `max` bytes.
// Node's inflater, not workerd's DecompressionStream, which inflates what it
// is handed off the heap before any of it can be counted: a 2 MB stream took
// the process to 2 GB, and to 1.1 GB when handed it 4 KB at a time
// (workerd 1.20261026.1, 2026-12-01).
const inflate = (raw: Uint8Array, max: number) =>
  Effect.try({
    try: () =>
      new Uint8Array(inflateSync(raw, { maxOutputLength: Math.max(max, 1) })),
    catch: (cause) =>
      cause instanceof RangeError
        ? over(max)
        : unreadable("A stream of the PDF doesn't inflate"),
  })

// An object as read: its value, and where its stream's bytes start when it
// has one.
interface PdfObject {
  readonly value: Value
  readonly stream: number | undefined
}

// One font, as text in it decodes: undefined when the reader doesn't know
// the font's encoding.
type Font = TextDecode | undefined

const utf16 = new TextDecoder("utf-16be")

// A code of a ToUnicode map, of two bytes.
const codeOf = (value: Value | undefined) =>
  Effect.sync(() =>
    value instanceof Uint8Array && value.length === 2
      ? (value[0] ?? 0) * 256 + (value[1] ?? 0)
      : undefined
  )

// A `bfchar` pair or `bfrange` triple: the codes `first` to `last` stand for
// `text` and what follows it, its last character one up a code.
const mapping = Effect.fnUntraced(function* (entry: ReadonlyArray<Value>) {
  const first = yield* codeOf(entry[0])
  const last = yield* codeOf(entry.at(-2))
  const text = entry.at(-1)
  if (first === undefined || last === undefined) return undefined
  if (!(text instanceof Uint8Array) || text.length > 2 * MAX_CODE_TEXT)
    return undefined
  return last - first < MAX_CODES
    ? { first, last, text: utf16.decode(text) }
    : undefined
})

// The values an entry takes, by the operator that ends its section.
const ENTRY_VALUES: ReadonlyMap<string, number> = new Map([
  ["endbfchar", 2],
  ["endbfrange", 3],
])

// Adds the section `values` of entries of `size` values to `codes`.
const addCodes = Effect.fnUntraced(function* (
  values: ReadonlyArray<Value>,
  size: number,
  codes: Map<number, string>
) {
  for (let index = 0; index + size <= values.length; index += size) {
    const entry = yield* mapping(values.slice(index, index + size))
    if (entry === undefined || codes.size >= MAX_CODES)
      return yield* unreadable(
        "A font of the PDF maps its codes in a way the reader doesn't know"
      )
    const { first, last, text } = entry
    const lead = text.slice(0, -1)
    const tail = text.charCodeAt(text.length - 1)
    for (let code = first; code <= last; code++)
      codes.set(code, lead + String.fromCharCode(tail + code - first))
  }
})

// The characters a ToUnicode map gives codes of two bytes, by code.
const toUnicode = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const codes = new Map<number, string>()
  const tokens = lexer(bytes)
  let values: Array<Value> = []
  for (;;) {
    const value = tokens.next()
    if (value === undefined || values.length > 3 * MAX_CODES)
      return yield* unreadable(MALFORMED)
    if (!isWord(value)) {
      values.push(value)
      continue
    }
    if (value.word === "") return codes as ReadonlyMap<number, string>
    const size = ENTRY_VALUES.get(value.word)
    if (size !== undefined) yield* addCodes(values, size, codes)
    values = []
  }
})

// Text of a Type0 font, whose codes take two bytes.
const decodeCodes =
  (codes: ReadonlyMap<number, string>): TextDecode =>
  (text) => {
    let decoded = ""
    for (let index = 0; index + 1 < text.length; index += 2)
      decoded +=
        codes.get((text[index] ?? 0) * 256 + (text[index + 1] ?? 0)) ?? "\uFFFD"
    return decoded
  }

const decodeWinAnsi: TextDecode = (text) => winAnsi.decode(text)

// Fonts whose strings are WinAnsi, when they say so.
const SIMPLE_FONTS: ReadonlySet<string> = new Set(["Type1", "TrueType"])

// A PDF's pages, each read when asked for.
export const openPdf = Effect.fnUntraced(function* (bytes: Uint8Array) {
  if (bytes.length > MAX_PDF_BYTES) return yield* unreadable(PDF_TOO_LARGE)
  const { offsets, trailer } = yield* crossReferences(bytes)
  let inflated = 0

  const object = Effect.fnUntraced(function* (id: number) {
    const offset = offsets.get(id)
    const tokens = lexer(bytes, offset ?? bytes.length)
    const head = [tokens.next(), tokens.next(), tokens.next()]
    const [number, , obj] = head
    if (number !== id || !isWord(obj) || obj.word !== "obj")
      return yield* unreadable(MALFORMED)
    const value = tokens.next()
    if (value === undefined) return yield* unreadable(MALFORMED)
    const after = tokens.next()
    if (!isWord(after) || after.word !== "stream")
      return { value, stream: undefined } satisfies PdfObject
    // `stream` ends its line with CR LF or LF.
    const end = tokens.at() + (bytes[tokens.at()] === 0x0d ? 1 : 0)
    return { value, stream: end + 1 } satisfies PdfObject
  })

  // `value`, or the value of the object it refers to.
  const resolve = Effect.fnUntraced(function* (value: Value | undefined) {
    return isRef(value) ? (yield* object(value.id)).value : value
  })

  const dictOf = Effect.fnUntraced(function* (value: Value | undefined) {
    const resolved = yield* resolve(value)
    if (!(resolved instanceof Map)) return yield* unreadable(MALFORMED)
    return resolved as Dict
  })

  // A stream's dictionary and its bytes as the file holds them.
  const rawStream = Effect.fnUntraced(function* (value: Value | undefined) {
    if (!isRef(value)) return yield* unreadable(MALFORMED)
    const { value: dict, stream } = yield* object(value.id)
    if (!(dict instanceof Map) || stream === undefined)
      return yield* unreadable(MALFORMED)
    const length = yield* resolve((dict as Dict).get("Length"))
    if (typeof length !== "number" || !(length >= 0))
      return yield* unreadable(MALFORMED)
    return { dict: dict as Dict, raw: bytes.subarray(stream, stream + length) }
  })

  // A stream's bytes, inflated. What every stream inflates to is counted.
  const streamBytes = Effect.fnUntraced(function* (value: Value | undefined) {
    const { dict, raw } = yield* rawStream(value)
    const filter = yield* resolve(dict.get("Filter"))
    const deflated = isName(filter) && filter.name === "FlateDecode"
    if ((filter !== undefined && !deflated) || dict.has("DecodeParms"))
      return yield* unreadable(
        "A stream of the PDF is compressed in a way the reader doesn't know"
      )
    const max = Math.min(MAX_STREAM_BYTES, MAX_INFLATED_BYTES - inflated)
    if (!deflated && raw.length > max) return yield* over(max)
    const read = deflated ? yield* inflate(raw, max) : raw
    inflated += read.length
    return read
  })

  // Every page, in order, its resources and turn inherited.
  interface Node {
    readonly node: Value | undefined
    readonly resources: Value
    readonly rotate: Value
  }
  const pages: Array<Node & { readonly page: Dict }> = []
  const seen = new Set<number>()

  // What `next` holds: its kids, or undefined when it is a page.
  const kidsOf = Effect.fnUntraced(function* (next: Node) {
    const node = yield* dictOf(next.node)
    const inherited = {
      resources: node.get("Resources") ?? next.resources,
      rotate: node.get("Rotate") ?? next.rotate,
    }
    const kids = yield* resolve(node.get("Kids"))
    if (Array.isArray(kids))
      return (kids as ReadonlyArray<Value>).map((kid) => ({
        node: kid,
        ...inherited,
      }))
    if (kids !== undefined) return yield* unreadable(MALFORMED)
    pages.push({ page: node, node: next.node, ...inherited })
    return []
  })

  const waiting: Array<Node> = [
    {
      node: (yield* dictOf(trailer.get("Root"))).get("Pages"),
      resources: null,
      rotate: 0,
    },
  ]
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    if (isRef(next.node)) {
      if (seen.has(next.node.id)) return yield* unreadable(MALFORMED)
      seen.add(next.node.id)
    }
    waiting.push(...[...(yield* kidsOf(next))].reverse())
    if (pages.length > MAX_PAGES)
      return yield* unreadable(`The PDF has over ${MAX_PAGES} pages`)
  }

  const readFont = Effect.fnUntraced(function* (dict: Dict) {
    const subtype = yield* resolve(dict.get("Subtype"))
    const encoding = yield* resolve(dict.get("Encoding"))
    if (!isName(subtype) || !isName(encoding)) return undefined
    if (subtype.name === "Type0" && encoding.name === "Identity-H")
      return decodeCodes(
        yield* toUnicode(yield* streamBytes(dict.get("ToUnicode")))
      )
    return SIMPLE_FONTS.has(subtype.name) && encoding.name === "WinAnsiEncoding"
      ? decodeWinAnsi
      : undefined
  })

  // Fonts read so far, by object: every page uses the same two or three.
  const fonts = new Map<number, Font>()
  const fontOf = Effect.fnUntraced(function* (value: Value) {
    if (!isRef(value)) return yield* readFont(yield* dictOf(value))
    if (!fonts.has(value.id))
      fonts.set(value.id, yield* readFont(yield* dictOf(value)))
    return fonts.get(value.id)
  })

  const fontsOf = Effect.fnUntraced(function* (resources: Value) {
    const named = new Map<string, TextDecode>()
    const dict =
      resources === null ? undefined : (yield* dictOf(resources)).get("Font")
    if (dict === undefined) return named
    const fontDict = yield* dictOf(dict)
    if (fontDict.size > MAX_FONTS || fonts.size > MAX_FONTS)
      return yield* unreadable(`The PDF has over ${MAX_FONTS} fonts`)
    for (const [name, value] of fontDict) {
      const font = yield* fontOf(value)
      if (font !== undefined) named.set(name, font)
    }
    return named
  })

  // A page's content, its streams one after another.
  const contentOf = Effect.fnUntraced(function* (page: Dict) {
    const contents = yield* resolve(page.get("Contents"))
    const streams = Array.isArray(contents)
      ? (contents as ReadonlyArray<Value>)
      : [page.get("Contents")]
    const read: Array<Uint8Array> = []
    // A token never runs on from one stream into the next.
    for (const stream of streams)
      read.push(yield* streamBytes(stream), Uint8Array.of(0x0a))
    const size = read.reduce((sum, { length }) => sum + length, 0)
    if (size > 2 * MAX_STREAM_BYTES)
      return yield* unreadable("A page of the PDF is too large to read")
    const content = new Uint8Array(size)
    let at = 0
    for (const part of read) {
      content.set(part, at)
      at += part.length
    }
    return content
  })

  return {
    pages: pages.length,
    // The page at `index`, from 0.
    page: Effect.fnUntraced(function* (index: number) {
      const found = pages[index]
      if (found === undefined) return yield* unreadable(MALFORMED)
      const decodes = yield* fontsOf(found.resources)
      const content = yield* contentOf(found.page)
      const rotate = yield* resolve(found.rotate)
      const page = interpret(
        content,
        decodes,
        typeof rotate === "number" ? ((rotate % 360) + 360) % 360 : 0
      )
      if (typeof page === "string") return yield* unreadable(page)
      return page satisfies PdfPage
    }),
  }
})
