// Holders-above-5% lists for tests as IDX published them before its xlsx
// reports: a PDF of KSEI's letter and a table with every cell's borders
// drawn. All its holders, and their addresses, are made up.
import { Effect } from "effect"

import {
  headerRows,
  LEGEND,
  TITLE,
  titleDate,
} from "@/server/holdings/above-5-layout"

import { pagesOf, pdfOfObjects } from "./pdf-of.ts"

export interface ListAccount {
  readonly custodian: string
  readonly name: string
  readonly status?: string
  // The previous day's shares, the day's, and the change, as printed.
  readonly shares: readonly [previous: string, now: string, change: string]
}

export interface ListHolder {
  readonly stock: string
  // A name of several lines has them apart by `\n`: a page's end that falls
  // between the holder's accounts falls after its first line too.
  readonly name: string
  // Each day's shares together, and their %.
  readonly previous: readonly [shares: string, percentage: string]
  readonly now: readonly [shares: string, percentage: string]
  readonly accounts: ReadonlyArray<ListAccount>
}

export interface List {
  readonly date: string
  readonly previousDay: string
  readonly holders: ReadonlyArray<ListHolder>
  readonly rowsAPage?: number
  // Only the table's first page has the header.
  readonly headedOnce?: boolean
  readonly legend?: ReadonlyArray<string>
  readonly title?: string
  // The columns' borders, in place of the table's 19.
  readonly borders?: number
  // The size of the text: a character is half of it wide.
  readonly size?: number
  readonly font?: string
}

// What every address cell holds. No failure may quote it.
export const ADDRESS = "JL CONTOH SEKALI NO 123"

const COLUMN = 100
const ROW = 12
const TOP = 5_000
const COLUMNS = 18
const SIDE = [11, 14]

const widths = Array.from({ length: 256 }, () => 500).join(" ")
// The lists' font: WinAnsi, with its glyphs' widths.
export const FONT = `<</Type/Font/Subtype/TrueType/BaseFont/Contoh/Encoding/WinAnsiEncoding/FirstChar 0/Widths[${widths}]>>`

const escaped = (text: string) => text.replaceAll(/[\\()]/g, "\\$&")

// A cell of `column` from `top` down to `bottom`, its text a line at a time.
interface Cell {
  readonly column: number
  readonly across?: number
  readonly top: number
  readonly bottom: number
  readonly text: string
}

const left = (column: number) => 10 + COLUMN * column

const drawCell = (size: number, { column, across = 1, ...cell }: Cell) =>
  [
    `${left(column)} ${cell.top} m ${left(column + across)} ${cell.top} l S\n`,
    `${left(column)} ${cell.bottom} m ${left(column + across)} ${cell.bottom} l S\n`,
    ...cell.text
      .split("\n")
      .filter((line) => line !== "")
      .map(
        (line, index) =>
          `BT 1 0 0 1 ${left(column) + 1} ${cell.top - (size + 1) * (index + 1)} Tm /F1 ${size} Tf (${escaped(line)}) Tj ET\n`
      ),
  ].join("")

interface Row {
  readonly holder: ListHolder
  readonly no: number
  readonly account: number
}

