import { assert } from "@effect/vitest"
import { Effect } from "effect"

import { CLASSIFICATIONS } from "@/domain/holdings"
import { entryText, zipEntries } from "@/server/holdings/zip"

import { zipOf } from "./zip-of.ts"

const text = (xml: string) => new TextEncoder().encode(xml)

// The paths of an .xlsx's shared strings and first worksheet.
export const SHARED_STRINGS = "xl/sharedStrings.xml"
export const SHEET = "xl/worksheets/sheet1.xml"

// `<si>` items sharing each of `strings` as one plain run.
export const sharedItems = (strings: ReadonlyArray<string>) =>
  strings.map((string) => `<si><t>${string}</t></si>`).join("")

// An .xlsx whose first worksheet holds `rows`, with `strings` shared.
export const workbook = (rows: string, strings: ReadonlyArray<string> = []) =>
  zipOf([
    [SHARED_STRINGS, text(`<sst>${sharedItems(strings)}</sst>`)],
    [SHEET, text(`<worksheet><sheetData>${rows}</sheetData></worksheet>`)],
  ])

// `report`'s shared strings and first worksheet, its shared string `from`
// reading `to`.
export const withString = Effect.fnUntraced(function* (
  report: Uint8Array<ArrayBuffer>,
  from: string,
  to: string
) {
  const entries = yield* zipEntries(report)
  const strings = yield* entryText(report, entries, SHARED_STRINGS)
  const replaced = strings.replaceAll(`>${from}</t>`, `>${to}</t>`)
  assert.notStrictEqual(replaced, strings, from)
  return yield* zipOf([
    [SHARED_STRINGS, text(replaced)],
    [SHEET, text(yield* entryText(report, entries, SHEET))],
  ])
})

// 27 → "AB", a 0-based column's letters.
export const columnLetters = (column: number) => {
  let letters = ""
  for (let rest = column + 1; rest > 0; rest = Math.floor((rest - 1) / 26))
    letters = String.fromCharCode(65 + ((rest - 1) % 26)) + letters
  return letters
}

const HEADERS = Object.values(CLASSIFICATIONS).map(({ header }) => header)

// Sep 2026's layout: each classification as Local_ and as Foreign_, as
// `workbook`'s shared strings.
export const SPLIT_LABELS = [
  "DATE",
  "SHARE_CODE",
  "ISSUER_NAME",
  ...HEADERS.map((header) => `Local_${header}`),
  ...HEADERS.map((header) => `Foreign_${header}`),
  "Total Scripless",
]

// Row 1, naming SPLIT_LABELS by their shared string.
export const SPLIT_HEADER_ROW = `<row r="1">${SPLIT_LABELS.map(
  (_, column) => `<c r="${columnLetters(column)}1" t="s"><v>${column}</v></c>`
).join("")}</row>`
