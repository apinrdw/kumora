// A register report's ultimate-beneficial-owner table (spec apinrdw/kumora#835,
// "Parser"), read from the PDF IDX publishes it as. IDX has generated two
// forms of it: JasperReports' until late November 2026, a browser print
// since. Both draw every cell's borders, so a cell is found by them, and
// every column by its label. Only the Indonesian table, the first, is read.
// Strict: any layout it doesn't know fails the report. A failure never
// quotes the file, whose cells hold home addresses.
import { Effect, Schema } from "effect"

import { Month } from "@/domain/holdings"

import { REGISTER_REPORT_TITLE } from "../disclosures/register-report-title.ts"
import { openPdf } from "./pdf.ts"
import type { PdfPage, Rule, TextRun } from "./pdf-content.ts"

export class RegisterReportUnreadable extends Schema.TaggedError<RegisterReportUnreadable>()(
  "RegisterReportUnreadable",
  {
    message: Schema.String,
    // Null when the read ended before the sentence that names it, so whether
    // the file is a register report isn't known.
    period: Schema.NullOr(Month),
  }
) {}

const unreadable = (message: string) =>
  new RegisterReportUnreadable({ message, period: null })

// The first period whose reports hold the table (apinrdw/kumora#835). The
// register-report parse run reads none published before its first day.
export const FIRST_PERIOD = Month.make("2026-04")

// The most rows a table has, and the longest name, route and percentage.
// AADI's 49 rows are the most seen, and MSKY's 96-character name the longest.
// Decision: a report's parse is bounded to fit 48 MiB of the Worker's heap
// (apps/dashboard/docs/adr/0045-a-holdings-parse-fits-a-bounded-heap.md)
export const MAX_OWNER_ROWS = 500
export const MAX_TEXT_LENGTH = 512

export interface OwnerRow {
  // The report's `Nomor`, 1 to N.
  readonly number: number
  // As printed, in one line.
  readonly name: string
  readonly direct: boolean
  // The holder it holds through, as printed; null when blank.
  readonly route: string | null
  // As printed; empty when blank.
  readonly percentage: string
  // × 1000; null when the percentage isn't a number between 0 and 100.
  readonly thousandths: number | null
}

// What a file titled as a register report, or like one, holds:
// - Report: a register report of its period's table.
// - Early: a register report of a period before FIRST_PERIOD.
// - Other: not a register report.
type RegisterReportRead =
  | {
      readonly _tag: "Report"
      readonly period: Month
      readonly rows: ReadonlyArray<OwnerRow>
    }
  | { readonly _tag: "Early"; readonly period: Month }
  | { readonly _tag: "Other" }

const MONTHS = [
  "januari",
  "februari",
  "maret",
  "april",
  "mei",
  "juni",
  "juli",
  "agustus",
  "september",
  "oktober",
  "november",
  "desember",
]

// The sentence only a register report holds, and its period: `… yang
// berakhir pada akhir bulan Oktober - 2026`, or a day's date in forms before
// April 2026. It can break over lines, or a page.
const PERIOD = new RegExp(
  `${REGISTER_REPORT_TITLE} yang berakhir pada (?:akhir bulan |\\d{1,2} )([A-Za-z]+) (?:- )?(\\d{4})`
)

// How much of a page's end a sentence broken over a page needs.
const CARRIED = 300

const HEADING =
  /^Pemilik manfaat \(pengendali tingkat individu(?:al)?\) yang terdiri dari satu pihak atau kelompok yang terorganisasi dari /i

// The lines that follow the table, in either form. An empty table of the
// older form has no header either.
const AFTER_TABLE =
  /^(?:\* ?Persentase Kepemilikan\b|Informasi Lain$|Demikian untuk diketahui\.?$|Hormat Kami,$)/i

