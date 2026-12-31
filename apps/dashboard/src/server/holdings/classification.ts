// IDX's month-end "holdings by investor classification" report, parsed into
// parsed holdings (holdings-migrations/0001_classification.sql). Spec
// apinrdw/kumora#363, "Reading the IDX classification xlsx".
import { STOCK_CODE_MAX_LENGTH } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { CLASSIFICATIONS, Classification, type Origin } from "@/domain/holdings"

import type { SqlValue } from "../d1.ts"
import { excerpt } from "./excerpt.ts"
import {
  MAX_STOCKS,
  monthRows,
  replaceMonth,
  TOO_MANY_STOCKS,
} from "./month-replace.ts"
import type { MonthTables } from "./months-to-parse.ts"
import { type Cell, forEachRowWithoutErrors, type Row } from "./xlsx.ts"

// Bumped whenever parsing changes what it stores: the archive run's
// reconcile then parses every month again. Not for a fix that only stops a
// rejection: an admin's run reads a rejected report again.
export const PARSER_VERSION = 2

const BY_LABEL = new Map<string, Classification>(
  Classification.literals.map((slug) => [CLASSIFICATIONS[slug].header, slug])
)

class ClassificationUnreadable extends Schema.TaggedError<ClassificationUnreadable>()(
  "ClassificationUnreadable",
  { message: Schema.String }
) {}

const unreadable = (message: string) =>
  new ClassificationUnreadable({ message })

// Decision: a report's parse is bounded to fit 40 MiB of the Worker's heap
// (apps/dashboard/docs/adr/0045-a-holdings-parse-fits-a-bounded-heap.md)
const MAX_TEXT_LENGTH = 256

// A header cell's label and origin: `Local_Bank` is ("bank", local), `BANK`
// ("bank", combined), `SHARE_CODE` ("share code", combined). Undefined for
// a cell over MAX_TEXT_LENGTH, which names no label.
const headerLabel = (cell: Cell) =>
  Effect.sync(() => {
    const trimmed = typeof cell === "string" ? cell.trim() : ""
    if (trimmed.length > MAX_TEXT_LENGTH) return undefined
    const text = trimmed.toLowerCase()
    const split = /^(local|foreign)_(.*)$/.exec(text)
    const label = (split?.[2] ?? text.replaceAll("_", " "))
      .replaceAll(/\s+/g, " ")
      .trim()
    return { label, origin: (split?.[1] ?? "combined") as Origin }
  })

interface Layout {
  readonly headerRow: number
  readonly code: number
  readonly issuer: number
  readonly total: number
  // Each classification as `local` and `foreign` (Sep+), not `combined`.
  readonly split: boolean
  readonly classifications: ReadonlyArray<{
    readonly column: number
    readonly classification: Classification
    readonly origin: Origin
  }>
}

// Every classification column of a header row: each labelled column but
// `known` (DATE, SHARE CODE, ISSUER NAME, TOTAL SCRIPLESS). A layout names
// each of the 39 once, all `combined` (Mar–Aug) or each as `local` and as
// `foreign` (Sep+).
const classificationColumns = Effect.fnUntraced(function* (
  headerRow: number,
  cells: Row,
  known: ReadonlySet<number>
) {
  const columns: Array<Layout["classifications"][number]> = []
  const seen = new Set<string>()
  for (const [column, cell] of cells) {
    const named = yield* headerLabel(cell)
    if (named?.label === "" || known.has(column)) continue
    const classification =
      named === undefined ? undefined : BY_LABEL.get(named.label)
    if (named === undefined || classification === undefined)
      return yield* unreadable(
        `Header row ${headerRow} names an unknown classification: ${yield* excerpt(String(cell).trim())}`
      )
    const { origin } = named
    if (seen.has(`${origin}:${classification}`))
      return yield* unreadable(
        `Header row ${headerRow} names ${String(cell).trim()} twice`
      )
    seen.add(`${origin}:${classification}`)
    columns.push({ column, classification, origin })
  }
  const count = Object.keys(CLASSIFICATIONS).length
  const ofOrigin = (origin: Origin) =>
    columns.filter((column) => column.origin === origin).length
  const combined = ofOrigin("combined") === count && columns.length === count
  const split =
    ofOrigin("local") === count &&
    ofOrigin("foreign") === count &&
    columns.length === 2 * count
  if (!combined && !split)
    return yield* unreadable(
      `Header row ${headerRow} matches neither layout: it names ${columns.length} classification columns, not the ${count} classifications once each, or once each as Local_ and as Foreign_`
    )
  return { split, classifications: columns }
})

