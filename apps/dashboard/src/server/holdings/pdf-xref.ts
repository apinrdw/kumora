// Where a PDF's objects are, as its cross-reference table says: the classic
// one, or, where a reader takes it (pdf.ts's PdfKind), the newer form that
// is itself a compressed stream and can put objects inside other streams, in
// the parts the file was written in (at most MAX_PARTS). Anything else is
// refused.
import { inflateSync } from "node:zlib"

import { Effect, Schema } from "effect"

import {
  type Dict,
  isName,
  isWord,
  lexer,
  type Lexer,
  type Value,
} from "./pdf-lexer.ts"

export class PdfUnreadable extends Schema.TaggedError<PdfUnreadable>()(
  "PdfUnreadable",
  { message: Schema.String }
) {}

export const unreadable = (message: string) => new PdfUnreadable({ message })

export const MALFORMED = "The PDF is malformed"

// Characters of `bytes` as Latin-1, from `start` to `end`.
const latin1 = new TextDecoder("latin1")

export const over = (max: number) =>
  unreadable(`A stream of the PDF inflates past ${max} bytes`)

// `raw` inflated, refused once it passes `max` bytes.
// Node's inflater, not workerd's DecompressionStream, which inflates what it
// is handed off the heap before any of it can be counted: a 2 MB stream took
// the process to 2 GB, and to 1.1 GB when handed it 4 KB at a time
// (workerd 1.20261026.1, 2026-12-01).
export const inflate = (raw: Uint8Array, max: number) =>
  Effect.try({
    try: () =>
      new Uint8Array(inflateSync(raw, { maxOutputLength: Math.max(max, 1) })),
    catch: (cause) =>
      cause instanceof RangeError
        ? over(max)
        : unreadable("A stream of the PDF doesn't inflate"),
  })

// Where a file's objects are, by number: an offset in the file, or the
// object stream that holds it.
interface CrossReferences {
  readonly offsets: ReadonlyMap<number, number>
  readonly packed: ReadonlyMap<number, number>
  readonly trailer: Dict
}

// Where the last `startxref` says the cross-reference table is.
const xrefOffset = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const tail = latin1.decode(bytes.subarray(-1024))
  const found = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail)
  if (!latin1.decode(bytes.subarray(0, 5)).startsWith("%PDF-") || !found)
    return yield* unreadable("The file isn't a PDF")
  return Number(found[1])
})

// The parts a table may have: a file written to open page by page has 2.
const MAX_PARTS = 4

// A table as it is gathered, its newest part first: a newer part's entry
// hides an older one's. An entry that frees an object is passed over, so an
// older one of it stays.
interface Gathered {
  readonly offsets: Map<number, number>
  readonly packed: Map<number, number>
  readonly max: number
}

const isNew = ({ offsets, packed }: Gathered, id: number) =>
  !offsets.has(id) && !packed.has(id)

const checkCount = Effect.fnUntraced(function* (
  { offsets, packed, max }: Gathered,
  count: number
) {
  if (!(offsets.size + packed.size + count <= max))
    return yield* unreadable(
      `The PDF has over ${max.toLocaleString("en-US")} objects`
    )
})

// One section of the table: the offsets of `count` objects from `start` on,
// those in use.
const section = Effect.fnUntraced(function* (
  tokens: Lexer,
  start: number,
  count: number,
  table: Gathered
) {
  for (let index = 0; index < count; index++) {
    const offset = tokens.next()
    tokens.next()
    const kind = tokens.next()
    if (typeof offset !== "number" || !isWord(kind))
      return yield* unreadable(MALFORMED)
    if (kind.word === "n" && isNew(table, start + index))
      table.offsets.set(start + index, offset)
  }
})

const trailerOf = Effect.fnUntraced(function* (value: Value | undefined) {
  if (!(value instanceof Map)) return yield* unreadable(MALFORMED)
  if (value.has("Encrypt")) return yield* unreadable("The PDF is encrypted")
  return value as Dict
})

// The classic table, after its `xref`.
const classic = Effect.fnUntraced(function* (tokens: Lexer, table: Gathered) {
  for (;;) {
    const start = tokens.next()
    if (isWord(start) && start.word === "trailer")
      return yield* trailerOf(tokens.next())
    const count = tokens.next()
    if (typeof start !== "number" || typeof count !== "number")
      return yield* unreadable(MALFORMED)
    yield* checkCount(table, count)
    yield* section(tokens, start, count, table)
  }
})

// An array of whole numbers, as `/W` and `/Index` are.
const wholes = Effect.fnUntraced(function* (value: Value | undefined) {
  if (
    !Array.isArray(value) ||
    !value.every((each) => Number.isSafeInteger(each) && each >= 0)
  )
    return yield* unreadable(MALFORMED)
  return value as ReadonlyArray<number>
})

const FILTER_UNKNOWN =
  "A stream of the PDF is compressed in a way the reader doesn't know"

export const unknownFilter = () => unreadable(FILTER_UNKNOWN)

// Whether `parameters` name the PNG `Up` predictor over rows of `width` bytes.
const isUp = (parameters: Value, width: number) =>
  parameters instanceof Map &&
  parameters.get("Predictor") === 12 &&
  parameters.get("Columns") === width

// The rows of a cross-reference stream, `width` bytes each, with the PNG
// `Up` predictor undone when its dictionary names one: each row then follows
// a byte naming its filter, and adds to the row above.
const rowsOf = Effect.fnUntraced(function* (
  read: Uint8Array,
  width: number,
  parameters: Value | undefined
) {
  if (parameters === undefined || parameters === null) return read
  if (!isUp(parameters, width)) return yield* unknownFilter()
  const count = Math.floor(read.length / (width + 1))
  // The first row adds to one of zeros.
  const rows = new Uint8Array((count + 1) * width)
  for (let row = 0; row < count; row++) {
    const from = row * (width + 1)
    if (read[from] !== 2) return yield* unknownFilter()
    const at = (row + 1) * width
    rows.set(read.subarray(from + 1, from + 1 + width), at)
    for (let column = at; column < at + width; column++)
      rows[column] = (rows[column] ?? 0) + (rows[column - width] ?? 0)
  }
  return rows.subarray(width)
})