// The cells of a holder's `rows` on one page, whose first is at `top`. The
// holder's own cells span them, and say what the page's part of them shows.
const holderCells = (rows: ReadonlyArray<Row>, top: number) => {
  const [first] = rows
  if (first === undefined) return []
  const { holder, no } = first
  const bottom = top - ROW * rows.length
  const starts = first.account === 0
  const ends = first.account + rows.length === holder.accounts.length
  const [line = "", ...lines] = holder.name.split("\n")
  const said = (text: string) => (starts ? text : "")
  const own: ReadonlyArray<readonly [column: number, text: string]> = [
    [0, said(String(no))],
    [2, said(`${holder.stock} CONTOH Tbk`)],
    [4, [...(starts ? [line] : []), ...(ends ? lines : [])].join("\n")],
    [12, said(holder.previous[0])],
    [13, said(holder.previous[1])],
    [15, said(holder.now[0])],
    [16, said(holder.now[1])],
  ]
  return [
    ...own.map(([column, text]): Cell => ({ column, top, bottom, text })),
    ...rows.flatMap(({ account }, index) => {
      const each = holder.accounts[account]
      if (each === undefined) return []
      const cells: ReadonlyArray<readonly [column: number, text: string]> = [
        [1, holder.stock],
        [3, each.custodian],
        [5, each.name],
        [6, ADDRESS],
        [7, ADDRESS],
        [8, "INDONESIA"],
        [9, "INDONESIA"],
        [10, each.status ?? "L"],
        [11, each.shares[0]],
        [14, each.shares[1]],
        [17, each.shares[2]],
      ]
      return cells.map(([column, text]): Cell => ({
        column,
        top: top - ROW * index,
        bottom: top - ROW * (index + 1),
        text,
      }))
    }),
  ]
}

// The cells of the table's header.
const headerCells = Effect.fnUntraced(function* (list: List) {
  const { header, subheader } = yield* headerRows(list.previousDay, list.date)
  const [middle, bottom] = [TOP - ROW, TOP - 2 * ROW]
  return [
    ...header.flatMap((text, column): ReadonlyArray<Cell> => {
      if (SIDE.includes(column))
        return [{ column, across: 3, top: TOP, bottom: middle, text }]
      return column < 11 || column === 17
        ? [{ column, top: TOP, bottom, text }]
        : []
    }),
    ...subheader.flatMap((text, column): ReadonlyArray<Cell> =>
      text === "" ? [] : [{ column, top: middle, bottom, text }]
    ),
  ]
})

// The cells of a page's `rows`, the first at `top`, a holder's together.
const rowCells = (rows: ReadonlyArray<Row>, top: number) =>
  [...new Set(rows.map(({ no }) => no))].flatMap((no) =>
    holderCells(
      rows.filter((row) => row.no === no),
      top - ROW * rows.findIndex((row) => row.no === no)
    )
  )

// The content of the table's pages.
const tablePages = Effect.fnUntraced(function* (list: List) {
  const { size = 2, rowsAPage = 40, legend = LEGEND } = list
  const header = yield* headerCells(list)
  const title = list.title ?? `${TITLE} ${yield* titleDate(list.date)}`
  const rows = list.holders.flatMap((holder, index) =>
    holder.accounts.map((_, account): Row => ({
      holder,
      no: index + 1,
      account,
    }))
  )
  const line = (y: number, text: string) =>
    `BT 1 0 0 1 11 ${y} Tm /F1 ${size} Tf (${escaped(text)}) Tj ET\n`
  const count = Math.max(1, Math.ceil(rows.length / rowsAPage))
  return Array.from({ length: count }, (_, page) => {
    const headed = page === 0 || list.headedOnce !== true
    const shown = rows.slice(page * rowsAPage, (page + 1) * rowsAPage)
    const top = headed ? TOP - 2 * ROW : TOP
    const bottom = top - ROW * shown.length
    const cells = [...(headed ? header : []), ...rowCells(shown, top)]
    const under = page === count - 1 ? legend : []
    return [
      page === 0 ? line(TOP + 20, title) : "",
      ...cells.map((cell) => drawCell(size, cell)),
      ...Array.from(
        { length: list.borders ?? COLUMNS + 1 },
        (_border, column) =>
          `${left(column)} ${bottom} m ${left(column)} ${TOP} l S\n`
      ),
      ...under.map((text, index) => line(bottom - 10 * (index + 1), text)),
    ].join("")
  })
})

// The objects of the PDF of `list`.
export const listObjects = Effect.fnUntraced(function* (list: List) {
  return pagesOf(
    [
      "BT 1 0 0 1 10 10 Tm /F1 8 Tf (Surat Pengantar) Tj ET",
      ...(yield* tablePages(list)),
    ],
    list.font ?? FONT
  )
})

export const listPdf = (list: List) =>
  Effect.map(listObjects(list), (objects) => pdfOfObjects(objects))