// The header row is found by its labels: row 6 in the Mar–Aug 2026 layout
// (`DATE`, `SHARE CODE`, `ISSUER NAME`, 39 classifications, `TOTAL
// SCRIPLESS`), row 4 from Sep 2026 (`DATE`, `SHARE_CODE`, `ISSUER_NAME`,
// `Local_<class>` × 39, `Foreign_<class>` × 39, `Total Scripless`). Cells
// past the labelled columns, such as May 2026's empty trailing one, are
// never read. A row naming no SHARE CODE is not the header row: undefined.
const headerLayout = Effect.fnUntraced(function* (
  headerRow: number,
  cells: Row
) {
  // Each label's first column.
  const labels = new Map<string, number>()
  for (const [column, cell] of cells) {
    const label = (yield* headerLabel(cell))?.label
    if (label !== undefined && !labels.has(label)) labels.set(label, column)
  }
  const code = labels.get("share code")
  if (code === undefined) return undefined
  const issuer = labels.get("issuer name")
  if (issuer === undefined)
    return yield* unreadable(`Header row ${headerRow} has no ISSUER NAME`)
  const total = labels.get("total scripless")
  if (total === undefined)
    return yield* unreadable(`Header row ${headerRow} has no TOTAL SCRIPLESS`)
  const known = new Set([labels.get("date") ?? -1, code, issuer, total])
  return {
    headerRow,
    code,
    issuer,
    total,
    ...(yield* classificationColumns(headerRow, cells, known)),
  } satisfies Layout
})

const shareCount = Effect.fnUntraced(function* (
  cell: Cell | undefined,
  where: string
) {
  if (cell === null || cell === undefined) return 0
  if (typeof cell === "number" && Number.isSafeInteger(cell) && cell >= 0)
    return cell
  return yield* unreadable(
    `${where} isn't a share count: ${yield* excerpt(String(cell))}`
  )
})

type Holding = [string, Classification, Origin, number]

const formatShares = (count: number) =>
  Effect.sync(() => count.toLocaleString("en-US"))

// One stock row's non-zero holdings, and in a split month each
// classification's `combined` sum of local and foreign. Its classifications
// must sum to its total.
const rowHoldings = Effect.fnUntraced(function* (
  stock: string,
  cells: Row,
  layout: Layout,
  total: number,
  where: string
) {
  const holdings: Array<Holding> = []
  const combined = new Map<Classification, number>()
  let sum = 0
  for (const { column, classification, origin } of layout.classifications) {
    const shares = yield* shareCount(cells.get(column), where)
    sum += shares
    if (shares === 0) continue
    holdings.push([stock, classification, origin, shares])
    if (origin !== "combined")
      combined.set(classification, (combined.get(classification) ?? 0) + shares)
  }
  if (sum !== total)
    return yield* unreadable(
      `${where}'s classifications sum to ${yield* formatShares(sum)}, not its TOTAL SCRIPLESS of ${yield* formatShares(total)}`
    )
  for (const [classification, shares] of combined)
    holdings.push([stock, classification, "combined", shares])
  return holdings
})

