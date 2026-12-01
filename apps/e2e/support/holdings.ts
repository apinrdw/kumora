// Seeds the Test stage's parsed holdings (the HoldingsDb local D1) with a
// few classification and KSEI months, as the parse runs would leave
// them.
// The stock page only reads these rows.
import { DatabaseSync, type StatementSync } from "node:sqlite"

import {
  databaseFile,
  databaseId,
  replaceTables as replaceDbTables,
  writeTo,
} from "./local-d1"

type Shares = Readonly<Record<string, number>>

/** A stock's month: shares by classification, combined or local and foreign. */
export type SeededStockMonth =
  | { readonly issuer: string; readonly combined: Shares }
  | {
      readonly issuer: string
      readonly local: Shares
      readonly foreign: Shares
    }

/** Stock-months by data date, then by stock code. */
export type SeededMonths = Readonly<
  Record<string, Readonly<Record<string, SeededStockMonth>>>
>

const sum = (shares: Shares) =>
  Object.values(shares).reduce((total, each) => total + each, 0)

// The rows a parse stores: zeros skipped, and in a split month a combined
// row per classification holding local plus foreign.
const holdingRows = (month: SeededStockMonth) => {
  if ("combined" in month)
    return Object.entries(month.combined).map(
      ([classification, shares]) =>
        [classification, "combined", shares] as const
    )
  const combined = new Map<string, number>()
  for (const shares of [month.local, month.foreign])
    for (const [classification, held] of Object.entries(shares))
      combined.set(classification, (combined.get(classification) ?? 0) + held)
  return [
    ...Object.entries(month.local).map(([c, s]) => [c, "local", s] as const),
    ...Object.entries(month.foreign).map(
      ([c, s]) => [c, "foreign", s] as const
    ),
    ...[...combined].map(([c, s]) => [c, "combined", s] as const),
  ]
}

const total = (month: SeededStockMonth) =>
  "combined" in month
    ? sum(month.combined)
    : sum(month.local) + sum(month.foreign)

// Empties `tables` of the Test stage's HoldingsDb, then runs `fill`, in one
// transaction.
const replaceTables = (
  tables: ReadonlyArray<string>,
  fill: Parameters<typeof replaceDbTables>[2]
) => replaceDbTables("HoldingsDb", tables, fill)

// Writes each month's record through `record`, split when its stocks are,
// then hands each of its stock-months to `stockMonth`.
function insertMonths<M extends object>(
  record: StatementSync,
  months: Readonly<Record<string, Readonly<Record<string, M>>>>,
  stockMonth: (dataDate: string, code: string, month: M) => void
) {
  for (const [dataDate, stocks] of Object.entries(months)) {
    // A month's report splits when its stocks do.
    const split = Object.values(stocks).some((month) => !("combined" in month))
    record.run(dataDate, `sha-${dataDate}`, split ? 1 : 0)
    for (const [code, month] of Object.entries(stocks))
      stockMonth(dataDate, code, month)
  }
}

/** Replaces every parsed classification month with `months`. */
export function seedClassificationMonths(months: SeededMonths) {
  replaceTables(
    [
      "classification_holding",
      "classification_stock_month",
      "classification_month",
    ],
    (db) => {
      const record = db.prepare(
        "INSERT INTO classification_month (data_date, sha256, parser_version, parsed_at, split) VALUES (?, ?, 2, '2026-11-14T13:00:00.000Z', ?)"
      )
      const stock = db.prepare(
        "INSERT INTO classification_stock_month VALUES (?, ?, ?, ?)"
      )
      const holding = db.prepare(
        "INSERT INTO classification_holding VALUES (?, ?, ?, ?, ?)"
      )
      insertMonths(record, months, (dataDate, code, month) => {
        stock.run(dataDate, code, month.issuer, total(month))
        for (const [classification, origin, shares] of holdingRows(month))
          holding.run(dataDate, code, classification, origin, shares)
      })
    }
  )
}