// The columns in order, as each form labels them. The address's is never
// read past its label.
const ADDRESS = 2
const NAME_LABEL = "Nama Pemilik Manfaat"
const LABELS: ReadonlyArray<ReadonlyArray<string>> = [
  ["Nomor", "No"],
  [NAME_LABEL],
  ["Alamat"],
  ["Pemegang Saham Langsung Perseroan"],
  ["Nama Pemegang Saham Langsung"],
  ["% Kepemilikan Saham*", "% Kepemilikan Saham"],
]

// Lines this close are one, in points.
const NEAR = 2.5

// The rules that cross `value` on the other axis.
const crossing = (rules: ReadonlyArray<Rule>, value: number) =>
  Effect.sync(() =>
    rules.filter(({ from, to }) => value >= from - NEAR && value <= to + NEAR)
  )

interface Line {
  readonly y: number
  readonly text: string
}

const textOf = (runs: ReadonlyArray<TextRun>) =>
  Effect.sync(() =>
    runs
      .map(({ text }) => text)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim()
  )

// Runs from the top down, and from the left in a line.
const inOrder = (runs: ReadonlyArray<TextRun>) =>
  Effect.sync(() =>
    [...runs].sort((a, b) => (Math.abs(a.y - b.y) <= 1 ? a.x - b.x : b.y - a.y))
  )

// `runs` as lines, from the top down.
const linesOf = Effect.fnUntraced(function* (runs: ReadonlyArray<TextRun>) {
  const lines: Array<{ y: number; runs: Array<TextRun> }> = []
  for (const run of yield* inOrder(runs)) {
    const last = lines.at(-1)
    if (last !== undefined && Math.abs(last.y - run.y) <= 1) last.runs.push(run)
    else lines.push({ y: run.y, runs: [run] })
  }
  const read = yield* Effect.forEach(lines, ({ y, runs: each }) =>
    Effect.map(textOf(each), (text): Line => ({ y, text }))
  )
  return read.filter(({ text }) => text !== "")
})

// The places of `rules` on their own axis, each once, in order.
const places = (rules: ReadonlyArray<Rule>) =>
  Effect.sync(() => {
    const found: Array<number> = []
    for (const at of rules.map((rule) => rule.at).sort((a, b) => a - b))
      if (found.length === 0 || at - (found.at(-1) ?? 0) > NEAR) found.push(at)
    return found
  })

// A table row as one page draws it: the text of each of READ_COLUMNS.
type Cells = ReadonlyArray<string>

// One page's part of the table.
interface TablePart {
  readonly rows: ReadonlyArray<Cells>
  // Where its last row ends.
  readonly bottom: number
}

const columnsAt = Effect.fnUntraced(function* (page: PdfPage, label: TextRun) {
  const edges = yield* places(yield* crossing(page.vertical, label.y))
  if (edges.length !== LABELS.length + 1)
    return yield* unreadable(
      `The ultimate-beneficial-owner table's header has ${edges.length} borders, not ${LABELS.length + 1}`
    )
  return edges
})

// Fails text in a read column's `cell` that isn't surely its own: spaced out,
// over the cell's right border, or set over other text of its line.
const checkCell = Effect.fnUntraced(function* (
  cell: ReadonlyArray<TextRun>,
  right: number
) {
  const printed = cell.filter(({ text }) => text.trim() !== "")
  if (printed.some(({ spaced }) => spaced))
    return yield* unreadable(
      "Text of the ultimate-beneficial-owner table is spaced in a way the reader doesn't know"
    )
  if (printed.some(({ reach }) => reach > right + NEAR))
    return yield* unreadable(
      "Text runs over a border of the ultimate-beneficial-owner table"
    )
  // In order, so the runs of a line are next to each other.
  for (const [index, { x, y }] of printed.entries()) {
    const before = printed[index - 1]
    if (
      before !== undefined &&
      Math.abs(before.y - y) <= 1 &&
      x < before.reach - 0.5
    )
      return yield* unreadable(
        "Text of the ultimate-beneficial-owner table is set over other text"
      )
  }
})

