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

import { HolderKey, NAME_LENGTH } from "@/domain/holdings"
import {
  countNetBuying,
  type InsiderReport,
  type NetBuying,
  priceWindows,
  type Split,
  yearStart,
} from "@/domain/net-buying"
import type { PriceWindow } from "@/domain/trade-value"
import { reportKey } from "@/domain/ownership-changes"
import { groupBy } from "@/lib/group-by"

import { ArchiveDb } from "../archive/archive-db.ts"
import { BrokerTotalsDb } from "../broker-totals/db.ts"
import { readMarkedActions } from "../corporate-actions/store.ts"
import { decodeRows } from "../d1.ts"
import { DisclosureKey } from "../disclosures/key.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { correctionsIn, titlesOf } from "./corrections.ts"
import { OWNERSHIP_PARSER_VERSION } from "./version.ts"

// The most rows read of a stock: its ownership changes, their holders and
// their transactions, the newest changes that fit. The busiest stock had
// about 3,500 in a year (CYBR, 26 Dec 2026). A change of the last year past
// it counts as not read yet.
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
export const NET_BUYING_ROWS = 20_000

// The most characters of a purpose and of a transaction's date, whose length
// no parse bounds. The longest purpose filed by 26 Dec 2026 had 844.
export const PURPOSE_LENGTH = 1_000
const DATE_LENGTH = 32

const Report = Schema.Struct({
  disclosure: DisclosureKey,
  number: Schema.Number,
  publishedAt: Schema.String,
  day: WibDate,
  holder: Schema.String,
  holderKey: HolderKey,
  director: Schema.NullOr(Schema.Number),
  sharesBefore: Schema.NullOr(Schema.Number),
  sharesAfter: Schema.NullOr(Schema.Number),
  addsUp: Schema.Number,
})

const Transaction = Schema.Struct({
  disclosure: DisclosureKey,
  holderNumber: Schema.Number,
  kind: Schema.Literals(["buy", "sell", "other"]),
  shares: Schema.NullOr(Schema.Number),
  price: Schema.NullOr(Schema.Number),
  date: Schema.NullOr(Schema.String),
  purpose: Schema.NullOr(Schema.String),
})

const Keyed = Schema.Struct({ disclosure: DisclosureKey })

const Unread = Schema.Struct({ unread: Schema.Number })

// The stock's newest changes whose rows fit the budget. One with a text too
// long to read, or a holder of a blank key, counts as not read yet. No text is
// cut: the words that keep a trade out can come last.
const KEPT = `WITH sized AS (
    SELECT disclosure_key, day, published_at, 1 + (
      SELECT COUNT(*) FROM ownership_change_holder h
      WHERE h.disclosure_key = c.disclosure_key
    ) + (
      SELECT COUNT(*) FROM ownership_change_transaction t
      WHERE t.disclosure_key = c.disclosure_key
    ) AS size
    FROM ownership_change c WHERE stock_code = ? AND NOT EXISTS (
      SELECT 1 FROM ownership_change_holder h
      WHERE h.disclosure_key = c.disclosure_key
      AND (length(h.holder_key) NOT BETWEEN 1 AND ${NAME_LENGTH}
        OR length(h.holder) > ${NAME_LENGTH})
    ) AND NOT EXISTS (
      SELECT 1 FROM ownership_change_transaction t
      WHERE t.disclosure_key = c.disclosure_key
      AND (length(t.purpose) > ${PURPOSE_LENGTH}
        OR length(t.date) > ${DATE_LENGTH})
    )
  ), kept AS (
    SELECT disclosure_key, day, published_at FROM (
      SELECT disclosure_key, day, published_at, SUM(size) OVER (
        ORDER BY published_at DESC, disclosure_key DESC
      ) AS total FROM sized
    ) WHERE total <= ${NET_BUYING_ROWS}
  )`

