// A stock focus's ultimate beneficial owners (spec apinrdw/kumora#835, "As
// of", "Links"): the register report as of the day, its rows that name one
// person, and the holder of the stock each holds through.
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { HolderKey, Month } from "@/domain/holdings"

import { attachmentUrl } from "../disclosures/key.ts"
import type { HolderIn } from "./investor-harbor-drawn-as.ts"
import { holderKey, nameWords } from "./holder-key.ts"
import { PersonFields, personIn, personsOf } from "./investor-harbor-person.ts"
import {
  type Budgeted,
  drawable,
  DRAWABLE_STOCK,
  type Focus,
  type InvestorHarborLink,
  type InvestorHarborOwner,
  type InvestorHarborRegisterReport,
  OWNER_ROWS,
  PERIODS,
  storedRows,
} from "./investor-harbor-schema.ts"

// The day a register report counts as published by. With no above-5% day
// parsed, the map is drawn as of the month.
//
// Decision: a register report counts from its publish day
// (apps/dashboard/docs/adr/0159-a-register-report-counts-from-its-publish-day.md)
export const PUBLISHED_BY = `COALESCE(
      (SELECT day FROM asof), (SELECT month FROM band_month)
    )`

// The disclosure key of the report of the stock in the SQL `code`, through
// register_report_by_stock: of those published by the day drawn, the newest
// period's last published. After `PERIODS`.
//
// Decision: a register report counts from its publish day
// (apps/dashboard/docs/adr/0159-a-register-report-counts-from-its-publish-day.md)
export const reportInForce = (code: string) => `(
    SELECT disclosure_key FROM register_report AS of_stock
    WHERE of_stock.stock_code = ${code} AND of_stock.day <= ${PUBLISHED_BY}
    ORDER BY period DESC, published_at DESC, disclosure_key DESC
    LIMIT 1
  )`

// The report of the stock ?2: a stock focus's, or the one an owner focus is
// within.
export const REPORT = `${PERIODS},
  report AS (
    SELECT disclosure_key, stock_code, period, day, path FROM register_report
    WHERE disclosure_key = ${reportInForce("?2")} AND ${DRAWABLE_STOCK}
  )`

// A stock focus's: the report, then its rows that name one person.
//
// Decision: a register report's row is drawn only when its name reads as one person's
// (apps/dashboard/docs/adr/0160-a-register-reports-row-is-drawn-only-when-its-name-reads-as-one-persons.md)
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
const STOCK_OWNERS: ReadonlyArray<Budgeted> = [
  {
    sql: `${REPORT} SELECT stock_code, period, day, path FROM report`,
    rows: 1,
  },
  {
    sql: `${REPORT},
  named AS (
    SELECT stock_code, number, name, holder_key, direct, route, percentage,
      percentage_thousandths
    FROM report JOIN register_report_owner USING (disclosure_key)
    WHERE one_person = 1
      AND ${drawable({ code: "stock_code", key: "holder_key" })}
  ),${personsOf("named")}
  SELECT stock_code, name, holder_key, direct, route, percentage,
    percentage_thousandths, within
  FROM person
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
  ...PersonFields,
  holder_key: HolderKey,
})

// The one of a stock's holders that fits a route's name, which the report may
// cut short, if one alone does: its name is the route's, as holders match, or
// starts with the route's words. Each holder's words are taken once: a stock
// can have a day's holders at the cap, and its report a table's routes.
//
// Decision: an ultimate beneficial owner's link carries no stake
// (apps/dashboard/docs/adr/0155-an-ultimate-beneficial-owners-link-carries-no-stake.md)
const routesOf = Effect.fnUntraced(function* (
  holders: ReadonlyArray<InvestorHarborLink>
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

// What a report's row says, of `holder` when its name is one of the stock's.
// `holders` are the stock's, in either band.
export const rowReader = Effect.fnUntraced(function* (
  holders: ReadonlyArray<InvestorHarborLink>
) {
  const throughOf = yield* routesOf(holders)
  return Effect.fnUntraced(function* (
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
    } satisfies Omit<InvestorHarborOwner, "holder">
  })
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
  } satisfies InvestorHarborRegisterReport as InvestorHarborRegisterReport
})

// The report and its owners, of `OWNERS`' rows; `holders` are the stock's.
export const ownersOf = Effect.fnUntraced(function* (
  [reportRows = [], ownerRows = []]: ReadonlyArray<
    ReadonlyArray<Record<string, unknown>>
  >,
  holders: ReadonlyArray<InvestorHarborLink>,
  holderIn: HolderIn
) {
  const [report] = yield* storedRows(ReportRow)(reportRows)
  const printedOf = yield* rowReader(holders)
  const personOf = personIn(holderIn)
  const owners: Array<InvestorHarborOwner> = []
  for (const row of yield* storedRows(OwnerRow)(ownerRows)) {
    const person = yield* personOf(row)
    owners.push({ ...(yield* printedOf(row, person.holder)), ...person })
  }
  return {
    registerReport: report === undefined ? undefined : yield* reportOf(report),
    owners,
  }
})