/** `[<5%, ≥5%]` shares by KSEI investor type. */
type SeededInvestorTypeHoldings = Readonly<
  Record<string, readonly [number, number]>
>

/**
 * A stock's investor-type report month: its shares outstanding, and its
 * investor-type holdings combined, or local and foreign.
 */
export type SeededInvestorTypeStockMonth = {
  readonly sharesOutstanding: number
} & (
  | { readonly combined: SeededInvestorTypeHoldings }
  | {
      readonly local: SeededInvestorTypeHoldings
      readonly foreign: SeededInvestorTypeHoldings
    }
)

/** Investor-type stock-months by data date, then by stock code. */
export type SeededInvestorTypeMonths = Readonly<
  Record<string, Readonly<Record<string, SeededInvestorTypeStockMonth>>>
>

// The rows a parse stores: 0/0 pairs skipped, and in a split month a
// combined row per type holding local plus foreign.
const investorTypeRows = (month: SeededInvestorTypeStockMonth) => {
  if ("combined" in month)
    return Object.entries(month.combined).map(
      ([type, holdings]) => [type, "combined", holdings] as const
    )
  const combined = new Map<string, readonly [number, number]>()
  for (const holdings of [month.local, month.foreign])
    for (const [type, [under5, atLeast5]] of Object.entries(holdings)) {
      const [u, a] = combined.get(type) ?? [0, 0]
      combined.set(type, [u + under5, a + atLeast5])
    }
  return [
    ...Object.entries(month.local).map(([t, b]) => [t, "local", b] as const),
    ...Object.entries(month.foreign).map(
      ([t, b]) => [t, "foreign", b] as const
    ),
    ...[...combined].map(([t, b]) => [t, "combined", b] as const),
  ].filter(([, , [under5, atLeast5]]) => under5 + atLeast5 > 0)
}

/** Replaces every parsed investor-type month with `months`. */
export function seedInvestorTypeMonths(months: SeededInvestorTypeMonths) {
  replaceTables(
    [
      "investor_type_holding",
      "investor_type_stock_month",
      "investor_type_month",
    ],
    (db) => {
      const record = db.prepare(
        "INSERT INTO investor_type_month VALUES (?, ?, 1, '2026-11-14T14:00:00.000Z', ?)"
      )
      const stock = db.prepare(
        "INSERT INTO investor_type_stock_month VALUES (?, ?, ?, ?)"
      )
      const holding = db.prepare(
        "INSERT INTO investor_type_holding VALUES (?, ?, ?, ?, ?, ?)"
      )
      insertMonths(record, months, (dataDate, code, month) => {
        const rows = investorTypeRows(month)
        const scripless = rows
          .filter(([, origin]) => origin === "combined")
          .reduce(
            (held, [, , [under5, atLeast5]]) => held + under5 + atLeast5,
            0
          )
        stock.run(dataDate, code, month.sharesOutstanding, scripless)
        for (const [type, origin, [under5, atLeast5]] of rows)
          holding.run(dataDate, code, origin, type, under5, atLeast5)
      })
    }
  )
}

/**
 * A row of an above-1% report as the parse stores it. `holderKey` is the
 * key src/server/holdings/above-1.ts builds from `investor`; `hundredths`
 * the published % × 100.
 */
export interface SeededAbove1Row {
  readonly investor: string
  readonly holderKey: string
  readonly classification?: string
  readonly type?: string
  readonly origin?: "local" | "foreign"
  readonly domicile?: string
  readonly controller?: "controller" | "affiliate"
  readonly scrip?: number
  readonly total: number
  readonly hundredths: number
}

/** Above-1% stock-months by data date, then by stock code, rows in file order. */
export type SeededAbove1Months = Readonly<
  Record<
    string,
    Readonly<
      Record<
        string,
        {
          readonly issuer: string
          readonly rows: ReadonlyArray<SeededAbove1Row>
        }
      >
    >
  >
