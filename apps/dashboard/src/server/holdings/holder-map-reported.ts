// The stocks whose register report names a focus holder a beneficial owner,
// or one of a stock focus's owners (spec apinrdw/kumora#835, stories 9, 10 and
// "Links"): each stock's own report in force on the day drawn, never an
// earlier one that named them.
import type { StockCode } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { type HolderKey, isOneWord } from "@/domain/holdings"

import {
  OwnerRow,
  reportInForce,
  reportOf,
  ReportRow,
  rowReader,
} from "./holder-map-owners.ts"
import {
  type Budgeted,
  drawable,
  DRAWABLE_HOLDING,
  type Focus,
  type HolderMapOwner,
  type HolderMapReported,
  OWNER_ROWS,
  PERIODS,
  storedRows,
} from "./holder-map-schema.ts"

const DRAWABLE_OWNER = drawable({ code: "stock_code", key: "holder_key" })

// Whether the SQL `holder_key` is matched across stocks: `isOneWord`
// (@/domain/holdings), as SQL can't call it.
//
// Decision: a one-word reported beneficial owner is matched within its stock
// (apps/dashboard/docs/adr/0155-a-one-word-reported-beneficial-owner-is-matched-within-its-stock.md)
const SEVERAL_WORDS = "instr(holder_key, ' ') > 0"

// Every key a stock's blocks of the day list at the shares a block of `keys`
// lists: a repeat lists the same shares, so the keys a repeat block of theirs
// may fold into, or fold into theirs, are among them (`stockLinks`).
const sameShares = (keys: string) => `
    SELECT stock_code, holder_key FROM above_5_holder
    WHERE data_date = (SELECT day FROM asof) AND ${DRAWABLE_HOLDING}
      AND (stock_code, scripless) IN (
        SELECT stock_code, scripless FROM above_5_holder
        WHERE data_date = (SELECT day FROM asof) AND holder_key IN (${keys})
      )`

// The keys whose reports a focus reads, `owner_keys`: a stock focus's owners',
// or the focus holder's.
const OWNER_KEYS: Record<"stock" | "holder", string> = {
  stock: `focus_owner AS (
    SELECT holder_key FROM register_report_owner
    WHERE disclosure_key = ${reportInForce("?2")} AND one_person = 1
  ),
  owner_keys AS (
    SELECT holder_key FROM focus_owner WHERE ${SEVERAL_WORDS}
    UNION
    SELECT holder_key FROM (${sameShares("SELECT holder_key FROM focus_owner")})
    WHERE stock_code = ?2 AND ${SEVERAL_WORDS}
  )`,
  holder: "owner_keys AS (SELECT ?2 AS holder_key)",
}

// The rows naming them, `reported`, of each stock's report in force. After
// `PERIODS`.
//
// Decision: a register report's row is drawn only when its name reads as one person's
// (apps/dashboard/docs/adr/0156-a-register-reports-row-is-drawn-only-when-its-name-reads-as-one-persons.md)
const reportedOf = (kind: "stock" | "holder") => `${OWNER_KEYS[kind]},
  owner_pair AS (
    SELECT stock_code, holder_key
    FROM register_report_owner JOIN register_report USING (disclosure_key)
    WHERE holder_key IN (SELECT holder_key FROM owner_keys)
      AND one_person = 1 AND ${DRAWABLE_OWNER}
    UNION${sameShares("SELECT holder_key FROM owner_keys")}
  ),
  in_force AS (
    SELECT ${reportInForce("pair.stock_code")} AS disclosure_key
    FROM (SELECT DISTINCT stock_code FROM owner_pair) AS pair
  ),
  reported AS (
    SELECT stock_code, period, day, path, number, name, holder_key, direct,
      route, percentage, percentage_thousandths
    FROM in_force CROSS JOIN register_report USING (disclosure_key)
      CROSS JOIN register_report_owner USING (disclosure_key)
    WHERE one_person = 1
      AND (stock_code, holder_key) IN (
        SELECT stock_code, holder_key FROM owner_pair
      )
  )`

