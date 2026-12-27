// IDX's daily "holders above 5%" list as it published it before its xlsx
// reports: a disclosure's PDF, KSEI's letter on its first page and the table
// from the second on, with the xlsx's title and 18 columns
// (above-5-layout.ts). Read into the rows xlsx.ts reads of the xlsx, so both
// meet the same checks in above-5.ts. Every cell's borders are drawn, so a
// cell is found by them. Issue apinrdw/kumora#1175.
//
// A failure never quotes a cell: two columns hold the holders' home
// addresses, and text read wrongly could be from them.
// Decision: the above-5% list is read from its PDF before the xlsx reports
// (apps/dashboard/docs/adr/0202-the-above-5-list-is-read-from-its-pdf-before-the-xlsx-reports.md)
import { WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import {
  CHANGE,
  CODE,
  CURRENT,
  headerRows,
  HELD_ON,
  INVESTOR_COLUMNS,
  LEGEND,
  MONTHS,
  NATIONALITY,
  NO,
  PREVIOUS,
  TITLE,
} from "./above-5-layout.ts"
import { openPdf, type PdfKind } from "./pdf.ts"
import type { PdfPage, Rule, TextRun } from "./pdf-content.ts"
import { NO_CHARACTER } from "./pdf-fonts.ts"
import type { ReadRow } from "./xlsx.ts"

export class Above5PdfUnreadable extends Schema.TaggedError<Above5PdfUnreadable>()(
  "Above5PdfUnreadable",
  { message: Schema.String }
) {}

const unreadable = (message: string) => new Above5PdfUnreadable({ message })

// The largest of the 697 published has 2.5 MB, 104,403 objects, 40 pages,
// 3,700 words and 750 lines a page.
// Decision: a report's parse is bounded to fit 40 MiB of the Worker's heap
// (apps/dashboard/docs/adr/0045-a-holdings-parse-fits-a-bounded-heap.md)
export const ABOVE_5_PDF: PdfKind = {
  maxBytes: 4 * 1024 * 1024,
  maxObjects: 150_000,
  maxStreamBytes: 1024 * 1024,
  maxInflatedBytes: 32 * 1024 * 1024,
  packed: true,
  measured: true,
}

// Bumped whenever reading a list's day changes: the above-5% parse run then
// reads every list's day again. What is parsed of a list is versioned by
// ABOVE_5_PARSER_VERSION (above-5.ts).
export const ABOVE_5_PDF_VERSION = 1

const COLUMNS = 18
// The holder's address, `Alamat` and `Alamat (Lanjutan)`: never read past
// their labels, and a page where one runs on into the next column is refused.
const ADDRESS: ReadonlySet<number> = new Set([6, 7])
// The columns read whose cell is a row's own, not its investor's.
const ROW_COLUMNS = Array.from(
  { length: COLUMNS },
  (_, column) => column
).filter((column) => !INVESTOR_COLUMNS.includes(column) && !ADDRESS.has(column))
// The first columns of the header's two `Kepemilikan Per`, each over three.
const SIDES = [PREVIOUS.shares, CURRENT.shares]
const isSide = (column: number) =>
  column >= PREVIOUS.shares && column <= CURRENT.percentage

// Lines this close are one, in points: a border is drawn 0.5 wide.
const NEAR = 1.2

// Words on one line are this close, in points.
const LINE = 0.5

// Text goes on across a border into the next column when it starts this near
// the text before it, in points. In the 697 files published an address and
// the nationality beside it are never nearer than 1.02.
const RUNS_ON = 0.9

// The most a holder's text is past the table's end where a page splits its
// cell, in points (1 in the files published).
const PAST = 2

// The words of the print title some lists have at their pages' left edge,
// over the table's first column or beside it.
const PRINT_TITLE: ReadonlySet<string> = new Set(["#Kode", "#", "Kode", "A"])

// Plain, as pdf-content.ts is: called for each of a page's ~1,100 cells.
const textOf = (words: ReadonlyArray<TextRun>) =>
  words.length === 1
    ? (words[0]?.text ?? "")
    : [...words]
        .sort((a, b) => (Math.abs(a.y - b.y) <= LINE ? a.x - b.x : b.y - a.y))
        .map(({ text }) => text)
        .join(" ")

// The places of `rules` on their own axis, each once, in order.
const placesOf = (rules: ReadonlyArray<Rule>) => {
  const found: Array<number> = []
  for (const at of rules.map((rule) => rule.at).sort((a, b) => a - b))
    if (found.length === 0 || at - (found.at(-1) ?? 0) > NEAR) found.push(at)
  return found
}

interface Cell {
  readonly top: number
  readonly bottom: number
  readonly words: Array<TextRun>
}

// A page's table: each column's cells, from the top down, and the words over
// and under it.
interface Table {
  readonly grid: ReadonlyArray<ReadonlyArray<Cell>>
  readonly edges: ReadonlyArray<number>
  readonly top: number
  readonly bottom: number
  readonly above: ReadonlyArray<TextRun>
  readonly below: ReadonlyArray<TextRun>
}

// Where `word` is, for the cell it is in: its line is a little over the
// cell's lower border.
const lineOf = ({ y }: TextRun) => y + 1

// The column `word` starts in.
const columnOf = (edges: ReadonlyArray<number>, word: TextRun) =>
  edges.filter((edge) => edge <= word.x + NEAR / 2).length - 1

// Each column's cells between the page's borders, and the table's ends.
const gridOf = (page: PdfPage, edges: ReadonlyArray<number>) => {
  // A cell cut by the page's end has no border under or over it.
  const top = Math.max(...page.vertical.map(({ to }) => to))
  const bottom = Math.min(...page.vertical.map(({ from }) => from))
  const cuts = [top, bottom].map((at): Rule => ({ at, from: 0, to: 0 }))
  const grid = Array.from({ length: COLUMNS }, (_, column) => {
    const middle = ((edges[column] ?? 0) + (edges[column + 1] ?? 0)) / 2
    const lines = placesOf([
      ...page.horizontal.filter(
        ({ from, to }) => from - NEAR <= middle && to + NEAR >= middle
      ),
      ...cuts,
    ])
    return lines
      .slice(0, -1)
      .map((below, index): Cell => ({
        bottom: below,
        top: lines[index + 1] ?? below,
        words: [],
      }))
      .reverse()
  })
  return { grid, top, bottom }
}

const HEADER_DATE = /^(\d{2})-([A-Z]{3})-(\d{4})$/

// Whether `text` may cross its column's right border: the header's two dates,
// whose merged cells hide it, and the legend's first word, under `No`.
const mayCross = (text: string) => HEADER_DATE.test(text) || text === LEGEND[0]

// Why `word`, in a cell of `column`, can't be taken for that cell's text.
const misread = (
  edges: ReadonlyArray<number>,
  column: number,
  word: TextRun
) => {
  if (word.reach > (edges[column + 1] ?? 0) + NEAR && !mayCross(word.text))
    return "crosses its border"
  return !ADDRESS.has(column) && word.text.includes(NO_CHARACTER)
    ? "has a character its font doesn't name"
    : undefined
}

// Why `word`, in `cell` of `column`, can't be; or, in no cell, why it isn't
// text over or under the table.
const misplaced = (
  { edges, top, bottom }: Pick<Table, "edges" | "top" | "bottom">,
  column: number,
  cell: Cell | undefined,
  word: TextRun
) => {
  if (column < 0 || column >= COLUMNS) return "is beside its table"
  const inside = lineOf(word) <= top && lineOf(word) > bottom
  const wrong =
    cell === undefined
      ? inside && "is in no cell"
      : misread(edges, column, word)
  return wrong ? `${wrong} in column ${column + 1}` : undefined
}

// Whether an address runs on into the nationality beside it.
const addressRunsOn = (grid: Table["grid"]) => {
  const wordsIn = (column: number) =>
    (grid[column] ?? []).flatMap(({ words }) => words)
  const addresses = [...ADDRESS].flatMap(wordsIn)
  return wordsIn(NATIONALITY).some((word) =>
    addresses.some(
      ({ y, reach }) => Math.abs(y - word.y) <= LINE && word.x - reach < RUNS_ON
    )
  )
}

const tableOf = Effect.fnUntraced(function* (page: PdfPage, number: number) {
  const edges = placesOf(page.vertical)
  if (edges.length !== COLUMNS + 1)
    return yield* unreadable(
      `Page ${number}'s table has ${edges.length} column borders, not ${COLUMNS + 1}`
    )
  const { grid, top, bottom } = gridOf(page, edges)
  const above: Array<TextRun> = []
  const below: Array<TextRun> = []
  const drawn = page.runs.filter(
    (word) => columnOf(edges, word) > NO || !PRINT_TITLE.has(word.text)
  )
  for (const word of drawn) {
    const column = columnOf(edges, word)
    const y = lineOf(word)
    // The legend's rows can have borders under the table's end.
    const cell = grid[column]?.find((each) => y <= each.top && y > each.bottom)
    const wrong = misplaced({ edges, top, bottom }, column, cell, word)
    if (wrong !== undefined)
      return yield* unreadable(`Page ${number}'s text ${wrong}`)
    const words = cell?.words ?? (y > top ? above : below)
    words.push(word)
  }
  if (addressRunsOn(grid))
    return yield* unreadable(
      `Page ${number} has an address that runs on into column ${NATIONALITY + 1}`
    )
  return { grid, edges, top, bottom, above, below } satisfies Table
})

// `words` a line at a time, from the top down.
const linesOf = (words: ReadonlyArray<TextRun>) => {
  const lines: Array<Array<TextRun>> = []
  for (const word of [...words].sort((a, b) => b.y - a.y)) {
    const line = lines.at(-1)
    if (line !== undefined && Math.abs((line[0]?.y ?? 0) - word.y) <= LINE)
      line.push(word)
    else lines.push([word])
  }
  return lines
}

const textLines = (words: ReadonlyArray<TextRun>) => linesOf(words).map(textOf)

const TITLE_DATE = /^(\d{1,2}) ([A-Z][a-z]{2}) (\d{4})$/

// The day `text` names, as `pattern` splits it; undefined when it is none.
const dayOf = (pattern: RegExp, text: string) => {
  const [, day = "", month = "", year = ""] = pattern.exec(text) ?? []
  const index = MONTHS.findIndex(
    (name) => name.toUpperCase() === month.toUpperCase()
  )
  const iso = `${year}-${String(index + 1).padStart(2, "0")}-${day.padStart(2, "0")}`
  return Schema.is(WibDate)(iso) ? iso : undefined
}

// The day the title over a page's table names, and the words left over it;
// the day is undefined where there is no title.
const titleOf = Effect.fnUntraced(function* (
  above: ReadonlyArray<TextRun>,
  number: number
) {
  let date: WibDate | undefined
  const rest: Array<TextRun> = []
  for (const line of linesOf(above)) {
    const text = textOf(line)
    if (date !== undefined || !text.startsWith(`${TITLE} `)) {
      rest.push(...line)
      continue
    }
    date = dayOf(TITLE_DATE, text.slice(TITLE.length + 1))
    if (date === undefined)
      return yield* unreadable(`Page ${number}'s title has no date`)
  }
  return { date, rest }
})

// The rows of one holder on one page, or on two that split it.
interface Part {
  readonly stock: string
  // The holder's texts, by column, a line at a time: a page's end can fall
  // between two lines of a name.
  readonly holder: Map<number, ReadonlyArray<string>>
  readonly rows: Array<Map<number, string>>
}

// A page's holders and the legend's lines on it.
interface PageRead {
  readonly parts: ReadonlyArray<Part>
  readonly legend: ReadonlyArray<string>
}

// The words of the `Kepemilikan Per` over a side's three columns, which
// crosses their borders.
const sideWords = ({ grid }: Table, side: number) =>
  [side, side + 1, side + 2].flatMap((column) => grid[column]?.[0]?.words ?? [])

// The previous day the first page's header names.
const headerDay = Effect.fnUntraced(function* (table: Table, number: number) {
  const text = textOf(sideWords(table, PREVIOUS.shares))
  const day = dayOf(HEADER_DATE, text.slice(HELD_ON.length + 1))
  if (day === undefined)
    return yield* unreadable(
      `Page ${number}'s header names no previous trading day`
    )
  return day
})

// Whether a page's table repeats the header: some lists have it on their
// first page alone.
const hasHeader = ({ grid }: Table) =>
  textOf(grid[CODE]?.[0]?.words ?? []).startsWith("Kode ")

// Adds `lines` to what a holder's cell says in `column`, before or after it.
// A cell that a page's end splits is drawn on both pages, each showing the
// lines on its side of the end, and one near it on both.
const join = (
  holder: Part["holder"],
  column: number,
  lines: ReadonlyArray<string>,
  side: "before" | "after"
) => {
  const said = holder.get(column) ?? []
  const [first, second] = side === "before" ? [lines, said] : [said, lines]
  let both = Math.min(first.length, second.length)
  while (
    both > 0 &&
    first.slice(-both).join("\n") !== second.slice(0, both).join("\n")
  )
    both--
  const joined = [...first, ...second.slice(both)]
  if (joined.length > 0) holder.set(column, joined)
}

// Checks a page's header, two rows over the data, and returns the lines in
// its cells that aren't its own, by column: a holder split by the page's end
// is named in the middle of its cell, which can be under the header.
// Decision: a report header must match a known layout exactly, or the day fails
// (apps/dashboard/docs/adr/0046-a-holdings-header-must-match-a-known-layout-exactly.md)
const checkHeader = Effect.fnUntraced(function* (
  table: Table,
  number: number,
  expected: Effect.Success<ReturnType<typeof headerRows>>
) {
  const { grid } = table
  const left = new Map<number, ReadonlyArray<string>>()
  const check = Effect.fnUntraced(function* (
    column: number,
    words: ReadonlyArray<TextRun>,
    label: string
  ) {
    const lines = textLines(words)
    const own = lines.findIndex(
      (_, index) => lines.slice(0, index + 1).join(" ") === label
    )
    const rest = lines.slice(own + 1)
    if (own === -1 || (rest.length > 0 && !INVESTOR_COLUMNS.includes(column)))
      return yield* unreadable(
        `Page ${number}'s header isn't ${label} in column ${column + 1}`
      )
    if (rest.length > 0) left.set(column, rest)
  })
  for (const side of SIDES)
    yield* check(side, sideWords(table, side), expected.header[side] ?? "")
  for (let column = 0; column < COLUMNS; column++)
    // The addresses' two labels are the only words read of their columns.
    yield* check(
      column,
      grid[column]?.[isSide(column) ? 1 : 0]?.words ?? [],
      (isSide(column) ? expected.subheader : expected.header)[column] ?? ""
    )
  return left
})

// Whether two cells of a row, or of a holder, are drawn side by side.
const beside = (one: Cell | undefined, other: Cell) =>
  one !== undefined &&
  Math.abs(one.top - other.top) <= NEAR &&
  Math.abs(one.bottom - other.bottom) <= NEAR

// A page's cells under its header, by column.
type CellsOf = (column: number) => ReadonlyArray<Cell>

// The cell in each of `columns` beside `cell`, their `index`th.
const cellsBeside = Effect.fnUntraced(function* (
  cellsOf: CellsOf,
  columns: ReadonlyArray<number>,
  cell: Cell,
  index: number,
  number: number
) {
  const found: Array<readonly [column: number, words: Cell["words"]]> = []
  for (const column of columns) {
    const each = cellsOf(column)[index]
    if (each === undefined || !beside(each, cell))
      return yield* unreadable(
        `Page ${number}'s table is out of line in column ${column + 1}`
      )
    if (each.words.length > 0) found.push([column, each.words])
  }
  return found
})

// What a page's table holds in the `index`th cell of `No`, `cell`, with the
// rows from the `from`th on that are beside it.
const partAt = Effect.fnUntraced(function* (
  cellsOf: CellsOf,
  { cell, index, from }: { cell: Cell; index: number; from: number },
  number: number
) {
  const holder = yield* cellsBeside(
    cellsOf,
    INVESTOR_COLUMNS,
    cell,
    index,
    number
  )
  const codes = cellsOf(CODE)
  const rows: Part["rows"] = []
  for (let row = from; row < codes.length; row++) {
    const code = codes[row]
    if (code === undefined || code.bottom < cell.bottom - NEAR) break
    const cells = yield* cellsBeside(cellsOf, ROW_COLUMNS, code, row, number)
    rows.push(new Map(cells.map(([column, words]) => [column, textOf(words)])))
  }
  return {
    stock: rows[0]?.get(CODE) ?? "",
    holder: new Map(
      holder.map(([column, words]) => [column, textLines(words)])
    ),
    rows,
  } satisfies Part
})

// A page's holders: the cells under the header, a holder's across its rows.
const partsOf = Effect.fnUntraced(function* (table: Table, number: number) {
  const headed = hasHeader(table)
  const under = table.grid.map((cells, column) =>
    cells.slice(headed ? (isSide(column) ? 2 : 1) : 0)
  )
  const cellsOf: CellsOf = (column) => under[column] ?? []
  const parts: Array<Part> = []
  const legend: Array<string> = []
  let from = 0
  for (const [index, cell] of cellsOf(NO).entries()) {
    const no = textOf(cell.words)
    if (no === LEGEND[0]) {
      legend.push(no)
      from++
      continue
    }
    const part = yield* partAt(cellsOf, { cell, index, from }, number)
    from += part.rows.length
    // The rows under the list, empty or the legend's, have borders too.
    const blank = part.rows.every(({ size }) => size === 0)
    if (blank && part.holder.size === 0) continue
    if (legend.length > 0 || blank)
      return yield* unreadable(
        `Page ${number}'s table has text that is no holder's`
      )
    parts.push(part)
  }
  return { parts, legend } satisfies PageRead
})

// Adds the words just past a page's table, over or under it, to the holder
// its end split. Any further from it are no holder's.
const addPast = Effect.fnUntraced(function* (
  part: Part | undefined,
  words: ReadonlyArray<TextRun>,
  side: "before" | "after",
  { edges, top, bottom }: Table,
  number: number
) {
  const outside = `Page ${number} has text outside its table`
  if (
    words.some(
      (word) => lineOf(word) > top + PAST || lineOf(word) <= bottom - PAST
    )
  )
    return yield* unreadable(outside)
  for (const column of new Set(words.map((word) => columnOf(edges, word)))) {
    if (ADDRESS.has(column)) continue
    if (part === undefined || !INVESTOR_COLUMNS.includes(column))
      return yield* unreadable(outside)
    const said = words.filter((word) => columnOf(edges, word) === column)
    join(part.holder, column, textLines(said), side)
  }
})

// Whether `next`, the first on its page, is the rest of `last`.
const continues = (last: Part, next: Part) => {
  const [before, after] = [last, next].map(({ holder }) =>
    holder.get(NO)?.join(" ")
  )
  return (
    last.stock === next.stock &&
    (before === undefined || after === undefined || before === after)
  )
}

// Adds the first of a page's `parts` to `last`, the page before's last, when
// it is the rest of it; the parts that begin on the page.
const addRest = (last: Part | undefined, parts: ReadonlyArray<Part>) => {
  const [next, ...others] = parts
  if (last === undefined || next === undefined || !continues(last, next))
    return parts
  for (const [column, lines] of next.holder)
    join(last.holder, column, lines, "after")
  last.rows.push(...next.rows)
  return others
}

const COUNTS: ReadonlySet<number> = new Set([
  PREVIOUS.shares,
  PREVIOUS.combined,
  CURRENT.shares,
  CURRENT.combined,
  CHANGE,
])
const PERCENTAGES: ReadonlySet<number> = new Set([
  PREVIOUS.percentage,
  CURRENT.percentage,
])

// A cell's text as the xlsx holds it: `No` a number, a percentage with its
// two decimals. A count the export read as a decimal is a number there, and
// printed here with a comma for its point and no trailing zeros: `441,4` is
// 441,400, and `441` is itself or 441,000.
const cellOf = (column: number, text: string) => {
  if (column === NO) return /^\d+$/.test(text) ? Number(text) : text
  if (COUNTS.has(column))
    return /^-?\d{1,3}(?:,\d{1,2})?$/.test(text)
      ? Number(text.replace(",", "."))
      : text
  if (PERCENTAGES.has(column) && /^\d{1,3}(?:\.\d{1,2})?$/.test(text))
    return Number(text).toFixed(2)
  return text
}

// The file and its first table page, the second: the letter's is never read.
const openList = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const document = yield* openPdf(bytes, ABOVE_5_PDF)
  if (document.pages < 2)
    return yield* unreadable("The PDF has no page after its letter")
  return { document, page: yield* document.page(1) }
})

