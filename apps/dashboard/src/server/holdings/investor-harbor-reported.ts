// The stocks whose register report names a focus holder an ultimate beneficial owner,
// or one of a stock focus's owners (spec apinrdw/kumora#835, stories 9, 10 and
// "Links"): each stock's own report in force on the day drawn, never an
// earlier one that named them.
import { StockCode } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { HolderKey, isOneWord } from "@/domain/holdings"

import type { HolderIn } from "./investor-harbor-drawn-as.ts"
import {
  OwnerRow,
  REPORT,
  reportInForce,
  reportOf,
  ReportRow,
  rowReader,
} from "./investor-harbor-owners.ts"
import {
  type Person,
  PersonFields,
  personIn,
  personsOf,
  severalWords,
} from "./investor-harbor-person.ts"
import {
  type Budgeted,
  drawable,
  DRAWABLE_HOLDING,
  type Focus,
  type InvestorHarborOwner,
  type InvestorHarborReported,
  OWNER_ROWS,
  type OwnerFocus,
  PERIODS,
  storedRows,
} from "./investor-harbor-schema.ts"

const SEVERAL_WORDS = severalWords("holder_key")

const DRAWABLE_OWNER = drawable({ code: "stock_code", key: "holder_key" })

// Every key a stock's blocks of the day list at the shares a block of `keys`
// lists: a repeat lists the same shares, so the keys a repeat block of theirs
// may fold into, or fold into theirs, are among them (`stockLinks`).
const sameShares = (keys: string) => `
    SELECT stock_code, holder_key FROM above_5_holder
    WHERE data_date = (SELECT day FROM asof) AND ${DRAWABLE_HOLDING}
      AND (stock_code, scripless) IN (
        SELECT stock_code, scripless
        FROM above_5_holder INDEXED BY above_5_holder_by_holder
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
// focus's are those of no one within the stock alone; a one-word key's each with
// its stock's issuer, as that stock may be out of view (`REPORTED_IN_VIEW`).
// After `reportedOf`.
//
// Decision: a one-word ultimate beneficial owner is matched within its stock
// (apps/dashboard/docs/adr/0161-a-one-word-ultimate-beneficial-owner-is-matched-within-its-stock.md)
const FOCUSED: Record<"stock" | "holder", string> = {
  stock: `focused AS (
    SELECT *, 0 AS within, NULL AS issuer_name FROM reported
    WHERE stock_code <> ?2
  )`,
  holder: `${personsOf("reported")},
  focused AS (
    SELECT *, CASE WHEN NOT (${SEVERAL_WORDS}) THEN COALESCE(
      (SELECT issuer_name FROM above_5_holder AS block
        WHERE block.data_date = (SELECT day FROM asof)
          AND block.stock_code = person.stock_code
        ORDER BY no LIMIT 1),
      (SELECT issuer_name FROM above_1_holding AS holding
        WHERE holding.data_date = (SELECT month FROM band_month)
          AND holding.stock_code = person.stock_code
        ORDER BY seq LIMIT 1)
    ) END AS issuer_name
    FROM person WHERE within = 0
  )`,
}

// The rows naming them, `reported`, of each stock's report in force: the
// focus's, and any other person's of the key (`FOCUSED`). After `PERIODS`.
//
// Decision: a register report's row is drawn only when its name reads as one person's
// (apps/dashboard/docs/adr/0160-a-register-reports-row-is-drawn-only-when-its-name-reads-as-one-persons.md)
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

// What puts their stocks in view (investor-harbor.ts), `reported_stock`, so that the
// read has each one's issuer, and the holders its blocks fold into. None for a
// focus of one word: a stock with a block or a holding of it is in view by that,
// and any other may report another person of the name.
//
// Decision: a one-word ultimate beneficial owner is matched within its stock
// (apps/dashboard/docs/adr/0161-a-one-word-ultimate-beneficial-owner-is-matched-within-its-stock.md)
export const REPORTED_IN_VIEW = {
  stock: `${reportedOf("stock")},
  reported_stock AS (SELECT stock_code FROM reported)`,
  holder: `${reportedOf("holder")},
  reported_stock AS (
    SELECT stock_code FROM reported WHERE ${severalWords("?2")}
  )`,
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

// A focus's, its last statements.
export const REPORTED: Record<Focus["kind"], ReadonlyArray<Budgeted>> = {
  stock: [rowsOf("stock")],
  holder: [rowsOf("holder")],
  custodian: [],
}

// An owner focus's, whose stock is ?2 and key ?3: whether the key is none of the
// stock's holders, as a row of its report naming it is, then those rows of the
// stock's report, and no other's.
//
// Decision: a one-word ultimate beneficial owner is matched within its stock
// (apps/dashboard/docs/adr/0161-a-one-word-ultimate-beneficial-owner-is-matched-within-its-stock.md)
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
export const OWNER_REPORTED: ReadonlyArray<Budgeted> = [
  {
    sql: `${PERIODS},
  scope AS (SELECT ?2 AS stock_code, ?3 AS holder_key),${personsOf("scope")}
  SELECT stock_code, holder_key, within FROM person`,
    rows: 1,
  },
  {
    sql: `${REPORT}
  SELECT stock_code, period, day, path, name, holder_key, direct, route,
    percentage, percentage_thousandths, 1 AS within, NULL AS issuer_name
  FROM report JOIN register_report_owner USING (disclosure_key)
  WHERE holder_key = ?3 AND one_person = 1 AND ${DRAWABLE_OWNER}
  ORDER BY number
  LIMIT ${OWNER_ROWS}`,
    rows: OWNER_ROWS,
  },
]

const ReportedRow = Schema.Struct({
  ...OwnerRow.fields,
  ...ReportRow.fields,
  issuer_name: Schema.NullOr(Schema.String),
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
// (apps/dashboard/docs/adr/0161-a-one-word-ultimate-beneficial-owner-is-matched-within-its-stock.md)
const namesFocus = Effect.fnUntraced(function* (
  focus: Focus,
  owners: ReadonlyArray<InvestorHarborOwner>
) {
  if (focus.kind === "holder")
    return ({ holder }: Person) => holder === focus.key
  const keys = new Set<HolderKey>()
  for (const { holder } of owners)
    if (!(yield* isOneWord(holder))) keys.add(holder)
  return ({ holder, of }: Person) => of === undefined && keys.has(holder)
})

// The stocks, by code, of the rows whose person `names`.
const stocksOf = Effect.fnUntraced(function* (
  rows: ReadonlyArray<typeof ReportedRow.Type>,
  names: (person: Person) => boolean,
  holderIn: HolderIn
) {
  const personOf = personIn(holderIn)
  // Through none of a stock's holders, which the map doesn't draw.
  const printedOf = yield* rowReader([])
  const stocks = new Map<
    StockCode,
    InvestorHarborReported & { readonly owners: Array<InvestorHarborOwner> }
  >()
  for (const row of rows) {
    const person = yield* personOf(row)
    if (!names(person)) continue
    const owner = { ...(yield* printedOf(row, person.holder)), ...person }
    const known = stocks.get(row.stock_code)
    if (known === undefined)
      stocks.set(row.stock_code, {
        code: row.stock_code,
        report: yield* reportOf(row),
        owners: [owner],
      })
    else known.owners.push(owner)
  }
  return [...stocks.values()]
})

// The stocks, by code, of `REPORTED`'s rows, and the issuers those rows name.
// `owners` are a stock focus's.
export const reportedStocks = Effect.fnUntraced(function* (
  focus: Focus,
  [rows = []]: ReadonlyArray<ReadonlyArray<Record<string, unknown>>>,
  owners: ReadonlyArray<InvestorHarborOwner>,
  holderIn: HolderIn
) {
  const read = yield* storedRows(ReportedRow)(rows)
  const reportedCut = read.length === REPORTED_ROWS
  const last = read.at(-1)?.stock_code
  const whole = reportedCut
    ? read.filter(({ stock_code: code }) => code !== last)
    : read
  return {
    reported: yield* stocksOf(
      whole,
      yield* namesFocus(focus, owners),
      holderIn
    ),
    reportedCut,
    reportedIssuers: whole.flatMap(({ stock_code: code, issuer_name: name }) =>
      name === null ? [] : [[code, name] as const]
    ),
  }
})

// Of `OWNER_REPORTED`'s rows: the holder of the stock an owner focus is, or
// none, and its stock's report naming it.
export const ownerReported = Effect.fnUntraced(function* (
  focus: OwnerFocus,
  [scopeRows = [], rows = []]: ReadonlyArray<
    ReadonlyArray<Record<string, unknown>>
  >,
  holderIn: HolderIn
) {
  const [scope] = yield* storedRows(ScopeRow)(scopeRows)
  const person =
    scope === undefined ? undefined : yield* personIn(holderIn)(scope)
  return {
    into:
      person === undefined || person.of !== undefined
        ? undefined
        : person.holder,
    reported: yield* stocksOf(
      yield* storedRows(ReportedRow)(rows),
      ({ holder }) => holder === focus.key,
      holderIn
    ),
  }
})
