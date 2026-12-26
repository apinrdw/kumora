// Whether the share figures of a Workers AI answer are in the text it was
// given, each as a whole number (ticket apinrdw/kumora#1160): Workers AI has
// left digits out of a figure and added some. Our PDF reader can split a
// number into runs, as SPMA's 4.022.247.263 into `4  .0  22.247.263`, or
// wrap it, so the numbers of a stretch of digits, separators and spaces are
// told apart by the readings of it that leave the fewest pieces that aren't
// whole numbers. That one has a single reading, the whole number, so its
// 22.247.263 isn't in the text. A stretch that reads two ways as well, as
// `1  10.000`, a row's number and its shares or 110.000, gives the numbers of
// both: a right figure is never lost to a guess, and the plain rules
// (answer.ts) still mark one that doesn't add up.
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
import { Effect, Option } from "effect"

import type { Report } from "./answer.ts"

// Digits, separators and spaces, from a digit on: a separator before the
// first, as in `Rp.1.000`, is the words'.
const STRETCH = /\d[\d.,\s]*/g

// Grouped by dots or by commas, and at most two decimals after the other
// one, or not grouped.
const WHOLE =
  /^(?:([1-9]\d{0,2}(?:\.\d{3})+)(,\d{1,2})?|([1-9]\d{0,2}(?:,\d{3})+)(\.\d{1,2})?|(0|[1-9]\d*))$/

// What isn't a whole number but still states one: a decimal tail on a
// number not grouped, as a filer's `119,7` too, or a list's or a sentence's
// own separator at its end.
const TAILED = /^(\d+)[.,]\d{1,2}$/
const ENDED = /^(.*\d)[.,]$/

// A row's or a list's number, as the 7 of `7.  100.000`: whole, so the figure
// after it is read alone as well as with it, 7.100.000.
const ITEM = /^[1-9]\d?\.$/

// The longest a number runs, separators in it: 999.999.999.999.999,99 is
// under it. It bounds how many pieces are tried as one.
const MAX_NUMBER = 24

// The numbers `written` states when it is one whole number, its decimals
// left out and in; none when it isn't one.
const numbersOf = Effect.fnUntraced(function* (written: string) {
  const [, dots, dotsTail = "", commas, commasTail = "", plain] =
    WHOLE.exec(written) ?? []
  const whole = (dots ?? commas ?? plain)?.replaceAll(/[.,]/g, "")
  if (whole === undefined) return []
  const tail = (dotsTail || commasTail).replace(",", ".")
  return tail === "" ? [Number(whole)] : [Number(whole), Number(whole + tail)]
})

// What the pieces read as one, `written`, state, and whether they leave it
// broken: undefined when they aren't one number. One piece, `alone`, always
// reads as something, if only as nothing stated.
const readingOf = Effect.fnUntraced(function* (
  written: string,
  alone: boolean
) {
  const whole = yield* numbersOf(written)
  if (whole.length > 0) return { numbers: whole, broken: 0 }
  if (alone && ITEM.test(written))
    return { numbers: [Number.parseInt(written, 10)], broken: 0 }
  const bare = ENDED.exec(written)?.[1] ?? written
  const ended = yield* numbersOf(bare)
  if (ended.length > 0) return { numbers: ended, broken: 1 }
  const tailed = TAILED.exec(bare)?.[1]
  if (tailed !== undefined)
    return {
      numbers: [Number(tailed), Number(bare.replace(",", "."))],
      broken: 1,
    }
  return alone ? { numbers: [], broken: 1 } : undefined
})

// Hands `each` every reading of the pieces from `from` on as one number, and
// the piece after it. Readings are handed over, never held: a page full of
// digits has a million.
//
// Decision: a report's parse is bounded to fit 40 MiB of the Worker's heap
// (apps/dashboard/docs/adr/0045-a-holdings-parse-fits-a-bounded-heap.md)
const eachReading = Effect.fnUntraced(function* (
  pieces: ReadonlyArray<string>,
  from: number,
  each: (numbers: ReadonlyArray<number>, broken: number, to: number) => void
) {
  let written = ""
  for (let to = from + 1; to <= pieces.length; to++) {
    written += pieces[to - 1] ?? ""
    const reading = yield* readingOf(written, to === from + 1)
    if (reading !== undefined) each(reading.numbers, reading.broken, to)
    if (written.length >= MAX_NUMBER) break
  }
})

// Takes out of `wanted` the numbers of `stretch`: those of each way to read
// it whole that leaves the fewest broken pieces.
const findIn = Effect.fnUntraced(function* (
  wanted: Set<number>,
  stretch: string
) {
  const pieces = stretch.trim().split(/\s+/)
  // The fewest broken pieces from each piece on, then before each.
  const after = new Float64Array(pieces.length + 1).fill(Infinity)
  const before = after.slice()
  after[pieces.length] = 0
  before[0] = 0
  const at = (fewest: Float64Array, index: number) => fewest[index] ?? Infinity
  for (let from = pieces.length - 1; from >= 0; from--)
    yield* eachReading(pieces, from, (_, broken, to) => {
      after[from] = Math.min(at(after, from), broken + at(after, to))
    })
  for (let from = 0; from < pieces.length; from++)
    yield* eachReading(pieces, from, (numbers, broken, to) => {
      const reached = at(before, from) + broken
      before[to] = Math.min(at(before, to), reached)
      if (reached + at(after, to) === at(after, 0))
        for (const number of numbers) wanted.delete(number)
    })
})

// The first share figure of `reports`, before, after or a transaction's,
// that `text` doesn't state as a whole number; one that is none or zero, as
// a dash or Nihil may state, isn't looked for.
export const missingFigure = Effect.fnUntraced(function* (
  reports: ReadonlyArray<Report>,
  text: string
) {
  const figures = reports
    .flatMap(({ shares_before, shares_after, transactions }) => [
      shares_before,
      shares_after,
      ...transactions.map(({ shares }) => shares),
    ])
    .flatMap((figure) => (figure === null || figure === 0 ? [] : [figure]))
  const wanted = new Set(figures)
  for (const [stretch] of text.matchAll(STRETCH)) {
    if (wanted.size === 0) break
    yield* findIn(wanted, stretch)
  }
  return Option.fromUndefinedOr(figures.find((figure) => wanted.has(figure)))
})
