// Reads the text and the drawn lines of a PDF's pages by hand: what IDX's two
// report generators write (iText's of JasperReports, and Skia's of a browser
// print), and nothing else. Its cross-reference table is a classic one, its
// streams are plain or deflated, its fonts are WinAnsi or carry a ToUnicode
// map. Anything else is refused. A `packed` kind also reads what the tools
// that joined KSEI's letter to its list write: cross-reference streams,
// object streams and a file saved over.
// No dependency. unpdf (PDF.js) reads the real reports in 8 MiB of workerd's
// heap but can't stop a stream as it inflates: a 196 KB file took it past
// 128 MiB. See apinrdw/kumora#848.
import { Effect } from "effect"

import {
  type Dict,
  isName,
  isRef,
  isWord,
  lexer,
  type Value,
} from "./pdf-lexer.ts"
import {
  codeGlyphs,
  codeWidths,
  decodeCodes,
  decodeWinAnsi,
  toUnicode,
  winAnsiGlyphs,
} from "./pdf-fonts.ts"
import { interpret, type PdfFont, type PdfPage } from "./pdf-content.ts"
import {
  crossReferences,
  inflate,
  MALFORMED,
  over,
  type PdfUnreadable,
  unknownFilter,
  unreadable,
} from "./pdf-xref.ts"

// The largest file read. The largest of 22 real reports has 293 KB, 24
// pages, 1,521 objects and 517 KB of streams inflated, 64 KB the largest.
// Decision: a report's parse is bounded to fit 40 MiB of the Worker's heap
// (apps/dashboard/docs/adr/0045-a-holdings-parse-fits-a-bounded-heap.md)
export const MAX_PDF_BYTES = 2 * 1024 * 1024
// Why a file over `maxBytes` isn't read.
export const tooLarge = (maxBytes: number) =>
  Effect.succeed(`The PDF is over ${maxBytes.toLocaleString("en-US")} bytes`)
// Why one over MAX_PDF_BYTES isn't, wherever it is refused.
export const PDF_TOO_LARGE = Effect.runSync(tooLarge(MAX_PDF_BYTES))
const MAX_OBJECTS = 20_000
const MAX_PAGES = 100
export const MAX_STREAM_BYTES = 1024 * 1024
const MAX_INFLATED_BYTES = 8 * 1024 * 1024
// The most fonts a file or a page has (real: 2; an above-5% list's 11).
const MAX_FONTS = 16

// The files a caller reads, past what the two generators write.
export interface PdfKind {
  readonly maxBytes: number
  readonly maxObjects: number
  readonly maxStreamBytes: number
  readonly maxInflatedBytes: number
  // Whether a file may hold objects, and its cross-reference table, in
  // compressed streams, and a ToUnicode map give a range's texts one by one.
  readonly packed: boolean
  // Whether a page is read word by word, each placed by its glyphs' widths,
  // with the text its clipping hides left out and thin filled shapes taken as
  // lines (pdf-content.ts).
  readonly measured: boolean
}

// What a register report and an ownership change's attachment are read as.
const GENERATED: PdfKind = {
  maxBytes: MAX_PDF_BYTES,
  maxObjects: MAX_OBJECTS,
  maxStreamBytes: MAX_STREAM_BYTES,
  maxInflatedBytes: MAX_INFLATED_BYTES,
  packed: false,
  measured: false,
}

// An object as read: its value, and where its stream's bytes start when it
// has one.
interface PdfObject {
  readonly value: Value
  readonly stream: number | undefined
}

// Fonts whose strings are WinAnsi, when they say so.
const SIMPLE_FONTS: ReadonlySet<string> = new Set(["Type1", "TrueType"])

