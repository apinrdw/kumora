// The rows Investor Harbor reads of the stocks in view, and the links a
// stock's rows make: its holders of the day, the day before and the month,
// by holder key.
import { type StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { HolderKey, type SplitOrigin } from "@/domain/holdings"

import {
  type Above1MapRow,
  type Above5AccountMapRow,
  type Above5MapRow,
  listedHolders,
  monthHolders,
} from "./investor-harbor-holders.ts"
import {
  type Budgeted,
  DAY_ROWS,
  DRAWABLE_HOLDING,
  DRAWABLE_STOCK,
  type InvestorHarborLink,
  MONTH_ROWS,
  type StockLink,
} from "./investor-harbor-schema.ts"

// The stocks the statements after a CTE `in_view` read.
export const STOCKS_IN_VIEW = "stock_code IN (SELECT stock_code FROM in_view)"

// The trading day before the day drawn as of: the 5% band's moves are
// against it.
export const DAY_BEFORE = `(SELECT MAX(data_date) FROM above_5_day
  WHERE data_date < (SELECT day FROM asof))`

// One day's blocks and accounts of the stocks `and` picks, the day `day`
// selects: the day's and the day before's go through this one statement
// pair, so both are folded alike (`stockLinks`).
export const dayBlocks = (
  and: string,
  day: string
): ReadonlyArray<Budgeted> => [
  {
    sql: `SELECT stock_code, data_date, no, issuer_name, holder_name,
      holder_key, scripless, percentage_hundredths
    FROM above_5_holder
    WHERE ${and} ${DRAWABLE_HOLDING} AND data_date = ${day}
    ORDER BY stock_code, no`,
    rows: DAY_ROWS,
  },
  {
    sql: `SELECT stock_code, data_date, no, custodian, account_name,
      origin, domicile, scripless
    FROM above_5_account
    WHERE ${and} ${DRAWABLE_STOCK} AND data_date = ${day}
    ORDER BY stock_code, no, ordinal`,
    rows: DAY_ROWS,
  },
]

// The day's blocks and accounts and the month's ≥1% rows that `links`
// are made of, of the stocks `where` picks, or of every stock with none:
// at most one whole day and one whole month, each within its report's
// parse cap (ADR 0045).
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
export const linkRows = (where?: string): ReadonlyArray<Budgeted> => {
  const and = where === undefined ? "" : `${where} AND`
  return [
    ...dayBlocks(and, "(SELECT day FROM asof)"),
    {
      sql: `SELECT stock_code, data_date, holder_key, investor_name,
        classification, investor_type, origin, domicile, controller,
        scripless, scrip, total, percentage_hundredths, issuer_name
      FROM above_1_holding
      WHERE ${and} ${DRAWABLE_HOLDING}
        AND data_date = (SELECT month FROM band_month)
      ORDER BY stock_code, seq`,
      rows: MONTH_ROWS,
    },
  ]
}

export const originOf = (origins: ReadonlyArray<SplitOrigin | undefined>) =>
  Effect.sync((): InvestorHarborLink["origin"] => {
    const set = new Set(origins.filter((origin) => origin !== undefined))
    if (set.size > 1) return "mixed"
    return [...set][0]
  })

// One stock's rows of the day and the month, and of the day before.
export interface StockRows {
  readonly holders: Array<typeof Above5MapRow.Type>
  readonly accounts: Array<typeof Above5AccountMapRow.Type>
  readonly month: Array<typeof Above1MapRow.Type>
  readonly holdersBefore: Array<typeof Above5MapRow.Type>
  readonly accountsBefore: Array<typeof Above5AccountMapRow.Type>
}

// The rows of each stock in view, by code, in the order read.
export const byStock = (read: {
  readonly [K in keyof StockRows]: ReadonlyArray<StockRows[K][number]>
}) =>
  Effect.sync(() => {
    const stocks = new Map<StockCode, StockRows>()
    const of = (code: StockCode) => {
      const known = stocks.get(code)
      if (known !== undefined) return known
      const rows: StockRows = {
        holders: [],
        accounts: [],
        month: [],
        holdersBefore: [],
        accountsBefore: [],
      }
      stocks.set(code, rows)
      return rows
    }
    for (const row of read.holders) of(row.stock_code).holders.push(row)
    for (const row of read.accounts) of(row.stock_code).accounts.push(row)
    for (const row of read.month) of(row.stock_code).month.push(row)
    for (const row of read.holdersBefore)
      of(row.stock_code).holdersBefore.push(row)
    for (const row of read.accountsBefore)
      of(row.stock_code).accountsBefore.push(row)
    return stocks
  })

// A stock's links: its above-5% holders of the day, repeats folded, then
// the month's ≥1% holders whose key none of the day's blocks carries, each
// summed by key (`investor-harbor-holders.ts`). The search lists holders by
// these links too, so it offers no key the map folds away.
//
// Decision: Investor Harbor matches holders across stocks and reports by
// holder key (apps/dashboard/docs/adr/0143-investor-harbor-matches-holders-across-stocks-and-reports-by-holder-key.md)
export const stockLinks = Effect.fnUntraced(function* (
  code: StockCode,
  day: WibDate | undefined,
  month: WibDate | undefined,
  rows: StockRows
) {
  const above5 =
    day === undefined
      ? []
      : yield* listedHolders(code, day, rows.holders, rows.accounts)
  const dayBefore = rows.holdersBefore[0]?.data_date
  const before =
    dayBefore === undefined
      ? []
      : yield* listedHolders(
          code,
          WibDate.make(dayBefore),
          rows.holdersBefore,
          rows.accountsBefore
        )
  const above1 =
    month === undefined ? [] : yield* monthHolders(code, month, rows.month)
  const typeOf = new Map(above1.map(({ key, sum }) => [key, sum.type]))
  const inAbove5 = new Set(
    rows.holders.map(({ holder_key }) => HolderKey.make(holder_key))
  )
  const links: Array<StockLink> = []
  for (const { key, sum } of above5)
    links.push({
      code,
      band: "5%",
      holder: key,
      name: sum.name,
      percentageHundredths: sum.hundredths,
      shares: sum.shares,
      origin: yield* originOf(sum.origins),
      investorType: typeOf.get(key),
    })
  for (const { key, sum } of above1) {
    if (inAbove5.has(key)) continue
    links.push({
      code,
      band: "1%",
      holder: key,
      name: sum.name,
      percentageHundredths: sum.hundredths,
      shares: sum.shares,
      origin: yield* originOf(sum.origins),
      investorType: sum.type,
    })
  }
  return {
    links,
    // Each 5%-band holder of the day and of the day before, repeats
    // collapsed alike, by key.
    now: new Map(above5.map((holder) => [holder.key, holder])),
    before: new Map(before.map((holder) => [holder.key, holder])),
    inMonth: new Map(above1.map(({ key, sum }) => [key, sum.hundredths])),
  }
})