// The most bytes an entry of a cross-reference stream has (real: at
// most 7). The stream inflates to at most one more a row, which isn't
// counted with the file's other streams.
const MAX_ENTRY_BYTES = 16

// The dictionary of the cross-reference stream at the lexer, and how many
// bytes the stream has.
const streamHead = Effect.fnUntraced(function* (tokens: Lexer) {
  const dict = yield* trailerOf(tokens.next())
  const head = tokens.next()
  const type = dict.get("Type")
  const length = dict.get("Length")
  if (!isWord(head) || head.word !== "stream" || typeof length !== "number")
    return yield* unreadable(MALFORMED)
  if (!isName(type) || type.name !== "XRef") return yield* unreadable(MALFORMED)
  const filter = dict.get("Filter")
  if (!isName(filter) || filter.name !== "FlateDecode")
    return yield* unknownFilter()
  return { dict, length }
})

// How many bytes each of an entry's three fields takes, by its `/W`.
const entryWidths = Effect.fnUntraced(function* (dict: Dict) {
  const widths = yield* wholes(dict.get("W"))
  const [type = 0, first = 0, second = 0] = widths
  const width = type + first + second
  if (widths.length !== 3 || width === 0 || width > MAX_ENTRY_BYTES)
    return yield* unreadable(MALFORMED)
  return { type, first, width }
})

// The number `rows` holds in `wide` bytes at `at`. Plain: called twice for
// each of a file's up to 150,000 entries.
const fieldAt = (rows: Uint8Array, at: number, wide: number) => {
  let value = 0
  for (let byte = 0; byte < wide; byte++)
    value = value * 256 + (rows[at + byte] ?? 0)
  return value
}

// Adds an entry of a cross-reference stream: of type 1, at an offset; of 2, in
// an object stream; of 0, free.
const addEntry = (table: Gathered, id: number, type: number, value: number) => {
  if (!isNew(table, id)) return
  if (type === 1) table.offsets.set(id, value)
  if (type === 2) table.packed.set(id, value)
}

// The cross-reference stream whose object starts at the lexer.
const stream = Effect.fnUntraced(function* (
  bytes: Uint8Array,
  tokens: Lexer,
  table: Gathered
) {
  const { dict, length } = yield* streamHead(tokens)
  const widths = yield* entryWidths(dict)
  const { width } = widths
  const start = tokens.at() + (bytes[tokens.at()] === 0x0d ? 2 : 1)
  const rows = yield* rowsOf(
    yield* inflate(
      bytes.subarray(start, start + length),
      (table.max + 1) * (width + 1)
    ),
    width,
    dict.get("DecodeParms")
  )
  const index = yield* wholes(
    dict.get("Index") ?? [0, dict.get("Size") ?? null]
  )
  let at = 0
  for (let part = 0; part + 1 < index.length; part += 2) {
    const [from = 0, count = 0] = index.slice(part, part + 2)
    yield* checkCount(table, count)
    if (at + count * width > rows.length) return yield* unreadable(MALFORMED)
    for (let entry = 0; entry < count; entry++, at += width)
      addEntry(
        table,
        from + entry,
        widths.type === 0 ? 1 : fieldAt(rows, at, widths.type),
        fieldAt(rows, at + widths.type, widths.first)
      )
  }
  return dict
})

// The part of the table at `offset`: its trailer.
const partAt = Effect.fnUntraced(function* (
  bytes: Uint8Array,
  offset: number,
  packed: boolean,
  table: Gathered
) {
  const tokens = lexer(bytes, offset)
  const first = tokens.next()
  if (isWord(first) && first.word === "xref")
    return yield* classic(tokens, table)
  tokens.next()
  const obj = tokens.next()
  if (packed && typeof first === "number" && isWord(obj) && obj.word === "obj")
    return yield* stream(bytes, tokens, table)
  return yield* unreadable("The PDF has no classic cross-reference table")
})

// Where the objects of `bytes` are, at most `maxObjects` of them. A
// cross-reference stream, and a table in parts, are read only where `packed`
// says so.
export const crossReferences = Effect.fnUntraced(function* (
  bytes: Uint8Array,
  {
    maxObjects,
    packed,
  }: { readonly maxObjects: number; readonly packed: boolean }
) {
  const table: Gathered = {
    offsets: new Map(),
    packed: new Map(),
    max: maxObjects,
  }
  let newest: Dict | undefined
  let at: Value | undefined = yield* xrefOffset(bytes)
  for (let part = 0; at !== undefined; part++) {
    if (typeof at !== "number") return yield* unreadable(MALFORMED)
    if (part === MAX_PARTS)
      return yield* unreadable("The PDF was saved over too many times")
    const trailer: Dict = yield* partAt(bytes, at, packed, table)
    newest ??= trailer
    at = trailer.get("Prev")
    // Beside a classic table `XRefStm` names objects only a stream lists,
    // which a packed file may need; one that isn't fails at any it misses.
    if (packed ? trailer.has("XRefStm") : at !== undefined)
      return yield* unreadable("The PDF was saved over")
  }
  if (newest === undefined) return yield* unreadable(MALFORMED)
  return {
    offsets: table.offsets,
    packed: table.packed,
    trailer: newest,
  } satisfies CrossReferences
})
