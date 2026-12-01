// What Investor Harbor's search offers (spec apinrdw/kumora#733, story 2):
// the stocks and holders it can focus.
import { StockCode, type WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import type { HolderKey } from "@/domain/holdings"

import { decodeRows } from "../d1.ts"
import { HoldingsDb } from "./db.ts"
import {
  Above1MapRow,
  Above5AccountMapRow,
  Above5MapRow,
} from "./investor-harbor-holders.ts"
import {
  type Budgeted,
  DAY_ROWS,
  DRAWABLE_HOLDING,
  MONTH_ROWS,
  PERIODS,
  PERIODS_SQL,
  PeriodsRow,
  storedRows,
} from "./investor-harbor-schema.ts"
import { byStock, linkRows, stockLinks } from "./investor-harbor.ts"

const SearchStockRow = Schema.Struct({
  stock_code: StockCode,
  issuer_name: Schema.String,
})

const DAY = "(SELECT day FROM asof)"
const MONTH = "(SELECT month FROM band_month)"

// The stocks of the day and the month, by code: at most a stock per row.
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
const STOCKS_SQL = {
  sql: `${PERIODS} SELECT stock_code, MAX(issuer_name) AS issuer_name FROM (
    SELECT stock_code, issuer_name FROM above_5_holder
    WHERE data_date = ${DAY} AND ${DRAWABLE_HOLDING}
    UNION ALL
    SELECT stock_code, issuer_name FROM above_1_holding
    WHERE data_date = ${MONTH} AND ${DRAWABLE_HOLDING}
  )
  GROUP BY stock_code ORDER BY stock_code`,
  rows: DAY_ROWS + MONTH_ROWS,
} satisfies Budgeted

// The holders of every stock, one each by key, with the greatest name of
// its links, by name: the keys the map links (`stockLinks`), so none of a
// repeat block the map folds into another key's (ADR 0131).
//
// Decision: Investor Harbor matches holders across stocks and reports by
// holder key (apps/dashboard/docs/adr/0143-investor-harbor-matches-holders-across-stocks-and-reports-by-holder-key.md)
const holdersOf = Effect.fnUntraced(function* ([
  periodRow = [],
  holderRows = [],
  accountRows = [],
  monthRows = [],
]: ReadonlyArray<ReadonlyArray<Record<string, unknown>>>) {
  const [periods] = yield* decodeRows(PeriodsRow)(periodRow)
  const stocks = yield* byStock({
    holders: yield* storedRows(Above5MapRow)(holderRows),
    accounts: yield* storedRows(Above5AccountMapRow)(accountRows),
    month: yield* storedRows(Above1MapRow)(monthRows),
    holdersBefore: [],
    accountsBefore: [],
  })
  const names = new Map<HolderKey, string>()
  for (const [code, rows] of stocks) {
    const { links } = yield* stockLinks(
      code,
      periods?.day ?? undefined,
      periods?.month ?? undefined,
      rows
    )
    for (const { holder, name } of links) {
      const known = names.get(holder)
      if (known === undefined || name > known) names.set(holder, name)
    }
  }
  return [...names]
    .map(([key, name]) => ({ key, name }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
})

// The stocks and holders the map's day or its 1% band's month lists, as the
// map in view is drawn (`PERIODS`: `day` or the newest, none for a day
// with no above-5% report), stocks by code, holders by key as the map
// links them (`holdersOf`), a code that isn't a stock code's shape left
// out. The stock page's list comes from the classification, KSEI and
// investor-type reports, which can miss a stock with holders. At most one day's and one month's rows, each within
// its parse cap (ADR 0045).
export const investorHarborSearchList = Effect.fnUntraced(function* (
  day: WibDate | undefined
) {
  const params = [day ?? null]
  const [stockRows = [], ...holderRows] = yield* (yield* HoldingsDb).batch([
    { ...STOCKS_SQL, params },
    { ...PERIODS_SQL, params },
    ...linkRows().map(({ sql, rows }) => ({
      sql: `${PERIODS} ${sql}`,
      params,
      rows,
    })),
  ])
  const isStock = Schema.is(SearchStockRow)
  return {
    stocks: stockRows.flatMap((row) =>
      isStock(row)
        ? [{ code: row.stock_code, issuerName: row.issuer_name }]
        : []
    ),
    holders: yield* holdersOf(holderRows),
  }
})