>

const ABOVE_1_TABLES = [
  "above_1_holding",
  "above_1_month",
  "above_1_move",
  "above_1_move_pending",
  "above_1_move_month",
]

/**
 * Replaces every parsed above-1% month with `months`, and drops Holder
 * moves' lines derived from the months before, which the next above-1%
 * parse run derives again.
 */
export function seedAbove1Months(months: SeededAbove1Months) {
  replaceTables(ABOVE_1_TABLES, (db) => {
    const record = db.prepare(
      "INSERT INTO above_1_month VALUES (?, ?, 1, '2026-11-14T14:00:00.000Z')"
    )
    const holding = db.prepare(
      "INSERT INTO above_1_holding VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)"
    )
    for (const [dataDate, stocks] of Object.entries(months)) {
      record.run(dataDate, `sha-${dataDate}`)
      for (const [code, { issuer, rows }] of Object.entries(stocks))
        for (const [index, row] of rows.entries()) {
          const scrip = row.scrip ?? 0
          holding.run(
            dataDate,
            code,
            index + 1,
            issuer,
            row.investor,
            row.holderKey,
            row.classification ?? null,
            row.type ?? null,
            row.origin ?? null,
            row.domicile ?? null,
            row.controller ?? null,
            row.total - scrip,
            scrip,
            row.total,
            row.hundredths
          )
        }
    }
  })
}

/** One account of an above-5% block, as the above-5% parse stores it. */
export interface SeededAbove5Account {
  readonly custodian: string
  readonly name: string
  readonly origin: "local" | "foreign"
  readonly domicile: string
  readonly scripless: number
}

/**
 * One block of a daily above-5% report: `holderKey` is the key
 * src/server/holdings/holder-key.ts builds from `name`, `hundredths` the
 * published % × 100.
 */
export interface SeededAbove5Holder {
  readonly name: string
  readonly holderKey: string
  readonly hundredths: number
  readonly accounts: ReadonlyArray<SeededAbove5Account>
}

/** Above-5% days by data date, then by stock code, blocks in file order. */
export type SeededAbove5Days = Readonly<
  Record<
    string,
    Readonly<
      Record<
        string,
        {
          readonly issuer: string
          readonly holders: ReadonlyArray<SeededAbove5Holder>
        }
      >
    >
  >
>

const ABOVE_5_TABLES = [
  "above_5_account",
  "above_5_holder",
  "above_5_day",
  "above_5_move",
  "above_5_move_pending",
  "above_5_move_day",
]

/**
 * Replaces every parsed above-5% day with `days`, and drops Holder moves'
 * lines derived from the days before, which the next above-5% parse run
 * derives again.
 */
