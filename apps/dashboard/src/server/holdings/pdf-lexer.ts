// Reads a PDF's tokens and values, from its file or from a page's content.
// Plain functions, called for each byte or token: a report's 500 KB of page
// content is ~120,000 tokens. A page of AADI's, 38 KB and 13,163 tokens, took
// 0.96 ms, and 2.66 ms with an Effect a token (median of 60, Node 26, 2 Dec
// 2026). The Effects around them are pdf.ts's.

// A value as PDF writes it. A string is its bytes: its font says what they
// mean. An operator (a content stream's `Tj`, a file's `obj`) is a Word.
export interface Name {
  readonly _tag: "Name"
  readonly name: string
}
export interface Ref {
  readonly _tag: "Ref"
  readonly id: number
}
export interface Word {
  readonly _tag: "Word"
  readonly word: string
}
export type Dict = ReadonlyMap<string, Value>
export type Value =
  | number
  | boolean
  | null
  | Name
  | Ref
  | Word
  | Uint8Array
  | Dict
  | ReadonlyArray<Value>

// A value nested deeper, of more values in all, or of a longer name, number
// or word is malformed. A report's nest 5, hold ~700 and take ~20 characters.
// Decision: a report's parse is bounded to fit 48 MiB of the Worker's heap
// (apps/dashboard/docs/adr/0045-a-holdings-parse-fits-a-bounded-heap.md)
const MAX_DEPTH = 32
const MAX_VALUES = 5_000
const MAX_WORD = 256

const LF = 0x0a
const CR = 0x0d
const LEFT_PAREN = 0x28
const RIGHT_PAREN = 0x29
const SLASH = 0x2f
const LESS = 0x3c
const GREATER = 0x3e
const LEFT_BRACKET = 0x5b
const BACKSLASH = 0x5c
const RIGHT_BRACKET = 0x5d
const PERCENT = 0x25

const LINE_ENDS = new Set([LF, CR])

// PDF's white space: NUL, tab, LF, FF, CR and space.
const isSpace = (byte: number) =>
  byte === 0x20 || (byte >= 0x09 && byte <= CR && byte !== 0x0b) || byte === 0
// ( ) < > [ ] { } / %
const DELIMITERS = new Set([
  LEFT_PAREN,
  RIGHT_PAREN,
  LESS,
  GREATER,
  LEFT_BRACKET,
  RIGHT_BRACKET,
  0x7b,
  0x7d,
  SLASH,
  PERCENT,
])
const isRegular = (byte: number | undefined): byte is number =>
  byte !== undefined && !isSpace(byte) && !DELIMITERS.has(byte)

// A hexadecimal digit's value; -1 for any other byte.
const hexDigit = (byte: number) => {
  if (byte >= 0x30 && byte <= 0x39) return byte - 0x30
  const letter = byte & ~0x20
  return letter >= 0x41 && letter <= 0x46 ? letter - 0x37 : -1
}

const isOctal = (byte: number | undefined) =>
  byte !== undefined && byte >= 0x30 && byte <= 0x37

const ESCAPES = new Map([
  [0x6e, LF],
  [0x72, CR],
  [0x74, 0x09],
  [0x62, 0x08],
  [0x66, 0x0c],
])

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)$/
const END: Word = { _tag: "Word", word: "" }
const CLOSE_ARRAY: Word = { _tag: "Word", word: "]" }
const CLOSE_DICT: Word = { _tag: "Word", word: ">>" }
const ENDS: ReadonlySet<Word> = new Set([END, CLOSE_ARRAY, CLOSE_DICT])

export const isWord = (value: Value | undefined): value is Word =>
  typeof value === "object" &&
  value !== null &&
  "_tag" in value &&
  value._tag === "Word"
export const isName = (value: Value | undefined): value is Name =>
  typeof value === "object" &&
  value !== null &&
  "_tag" in value &&
  value._tag === "Name"
export const isRef = (value: Value | undefined): value is Ref =>
  typeof value === "object" &&
  value !== null &&
  "_tag" in value &&
  value._tag === "Ref"

