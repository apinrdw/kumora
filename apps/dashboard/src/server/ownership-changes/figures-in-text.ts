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

// A piece that isn't a whole number but still states one: a decimal tail on a
// number not grouped, as a filer's `119,7` too, or a list's or a sentence's
// own separator at its end.
const TAILED = /^(\d+)[.,]\d{1,2}$/
const ENDED = /^(.*\d)[.,]$/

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

// What a piece that isn't a whole number as it stands states.
const numbersOfBroken = Effect.fnUntraced(function* (piece: string) {
  const tailed = TAILED.exec(piece)?.[1]
  return tailed === undefined
    ? yield* numbersOf(ENDED.exec(piece)?.[1] ?? "")
    : [Number(tailed), Number(piece.replace(",", "."))]
})

// A number a stretch may hold: its pieces from `from` up to `to`, what it
// states, and whether it isn't a whole number.
interface Reading {
  readonly from: number
  readonly to: number
  readonly numbers: ReadonlyArray<number>
  readonly broken: 0 | 1
}

// Every number the pieces of a stretch may hold: any run of them that is
// whole together, and each that isn't alone.
const readingsOf = Effect.fnUntraced(function* (pieces: ReadonlyArray<string>) {
  const readings: Array<Reading> = []
  for (let from = 0; from < pieces.length; from++) {
    let written = ""
    for (let to = from + 1; to <= pieces.length; to++) {
      written += pieces[to - 1] ?? ""
      const numbers = yield* numbersOf(written)
      if (numbers.length > 0) readings.push({ from, to, numbers, broken: 0 })
      else if (to === from + 1)
        readings.push({
          from,
          to,
          numbers: yield* numbersOfBroken(written),
          broken: 1,
        })
      if (written.length >= MAX_NUMBER) break
    }
  }
  return readings
})

// The numbers of `stretch`: those of each way to read it whole that leaves
// the fewest broken pieces.
const numbersIn = Effect.fnUntraced(function* (stretch: string) {
  const pieces = stretch.trim().split(/\s+/)
  const readings = yield* readingsOf(pieces)
  // The fewest broken pieces before each piece, and from it on. `readings`
  // go by `from`, so each is settled before it is read.
  const before = pieces.map(() => Infinity).concat(Infinity)
  const after = [...before]
  before[0] = 0
  after[pieces.length] = 0
  const at = (fewest: ReadonlyArray<number>, index: number) =>
    fewest[index] ?? Infinity
  for (const { from, to, broken } of readings)
    before[to] = Math.min(at(before, to), at(before, from) + broken)
  for (const { from, to, broken } of [...readings].reverse())
    after[from] = Math.min(at(after, from), at(after, to) + broken)
  return readings
    .filter(
      ({ from, to, broken }) =>
        at(before, from) + broken + at(after, to) === at(before, pieces.length)
    )
    .flatMap(({ numbers }) => numbers)
})

// The first share figure of `reports`, before, after or a transaction's,
// that `text` doesn't state as a whole number; one that is none or zero, as
// a dash or Nihil may state, isn't looked for.
export const missingFigure = Effect.fnUntraced(function* (
  reports: ReadonlyArray<Report>,
  text: string
) {
  const stated = new Set<number>()
  for (const [stretch] of text.matchAll(STRETCH))
    for (const number of yield* numbersIn(stretch)) stated.add(number)
  const missing = reports
    .flatMap(({ shares_before, shares_after, transactions }) => [
      shares_before,
      shares_after,
      ...transactions.map(({ shares }) => shares),
    ])
    .find((figure) => figure !== null && figure !== 0 && !stated.has(figure))
  return Option.fromNullishOr(missing)
})