export function seedAbove5Days(days: SeededAbove5Days) {
  replaceTables(ABOVE_5_TABLES, (db) => {
    const record = db.prepare(
      "INSERT INTO above_5_day VALUES (?, ?, 1, '2026-11-25T14:00:00.000Z')"
    )
    const holder = db.prepare(
      "INSERT INTO above_5_holder VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    )
    const account = db.prepare(
      "INSERT INTO above_5_account VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)"
    )
    for (const [dataDate, stocks] of Object.entries(days)) {
      record.run(dataDate, `sha-${dataDate}`)
      let no = 0
      for (const [code, { issuer, holders }] of Object.entries(stocks))
        for (const each of holders) {
          no += 1
          holder.run(
            dataDate,
            code,
            no,
            issuer,
            each.name,
            each.holderKey,
            each.accounts.reduce((held, { scripless }) => held + scripless, 0),
            each.hundredths
          )
          for (const [index, held] of each.accounts.entries())
            account.run(
              dataDate,
              code,
              no,
              index + 1,
              held.custodian,
              held.name,
              held.origin,
              held.domicile,
              held.scripless
            )
        }
    }
  })
}

/** A stock's KSEI period end: shares by investor type, in each origin. */
export interface SeededKseiStockMonth {
  readonly listedShares: number
  readonly price: number
  readonly local: Shares
  readonly foreign: Shares
}

/** KSEI stock-months by period end, then by stock code. */
export type SeededKseiMonths = Readonly<
  Record<string, Readonly<Record<string, SeededKseiStockMonth>>>
>

/** Replaces every parsed KSEI month with `months`. */
export function seedKseiMonths(months: SeededKseiMonths) {
  replaceTables(["ksei_holding", "ksei_stock_month", "ksei_month"], (db) => {
    const record = db.prepare(
      "INSERT INTO ksei_month VALUES (?, ?, 1, '2026-11-14T04:00:00.000Z')"
    )
    const stock = db.prepare(
      "INSERT INTO ksei_stock_month VALUES (?, ?, ?, ?, ?)"
    )
    const holding = db.prepare(
      "INSERT INTO ksei_holding VALUES (?, ?, ?, ?, ?)"
    )
    for (const [periodEnd, stocks] of Object.entries(months)) {
      record.run(periodEnd, `sha-${periodEnd}`)
      for (const [code, month] of Object.entries(stocks)) {
        stock.run(
          periodEnd,
          code,
          month.listedShares,
          month.price,
          sum(month.local) + sum(month.foreign)
        )
        for (const origin of ["local", "foreign"] as const)
          for (const [type, shares] of Object.entries(month[origin]))
            if (shares > 0) holding.run(periodEnd, code, origin, type, shares)
      }
    }
  })
}

/**
 * Gives each code its IDX-IC sector in stock_sector, as the sector run
 * would, leaving every other row: specs running at once share the table.
 */
export function seedStockSectors(sectors: Readonly<Record<string, string>>) {
  const id = databaseId("HoldingsDb")
  if (id === undefined) throw new Error("The Test stage has no HoldingsDb yet")
  const db = new DatabaseSync(databaseFile(id).pathname, { timeout: 5000 })
  try {
    const row = db.prepare(
      "INSERT OR REPLACE INTO stock_sector VALUES (?, ?, 'Seeded', 'Seeded', 'Seeded', '2026-11-16T15:00:00.000Z')"
    )
    for (const [code, sector] of Object.entries(sectors)) row.run(code, sector)
  } finally {
    db.close()
  }
}

// Puts `codes` on the Test stage's Special Monitoring Board, as the board
// cron would leave them; other rows stay, since specs share the stage.
export function seedSpecialBoard(codes: ReadonlyArray<string>) {
  const id = databaseId("HoldingsDb")
  if (id === undefined) throw new Error("The Test stage has no HoldingsDb yet")
  const db = new DatabaseSync(databaseFile(id).pathname, { timeout: 5000 })
  try {
    const row = db.prepare(
      "INSERT OR REPLACE INTO special_board VALUES (?, 'X', '2026-11-18T16:00:00.000Z')"
    )
    for (const code of codes) row.run(code)
  } finally {
    db.close()
  }
}

/**
 * What a register-report parse run's read of each stock's report of a period
 * left: parsed, or failed with its reason.
 */
export function seedRegisterReportReads(
  reads: ReadonlyArray<{
    readonly stock: string
    readonly period: string
    readonly failure: string | null
  }>
) {
  writeTo("HoldingsDb", (db) => {
    const read = db.prepare(
      "INSERT OR REPLACE INTO register_report_read (disclosure_key, day, " +
        "stock_code, outcome, period, message, parser_version, read_at) " +
        "VALUES (?, '2026-11-10', ?, ?, ?, ?, 1, '2026-11-10T14:00:00.000Z')"
    )
    for (const { stock, period, failure } of reads)
      read.run(
        `20261110090000-E2E/${period}/${stock}`,
        stock,
        failure === null ? "parsed" : "failed",
        period,
        failure
      )
  })
}