// The values of `bytes` from `start` on, one a call. At the end of the bytes
// `next` answers a Word of no text, and at malformed ones undefined.
export const lexer = (bytes: Uint8Array, start = 0) => {
  let at = start
  // The values of the one being read.
  let count = 0

  const skipComment = () => {
    while (at + 1 < bytes.length && !LINE_ENDS.has(bytes[at + 1] ?? 0)) at++
  }

  const skipSpace = () => {
    for (; at < bytes.length; at++) {
      const byte = bytes[at] ?? 0
      if (byte === PERCENT) skipComment()
      else if (!isSpace(byte)) return
    }
  }

  // The regular characters here, or undefined when they pass MAX_WORD.
  const regular = () => {
    let text = ""
    for (; isRegular(bytes[at]); at++) {
      if (text.length === MAX_WORD) return undefined
      text += String.fromCharCode(bytes[at] ?? 0)
    }
    return text
  }

  const name = (): Name | undefined => {
    const text = regular()
    return text === undefined ? undefined : { _tag: "Name", name: text }
  }

  // Up to two more digits of an octal code that begins with `digit`.
  const octal = (digit: number) => {
    let code = digit
    for (let digits = 1; digits < 3 && isOctal(bytes[at]); digits++)
      code = code * 8 + (bytes[at++] ?? 0) - 0x30
    return code & 0xff
  }

  // After a backslash: the byte it stands for, or undefined for none.
  const escaped = () => {
    const byte = bytes[at++] ?? 0
    if (byte === CR && bytes[at] === LF) at++
    if (byte === CR || byte === LF) return undefined
    return isOctal(byte) ? octal(byte - 0x30) : (ESCAPES.get(byte) ?? byte)
  }

  const literalString = () => {
    const text: Array<number> = []
    for (let depth = 1; at < bytes.length;) {
      const byte = bytes[at++] ?? 0
      if (byte === BACKSLASH) {
        const code = escaped()
        if (code !== undefined) text.push(code)
        continue
      }
      if (byte === LEFT_PAREN) depth++
      if (byte === RIGHT_PAREN && --depth === 0) return Uint8Array.from(text)
      text.push(byte)
    }
    return undefined
  }

  const hexString = () => {
    const digits: Array<number> = []
    for (; at < bytes.length; at++) {
      const byte = bytes[at] ?? 0
      if (byte === GREATER) {
        at++
        if (digits.length % 2 === 1) digits.push(0)
        return Uint8Array.from(
          { length: digits.length / 2 },
          (_, index) =>
            (digits[2 * index] ?? 0) * 16 + (digits[2 * index + 1] ?? 0)
        )
      }
      if (isSpace(byte)) continue
      const digit = hexDigit(byte)
      if (digit === -1) return undefined
      digits.push(digit)
    }
    return undefined
  }

  const word = (): Value | undefined => {
    const text = regular()
    if (text === undefined || text === "") return undefined
    if (NUMBER.test(text)) return Number(text)
    if (text === "true" || text === "false") return text === "true"
    return text === "null" ? null : { _tag: "Word", word: text }
  }

  // `n g R`, whose numbers are the last two of `values`, as one reference.
  const foldRef = (values: Array<Value>) => {
    values.pop()
    const id = values.pop()
    if (typeof id !== "number") return false
    values.push({ _tag: "Ref", id })
    return true
  }

  // Adds `value` to `values`, unless it ends the file or a value wrongly.
  const add = (values: Array<Value>, value: Value | undefined) => {
    if (value === undefined) return false
    if (isWord(value)) {
      if (value.word === "R") return foldRef(values)
      if (ENDS.has(value)) return false
    }
    values.push(value)
    return true
  }

  // The values up to `close`; undefined when malformed.
  const until = (close: Word, depth: number) => {
    const values: Array<Value> = []
    for (;;) {
      const value = read(depth + 1)
      if (value === close) return values
      if (!add(values, value)) return undefined
    }
  }

  const dict = (depth: number): Dict | undefined => {
    const values = until(CLOSE_DICT, depth)
    if (values === undefined || values.length % 2 === 1) return undefined
    const entries = new Map<string, Value>()
    for (let index = 0; index < values.length; index += 2) {
      const key = values[index]
      if (!isName(key)) return undefined
      entries.set(key.name, values[index + 1] ?? null)
    }
    return entries
  }

  // After a `<`: a dictionary's second, or a string.
  const angle = (depth: number) => {
    if (bytes[at] !== LESS) return hexString()
    at++
    return dict(depth)
  }

  // After a `>`: a dictionary's end has a second.
  const closeAngle = () => (bytes[at++] === GREATER ? CLOSE_DICT : undefined)

  // What reads a value, by its first byte, which is passed.
  type Read = (depth: number) => Value | undefined
  const READS: ReadonlyMap<number, Read> = new Map<number, Read>([
    [SLASH, name],
    [LEFT_PAREN, literalString],
    [LEFT_BRACKET, (depth: number) => until(CLOSE_ARRAY, depth)],
    [RIGHT_BRACKET, () => CLOSE_ARRAY],
    [LESS, angle],
    [GREATER, closeAngle],
  ])

  const read = (depth: number): Value | undefined => {
    if (depth > MAX_DEPTH || ++count > MAX_VALUES) return undefined
    skipSpace()
    if (at >= bytes.length) return END
    const reads = READS.get(bytes[at] ?? 0)
    if (reads === undefined) return word()
    at++
    return reads(depth)
  }

  return {
    next: () => {
      count = 0
      return read(0)
    },
    // Where the next value is read from.
    at: () => at,
  }
}
export type Lexer = ReturnType<typeof lexer>