// A PDF's pages, each read when asked for.
export const openPdf = Effect.fnUntraced(function* (
  bytes: Uint8Array,
  kind: PdfKind = GENERATED
) {
  if (bytes.length > kind.maxBytes)
    return yield* unreadable(yield* tooLarge(kind.maxBytes))
  const { offsets, packed, trailer } = yield* crossReferences(bytes, kind)
  let inflated = 0

  // The object stream last read, and where each of its objects is: a
  // reader's next object is mostly in the same one.
  let held:
    | {
        readonly id: number
        readonly read: Uint8Array
        readonly places: ReadonlyMap<number, number>
      }
    | undefined

  // How many objects an object stream holds, and where the first starts.
  const packing = Effect.fnUntraced(function* (dict: Dict) {
    const count = dict.get("N")
    const first = dict.get("First")
    if (typeof count !== "number" || typeof first !== "number")
      return yield* unreadable(MALFORMED)
    if (count > kind.maxObjects) return yield* unreadable(MALFORMED)
    return { count, first }
  })

  // The object stream `id`: pairs of an object's number and its place after
  // `First`, then the objects.
  const objectStream = Effect.fnUntraced(function* (id: number) {
    if (held?.id === id) return held
    // An object stream is an object of the file's own.
    if (packed.has(id)) return yield* unreadable(MALFORMED)
    const { dict, read } = yield* readStream({ _tag: "Ref", id })
    const { count, first } = yield* packing(dict)
    const tokens = lexer(read.subarray(0, first))
    const places = new Map<number, number>()
    for (let index = 0; index < count; index++) {
      const number = tokens.next()
      const place = tokens.next()
      if (typeof number !== "number" || typeof place !== "number")
        return yield* unreadable(MALFORMED)
      places.set(number, first + place)
    }
    held = { id, read, places }
    return held
  })

  // An object held in the object stream `within`: never a stream itself.
  const packedObject = Effect.fnUntraced(function* (
    id: number,
    within: number
  ) {
    const { read, places } = yield* objectStream(within)
    const value = lexer(read, places.get(id) ?? read.length).next()
    if (value === undefined || isWord(value))
      return yield* unreadable(MALFORMED)
    return { value, stream: undefined } satisfies PdfObject
  })

  // An object of the file's own, at `offset`.
  const objectAt = Effect.fnUntraced(function* (id: number, offset: number) {
    const tokens = lexer(bytes, offset)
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

  const object: (id: number) => Effect.Effect<PdfObject, PdfUnreadable> =
    Effect.fnUntraced(function* (id: number) {
      const within = packed.get(id)
      return within === undefined
        ? yield* objectAt(id, offsets.get(id) ?? bytes.length)
        : yield* packedObject(id, within)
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
  const readStream = Effect.fnUntraced(function* (value: Value | undefined) {
    const { dict, raw } = yield* rawStream(value)
    const filter = yield* resolve(dict.get("Filter"))
    const deflated = isName(filter) && filter.name === "FlateDecode"
    if ((filter !== undefined && !deflated) || dict.has("DecodeParms"))
      return yield* unknownFilter()
    const max = Math.min(kind.maxStreamBytes, kind.maxInflatedBytes - inflated)
    if (!deflated && raw.length > max) return yield* over(max)
    const read = deflated ? yield* inflate(raw, max) : raw
    inflated += read.length
    return { dict, read }
  })

  const streamBytes = (value: Value | undefined) =>
    Effect.map(readStream(value), ({ read }) => read)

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

  // The glyphs of the Type0 font `dict`, by its one descendant's widths.
  const glyphsOf = Effect.fnUntraced(function* (
    dict: Dict,
    codes: ReadonlyMap<number, string>
  ) {
    const descendants = yield* resolve(dict.get("DescendantFonts"))
    const descendant = yield* dictOf(
      Array.isArray(descendants)
        ? (descendants as ReadonlyArray<Value>)[0]
        : undefined
    )
    const otherwise = yield* resolve(descendant.get("DW"))
    return codeGlyphs(
      codes,
      yield* codeWidths((yield* resolve(descendant.get("W"))) ?? [], codes),
      typeof otherwise === "number" ? otherwise / 1000 : 1
    )
  })

  // The encoding a font names. Ghostscript leaves out that of a font it
  // re-saves whole, taken as WinAnsi: were it another's, the table's header
  // wouldn't read.
  const encodingOf = Effect.fnUntraced(function* (dict: Dict) {
    const encoding = yield* resolve(dict.get("Encoding"))
    if (isName(encoding)) return encoding.name
    return kind.packed && encoding === undefined ? "WinAnsiEncoding" : undefined
  })

  // A font whose codes take two bytes.
  const codedFont = Effect.fnUntraced(function* (dict: Dict) {
    const codes = yield* toUnicode(
      yield* streamBytes(dict.get("ToUnicode")),
      kind.packed
    )
    return {
      decode: decodeCodes(codes),
      glyphs: kind.measured ? yield* glyphsOf(dict, codes) : undefined,
    } satisfies PdfFont
  })

  // Undefined when the reader doesn't know the font's encoding.
  const readFont = Effect.fnUntraced(function* (dict: Dict) {
    const subtype = yield* resolve(dict.get("Subtype"))
    if (!isName(subtype)) return undefined
    const encoding = yield* encodingOf(dict)
    if (subtype.name === "Type0" && encoding === "Identity-H")
      return yield* codedFont(dict)
    if (!SIMPLE_FONTS.has(subtype.name) || encoding !== "WinAnsiEncoding")
      return undefined
    return {
      decode: decodeWinAnsi,
      glyphs: kind.measured
        ? yield* winAnsiGlyphs(dict, yield* resolve(dict.get("Widths")))
        : undefined,
    } satisfies PdfFont
  })

  // Fonts read so far, by object: every page uses the same two or three.
  const fonts = new Map<number, PdfFont | undefined>()
  const fontOf = Effect.fnUntraced(function* (value: Value) {
    if (!isRef(value)) return yield* readFont(yield* dictOf(value))
    if (!fonts.has(value.id))
      fonts.set(value.id, yield* readFont(yield* dictOf(value)))
    return fonts.get(value.id)
  })

  const fontsOf = Effect.fnUntraced(function* (resources: Value) {
    const named = new Map<string, PdfFont>()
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
    if (size > 2 * kind.maxStreamBytes)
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
      const named = yield* fontsOf(found.resources)
      const content = yield* contentOf(found.page)
      const rotate = yield* resolve(found.rotate)
      const page = interpret(
        content,
        named,
        typeof rotate === "number" ? ((rotate % 360) + 360) % 360 : 0,
        kind.measured
      )
      if (typeof page === "string") return yield* unreadable(page)
      return page satisfies PdfPage
    }),
  }
})
