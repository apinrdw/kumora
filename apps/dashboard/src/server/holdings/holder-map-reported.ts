// The stocks whose register report names a focus holder an ultimate beneficial owner,
// or one of a stock focus's owners (spec apinrdw/kumora#835, stories 9, 10 and
// "Links"): each stock's own report in force on the day drawn, never an
// earlier one that named them.
import { StockCode } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { HolderKey, isOneWord } from "@/domain/holdings"

import type { HolderIn } from "./holder-map-drawn-as.ts"
import {
  OwnerRow,
  reportInForce,
  reportOf,
  ReportRow,
  rowReader,
} from "./holder-map-owners.ts"
import {
  type Person,
  PersonFields,
  personIn,
  personsOf,
  SEVERAL_WORDS,
} from "./holder-map-person.ts"
import {
  type Budgeted,
  drawable,
  DRAWABLE_HOLDING,
  type Focus,
  type HolderMapOwner,
  type HolderMapReported,
  IN_SCOPE,
  OWNER_ROWS,
  PERIODS,
  storedRows,
} from "./holder-map-schema.ts"

const DRAWABLE_OWNER = drawable({ code: "stock_code", key: "holder_key" })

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

// Of the rows naming the keys, the focus's, `focused`. A stock focus's keys are
// of several words, or of a block of the row's stock, its holder's
// (`OWNER_KEYS`, `sameShares`), so none is within a stock alone. A holder
// focus's are: across stocks, those of no one within the stock alone; for a
// focus within a stock, that stock's. After `reportedOf`.
//
// Decision: a one-word ultimate beneficial owner is matched within its stock
// (apps/dashboard/docs/adr/0157-a-one-word-ultimate-beneficial-owner-is-matched-within-its-stock.md)
const FOCUSED: Record<"stock" | "holder", string> = {
  stock: `focused AS (
    SELECT *, 0 AS within FROM reported WHERE stock_code <> ?2
  )`,
  holder: `${personsOf("reported")},
  focused AS (
    SELECT * FROM person
    WHERE CASE WHEN ?3 IS NULL THEN within = 0 ELSE stock_code = ?3 END
  )`,
}

// The rows naming them, `reported`, of each stock's report in force: the
// focus's, and any other person's of the key (`FOCUSED`). After `PERIODS`.
//
// Decision: a register report's row is drawn only when its name reads as one person's
// (apps/dashboard/docs/adr/0158-a-register-reports-row-is-drawn-only-when-its-name-reads-as-one-persons.md)
const reportedOf = (kind: "stock" | "holder") => `${OWNER_KEYS[kind]},
  owner_pair AS (
    SELECT stock_code, holder_key
    FROM register_report_owner JOIN register_report USING (disclosure_key)
    WHERE holder_key IN (SELECT holder_key FROM owner_keys)
      AND one_person = 1 AND ${DRAWABLE_OWNER}
      ${kind === "holder" ? `AND ${IN_SCOPE}` : ""}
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
  sql: `${PERIODS}, ${reportedOf(kind)}, ${FOCUSED[kind]}
  SELECT * FROM focused
  ORDER BY stock_code, number
  LIMIT ${REPORTED_ROWS}`,
  rows: REPORTED_ROWS,
})

// The stock a focus is within and its key, none for another focus: whether it
// is none of the stock's holders, as a row of its report naming it is.
const SCOPE: Budgeted = {
  sql: `${PERIODS},
  scope AS (
    SELECT ?3 AS stock_code, ?2 AS holder_key WHERE ?3 IS NOT NULL
  ),${personsOf("scope")}
  SELECT stock_code, holder_key, within FROM person`,
  rows: 1,
}

// A focus's, its last statements.
export const REPORTED: Record<Focus["kind"], ReadonlyArray<Budgeted>> = {
  stock: [rowsOf("stock")],
  holder: [rowsOf("holder"), SCOPE],
  custodian: [],
}

const ReportedRow = Schema.Struct({
  ...OwnerRow.fields,
  ...ReportRow.fields,
})

const ScopeRow = Schema.Struct({
  ...PersonFields,
  stock_code: StockCode,
  holder_key: HolderKey,
})

// Which of the rows' persons are the focus's: one of a stock focus's owners
// matched across stocks, or the holder in focus. A stock draws no other through
// a one-word owner, though it is its holder.
//
// Decision: a one-word ultimate beneficial owner is matched within its stock
// (apps/dashboard/docs/adr/0157-a-one-word-ultimate-beneficial-owner-is-matched-within-its-stock.md)
const namesFocus = Effect.fnUntraced(function* (
  focus: Focus,
  owners: ReadonlyArray<HolderMapOwner>
) {
  if (focus.kind === "holder")
    return ({ holder, of }: Person) => holder === focus.key && of === focus.of
  const keys = new Set<HolderKey>()
  for (const { holder } of owners)
    if (!(yield* isOneWord(holder))) keys.add(holder)
  return ({ holder, of }: Person) => of === undefined && keys.has(holder)
})

// The stocks, by code, of `REPORTED`'s rows, and the person a focus within a
// stock is. `owners` are a stock focus's.
export const reportedStocks = Effect.fnUntraced(function* (
  focus: Focus,
  [rows = [], scopeRows = []]: ReadonlyArray<
    ReadonlyArray<Record<string, unknown>>
  >,
  owners: ReadonlyArray<HolderMapOwner>,
  holderIn: HolderIn
) {
  const read = yield* storedRows(ReportedRow)(rows)
  const reportedCut = read.length === REPORTED_ROWS
  const last = read.at(-1)?.stock_code
  const names = yield* namesFocus(focus, owners)
  const personOf = personIn(holderIn)
  // Through none of a stock's holders, which the map doesn't draw.
  const printedOf = yield* rowReader([])
  const stocks = new Map<
    StockCode,
    HolderMapReported & { readonly owners: Array<HolderMapOwner> }
  >()
  for (const row of read) {
    const code = row.stock_code
    if (reportedCut && code === last) continue
    const person = yield* personOf(row)
    if (!names(person)) continue
    const owner = { ...(yield* printedOf(row, person.holder)), ...person }
    const known = stocks.get(code)
    if (known === undefined)
      stocks.set(code, {
        code,
        report: yield* reportOf(row),
        owners: [owner],
      })
    else known.owners.push(owner)
  }
  const [scope] = yield* storedRows(ScopeRow)(scopeRows)
  return {
    reported: [...stocks.values()],
    reportedCut,
    scope: scope === undefined ? undefined : yield* personOf(scope),
  }
})
