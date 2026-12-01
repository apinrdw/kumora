// A stock focus's reported beneficial owners (spec apinrdw/kumora#835, "As
// of", "Links"): the register report as of the day, its rows that name one
// person, and the holder of the stock each holds through.
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { HolderKey, Month } from "@/domain/holdings"

import { attachmentUrl } from "../disclosures/key.ts"
import { holderKey, nameWords } from "./holder-key.ts"
import {
  type Budgeted,
  drawable,
  DRAWABLE_STOCK,
  type Focus,
  type HolderMapLink,
  type HolderMapOwner,
  type HolderMapRegisterReport,
  OWNER_ROWS,
  PERIODS,
  storedRows,
} from "./holder-map-schema.ts"

// The day a register report counts as published by. With no above-5% day
// parsed, the map is drawn as of the month.
//
// Decision: a register report counts from its publish day
// (apps/dashboard/docs/adr/0154-a-register-report-counts-from-its-publish-day.md)
export const PUBLISHED_BY = `COALESCE(
      (SELECT day FROM asof), (SELECT month FROM band_month)
    )`

// The disclosure key of the report of the stock in the SQL `code`, through
// register_report_by_stock: of those published by the day drawn, the newest
// period's last published. After `PERIODS`.
//
// Decision: a register report counts from its publish day
// (apps/dashboard/docs/adr/0154-a-register-report-counts-from-its-publish-day.md)
export const reportInForce = (code: string) => `(
    SELECT disclosure_key FROM register_report AS of_stock
    WHERE of_stock.stock_code = ${code} AND of_stock.day <= ${PUBLISHED_BY}
    ORDER BY period DESC, published_at DESC, disclosure_key DESC
    LIMIT 1
  )`

// A stock focus's report.
export const REPORT = `${PERIODS},
  report AS (
    SELECT disclosure_key, stock_code, period, day, path FROM register_report
    WHERE disclosure_key = ${reportInForce("?2")} AND ${DRAWABLE_STOCK}
  )`

// A stock focus's: the report, then its rows that name one person.
//
// Decision: a register report's row is drawn only when its name reads as one person's
// (apps/dashboard/docs/adr/0156-a-register-reports-row-is-drawn-only-when-its-name-reads-as-one-persons.md)
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
const STOCK_OWNERS: ReadonlyArray<Budgeted> = [
  {
    sql: `${REPORT} SELECT stock_code, period, day, path FROM report`,
    rows: 1,
  },
  {
    sql: `${REPORT}
  SELECT stock_code, name, holder_key, direct, route, percentage,
    percentage_thousandths
  FROM report JOIN register_report_owner USING (disclosure_key)
  WHERE one_person = 1
    AND ${drawable({ code: "stock_code", key: "holder_key" })}
  ORDER BY number
  LIMIT ${OWNER_ROWS}`,
    rows: OWNER_ROWS,
  },
]

// A focus's, after its Off list's.
export const OWNERS: Record<Focus["kind"], ReadonlyArray<Budgeted>> = {
  stock: STOCK_OWNERS,
  holder: [],
  custodian: [],
}

export const ReportRow = Schema.Struct({
  stock_code: StockCode,
  period: Month,
  day: WibDate,
  path: Schema.String,
})

// What any row of a report prints.
export const PrintedRow = Schema.Struct({
  stock_code: StockCode,
  name: Schema.String,
  direct: Schema.Literals([0, 1]),
  route: Schema.NullOr(Schema.String),
  percentage: Schema.String,
  percentage_thousandths: Schema.NullOr(Schema.Number),
})

export const OwnerRow = Schema.Struct({
  ...PrintedRow.fields,
  holder_key: HolderKey,
})

// The one of a stock's holders that fits a route's name, which the report may
// cut short, if one alone does: its name is the route's, as holders match, or
// starts with the route's words. Each holder's words are taken once: a stock
// can have a day's holders at the cap, and its report a table's routes.
//
// Decision: a reported beneficial owner's link carries no stake
// (apps/dashboard/docs/adr/0153-a-reported-beneficial-owners-link-carries-no-stake.md)
const routesOf = Effect.fnUntraced(function* (
  holders: ReadonlyArray<HolderMapLink>
) {
  const named = yield* Effect.forEach(holders, ({ holder, name }) =>
    Effect.map(nameWords(name), (words) => ({ holder, words }))
  )
  return Effect.fnUntraced(function* (route: string) {
    const words = yield* nameWords(route)
    if (words.length === 0) return undefined
    const key = yield* holderKey(route)
    const [one, another] = named.filter(
      (each) =>
        each.holder === key ||
        words.every((word, at) => each.words[at] === word)
    )
    return another === undefined ? one?.holder : undefined
  })
})

// How the map reads a report's rows. `holders` are the stock's, in either
// band, and `folded` the holder each key of a repeat block is drawn as in it:
// a row of such a key is that holder's.
//
// Decision: the Holder map matches holders across stocks and reports by
// holder key (apps/dashboard/docs/adr/0143-holder-map-matches-holders-across-stocks-and-reports-by-holder-key.md)
export const rowReader = Effect.fnUntraced(function* (
  holders: ReadonlyArray<HolderMapLink>,
  folded: ReadonlyMap<HolderKey, HolderKey>
) {
  const known = new Map<string, HolderKey>([
    ...folded,
    ...holders.map(({ holder }) => [holder, holder] as const),
  ])
  const throughOf = yield* routesOf(holders)
  // The stock's holder of a name's key.
  const holderOf = (key: string) => Effect.succeed(known.get(key))
  // What a row of `holder` says.
  const printedOf = Effect.fnUntraced(function* (
    row: typeof PrintedRow.Type,
    holder: HolderKey | undefined
  ) {
    // A route with no letter, as the `0` some print, names no one.
    const route =
      row.direct === 0 && row.route !== null && /\p{L}/u.test(row.route)
        ? row.route
        : undefined
    const through = route === undefined ? undefined : yield* throughOf(route)
    return {
      code: row.stock_code,
      name: row.name,
      direct: row.direct === 1,
      // Not themselves.
      through: through === holder ? undefined : through,
      route,
      percentage:
        row.percentage_thousandths === null ? undefined : row.percentage,
      thousandths: row.percentage_thousandths ?? undefined,
    } satisfies Omit<HolderMapOwner, "holder">
  })
  return { holderOf, printedOf }
})

// A report as the map names it.
export const reportOf = Effect.fnUntraced(function* ({
  period,
  day,
  path,
}: Pick<typeof ReportRow.Type, "period" | "day" | "path">) {
  return {
    period,
    day,
    url: yield* attachmentUrl(path),
  } satisfies HolderMapRegisterReport as HolderMapRegisterReport
})

// The report and its owners, of `OWNERS`' rows; `holders` and `folded` are
// the row reader's.
export const ownersOf = Effect.fnUntraced(function* (
  [reportRows = [], ownerRows = []]: ReadonlyArray<
    ReadonlyArray<Record<string, unknown>>
  >,
  holders: ReadonlyArray<HolderMapLink>,
  folded: ReadonlyMap<HolderKey, HolderKey>
) {
  const [report] = yield* storedRows(ReportRow)(reportRows)
  const { holderOf, printedOf } = yield* rowReader(holders, folded)
  const owners: Array<HolderMapOwner> = []
  for (const row of yield* storedRows(OwnerRow)(ownerRows)) {
    const holder = (yield* holderOf(row.holder_key)) ?? row.holder_key
    owners.push({ ...(yield* printedOf(row, holder)), holder })
  }
  return {
    registerReport: report === undefined ? undefined : yield* reportOf(report),
    owners,
  }
})
