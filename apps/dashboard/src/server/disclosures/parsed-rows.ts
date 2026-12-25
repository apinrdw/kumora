// What the parse runs read from the Disclosure list's disclosures (ticket
// apinrdw/kumora#1137, spec #1132): each disclosure's parse badge, read for a
// page at once by its keys, and the rows read from one disclosure when its
// row opens. Any read gets a badge, whatever the disclosure's category now
// and whether its parsing is on; one waits only while its category is parsed
// and no run has read it.
//
// Decision: each parsed category has a parse run of its own
// (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { notAddingUp } from "../../domain/not-adding-up.ts"
import { decodeRows, type Statement } from "../d1.ts"
import { HoldingsDb } from "../holdings/db.ts"
import type { StoredCategory } from "./disclosure-category.ts"
import { DisclosureKey } from "./key.ts"
import { ParsedCategory, type Parsing } from "./parsed-categories.ts"

// A row's badge: every read parsed and adding up; one parsed whose shares or
// dates don't add up; one that didn't parse; a register report of a period
// with no owner table; or none yet of a parsed category.
const ParseBadge = Schema.Literals([
  "parsed",
  "not-adding-up",
  "failed",
  "no-owner-table",
  "waiting",
])

// One parse run's last read of a disclosure. A register report's run tells
// apart a period before April 2026 (`early`) and a file that isn't a register
// report (`other`) from a read that failed.
const ParseRead = Schema.Struct({
  // The parse run's category.
  category: ParsedCategory,
  outcome: Schema.Literals(["parsed", "early", "other", "failed"]),
  // False when an ownership change's shares or dates don't add up.
  addsUp: Schema.Boolean,
  // Why a failed read failed.
  message: Schema.NullOr(Schema.String),
  parserVersion: Schema.String,
})
export type ParseRead = typeof ParseRead.Type

export const Parse = Schema.Struct({
  // Null when a read found the file isn't a register report.
  badge: Schema.NullOr(ParseBadge),
  reads: Schema.Array(ParseRead),
})
export type Parse = typeof Parse.Type

// The reads of `keys`, both runs', in one statement.
export const parseReadsStatement = Effect.fnUntraced(function* (
  keys: ReadonlyArray<DisclosureKey>
) {
  return {
    sql:
      "SELECT r.disclosure_key AS key, 'ownership-change' AS category, " +
      "r.outcome, COALESCE(c.adds_up, 1) AS addsUp, r.message, " +
      "r.parser_version AS parserVersion FROM ownership_change_read AS r " +
      "LEFT JOIN ownership_change AS c ON c.disclosure_key = r.disclosure_key " +
      "WHERE r.disclosure_key IN (SELECT value FROM json_each(?1)) " +
      "UNION ALL SELECT disclosure_key, 'register-report', outcome, 1, " +
      "message, CAST(parser_version AS TEXT) FROM register_report_read " +
      "WHERE disclosure_key IN (SELECT value FROM json_each(?1))",
    params: [JSON.stringify(keys)],
  } satisfies Statement
})

const decodeReads = decodeRows(
  Schema.Struct({
    key: DisclosureKey,
    ...ParseRead.fields,
    addsUp: Schema.Number,
  })
)

// The worst of the reads: a failed one, then a parsed one not adding up, a
// parsed one, and an early one. A read of a file that isn't a register
// report (`other`) gives none.
const badgeOf = Effect.fnUntraced(function* (
  reads: ReadonlyArray<ParseRead>
): Effect.fn.Return<typeof ParseBadge.Type | null> {
  const parsed = reads.filter(({ outcome }) => outcome === "parsed")
  if (reads.some(({ outcome }) => outcome === "failed")) return "failed"
  if (parsed.some(({ addsUp }) => !addsUp)) return "not-adding-up"
  if (parsed.length > 0) return "parsed"
  if (reads.some(({ outcome }) => outcome === "early")) return "no-owner-table"
  return null
})

// Each disclosure's parse, from its reads and, with none, its category and
// the parsed categories' switches.
export const parsesOf = Effect.fnUntraced(function* (
  rows: ReadonlyArray<Record<string, unknown>>,
  parsing: ReadonlyArray<Parsing>
) {
  const reads = new Map<DisclosureKey, Array<ParseRead>>()
  for (const { key, addsUp, ...read } of yield* decodeReads(rows))
    reads.set(key, [
      ...(reads.get(key) ?? []),
      { ...read, addsUp: addsUp === 1 },
    ])
  const badges = new Map<DisclosureKey, Parse>()
  for (const [key, read] of reads)
    badges.set(key, { badge: yield* badgeOf(read), reads: read })
  const parsed = new Set<StoredCategory>(
    parsing.filter((each) => each.parsing).map(({ category }) => category)
  )
  return Effect.fnUntraced(function* (
    key: DisclosureKey,
    category: StoredCategory | null
  ): Effect.fn.Return<Parse | null> {
    return (
      badges.get(key) ??
      (category !== null && parsed.has(category)
        ? { badge: "waiting", reads: [] }
        : null)
    )
  })
})

