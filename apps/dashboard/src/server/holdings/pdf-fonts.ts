// A PDF font's strings as characters: WinAnsi's, or by the font's ToUnicode
// map; and, for a page read word by word (pdf-words.ts), as glyphs with
// their widths.
import { Effect } from "effect"

import { type Dict, isWord, lexer, type Value } from "./pdf-lexer.ts"
import type { Glyphs } from "./pdf-words.ts"
import { MALFORMED, unreadable } from "./pdf-xref.ts"

// The most codes a font's ToUnicode map names (~90; an above-5% list's
// ~100), and the most characters a code stands for (a ligature's 3).
const MAX_CODES = 4_096
const MAX_CODE_TEXT = 8

// A string of a font, as text.
export type TextDecode = (text: Uint8Array) => string

const winAnsi = new TextDecoder("windows-1252")
const utf16 = new TextDecoder("utf-16be")

const UNKNOWN_CODES =
  "A font of the PDF maps its codes in a way the reader doesn't know"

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

// A `bfrange` triple whose third is an array, as pairs: a text for each code.
const pairsOf = Effect.fnUntraced(function* (entry: ReadonlyArray<Value>) {
  const first = yield* codeOf(entry[0])
  const last = yield* codeOf(entry[1])
  const texts = entry[2]
  if (!Array.isArray(texts)) return [entry]
  if (first === undefined || last !== first + texts.length - 1) return []
  return (texts as ReadonlyArray<Value>).map((text, index) => {
    const code = Uint8Array.of((first + index) >> 8, (first + index) & 0xff)
    return [code, code, text] as ReadonlyArray<Value>
  })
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
  arrays: boolean,
  codes: Map<number, string>
) {
  for (let index = 0; index + size <= values.length; index += size) {
    const triple = values.slice(index, index + size)
    const entries = arrays && size === 3 ? yield* pairsOf(triple) : [triple]
    if (entries.length === 0) return yield* unreadable(UNKNOWN_CODES)
    for (const each of entries) {
      const entry = yield* mapping(each)
      if (entry === undefined || codes.size >= MAX_CODES)
        return yield* unreadable(UNKNOWN_CODES)
      const { first, last, text } = entry
      const lead = text.slice(0, -1)
      const tail = text.charCodeAt(text.length - 1)
      for (let code = first; code <= last; code++)
        codes.set(code, lead + String.fromCharCode(tail + code - first))
    }
  }
})

// The characters a ToUnicode map gives codes of two bytes, by code. A range
// may give its codes' texts in an array where `arrays` says so.
export const toUnicode = Effect.fnUntraced(function* (
  bytes: Uint8Array,
  arrays: boolean
) {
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
    if (size !== undefined) yield* addCodes(values, size, arrays, codes)
    values = []
  }
})

// What a code its font's map doesn't name is read as.
export const NO_CHARACTER = "\uFFFD"

// Text of a Type0 font, whose codes take two bytes.
export const decodeCodes =
  (codes: ReadonlyMap<number, string>): TextDecode =>
  (text) => {
    let decoded = ""
    for (let index = 0; index + 1 < text.length; index += 2)
      decoded +=
        codes.get((text[index] ?? 0) * 256 + (text[index + 1] ?? 0)) ??
        NO_CHARACTER
    return decoded
  }

export const decodeWinAnsi: TextDecode = (text) => winAnsi.decode(text)

const NO_WIDTHS = "A font of the PDF doesn't give its glyphs' widths"

const widthOf = Effect.fnUntraced(function* (value: Value | undefined) {
  if (typeof value !== "number") return yield* unreadable(NO_WIDTHS)
  return value / 1000
})

// The width of every code from `first` to `last`, one for them all.
const rangeWidths = Effect.fnUntraced(function* (
  first: number,
  last: Value | undefined,
  value: Value | undefined
) {
  if (typeof last !== "number" || last - first >= MAX_CODES)
    return yield* unreadable(NO_WIDTHS)
  const width = yield* widthOf(value)
  return Array.from({ length: Math.max(0, last - first + 1) }, () => width)
})

// The widths in ems of the codes `codes` names of a Type0 font: `/W` lists
// them as a code and an array, one width a code from it on, or as two codes
// and their width. Only the named are kept: a few bytes can give every code of
// every font a width, which took a 3 KB file past 64 MiB.
export const codeWidths = Effect.fnUntraced(function* (
  value: Value,
  codes: ReadonlyMap<number, string>
) {
  if (!Array.isArray(value)) return yield* unreadable(NO_WIDTHS)
  const list = value as ReadonlyArray<Value>
  const widths = new Map<number, number>()
  let index = 0
  let listed = 0
  while (index < list.length) {
    const [first, second, third] = list.slice(index, index + 3)
    if (typeof first !== "number") return yield* unreadable(NO_WIDTHS)
    const each = Array.isArray(second)
      ? yield* Effect.forEach(second as ReadonlyArray<Value>, widthOf)
      : yield* rangeWidths(first, second, third)
    each.forEach((width, code) => {
      if (codes.has(first + code)) widths.set(first + code, width)
    })
    index += Array.isArray(second) ? 2 : 3
    listed += each.length
    if (listed > 16 * MAX_CODES) return yield* unreadable(NO_WIDTHS)
  }
  return widths as ReadonlyMap<number, number>
})

// The glyphs of a Type0 font's strings.
export const codeGlyphs =
  (
    codes: ReadonlyMap<number, string>,
    widths: ReadonlyMap<number, number>,
    otherwise: number
  ): Glyphs =>
  (text, each) => {
    for (let index = 0; index + 1 < text.length; index += 2) {
      const code = (text[index] ?? 0) * 256 + (text[index + 1] ?? 0)
      each(
        codes.get(code) ?? NO_CHARACTER,
        widths.get(code) ?? otherwise,
        false
      )
    }
  }

// The glyphs of a WinAnsi font's strings, by its `/FirstChar` and `/Widths`.
export const winAnsiGlyphs = Effect.fnUntraced(function* (
  dict: Dict,
  widths: Value | undefined
) {
  const first = dict.get("FirstChar")
  if (typeof first !== "number" || !Array.isArray(widths))
    return yield* unreadable(NO_WIDTHS)
  const ems = yield* Effect.forEach(widths as ReadonlyArray<Value>, widthOf)
  const characters = Array.from({ length: 256 }, (_, code) =>
    winAnsi.decode(Uint8Array.of(code))
  )
  return ((text, each) => {
    for (const code of text)
      each(characters[code] ?? "", ems[code - first] ?? 0, code === 0x20)
  }) satisfies Glyphs as Glyphs
})
