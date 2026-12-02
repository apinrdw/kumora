// What Investor Harbor's search offers (spec apinrdw/kumora#733, story 2):
// the stocks, holders and ultimate beneficial owners it can focus.
import { StockCode, type WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { HolderKey } from "@/domain/holdings"

import { decodeRows } from "../d1.ts"
import { HoldingsDb } from "./db.ts"
import {
  Above1MapRow,
  Above5AccountMapRow,
  Above5MapRow,
} from "./investor-harbor-holders.ts"
import {
  type Folded,
  type HolderIn,
  holderInOf,
} from "./investor-harbor-drawn-as.ts"
import { reportInForce } from "./investor-harbor-owners.ts"
import { PersonFields, personIn, personsOf } from "./investor-harbor-person.ts"
import {
  type Budgeted,
  DAY_ROWS,
  drawable,
  DRAWABLE_HOLDING,
  DRAWABLE_STOCK,
  type InvestorHarborLink,
  MONTH_ROWS,
  PERIODS,
  PERIODS_SQL,
  PeriodsRow,
  storedRows,
} from "./investor-harbor-schema.ts"
import { byStock, linkRows, stockLinks } from "./investor-harbor-stocks.ts"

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

// Who each stock's report of the day names, each once a stock, with its
// greatest name. A thousand stocks' reports, a few people each: past the
// budget, the last stocks' owners aren't listed.
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
//
// Decision: a register report's row is drawn only when its name reads as one person's
// (apps/dashboard/docs/adr/0160-a-register-reports-row-is-drawn-only-when-its-name-reads-as-one-persons.md)
const OWNERS_SQL = {
  sql: `${PERIODS},
  in_force AS (
    SELECT stock_code, ${reportInForce("stock.stock_code")} AS disclosure_key
    FROM (
      SELECT DISTINCT stock_code FROM register_report WHERE ${DRAWABLE_STOCK}
    ) AS stock
  ),
  named AS MATERIALIZED (
    SELECT stock_code, holder_key, MAX(name) AS name
    FROM in_force CROSS JOIN register_report_owner USING (disclosure_key)
    WHERE one_person = 1
      AND ${drawable({ code: "stock_code", key: "holder_key" })}
    GROUP BY stock_code, holder_key
  ),${personsOf("named")}
  SELECT stock_code, holder_key, name, within FROM person
  ORDER BY stock_code, holder_key
  LIMIT ${MONTH_ROWS}`,
  rows: MONTH_ROWS,
} satisfies Budgeted

const OwnerRow = Schema.Struct({
  ...PersonFields,
  stock_code: StockCode,
  holder_key: HolderKey,
  name: Schema.String,
})

const byName = <A extends { readonly name: string }>(named: ReadonlyArray<A>) =>
  Effect.sync(() =>
    [...named].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  )

// The holders of every stock by key, each with the greatest name of its links:
// the keys the map links (`stockLinks`), so none of a repeat block the map folds
// into another key's (ADR 0131). And the holder each stock's keys are.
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
  const held: Array<Pick<InvestorHarborLink, "code" | "holder">> = []
  const folded: Array<Folded> = []
  for (const [code, rows] of stocks) {
    const { links, now } = yield* stockLinks(
      code,
      periods?.day ?? undefined,
      periods?.month ?? undefined,
      rows
    )
    for (const { holder, name } of links) {
      const known = names.get(holder)
      if (known === undefined || name > known) names.set(holder, name)
    }
    held.push(...links)
    for (const [key, { sum }] of now)
      for (const alias of sum.aliases)
        folded.push({ code, alias, key, hundredths: sum.hundredths })
  }
  return { names, holderIn: yield* holderInOf(held, folded) }
})

// The owners of `OWNERS_SQL`'s rows: by key, the greatest name each is reported
// as, an owner that is a holder of its stock by the key drawn there; and one
// each a stock of one it is matched in alone.
const ownersOf = Effect.fnUntraced(function* (
  rows: ReadonlyArray<Record<string, unknown>>,
  holderIn: HolderIn
) {
  const reportedAs = new Map<HolderKey, string>()
  const within: Array<{ key: HolderKey; name: string; of: StockCode }> = []
  const personOf = personIn(holderIn)
  for (const row of yield* storedRows(OwnerRow)(rows)) {
    const { name } = row
    const { holder: key, of } = yield* personOf(row)
    if (of !== undefined) within.push({ key, name, of })
    else if (name > (reportedAs.get(key) ?? "")) reportedAs.set(key, name)
  }
  return { reportedAs, within }
})

// The search's holders, each with the name it is reported as when it is, and
// its owners that are none of them, by name.
const namedOf = Effect.fnUntraced(function* (
  holderRows: ReadonlyArray<ReadonlyArray<Record<string, unknown>>>,
  ownerRows: ReadonlyArray<Record<string, unknown>>
) {
  const listed = yield* holdersOf(holderRows)
  const { reportedAs, within } = yield* ownersOf(ownerRows, listed.holderIn)
  const holders = [...listed.names].map(([key, name]) => {
    const reported = reportedAs.get(key)
    return reported === undefined
      ? { key, name }
      : { key, name, reportedAs: reported }
  })
  const owners = [...reportedAs].flatMap(([key, name]) =>
    listed.names.has(key) ? [] : [{ key, name }]
  )
  return {
    holders: yield* byName(holders),
    owners: yield* byName([...owners, ...within]),
  }
})

// The stocks and holders the map's day or its 1% band's month lists, as the
// map in view is drawn (`PERIODS`: `day` or the newest, none for a day
// with no above-5% report), stocks by code, holders by key as the map
// links them, owners by key or within their stock (`holdersOf`), a code that isn't a stock code's shape left
// out. The stock page's list comes from the classification, KSEI and
// investor-type reports, which can miss a stock with holders. At most one day's and one month's rows, each within
// its parse cap (ADR 0045).
export const investorHarborSearchList = Effect.fnUntraced(function* (
  day: WibDate | undefined
) {
  const params = [day ?? null]
  const [stockRows = [], ownerRows = [], ...holderRows] =
    yield* (yield* HoldingsDb).batch([
      { ...STOCKS_SQL, params },
      { ...OWNERS_SQL, params },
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
    ...(yield* namedOf(holderRows, ownerRows)),
  }
})