// Each column's text in a row from `top` down to `bottom`. The address
// column's is left out here, so no address leaves this function.
// Decision: a register report's addresses are cut as the table is read
// (apps/dashboard/docs/adr/0154-a-register-reports-addresses-are-cut-as-its-table-is-read.md)
const cellsOf = Effect.fnUntraced(function* (
  page: PdfPage,
  edges: ReadonlyArray<number>,
  top: number,
  bottom: number,
  columns: ReadonlyArray<number>
) {
  const inRow = yield* inOrder(
    page.runs.filter(({ y }) => y <= top && y > bottom)
  )
  if (
    inRow.some(
      ({ x }) => x < (edges[0] ?? 0) - NEAR || x > (edges.at(-1) ?? 0) + NEAR
    )
  )
    return yield* unreadable(
      "Text runs past the ultimate-beneficial-owner table"
    )
  return yield* Effect.forEach(
    columns,
    Effect.fnUntraced(function* (column) {
      const right = edges[column + 1] ?? 0
      const cell = inRow.filter(
        ({ x }) => x >= (edges[column] ?? 0) - 0.5 && x < right - 0.5
      )
      if (column !== ADDRESS) yield* checkCell(cell, right)
      return yield* textOf(cell)
    })
  )
})

const ALL_COLUMNS = LABELS.map((_, index) => index)
// What a row's cells are read of, in this order: ownerRow.
const READ_COLUMNS = ALL_COLUMNS.filter((column) => column !== ADDRESS)

// Where the rows below a header that ends at `bottom` are, down to `end`: a
// row is between two of `lines`, the table's, that its left border joins. One
// split over a page may have no line under it.
const rowBands = Effect.fnUntraced(function* (
  page: PdfPage,
  lines: ReadonlyArray<number>,
  {
    left,
    bottom,
    end,
  }: { readonly left: number; readonly bottom: number; readonly end: number }
) {
  const borders = page.vertical.filter(({ at }) => Math.abs(at - left) <= NEAR)
  const bordered = (y: number) =>
    borders.some((rule) => y > rule.from && y < rule.to)
  const bands: Array<{ readonly from: number; readonly to: number }> = []
  let from = bottom
  for (const to of lines.filter((at) => at < bottom && at > end - NEAR)) {
    if (!bordered((from + to) / 2)) break
    bands.push({ from, to })
    from = to
  }
  const open = Math.min(
    from,
    ...borders.filter((rule) => rule.to > from - NEAR).map((rule) => rule.from)
  )
  if (from - open <= 2 * NEAR) return { bands, bottom: from }
  return { bands: [...bands, { from, to: open }], bottom: open }
})

// The part of the table on `page` whose header holds `label`, its rows those
// above `end`.
const tablePart = Effect.fnUntraced(function* (
  page: PdfPage,
  label: TextRun,
  end: number
) {
  const edges = yield* columnsAt(page, label)
  const [left = 0, second = 0] = edges
  const middle = (left + second) / 2
  const lines = (yield* places(
    yield* crossing(page.horizontal, middle)
  )).reverse()
  const top = lines.filter((at) => at > label.y).at(-1)
  const bottom = lines.find((at) => at < label.y)
  if (top === undefined || bottom === undefined)
    return yield* unreadable(
      "The ultimate-beneficial-owner table's header isn't closed by borders"
    )
  const header = yield* cellsOf(page, edges, top, bottom, ALL_COLUMNS)
  for (const column of ALL_COLUMNS)
    if (LABELS[column]?.includes(header[column] ?? "") !== true)
      return yield* unreadable(
        `Column ${column + 1} of the ultimate-beneficial-owner table isn't labelled ${LABELS[column]?.[0]}`
      )
  const found = yield* rowBands(page, lines, { left, bottom, end })
  return {
    rows: yield* Effect.forEach(found.bands, (band) =>
      cellsOf(page, edges, band.from, band.to, READ_COLUMNS)
    ),
    bottom: found.bottom,
  } satisfies TablePart
})