const NO_TITLE = "The PDF's table has no title"

// The day the title over the list's table names, read before the table is:
// a list whose table can't be read is still that day's.
export const above5PdfDay = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const { page } = yield* openList(bytes)
  const { date } = yield* titleOf(page.runs, 2)
  return date ?? (yield* unreadable(NO_TITLE))
})

// The words under a page's table: the legend's lines, and the rest.
const underTable = (below: ReadonlyArray<TextRun>) => {
  const lines = linesOf(below)
  const isLegend = (line: ReadonlyArray<TextRun>) =>
    LEGEND.includes(textOf(line))
  return {
    legend: lines.filter(isLegend).map(textOf),
    rest: lines.filter((line) => !isLegend(line)).flat(),
  }
}

// A part's rows as the xlsx has them, a holder's columns on its first alone.
const readRows = (part: Part): ReadonlyArray<ReadRow> =>
  part.rows.map((row, index) => {
    const holder = index === 0 ? [...part.holder] : []
    return new Map(
      [
        ...holder.map(([column, lines]) => [column, lines.join(" ")] as const),
        ...row,
      ].map(([column, text]) => [column, cellOf(column, text)])
    )
  })

// The list `bytes` holds, its first table page read: its day, the previous
// trading day its header names, and its rows.
export const openAbove5Pdf = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const { document, page: firstPage } = yield* openList(bytes)
  const first = yield* tableOf(firstPage, 2)
  const { date } = yield* titleOf(first.above, 2)
  if (date === undefined) return yield* unreadable(NO_TITLE)
  const previousDay = yield* headerDay(first, 2)
  const expected = yield* headerRows(previousDay, date)

  // The words a page's header cells hold that aren't its own.
  const leftInHeader = Effect.fnUntraced(function* (
    table: Table,
    number: number
  ) {
    return number > 2 && !hasHeader(table)
      ? new Map<number, ReadonlyArray<string>>()
      : yield* checkHeader(table, number, expected)
  })

  // Page `number`, checked.
  const readPage = Effect.fnUntraced(function* (table: Table, number: number) {
    const title = yield* titleOf(table.above, number)
    if (title.date !== undefined && title.date !== date)
      return yield* unreadable(`Page ${number}'s title is dated another day`)
    const left = yield* leftInHeader(table, number)
    const { parts, legend } = yield* partsOf(table, number)
    const [top] = parts
    if (top === undefined && left.size > 0)
      return yield* unreadable(`Page ${number} has text in its header`)
    for (const [column, lines] of left)
      if (top !== undefined) join(top.holder, column, lines, "before")
    yield* addPast(top, title.rest, "before", table, number)
    const under = underTable(table.below)
    yield* addPast(parts.at(-1), under.rest, "after", table, number)
    return { parts, legend: [...legend, ...under.legend] } satisfies PageRead
  })

  // Calls `each` with each holder's part, whole: the last of a page goes on
  // with the next page's first when that is the rest of it.
  const forEachPart = Effect.fnUntraced(function* <E, R>(
    each: (part: Part) => Effect.Effect<void, E, R>
  ) {
    let last: Part | undefined
    const legend: Array<string> = []
    for (let number = 2; number <= document.pages; number++) {
      const table =
        number === 2
          ? first
          : yield* tableOf(yield* document.page(number - 1), number)
      const page = yield* readPage(table, number)
      if (legend.length > 0 && page.parts.length > 0)
        return yield* unreadable(`Page ${number} has holders after the legend`)
      for (const part of addRest(last, page.parts)) {
        if (last !== undefined) yield* each(last)
        last = part
      }
      legend.push(...page.legend)
    }
    if (last !== undefined) yield* each(last)
    if (legend.join("\n") !== LEGEND.join("\n"))
      return yield* unreadable("The PDF's table ends without its legend")
  })

  // Calls `each` with each row.
  const forEachRow = Effect.fnUntraced(function* <E, R>(
    each: (rowNumber: number, cells: ReadRow) => Effect.Effect<void, E, R>
  ) {
    let rowNumber = 0
    yield* forEachPart((part) =>
      Effect.forEach(readRows(part), (cells) => each(++rowNumber, cells), {
        discard: true,
      })
    )
  })

  return { date, previousDay, forEachRow }
})