// The stock a row below the header row names, by its code and issuer name;
// undefined for a row holding nothing a month stores, such as a DATE alone.
// Decision: a row with any value must name its stock by a text code
// (apps/dashboard/docs/adr/0047-a-holdings-row-with-values-must-name-its-stock.md)
const rowStock = Effect.fnUntraced(function* (
  rowNumber: number,
  cells: Row,
  layout: Layout
) {
  const code = cells.get(layout.code)
  if (typeof code === "number")
    return yield* unreadable(
      `Row ${rowNumber}'s SHARE CODE isn't text: ${yield* excerpt(String(code))}`
    )
  const stock = code?.trim() ?? ""
  if (stock === "") {
    const holds =
      code !== undefined ||
      cells.has(layout.issuer) ||
      cells.has(layout.total) ||
      layout.classifications.some(({ column }) => cells.has(column))
    if (holds) return yield* unreadable(`Row ${rowNumber} has no SHARE CODE`)
    return undefined
  }
  if (stock.length > STOCK_CODE_MAX_LENGTH)
    return yield* unreadable(
      `Row ${rowNumber}'s SHARE CODE is over ${STOCK_CODE_MAX_LENGTH} characters: ${yield* excerpt(stock)}`
    )
  const issuer = String(cells.get(layout.issuer) ?? "").trim()
  if (issuer.length > MAX_TEXT_LENGTH)
    return yield* unreadable(
      `${stock} (row ${rowNumber})'s ISSUER NAME is over ${MAX_TEXT_LENGTH} characters`
    )
  return { stock, issuer }
})

// One month's rows, read a row at a time: the header row's layout, then a
// stock-month per stock below it, and its holdings.
const parseSheet = Effect.fnUntraced(function* (bytes: Uint8Array) {
  let layout: Layout | undefined
  // Each stock's row.
  const listed = new Map<string, number>()
  const stocks = yield* monthRows("classification_stock_month", [
    "stock_code",
    "issuer_name",
    "total_scripless",
  ])
  const holdings = yield* monthRows("classification_holding", [
    "stock_code",
    "classification",
    "origin",
    "shares",
  ])
  yield* forEachRowWithoutErrors(bytes, (rowNumber, cells) =>
    Effect.gen(function* () {
      if (layout === undefined) {
        layout = yield* headerLayout(rowNumber, cells)
        return
      }
      const named = yield* rowStock(rowNumber, cells, layout)
      if (named === undefined) return
      const { stock, issuer } = named
      const before = listed.get(stock)
      if (before !== undefined)
        return yield* unreadable(
          `Row ${rowNumber} lists ${stock} again, after row ${before}`
        )
      if (listed.size === MAX_STOCKS) return yield* unreadable(TOO_MANY_STOCKS)
      listed.set(stock, rowNumber)
      const where = `${stock} (row ${rowNumber})`
      const total = yield* shareCount(
        cells.get(layout.total),
        `${where}'s total`
      )
      yield* stocks.add([stock, issuer, total])
      for (const holding of yield* rowHoldings(
        stock,
        cells,
        layout,
        total,
        where
      ))
        yield* holdings.add(holding)
    })
  )
  if (layout === undefined)
    return yield* unreadable("No header row names SHARE CODE")
  if (listed.size === 0) return yield* unreadable("The report has no stocks")
  return {
    split: layout.split,
    stockCount: listed.size,
    tables: [yield* holdings.gathered, yield* stocks.gathered],
  }
})

// Parses one archived report and replaces its data date's parsed holdings
// with it, recording the version it came from. The number of stocks parsed.
export const parseClassificationMonth = Effect.fnUntraced(function* (
  dataDate: string,
  sha256: string,
  bytes: Uint8Array,
  parsedAt: string
) {
  const { split, stockCount, tables } = yield* parseSheet(bytes)
  yield* replaceMonth({
    dateColumn: "data_date",
    date: dataDate,
    tables,
    record: {
      table: "classification_month",
      values: {
        sha256,
        parser_version: PARSER_VERSION,
        parsed_at: parsedAt,
        split: split ? 1 : 0,
      } satisfies Record<string, SqlValue>,
    },
  })
  return stockCount
})

// Its parsed holdings tables.
export const CLASSIFICATION_TABLES: MonthTables = {
  month: "classification_month",
  stock: "classification_stock_month",
  dateColumn: "data_date",
}
