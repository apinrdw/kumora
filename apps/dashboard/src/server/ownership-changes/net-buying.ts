// Insider net buying's read (spec apinrdw/kumora#1165, tickets #1167 and
// #1168): a stock's ownership-change reports in HoldingsDb with their
// transactions and its listed shares, their titles and the stock's splits in
// ArchiveDb, and its closes in BrokerTotalsDb, counted by
// domain/net-buying.ts. Nothing of it is stored, so a change of rule applies
// at once.
//
// Every report the stock has is read, not only the last year's: a correction
// published this year can replace a report from before it, and matched
// without that one it would replace another.
//
// Decision: insider net buying counts insider trades alone, each once, on read
// (apps/dashboard/docs/adr/0199-insider-net-buying-counts-insider-trades-alone-each-once-on-read.md)
import { type StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import type { HolderKey } from "@/domain/holdings"
import {
  countNetBuying,
  type InsiderReport,
  type NetBuying,
  type PriceWindow,
  priceWindows,
  type Split,
  yearStart,
} from "@/domain/net-buying"

import { ArchiveDb } from "../archive/archive-db.ts"
import { BrokerTotalsDb } from "../broker-totals/db.ts"
import { readMarkedActions } from "../corporate-actions/store.ts"
import { decodeRows } from "../d1.ts"
import { isCorrection } from "../disclosures/disclosure-category.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { OWNERSHIP_PARSER_VERSION } from "./version.ts"

// The most rows read of a stock: its ownership changes, their holders and
// their transactions, the newest changes that fit. The busiest stock had
// about 3,500 in a year (CYBR, 26 Dec 2026). A change of the last year past
// it counts as not read yet.
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
export const NET_BUYING_ROWS = 20_000

// The characters read of a purpose, whose length no parse bounds. The
// longest filed by 26 Dec 2026 had under 800.
export const PURPOSE_READ = 1_000

const Report = Schema.Struct({
  disclosure: Schema.String,
  number: Schema.Number,
  publishedAt: Schema.String,
  day: WibDate,
  holder: Schema.String,
  holderKey: Schema.String,
  director: Schema.NullOr(Schema.Number),
  sharesBefore: Schema.NullOr(Schema.Number),
  sharesAfter: Schema.NullOr(Schema.Number),
  addsUp: Schema.Number,
})

const Transaction = Schema.Struct({
  disclosure: Schema.String,
  holderNumber: Schema.Number,
  kind: Schema.Literals(["buy", "sell", "other"]),
  shares: Schema.NullOr(Schema.Number),
  price: Schema.NullOr(Schema.Number),
  date: Schema.NullOr(Schema.String),
  purpose: Schema.NullOr(Schema.String),
})

const Titled = Schema.Struct({
  disclosure: Schema.String,
  title: Schema.NullOr(Schema.String),
})

const Keyed = Schema.Struct({ disclosure: Schema.String })

// The stock's newest changes whose rows fit the budget.
const KEPT = `WITH sized AS (
    SELECT disclosure_key, day, published_at, 1 + (
      SELECT COUNT(*) FROM ownership_change_holder h
      WHERE h.disclosure_key = c.disclosure_key
    ) + (
      SELECT COUNT(*) FROM ownership_change_transaction t
      WHERE t.disclosure_key = c.disclosure_key
    ) AS size
    FROM ownership_change c WHERE stock_code = ?
  ), kept AS (
    SELECT disclosure_key, day, published_at FROM (
      SELECT disclosure_key, day, published_at, SUM(size) OVER (
        ORDER BY published_at DESC, disclosure_key DESC
      ) AS total FROM sized
    ) WHERE total <= ${NET_BUYING_ROWS}
  )`

const readReports = Effect.fnUntraced(function* (code: StockCode) {
  const [reports = [], transactions = []] = yield* (yield* HoldingsDb).batch([
    {
      sql: `${KEPT} SELECT h.disclosure_key AS disclosure, h.number,
        k.published_at AS publishedAt, k.day, h.holder,
        h.holder_key AS holderKey, h.director_or_commissioner AS director,
        h.shares_before AS sharesBefore, h.shares_after AS sharesAfter,
        h.adds_up AS addsUp
        FROM kept k CROSS JOIN ownership_change_holder h USING (disclosure_key)`,
      params: [code],
    },
    {
      sql: `${KEPT} SELECT t.disclosure_key AS disclosure,
        t.holder_number AS holderNumber, t.kind, t.shares, t.price, t.date,
        substr(t.purpose, 1, ${PURPOSE_READ}) AS purpose
        FROM kept k
        CROSS JOIN ownership_change_transaction t USING (disclosure_key)`,
      params: [code],
    },
  ])
  const ofReport = new Map<string, Array<typeof Transaction.Type>>()
  for (const each of yield* decodeRows(Transaction)(transactions)) {
    const key = `${each.disclosure} ${each.holderNumber}`
    const own = ofReport.get(key)
    if (own === undefined) ofReport.set(key, [each])
    else own.push(each)
  }
  return (yield* decodeRows(Report)(reports)).map((report) => ({
    ...report,
    director: report.director === null ? null : report.director === 1,
    addsUp: report.addsUp === 1,
    transactions: ofReport.get(`${report.disclosure} ${report.number}`) ?? [],
  }))
})

// Those of `disclosures` whose Indonesian title marks a correction, as the
// tab's list tags them (stock-page.ts).
const correctionsOf = Effect.fnUntraced(function* (
  disclosures: ReadonlyArray<string>
) {
  const [titles = []] = yield* (yield* ArchiveDb).batch([
    {
      sql:
        "SELECT disclosure_key AS disclosure, title FROM disclosure_version " +
        "WHERE language = 'id' AND disclosure_key IN " +
        "(SELECT value FROM json_each(?))",
      params: [JSON.stringify(disclosures)],
    },
  ])
  const corrections = new Set<string>()
  for (const { disclosure, title } of yield* decodeRows(Titled)(titles))
    if (yield* isCorrection(title)) corrections.add(disclosure)
  return corrections
})

// The ownership changes the disclosure index lists for `code` since `from`.
// A disclosure key starts with the day it was published on, so the stock's
// index reads that range alone.
const listedSince = Effect.fnUntraced(function* (
  code: StockCode,
  from: WibDate
) {
  const [listed = []] = yield* (yield* ArchiveDb).batch([
    {
      sql:
        "SELECT disclosure_key AS disclosure FROM disclosure_version " +
        "WHERE language = 'id' AND stock_code = ? AND disclosure_key >= ? " +
        `AND category = 'ownership-change' LIMIT ${NET_BUYING_ROWS}`,
      params: [code, from.replaceAll("-", "")],
    },
  ])
  return (yield* decodeRows(Keyed)(listed)).map(({ disclosure }) => disclosure)
})

// Those of `disclosures` the current parser version parsed, by key: without
// the +, D1 can read every stock's reads of the version instead.
const parsedOf = Effect.fnUntraced(function* (
  disclosures: ReadonlyArray<string>
) {
  const [parsed = []] = yield* (yield* HoldingsDb).batch([
    {
      sql:
        "SELECT disclosure_key AS disclosure FROM ownership_change_read " +
        "WHERE disclosure_key IN (SELECT value FROM json_each(?)) " +
        "AND +parser_version = ? AND outcome = 'parsed'",
      params: [JSON.stringify(disclosures), OWNERSHIP_PARSER_VERSION],
    },
  ])
  return new Set(
    (yield* decodeRows(Keyed)(parsed)).map(({ disclosure }) => disclosure)
  )
})

// `code`'s splits and reverse splits that adjust.
const splitsOf = Effect.fnUntraced(function* (code: StockCode, today: WibDate) {
  return (yield* readMarkedActions(code, today)).flatMap(
    (action): ReadonlyArray<Split> =>
      action.status === "applied" && action.kind !== "rights_issue"
        ? [{ exDate: action.exDate, factor: action.factor }]
        : []
  )
})

const Listed = Schema.Struct({ shares: Schema.Number, on: WibDate })

// `code`'s listed shares by the newest investor-type month, as Daily holders
// takes them (../holdings/stock-page.ts).
const listedOf = Effect.fnUntraced(function* (code: StockCode) {
  const [rows = []] = yield* (yield* HoldingsDb).batch([
    {
      sql:
        'SELECT shares_outstanding AS shares, data_date AS "on" ' +
        "FROM investor_type_stock_month WHERE stock_code = ? " +
        "ORDER BY data_date DESC LIMIT 1",
      params: [code],
    },
  ])
  return (yield* decodeRows(Listed)(rows))[0]
})

const Priced = Schema.Struct({ day: WibDate, price: Schema.Number })

// The built day nearest a price window's own day, on the side `where` names:
// a seek of the code's candles that ends at the first built one. A day
// without its built-days row reads as a gap, whatever candles it holds.
const nearest = (where: string, order: "ASC" | "DESC") =>
  `(SELECT c.day FROM candles c WHERE c.code = ?1 AND ${where}
    AND EXISTS (SELECT 1 FROM built_days b WHERE b.day = c.day)
    ORDER BY c.day ${order} LIMIT 1)`

// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
//
// The close of the built day nearest each window's own, the earlier of two as
// near. At most a row for each day of a year, and two seeks of the code's
// candles for each.
const PRICES = `WITH price_window AS (
    SELECT value ->> 0 AS day, value ->> 1 AS since, value ->> 2 AS until
    FROM json_each(?2)
  )
  SELECT w.day, near.close AS price
  FROM price_window w CROSS JOIN candles near
    ON near.code = ?1 AND near.day = (
      SELECT day FROM (
        SELECT ${nearest("c.day BETWEEN w.since AND w.day", "DESC")} AS day
        UNION ALL
        SELECT ${nearest("c.day > w.day AND c.day < w.until", "ASC")}
      ) WHERE day IS NOT NULL
      ORDER BY abs(julianday(day) - julianday(w.day)), day LIMIT 1
    )`

const pricesOf = Effect.fnUntraced(function* (
  code: StockCode,
  windows: ReadonlyArray<PriceWindow>
) {
  if (windows.length === 0) return new Map<WibDate, number>()
  const {
    rows: [priced = []],
  } = yield* (yield* BrokerTotalsDb).batch([
    {
      sql: PRICES,
      params: [
        code,
        JSON.stringify(
          windows.map(({ day, since, until }) => [day, since, until])
        ),
      ],
    },
  ])
  return new Map(
    (yield* decodeRows(Priced)(priced)).map(({ day, price }) => [day, price])
  )
})

// `code`'s insider net buying as of `today`, or `holder`'s alone, its unread
// count the stock's: whose reports those hold isn't known. With it, what was
// counted of each report read, whoever's. Undefined while no report of the
// stock is read, which the tab's list says.
export const stockNetBuying = Effect.fn("stockNetBuying")(function* (
  code: StockCode,
  today: WibDate,
  holder?: HolderKey
) {
  const [stored, listed, splits, listedShares] = yield* Effect.all(
    [
      readReports(code),
      Effect.flatMap(yearStart(today), (from) => listedSince(code, from)),
      splitsOf(code, today),
      listedOf(code),
    ],
    { concurrency: "unbounded" }
  )
  if (stored.length === 0) return undefined
  const [corrections, parsed, prices] = yield* Effect.all(
    [
      correctionsOf([...new Set(stored.map(({ disclosure }) => disclosure))]),
      parsedOf(listed),
      Effect.flatMap(priceWindows(stored, splits, today), (windows) =>
        pricesOf(code, windows)
      ),
    ],
    { concurrency: "unbounded" }
  )
  const { rows, leftOut, reports } = yield* countNetBuying(
    stored.map((report): InsiderReport => ({
      ...report,
      correction: corrections.has(report.disclosure),
    })),
    splits,
    { prices, listed: listedShares },
    today,
    holder
  )
  const read = new Set(stored.map(({ disclosure }) => disclosure))
  const figures = {
    rows,
    leftOut,
    unread: listed.filter((each) => !(parsed.has(each) && read.has(each)))
      .length,
  } satisfies NetBuying
  return { figures, reports }
})