const Transaction = Schema.Struct({
  kind: Schema.Literals(["buy", "sell", "other"]),
  ownership: Schema.NullOr(Schema.Literals(["direct", "indirect"])),
  shares: Schema.NullOr(Schema.Number),
  // Rupiah a share.
  price: Schema.NullOr(Schema.Number),
  // YYYY-MM-DD.
  date: Schema.NullOr(Schema.String),
  purpose: Schema.NullOr(Schema.String),
})

const ChangeRow = Schema.Struct({ day: WibDate })

const HolderRow = Schema.Struct({
  number: Schema.Number,
  holder: Schema.String,
  sharesBefore: Schema.NullOr(Schema.Number),
  sharesAfter: Schema.NullOr(Schema.Number),
  // Percent of the voting rights.
  percentBefore: Schema.NullOr(Schema.Number),
  percentAfter: Schema.NullOr(Schema.Number),
  addsUp: Schema.Number,
})

const TransactionRow = Schema.Struct({
  holder: Schema.Number,
  ...Transaction.fields,
})

const ReportRow = Schema.Struct({ stockCode: StockCode, period: Schema.String })

const Owner = Schema.Struct({
  name: Schema.String,
  // Whether it holds the stock directly, or through `route`.
  direct: Schema.Boolean,
  route: Schema.NullOr(Schema.String),
  // As printed.
  percentage: Schema.String,
})
export type ParsedOwner = typeof Owner.Type

const OwnerRow = Schema.Struct({ ...Owner.fields, direct: Schema.Number })

export interface ParsedHolder extends Omit<
  typeof HolderRow.Type,
  "number" | "addsUp"
> {
  readonly addsUp: boolean
  // Why it doesn't add up; null when it does.
  readonly notAddingUp: string | null
  readonly transactions: ReadonlyArray<typeof Transaction.Type>
}

export interface ParsedRows {
  // The ownership change's holders as stored, each with its transactions;
  // null when none is stored.
  readonly ownershipChange: {
    readonly holders: ReadonlyArray<ParsedHolder>
  } | null
  // The register report as stored; null when none is.
  readonly registerReport: {
    readonly stockCode: StockCode
    readonly period: string
    readonly owners: ReadonlyArray<ParsedOwner>
  } | null
}

// The rows stored of `disclosure`, whichever read stored them, in one batch.
export const parsedRows = Effect.fn("parsedRows")(function* (
  disclosure: DisclosureKey
) {
  const [
    changes = [],
    holders = [],
    transactions = [],
    reports = [],
    owners = [],
  ] = yield* (yield* HoldingsDb).batch([
    {
      sql: "SELECT day FROM ownership_change WHERE disclosure_key = ?",
      params: [disclosure],
    },
    {
      sql:
        "SELECT number, holder, shares_before AS sharesBefore, " +
        "shares_after AS sharesAfter, percent_before AS percentBefore, " +
        "percent_after AS percentAfter, adds_up AS addsUp " +
        "FROM ownership_change_holder WHERE disclosure_key = ? " +
        "ORDER BY number",
      params: [disclosure],
    },
    {
      sql:
        "SELECT holder_number AS holder, kind, ownership, shares, price, " +
        "date, purpose FROM ownership_change_transaction " +
        "WHERE disclosure_key = ? ORDER BY holder_number, number",
      params: [disclosure],
    },
    {
      sql:
        "SELECT stock_code AS stockCode, period FROM register_report " +
        "WHERE disclosure_key = ?",
      params: [disclosure],
    },
    {
      sql:
        "SELECT name, direct, route, percentage FROM register_report_owner " +
        "WHERE disclosure_key = ? ORDER BY number",
      params: [disclosure],
    },
  ])
  const byHolder = new Map<number, Array<typeof Transaction.Type>>()
  for (const { holder, ...transaction } of yield* decodeRows(TransactionRow)(
    transactions
  ))
    byHolder.set(holder, [...(byHolder.get(holder) ?? []), transaction])
  const change = (yield* decodeRows(ChangeRow)(changes))[0]
  const report = (yield* decodeRows(ReportRow)(reports))[0]
  return {
    ownershipChange:
      change === undefined
        ? null
        : {
            holders: yield* Effect.forEach(
              yield* decodeRows(HolderRow)(holders),
              Effect.fnUntraced(function* ({ number, addsUp, ...stored }) {
                const holder = {
                  ...stored,
                  addsUp: addsUp === 1,
                  transactions: byHolder.get(number) ?? [],
                }
                return {
                  ...holder,
                  notAddingUp: holder.addsUp
                    ? null
                    : yield* notAddingUp(holder, change.day),
                } satisfies ParsedHolder
              })
            ),
          },
    registerReport:
      report === undefined
        ? null
        : {
            ...report,
            owners: (yield* decodeRows(OwnerRow)(owners)).map(
              ({ direct, ...owner }) => ({ ...owner, direct: direct === 1 })
            ),
          },
  } satisfies ParsedRows
})