// The reports of those; undefined for a stock with no ownership change.
const readReports = Effect.fnUntraced(function* (code: StockCode) {
  const [reports = [], transactions = [], any = []] =
    yield* (yield* HoldingsDb).batch([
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
        t.purpose
        FROM kept k
        CROSS JOIN ownership_change_transaction t USING (disclosure_key)`,
        params: [code],
      },
      {
        sql: "SELECT 1 FROM ownership_change WHERE stock_code = ? LIMIT 1",
        params: [code],
      },
    ])
  if (any.length === 0) return undefined
  const ofReport = yield* groupBy(
    yield* decodeRows(Transaction)(transactions),
    ({ disclosure, holderNumber }) =>
      Effect.runSync(reportKey(disclosure, holderNumber))
  )
  return yield* Effect.forEach(yield* decodeRows(Report)(reports), (report) =>
    Effect.map(reportKey(report.disclosure, report.number), (key) => ({
      ...report,
      director: report.director === null ? null : report.director === 1,
      addsUp: report.addsUp === 1,
      transactions: ofReport.get(key) ?? [],
    }))
  )
})

const correctionsOf = Effect.fnUntraced(function* (
  disclosures: ReadonlyArray<DisclosureKey>
) {
  const [titles = []] = yield* (yield* ArchiveDb).batch([
    yield* titlesOf(disclosures),
  ])
  return yield* correctionsIn(titles)
})

// Those of `disclosures` the current parser version parsed: without
// the +, D1 can read every stock's reads of the version instead.
const parsedOf = Effect.fnUntraced(function* (
  disclosures: ReadonlyArray<DisclosureKey>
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
  return (yield* decodeRows(Keyed)(parsed)).map(({ disclosure }) => disclosure)
})

// How many of the ownership changes the disclosure index lists for `code`
// since `from` aren't among `read` as the current parser version parsed them.
// A disclosure key starts with the day it was published on, so the stock's
// index reads that range alone.
const unreadSince = Effect.fnUntraced(function* (
  code: StockCode,
  from: WibDate,
  read: ReadonlyArray<DisclosureKey>
) {
  const since = from.replaceAll("-", "")
  const parsed = yield* parsedOf(read.filter((key) => key >= since))
  const [rows = []] = yield* (yield* ArchiveDb).batch([
    {
      sql:
        "SELECT COUNT(*) AS unread FROM disclosure_version " +
        "WHERE language = 'id' AND stock_code = ? AND disclosure_key >= ? " +
        "AND category = 'ownership-change' " +
        "AND disclosure_key NOT IN (SELECT value FROM json_each(?))",
      params: [code, since, JSON.stringify(parsed)],
    },
  ])
  return (yield* decodeRows(Unread)(rows))[0]?.unread ?? 0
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

const Closed = Schema.Struct({ day: WibDate, close: Schema.Number })

// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
//
// The close of the built day nearest each window's own, the earlier of two as
// near. At most a row for each day of a year, and two seeks of the code's
// candles for each, which end at the first built one. A day without its
// built-days row reads as a gap, whatever candles it holds.
const CLOSES = `WITH price_window AS (
    SELECT value ->> 0 AS day, value ->> 1 AS since, value ->> 2 AS until
    FROM json_each(?2)
  )
  SELECT w.day, near.close
  FROM price_window w CROSS JOIN candles near
    ON near.code = ?1 AND near.day = (
      SELECT day FROM (
        SELECT (
          SELECT c.day FROM candles c
          WHERE c.code = ?1 AND c.day BETWEEN w.since AND w.day
          AND EXISTS (SELECT 1 FROM built_days b WHERE b.day = c.day)
          ORDER BY c.day DESC LIMIT 1
        ) AS day
        UNION ALL
        SELECT (
          SELECT c.day FROM candles c
          WHERE c.code = ?1 AND c.day > w.day AND c.day < w.until
          AND EXISTS (SELECT 1 FROM built_days b WHERE b.day = c.day)
          ORDER BY c.day LIMIT 1
        )
      ) WHERE day IS NOT NULL
      ORDER BY abs(julianday(day) - julianday(w.day)), day LIMIT 1
    )`

const closesOf = Effect.fnUntraced(function* (
  code: StockCode,
  windows: ReadonlyArray<PriceWindow>
) {
  if (windows.length === 0) return new Map<WibDate, number>()
  const {
    rows: [closes = []],
  } = yield* (yield* BrokerTotalsDb).batch([
    {
      sql: CLOSES,
      params: [
        code,
        JSON.stringify(
          windows.map(({ day, since, until }) => [day, since, until])
        ),
      ],
    },
  ])
  return new Map(
    (yield* decodeRows(Closed)(closes)).map(({ day, close }) => [day, close])
  )
})

// `code`'s insider net buying as of `today`, or `holder`'s alone, its unread
// count the stock's: whose reports those hold isn't known. With it, what was
// counted of each report read, whoever's. Undefined while none of the
// stock's ownership changes is parsed, which the tab's list says.
export const stockNetBuying = Effect.fn("stockNetBuying")(function* (
  code: StockCode,
  today: WibDate,
  holder?: HolderKey
) {
  const [stored, splits, listedShares] = yield* Effect.all(
    [readReports(code), splitsOf(code, today), listedOf(code)],
    { concurrency: "unbounded" }
  )
  if (stored === undefined) return undefined
  const read = [...new Set(stored.map(({ disclosure }) => disclosure))]
  const [corrections, unread, closes] = yield* Effect.all(
    [
      correctionsOf(read),
      Effect.flatMap(yearStart(today), (from) => unreadSince(code, from, read)),
      Effect.flatMap(priceWindows(stored, splits, today), (windows) =>
        closesOf(code, windows)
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
    { closes, listed: listedShares },
    today,
    holder
  )
  const figures = {
    rows,
    leftOut,
    unread,
  } satisfies NetBuying
  return { figures, reports }
})