// What puts their stocks in view (holder-map.ts), so that the read has each
// one's issuer, and the holders its blocks fold into.
export const REPORTED_IN_VIEW = {
  stock: reportedOf("stock"),
  holder: reportedOf("holder"),
} as const

// Two reports' rows at the parse's cap. An owner has a row a route (six
// for AADI's Meity Subianto), so this is over a hundred stocks: rows that fill it are cut at their last whole stock,
// and the side panel says so.
const REPORTED_ROWS = 2 * OWNER_ROWS

// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
const rowsOf = (kind: "stock" | "holder"): Budgeted => ({
  sql: `${PERIODS}, ${reportedOf(kind)}
  SELECT * FROM reported
  ${kind === "stock" ? "WHERE stock_code <> ?2" : ""}
  ORDER BY stock_code, number
  LIMIT ${REPORTED_ROWS}`,
  rows: REPORTED_ROWS,
})

// A focus's, its last statement.
export const REPORTED: Record<Focus["kind"], ReadonlyArray<Budgeted>> = {
  stock: [rowsOf("stock")],
  holder: [rowsOf("holder")],
  custodian: [],
}

const ReportedRow = Schema.Struct({
  ...OwnerRow.fields,
  ...ReportRow.fields,
})

// Which of the rows are the focus's: those that name a stock focus's owner,
// or the holder in focus. A one-word key names an owner within its stock
// alone: the one `of` names, or one that lists the holder.
//
// Decision: a one-word reported beneficial owner is matched within its stock
// (apps/dashboard/docs/adr/0155-a-one-word-reported-beneficial-owner-is-matched-within-its-stock.md)
const namesFocus = Effect.fnUntraced(function* (
  focus: Focus,
  owners: ReadonlyArray<HolderMapOwner>,
  listed: ReadonlyArray<{ readonly code: StockCode }>
) {
  const keys = new Set<HolderKey>()
  if (focus.kind === "holder") keys.add(focus.key)
  if (focus.kind === "stock")
    for (const { holder } of owners)
      if (!(yield* isOneWord(holder))) keys.add(holder)
  const oneWord = focus.kind === "holder" && (yield* isOneWord(focus.key))
  const codes = new Set(
    focus.kind === "holder" && focus.of !== undefined
      ? [focus.of]
      : listed.map(({ code }) => code)
  )
  return (code: StockCode, holder: HolderKey) =>
    keys.has(holder) && (!oneWord || codes.has(code))
})

// The stocks, by code, of `REPORTED`'s rows. `owners` are a stock focus's,
// `listed` the focus's holdings, its Off list's with them, and `drawnAs` the
// holder a stock's key is drawn as in it.
export const reportedStocks = Effect.fnUntraced(function* (
  focus: Focus,
  rows: ReadonlyArray<Record<string, unknown>>,
  owners: ReadonlyArray<HolderMapOwner>,
  listed: ReadonlyArray<{ readonly code: StockCode }>,
  drawnAs: (code: StockCode, key: HolderKey) => Effect.Effect<HolderKey>
) {
  const read = yield* storedRows(ReportedRow)(rows)
  const reportedCut = read.length === REPORTED_ROWS
  const last = read.at(-1)?.stock_code
  const names = yield* namesFocus(focus, owners, listed)
  // Through none of a stock's holders, which the map doesn't draw.
  const { printedOf } = yield* rowReader([], new Map())
  const stocks = new Map<
    StockCode,
    HolderMapReported & { readonly owners: Array<HolderMapOwner> }
  >()
  for (const row of read) {
    const code = row.stock_code
    if (reportedCut && code === last) continue
    const holder = yield* drawnAs(code, row.holder_key)
    if (!names(code, holder)) continue
    const owner = { ...(yield* printedOf(row, holder)), holder }
    const known = stocks.get(code)
    if (known === undefined)
      stocks.set(code, {
        code,
        report: yield* reportOf(row),
        owners: [owner],
      })
    else known.owners.push(owner)
  }
  return { reported: [...stocks.values()], reportedCut }
})
