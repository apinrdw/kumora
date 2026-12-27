// The words a PDF page draws, each placed by its glyphs' own widths: how a
// page is read whose lines of text run over several cells (pdf.ts's
// PdfKind), where pdf-content.ts otherwise takes a string as one run.
// Plain, as pdf-content.ts is: called for each string of a page, ~1,500 of
// ~35 glyphs in an above-5% list's.
import type { Value } from "./pdf-lexer.ts"

// Calls `each` with each glyph of a string of a font: the characters it
// stands for, its width in ems, and whether word spacing widens it.
export type Glyphs = (
  text: Uint8Array,
  each: (characters: string, ems: number, spaced: boolean) => void
) => void

// A word on the line at `y`, from `x` to `reach`.
interface Word {
  readonly x: number
  readonly y: number
  text: string
  reach: number
  readonly spaced: false
}

// The part of a page that shows, as its clipping paths leave it.
export interface Clip {
  readonly left: number
  readonly right: number
  readonly bottom: number
  readonly top: number
}

// How a string is set: the start of its line, the width of a unit of text
// space on the page, and its spacing beyond the glyphs' widths.
export interface Setting {
  readonly x: number
  readonly y: number
  readonly scale: number
  readonly size: number
  readonly character: number
  readonly word: number
  readonly stretch: number
  readonly clip: Clip | undefined
}

// Glyphs further apart than this, in ems, are of two words. Kerning in the
// above-5% lists moves a glyph by at most 0.06.
const WORD_GAP = 0.25

// A string whose line is this far outside the clip still shows part of its
// glyphs, in points.
const CLIP_SLACK = 1

const isHidden = ({ x, y, clip }: Setting, reach: number) =>
  clip !== undefined &&
  (y < clip.bottom - CLIP_SLACK ||
    y > clip.top + CLIP_SLACK ||
    Math.max(x, reach) < clip.left - CLIP_SLACK ||
    Math.min(x, reach) > clip.right + CLIP_SLACK)

// Collects a page's words, at most `max`.
export const wordCollector = (max: number) => {
  const words: Array<Word> = []
  // Whether the last glyph was white space.
  let ended = true

  const joins = (last: Word | undefined, next: Word, em: number) =>
    last !== undefined &&
    Math.abs(last.y - next.y) <= em * WORD_GAP &&
    Math.abs(next.x - last.reach) <= em * WORD_GAP

  // Adds a string's words, its first to the last word where they join: not
  // when it is `apart`, white space between them.
  const add = (made: ReadonlyArray<Word>, apart: boolean, em: number) => {
    const last = words.at(-1)
    const [first, ...rest] = made
    if (
      last !== undefined &&
      first !== undefined &&
      !apart &&
      joins(last, first, em)
    ) {
      last.text += first.text
      last.reach = first.reach
      words.push(...rest)
    } else words.push(...made)
  }

  // Adds the string `parts` sets, its glyphs' strings and the gaps between
  // them in thousandths of an em. A string set wholly outside the clip is
  // left out. How far it moves the text on, in text space, and how many
  // characters it holds; undefined when the page has over `max` words or a
  // part is neither.
  const show = (
    parts: ReadonlyArray<Value>,
    glyphs: Glyphs,
    setting: Setting
  ) => {
    const { x, y, scale, size, stretch } = setting
    const em = size * Math.abs(scale)
    const made: Array<Word> = []
    let moved = 0
    let characters = 0
    const before = ended
    // Whether white space sets the string's first word apart.
    let apart = false
    for (const part of parts) {
      if (typeof part === "number") {
        moved -= (part / 1000) * size * stretch
        continue
      }
      if (!(part instanceof Uint8Array)) return undefined
      glyphs(part, (text, ems, spaced) => {
        const from = x + moved * scale
        moved +=
          (ems * size + setting.character + (spaced ? setting.word : 0)) *
          stretch
        characters += text.length
        if (text.trim() === "") {
          ended = true
          return
        }
        const next: Word = {
          x: from,
          y,
          text,
          reach: x + moved * scale,
          spaced: false,
        }
        const last = made.at(-1)
        if (last === undefined) apart = ended
        if (last !== undefined && !ended && joins(last, next, em)) {
          last.text += text
          last.reach = next.reach
        } else made.push(next)
        ended = false
      })
    }
    if (isHidden(setting, x + moved * scale)) {
      ended = before
      return { moved, characters }
    }
    add(made, apart, em)
    return words.length > max ? undefined : { moved, characters }
  }

  return { words: words as ReadonlyArray<Word>, show }
}