// Whether a page's last row and the next page's first are one, split by the
// page's end: only one of the two has the row's number.
const joined = (rows: Array<Cells>, part: ReadonlyArray<Cells>) =>
  Effect.sync(() => {
    const last = rows.at(-1)
    const [first, ...rest] = part
    if (
      last === undefined ||
      first === undefined ||
      (last[0] !== "") === (first[0] !== "")
    )
      return [...rows, ...part]
    return [
      ...rows.slice(0, -1),
      last.map((text, column) => `${text} ${first[column] ?? ""}`.trim()),
      ...rest,
    ]
  })

// What one page holds of the table, from y `below` down.
interface PageView {
  readonly page: PdfPage
  readonly below: number
  readonly lines: ReadonlyArray<Line>
  // Whether the line that follows the table is on it, and its y.
  readonly ends: boolean
  readonly floor: number
  // The table's header, by its label.
  readonly label: TextRun | undefined
}

const viewOf = Effect.fnUntraced(function* (page: PdfPage, below: number) {
  const runs = page.runs.filter(({ y }) => y < below)
  const lines = yield* linesOf(runs)
  const end = lines.find(({ text }) => AFTER_TABLE.test(text))
  const floor = end?.y ?? -Infinity
  return {
    page,
    below,
    lines,
    ends: end !== undefined,
    floor,
    label: runs.find(({ text, y }) => y > floor && text.trim() === NAME_LABEL),
  } satisfies PageView
})

// Fails a page with no header of the table that holds some of it: borders
// before any header was found, or text after one was. Only the heading's own
// lines stand before a header.
const checkNoTable = Effect.fnUntraced(function* (
  { page, below, lines, floor }: PageView,
  begun: boolean
) {
  if (begun && lines.some(({ y }) => y > floor))
    return yield* unreadable(
      "The ultimate-beneficial-owner table goes on without its header"
    )
  if (page.vertical.some((rule) => rule.from < below && rule.to > floor))
    return yield* unreadable(
      "The ultimate-beneficial-owner table's header isn't one the reader knows"
    )
})

// Fails a page whose table has text between it and what follows it.
const checkNothingAfter = Effect.fnUntraced(function* (
  { lines, floor }: PageView,
  { bottom }: TablePart
) {
  if (lines.some(({ y }) => y <= bottom && y > floor))
    return yield* unreadable(
      "Text the reader doesn't know follows the ultimate-beneficial-owner table"
    )
})

// The table's rows, from the page its heading is on.
const tableRows = Effect.fnUntraced(function* (
  pageAt: (index: number) => Effect.Effect<PdfPage, RegisterReportUnreadable>,
  pages: number,
  first: number,
  headingAt: number
) {
  let rows: Array<Cells> = []
  let begun = false
  for (let index = first; index < pages; index++) {
    const view = yield* viewOf(
      yield* pageAt(index),
      index === first ? headingAt - 1 : Infinity
    )
    if (view.label === undefined) yield* checkNoTable(view, begun)
    else {
      const part = yield* tablePart(view.page, view.label, view.floor)
      yield* checkNothingAfter(view, part)
      begun = true
      rows = yield* joined(rows, part.rows)
    }
    if (rows.length > MAX_OWNER_ROWS)
      return yield* unreadable(
        `The ultimate-beneficial-owner table has over ${MAX_OWNER_ROWS} rows`
      )
    if (view.ends) return rows as ReadonlyArray<Cells>
  }
  return yield* unreadable("The ultimate-beneficial-owner table has no end")
})

// `41,096 %`, `82,0144`, `0 %`. A dot before three digits groups thousands.
const PERCENTAGE_TEXT = /^(\d{1,3})(?:[.,](\d+))?\s*%?$/
const THOUSANDS = /^[1-9]\d{0,2}\.\d{3}\s*%?$/

