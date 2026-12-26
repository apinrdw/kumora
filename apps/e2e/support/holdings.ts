// Seeds the Test stage's parsed holdings (the HoldingsDb local D1) with a
// few classification and KSEI months, as the parse runs would leave
// them.
// The stock page only reads these rows.
import { INFERRED_BROKER_VERSION } from "../../dashboard/src/server/inferred-brokers/version.ts"
import { OWNERSHIP_PARSER_VERSION } from "../../dashboard/src/server/ownership-changes/version.ts"
import { BUILT_AT } from "./broker-totals"
import {
  replaceTables as replaceDbTables,
  type SeedStatement,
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
  record: SeedStatement,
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
 * `stock`'s listed shares of a month end, beside the months there. No month
 * is recorded as parsed, so the Holdings tab's panels don't show it.
 */
export function seedListedShares(
  stock: string,
  monthEnd: string,
  shares: number
) {
  writeTo("HoldingsDb", (db) => {
    db.prepare(
      "INSERT OR REPLACE INTO investor_type_stock_month VALUES (?, ?, ?, 0)"
    ).run(monthEnd, stock, shares)
  })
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
 * Replaces every parsed above-1% month with `months`, and drops Investor
 * Tides' lines derived from the months before, which the next above-1%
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
 * Replaces every parsed above-5% day with `days`, and drops Investor Tides'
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
  writeTo("HoldingsDb", (db) => {
    const row = db.prepare(
      "INSERT OR REPLACE INTO stock_sector VALUES (?, ?, 'Seeded', 'Seeded', 'Seeded', '2026-11-16T15:00:00.000Z')"
    )
    for (const [code, sector] of Object.entries(sectors)) row.run(code, sector)
  })
}

// Puts `codes` on the Test stage's Special Monitoring Board, as the board
// cron would leave them; other rows stay, since specs share the stage.
export function seedSpecialBoard(codes: ReadonlyArray<string>) {
  writeTo("HoldingsDb", (db) => {
    const row = db.prepare(
      "INSERT OR REPLACE INTO special_board VALUES (?, 'X', '2026-11-18T16:00:00.000Z')"
    )
    for (const code of codes) row.run(code)
  })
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

// The suite's only reads under the dashboard's parser version, all on
// 10 November 2026: the ownership-change coverage card counts them, and the
// Insider tab reads back to their day. Seeding them again changes neither.
const CURRENT_OWNERSHIP_CHANGE_READS = [
  { stock: "JSMR", addsUp: true, failure: null },
  { stock: "BJTM", addsUp: false, failure: null },
  { stock: "TRIS", addsUp: true, failure: "No figures found in its files" },
] as const

// Those reads, each parsed one with its change row.
export function seedOwnershipChangeReads() {
  writeTo("HoldingsDb", (db) => {
    const read = db.prepare(
      "INSERT OR REPLACE INTO ownership_change_read (disclosure_key, day, " +
        "stock_code, outcome, message, parser_version, cost_ticks, read_at) " +
        "VALUES (?, '2026-11-10', ?, ?, ?, ?, 120000000, " +
        "'2026-11-10T14:00:00.000Z')"
    )
    const change = db.prepare(
      "INSERT OR REPLACE INTO ownership_change (disclosure_key, stock_code, " +
        "day, published_at, path, sha256, adds_up, parser_version, " +
        "parsed_at) VALUES (?, ?, '2026-11-10', '2026-11-10T09:00:00.000Z', " +
        "?, 'e2e', ?, ?, '2026-11-10T14:00:00.000Z')"
    )
    for (const { stock, addsUp, failure } of CURRENT_OWNERSHIP_CHANGE_READS) {
      const key = `20261110090000-E2E/OWNERSHIP/${stock}`
      read.run(
        key,
        stock,
        failure === null ? "parsed" : "failed",
        failure,
        OWNERSHIP_PARSER_VERSION
      )
      if (failure === null)
        change.run(
          key,
          stock,
          `/StaticData/e2e/${stock}.pdf`,
          addsUp ? 1 : 0,
          OWNERSHIP_PARSER_VERSION
        )
    }
  })
}

/** A holder an ownership change reports, with one transaction. */
interface SeededChangeHolder {
  readonly holder: string
  readonly sharesBefore: number
  readonly sharesAfter: number
  readonly percentBefore: number
  readonly percentAfter: number
  readonly addsUp: boolean
  /** The transaction's shares, when not the holding's change. */
  readonly shares?: number
  readonly purpose: string
}

/**
 * What the parse runs stored of listed disclosures: an ownership change's
 * holders, a register report's ultimate beneficial owners, or a register
 * report read that stored none (`early`, `other`), which the coverage cards
 * don't count. Their parser versions are none of the dashboard's, so the
 * coverage cards' counts of the current versions leave them out.
 */
export function seedParsedDisclosures(
  parsed: ReadonlyArray<
    | {
        readonly key: string
        readonly stock: string
        readonly holders: ReadonlyArray<SeededChangeHolder>
      }
    | {
        readonly key: string
        readonly stock: string
        readonly period: string
        readonly owners: ReadonlyArray<{
          readonly name: string
          readonly route: string | null
          readonly percentage: string
        }>
      }
    | {
        readonly key: string
        readonly stock: string
        readonly outcome: "early" | "other"
        readonly period: string | null
      }
  >
) {
  writeTo("HoldingsDb", (db) => {
    const run = (
      sql: string,
      ...params: ReadonlyArray<string | number | null>
    ) => db.prepare(sql).run(...params)
    for (const each of parsed) {
      const { key, stock } = each
      const day = `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`
      if ("holders" in each) {
        run(
          "INSERT OR REPLACE INTO ownership_change_read (disclosure_key, day, " +
            "stock_code, outcome, message, parser_version, cost_ticks, " +
            "read_at) VALUES (?, ?, ?, 'parsed', NULL, 'e2e/list', 0, ?)",
          key,
          day,
          stock,
          `${day}T10:00:00.000Z`
        )
        run(
          "INSERT OR REPLACE INTO ownership_change (disclosure_key, " +
            "stock_code, day, published_at, path, sha256, adds_up, " +
            "parser_version, parsed_at) VALUES (?, ?, ?, ?, '/e2e.pdf', " +
            "'e2e', ?, 'e2e/list', ?)",
          key,
          stock,
          day,
          `${day}T02:00:00.000Z`,
          each.holders.every(({ addsUp }) => addsUp) ? 1 : 0,
          `${day}T10:00:00.000Z`
        )
        each.holders.forEach((holder, index) => {
          run(
            "INSERT OR REPLACE INTO ownership_change_holder VALUES " +
              "(?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)",
            key,
            index + 1,
            holder.holder,
            holder.holder.toLowerCase(),
            holder.sharesBefore,
            holder.sharesAfter,
            holder.percentBefore,
            holder.percentAfter,
            holder.addsUp ? 1 : 0
          )
          run(
            "INSERT OR REPLACE INTO ownership_change_transaction VALUES " +
              "(?, ?, 1, ?, 'direct', ?, 1000, ?, ?)",
            key,
            index + 1,
            holder.sharesAfter > holder.sharesBefore ? "buy" : "sell",
            holder.shares ?? Math.abs(holder.sharesAfter - holder.sharesBefore),
            day,
            holder.purpose
          )
        })
        continue
      }
      run(
        "INSERT OR REPLACE INTO register_report_read (disclosure_key, day, " +
          "stock_code, outcome, period, message, parser_version, read_at) " +
          "VALUES (?, ?, ?, ?, ?, NULL, 1, ?)",
        key,
        day,
        stock,
        "outcome" in each ? each.outcome : "parsed",
        each.period,
        `${day}T10:00:00.000Z`
      )
      if ("outcome" in each) continue
      run(
        "INSERT OR REPLACE INTO register_report (disclosure_key, stock_code, " +
          "period, day, published_at, path, sha256, parser_version, " +
          "parsed_at) VALUES (?, ?, ?, ?, ?, '/e2e.pdf', 'e2e', 1, ?)",
        key,
        stock,
        each.period,
        day,
        `${day}T02:00:00.000Z`,
        `${day}T10:00:00.000Z`
      )
      each.owners.forEach((owner, index) =>
        run(
          "INSERT OR REPLACE INTO register_report_owner VALUES " +
            "(?, ?, ?, ?, ?, ?, ?, NULL, 1)",
          key,
          index + 1,
          owner.name,
          owner.name.toLowerCase(),
          owner.route === null ? 1 : 0,
          owner.route,
          owner.percentage
        )
      )
    }
  })
}

/** A transaction an ownership change reports, as the parse run stores it. */
export interface SeededInsiderTransaction {
  readonly kind: "buy" | "sell" | "other"
  readonly ownership: "direct" | "indirect" | null
  readonly shares: number | null
  readonly price: number | null
  readonly date: string | null
  readonly purpose: string | null
}

/** An ownership change of the Insider tab, each holder with its transactions. */
export interface SeededInsiderChange {
  readonly key: string
  readonly stock: string
  readonly publishedAt: string
  readonly path: string
  readonly holders: ReadonlyArray<{
    readonly holder: string
    /** Its holder key as parsed, where a test matches it; else its name in
     * lower case, which no KSEI line's key is. */
    readonly holderKey?: string
    readonly director: 0 | 1 | null
    readonly sharesBefore: number | null
    readonly sharesAfter: number | null
    readonly percentBefore: number | null
    readonly percentAfter: number | null
    readonly addsUp: boolean
    readonly transactions: ReadonlyArray<SeededInsiderTransaction>
  }>
}

/** A holder's line of a day in KSEI's record, its % × 100 before and after. */
export interface SeededKseiLine {
  readonly day: string
  readonly stock: string
  readonly name: string
  readonly holderKey: string
  readonly move: "new" | "up" | "down" | "transfer" | "off list"
  readonly change: number
  readonly stake: readonly [before: number | null, now: number | null]
  /** Its shares that day, where a test reads them. */
  readonly held?: number
  readonly custodians: ReadonlyArray<string>
}

/**
 * Daily holder moves as the above-5% parse run derives them, each replaced
 * whole, and the day's listing of one with shares `held`. No day is marked
 * parsed.
 */
export function seedKseiLines(lines: ReadonlyArray<SeededKseiLine>) {
  writeTo("HoldingsDb", (db) => {
    const row = db.prepare(
      "INSERT OR REPLACE INTO above_5_move (data_date, stock_code, holder, " +
        "issuer_name, name, aliases, move, through, share_change, " +
        "stake_before, stake_now, trend) " +
        "VALUES (?, ?, ?, 'Seeded', ?, '[]', ?, ?, ?, ?, ?, '[]')"
    )
    const listing = db.prepare(
      "INSERT OR REPLACE INTO above_5_holder VALUES (?, ?, ?, 'Seeded', ?, ?, ?, ?)"
    )
    lines.forEach((line, index) => {
      row.run(
        line.day,
        line.stock,
        `${line.holderKey}#1`,
        line.name,
        line.move,
        JSON.stringify(line.custodians),
        line.change,
        ...line.stake
      )
      if (line.held !== undefined)
        listing.run(
          line.day,
          line.stock,
          index + 1,
          line.name,
          line.holderKey,
          line.held,
          line.stake[1]
        )
    })
  })
}

/**
 * Ownership changes as the parse run stores them, each replaced whole, for
 * the stock page's Insider tab. Their parser version is none of the
 * dashboard's, so the admin's coverage counts leave them out.
 */
export function seedOwnershipChanges(
  changes: ReadonlyArray<SeededInsiderChange>
) {
  writeTo("HoldingsDb", (db) => {
    const run = (
      sql: string,
      ...params: ReadonlyArray<string | number | null>
    ) => db.prepare(sql).run(...params)
    for (const { key, stock, publishedAt, path, holders } of changes) {
      for (const table of [
        "ownership_change_transaction",
        "ownership_change_holder",
        "ownership_change",
      ])
        run(`DELETE FROM ${table} WHERE disclosure_key = ?`, key)
      run(
        "INSERT INTO ownership_change (disclosure_key, stock_code, day, " +
          "published_at, path, sha256, adds_up, parser_version, parsed_at) " +
          "VALUES (?, ?, ?, ?, ?, 'e2e', ?, 'e2e/insider', ?)",
        key,
        stock,
        `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`,
        publishedAt,
        path,
        holders.every(({ addsUp }) => addsUp) ? 1 : 0,
        publishedAt
      )
      holders.forEach((holder, index) => {
        run(
          "INSERT INTO ownership_change_holder VALUES " +
            "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          key,
          index + 1,
          holder.holder,
          holder.holderKey ?? holder.holder.toLowerCase(),
          holder.director,
          holder.sharesBefore,
          holder.sharesAfter,
          holder.percentBefore,
          holder.percentAfter,
          holder.addsUp ? 1 : 0
        )
        holder.transactions.forEach((each, number) =>
          run(
            "INSERT INTO ownership_change_transaction VALUES " +
              "(?, ?, ?, ?, ?, ?, ?, ?, ?)",
            key,
            index + 1,
            number + 1,
            each.kind,
            each.ownership,
            each.shares,
            each.price,
            each.date,
            each.purpose
          )
        )
      })
    }
  })
}

/** What an inferred broker run stored of a filed side: its broker, or none. */
export interface SeededBrokerMatch {
  /** The holder's place in the change, from 1. */
  readonly holder: number
  readonly side: "buy" | "sell"
  readonly day: string
  readonly outcome: "named" | "several" | "none"
  readonly broker?: string
  /** The day it fits, when not `day`. */
  readonly matchedDay?: string
  /** How it was named, `exact` when not given. */
  readonly fit?: "exact" | "price"
  /** The broker's lots that side, 1 when not given. */
  readonly lots?: number
  /** The trades behind it, in order; a null time is one that wasn't kept. */
  readonly trades?: ReadonlyArray<
    readonly [time: number | null, price: number, lots: number]
  >
}

/**
 * The inferred brokers of `change`, each replaced whole, matched against the
 * change as seeded and days as seedBuiltDays builds them.
 */
export function seedInferredBrokers(
  change: SeededInsiderChange,
  matches: ReadonlyArray<SeededBrokerMatch>
) {
  writeTo("HoldingsDb", (db) => {
    const match = db.prepare(
      "INSERT OR REPLACE INTO inferred_broker_match (disclosure_key, " +
        "holder_number, kind, day, outcome, broker, fit, matched_day, " +
        "broker_lots, parsed_at, built_at, rule_version, earlier_day, " +
        "earlier_built_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    const trade = db.prepare(
      "INSERT OR REPLACE INTO inferred_broker_trade (disclosure_key, " +
        "holder_number, kind, day, number, time, price, lots) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    )
    for (const each of matches) {
      each.trades?.forEach((figures, index) =>
        trade.run(
          change.key,
          each.holder,
          each.side,
          each.day,
          index + 1,
          ...figures
        )
      )
      const named = each.broker !== undefined
      match.run(
        change.key,
        each.holder,
        each.side,
        each.day,
        each.outcome,
        each.broker ?? null,
        named ? (each.fit ?? "exact") : null,
        named ? (each.matchedDay ?? each.day) : null,
        named ? (each.lots ?? 1) : null,
        change.publishedAt,
        BUILT_AT,
        INFERRED_BROKER_VERSION,
        each.matchedDay ?? null,
        each.matchedDay === undefined ? null : BUILT_AT
      )
    }
  })
}