const thousandthsOf = (text: string) =>
  Effect.sync(() => {
    const [, whole, fraction = ""] = PERCENTAGE_TEXT.exec(text) ?? []
    if (whole === undefined || THOUSANDS.test(text)) return null
    const thousandths = Math.round(Number(`${whole}.${fraction || "0"}`) * 1000)
    return thousandths <= 100_000 ? thousandths : null
  })

const DIRECT_FLAGS: ReadonlyMap<string, boolean> = new Map([
  ["Ya", true],
  ["Tidak", false],
])

const ownerRow = Effect.fnUntraced(function* (cells: Cells, index: number) {
  const [number, name = "", flag = "", route = "", percentage = ""] = cells
  const where = `Row ${index + 1} of the ultimate-beneficial-owner table`
  if (number !== String(index + 1))
    return yield* unreadable(`${where} isn't numbered ${index + 1}`)
  const direct = DIRECT_FLAGS.get(flag)
  if (direct === undefined)
    return yield* unreadable(`${where} says neither Ya nor Tidak`)
  if ([name, route, percentage].some((text) => text.length > MAX_TEXT_LENGTH))
    return yield* unreadable(`${where} is over ${MAX_TEXT_LENGTH} characters`)
  return {
    number: index + 1,
    name,
    direct,
    route: route === "" ? null : route,
    percentage,
    thousandths: yield* thousandthsOf(percentage),
  } satisfies OwnerRow
})

const periodOf = (text: string) =>
  Effect.sync(() => {
    const [, month = "", year] = PERIOD.exec(text) ?? []
    const index = MONTHS.indexOf(month.toLowerCase())
    return year === undefined
      ? undefined
      : index === -1
        ? null
        : Month.make(`${year}-${String(index + 1).padStart(2, "0")}`)
  })

// What the file holds. One that isn't a PDF this reads fails: what it holds
// isn't known.
export const readRegisterReport = Effect.fnUntraced(function* (
  bytes: Uint8Array
) {
  const asUnreadable = Effect.mapError(
    ({ message }: { readonly message: string }) => unreadable(message)
  )
  const pdf = yield* openPdf(bytes).pipe(asUnreadable)
  // The table's first page is read twice: its heading is on it.
  const pageAt = (index: number) => pdf.page(index).pipe(asUnreadable)
  // Undefined until found.
  let period: Month | undefined
  let carried = ""
  // A failure once the period is known carries it.
  const ofPeriod = <A, E>(
    effect: Effect.Effect<A, { readonly message: string }, E>
  ) =>
    Effect.mapError(
      effect,
      ({ message }) =>
        new RegisterReportUnreadable({ message, period: period ?? null })
    )
  for (let index = 0; index < pdf.pages; index++) {
    const lines = yield* linesOf((yield* ofPeriod(pageAt(index))).runs)
    if (period === undefined) {
      const text = `${carried} ${lines.map((line) => line.text).join(" ")}`
      const found = yield* periodOf(text)
      carried = text.slice(-CARRIED)
      if (found === null)
        return yield* unreadable("The register report's period isn't a month")
      period = found
      if (period !== undefined && period < FIRST_PERIOD)
        return { _tag: "Early", period } satisfies RegisterReportRead
    }
    const heading = lines.find(({ text }) => HEADING.test(text))
    if (heading === undefined) continue
    if (period === undefined) break
    const rows = yield* tableRows(pageAt, pdf.pages, index, heading.y).pipe(
      Effect.flatMap((cells) => Effect.forEach(cells, ownerRow)),
      ofPeriod
    )
    return { _tag: "Report", period, rows } satisfies RegisterReportRead
  }
  if (period === undefined)
    return { _tag: "Other" } satisfies RegisterReportRead
  return yield* ofPeriod(
    Effect.fail(
      unreadable("The register report has no ultimate-beneficial-owner table")
    )
  )
})
