// The Insider tab's read (spec apinrdw/kumora#1150, tickets #1151 to #1153):
// a stock's ownership changes in HoldingsDb, a row for each holder a change
// reports with its transactions summed, and the KSEI moves none of them
// accounts for (apinrdw/kumora#1173), in one list, newest first
// (insider-list.ts), in pages of 50 changes and moves, each row kept or left
// out by the tab's filters.
import { BrokerCode, type StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { HolderKey } from "@/domain/holdings"
import {
  type InsiderFilter,
  PageKey,
  reportKey,
} from "@/domain/ownership-changes"
import { groupBy } from "@/lib/group-by"

import { ArchiveDb } from "../archive/archive-db.ts"
import { decodeRows } from "../d1.ts"
import { attachmentUrl, DisclosureKey } from "../disclosures/key.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { inferredBrokers, matchesIn } from "../inferred-brokers/read.ts"
import { correctionsIn, titlesOf } from "./corrections.ts"
import { type Entry, listPage, placeOf } from "./insider-list.ts"
import { InsiderRole, roleOf } from "./insider-role.ts"
import {
  KseiMoveRow,
  kseiMoveRow,
  KseiRecord,
  type UnfiledMove,
} from "./ksei-moves.ts"
import { stockBrokers } from "./stock-brokers.ts"
import {
  InsiderTransaction,
  insiderTransactions,
  RowBrokers,
} from "./transactions.ts"
import { OWNERSHIP_PARSER_VERSION } from "./version.ts"

// The most changes and KSEI moves a page holds. A change reports one holder or
// more, so a page has a row for each holder of its changes.
const PAGE_SIZE = 50

// A link to a file a row was read from, named by its source.
const InsiderSource = Schema.Struct({
  label: Schema.String,
  url: Schema.String,
})

const Stated = Schema.UndefinedOr(Schema.Number)

// Shares and prices are as filed, never adjusted for corporate actions: they
// match the PDF a member checks them against. Undefined where the change
// states none.
const FiledRow = Schema.Struct({
  kind: Schema.Literal("filed"),
  disclosure: DisclosureKey,
  // The holder's number in the change, 1 to N.
  number: Schema.Number,
  day: WibDate,
  publishedAt: Schema.String,
  holder: Schema.String,
  holderKey: HolderKey,
  role: InsiderRole,
  sharesBefore: Stated,
  sharesAfter: Stated,
  // Percent of the voting rights, as 3.44 for 3,44%.
  percentBefore: Stated,
  percentAfter: Stated,
  // After − before, as filed; undefined when either is unstated.
  netChange: Stated,
  buys: Schema.Number,
  sells: Schema.Number,
  others: Schema.Number,
  // Weighted by shares, over the kind's transactions stating both.
  averageBuyPrice: Stated,
  averageSellPrice: Stated,
  // The first and last day a transaction states.
  firstDay: Schema.UndefinedOr(Schema.String),
  lastDay: Schema.UndefinedOr(Schema.String),
  // Each distinct purpose as filed, in the change's order.
  purposes: Schema.Array(Schema.String),
  indirect: Schema.Boolean,
  // False when the holder's shares or dates don't add up; its figures are
  // shown as filed.
  addsUp: Schema.Boolean,
  // The change's disclosure is a correction; what it corrects stays listed.
  correction: Schema.Boolean,
  sources: Schema.Array(InsiderSource),
  // Undefined where KSEI's record has no move the report accounts for.
  ksei: Schema.UndefinedOr(KseiRecord),
  // Those its trades went through, reported and inferred.
  brokers: RowBrokers,
  // Every one, sent with the page rather than read as a row opens. The page
  // reads them all for the sums above; their brokers need the stock's whole
  // KSEI record, which each opening would read again; and one is a few short
  // fields, its purpose held once on the row. insider-tab-heap.test.ts holds
  // the answer at far more than any stock has filed.
  transactions: Schema.Array(InsiderTransaction),
})
export type FiledRow = typeof FiledRow.Type

const InsiderRow = Schema.Union([FiledRow, KseiMoveRow])
export type InsiderRow = typeof InsiderRow.Type

// How far back the current parser version has read, over every stock: a
// short list is a quiet stock only once it is caught up.
const InsiderCatchUp = Schema.Union([
  Schema.Struct({ caughtUp: Schema.Literal(true) }),
  // The oldest day read, undefined before any read.
  Schema.Struct({
    caughtUp: Schema.Literal(false),
    readBack: Schema.UndefinedOr(WibDate),
  }),
])
export type InsiderCatchUp = typeof InsiderCatchUp.Type

const OwnershipChangesPage = Schema.Struct({
  rows: Schema.Array(InsiderRow),
  // The page keys of the older and the newer page, `{}` the newest; none
  // where there is no such page.
  older: Schema.UndefinedOr(PageKey),
  newer: Schema.UndefinedOr(PageKey),
  catchUp: InsiderCatchUp,
  // Those the broker filter offers: every one found on a row of the stock's
  // whole list, whatever the page and the filters, in order.
  brokers: Schema.Array(BrokerCode),
})
export type OwnershipChangesPage = typeof OwnershipChangesPage.Type

const Change = Schema.Struct({
  disclosure: DisclosureKey,
  day: WibDate,
  publishedAt: Schema.String,
  path: Schema.String,
})

const Holder = Schema.Struct({
  disclosure: DisclosureKey,
  number: Schema.Number,
  holder: Schema.String,
  holderKey: HolderKey,
  director: Schema.NullOr(Schema.Number),
  sharesBefore: Schema.NullOr(Schema.Number),
  sharesAfter: Schema.NullOr(Schema.Number),
  percentBefore: Schema.NullOr(Schema.Number),
  percentAfter: Schema.NullOr(Schema.Number),
  addsUp: Schema.Number,
})

const Transaction = Schema.Struct({
  disclosure: DisclosureKey,
  holderNumber: Schema.Number,
  kind: Schema.Literals(["buy", "sell", "other"]),
  ownership: Schema.NullOr(Schema.String),
  shares: Schema.NullOr(Schema.Number),
  price: Schema.NullOr(Schema.Number),
  date: Schema.NullOr(Schema.String),
  purpose: Schema.NullOr(Schema.String),
})
type Transaction = typeof Transaction.Type

// A change or a KSEI move of the list, in its place.
type ListEntry = Entry<typeof Change.Type, UnfiledMove>

const Oldest = Schema.Struct({ day: Schema.NullOr(WibDate) })

// Caught up once the current parser version has read back to the day of the
// oldest ownership change the disclosure index holds, or while it holds
// none. A parse run reads newest first (parse-run.ts), and a new version
// reads every change again, so the oldest day it read is how far back the
// list's ownership changes go for every stock. The archive's own first day
// would not do: with no ownership change published on it, no read would ever
// reach it.
const catchUpOf = (
  oldestRead: WibDate | undefined,
  oldestChange: WibDate | undefined
) =>
  Effect.succeed<InsiderCatchUp>(
    oldestChange === undefined ||
      (oldestRead !== undefined && oldestRead <= oldestChange)
      ? { caughtUp: true }
      : { caughtUp: false, readBack: oldestRead }
  )

// A holder row `h` that `filter` keeps, as SQL and its params, `1` with no
// filter set; `exists` keeps a change `c` with such a row, empty with none.
// `reports` holds the keys (reportKey) of those the filter's broker is found
// on, undefined with no broker set.
const keptOf = (
  filter: InsiderFilter,
  reports: ReadonlySet<string> | undefined
) =>
  Effect.sync(() => {
    const terms: Array<string> = []
    const params: Array<string> = []
    if (filter.source === "ksei") terms.push("0")
    if (filter.role !== undefined) terms.push("h.director_or_commissioner = 1")
    if (filter.holder !== undefined) {
      terms.push("h.holder_key = ?")
      params.push(filter.holder)
    }
    for (const [kind, set] of [
      ["buy", filter.hasBuy],
      ["sell", filter.hasSell],
    ] as const)
      if (set !== undefined)
        terms.push(
          "EXISTS (SELECT 1 FROM ownership_change_transaction t " +
            "WHERE t.disclosure_key = h.disclosure_key " +
            `AND t.holder_number = h.number AND t.kind = '${kind}')`
        )
    if (reports !== undefined) {
      // `reportKey` (domain/ownership-changes.ts) in SQL.
      terms.push(
        "h.disclosure_key || ' ' || h.number IN " +
          "(SELECT value FROM json_each(?))"
      )
      params.push(JSON.stringify([...reports]))
    }
    const sql = terms.length === 0 ? "1" : terms.join(" AND ")
    return {
      sql,
      params,
      exists:
        terms.length === 0
          ? ""
          : "AND EXISTS (SELECT 1 FROM ownership_change_holder h " +
            `WHERE h.disclosure_key = c.disclosure_key AND ${sql})`,
    }
  })
type Kept = Effect.Success<ReturnType<typeof keptOf>>

// The KSEI `moves` that `filter` keeps: one states no buy or sell, and has a
// role only where its holder's newest report states one.
const movesKept = (moves: ReadonlyArray<UnfiledMove>, filter: InsiderFilter) =>
  Effect.sync(() =>
    moves.filter(
      (move) =>
        filter.source !== "filed" &&
        (filter.role === undefined || filter.role === move.role) &&
        filter.hasBuy === undefined &&
        filter.hasSell === undefined &&
        (filter.holder === undefined || filter.holder === move.holderKey) &&
        (filter.broker === undefined ||
          move.ksei.brokers.includes(filter.broker))
    )
  )

// The changes with a row `kept` that a page from `page` could hold, were
// there no KSEI move, and one more, which says a further page is there: newest
// first, or for a newer page oldest first. Ties on published_at go by
// disclosure key, so a page boundary inside a tie skips and repeats none. From
// a KSEI move's place, a change is older on an earlier day alone: on its own
// day the filed rows come first (insider-list.ts).
//
// Decision: the Insider tab's page key names a place in either source
// (apps/dashboard/docs/adr/0201-the-insider-tabs-page-key-names-a-place-in-either-source.md)
const pageOf = Effect.fnUntraced(function* (
  code: StockCode,
  page: PageKey | undefined,
  kept: Kept
) {
  const place = yield* placeOf(page)
  const older = page?.newer === undefined
  const order = older ? "DESC" : "ASC"
  const where =
    place === undefined
      ? ""
      : place.source === "ksei"
        ? `AND day ${older ? "<" : ">="} ?`
        : `AND (published_at, disclosure_key) ${older ? "<" : ">"} ` +
          "(SELECT published_at, disclosure_key FROM ownership_change " +
          "WHERE disclosure_key = ?)"
  return {
    sql: `WITH page AS (
      SELECT disclosure_key, day, published_at, path FROM ownership_change c
      WHERE stock_code = ? ${where} ${kept.exists}
      ORDER BY published_at ${order}, disclosure_key ${order}
      LIMIT ${PAGE_SIZE + 1}
    )`,
    params: [
      code,
      ...(place === undefined
        ? []
        : [place.source === "ksei" ? place.day : place.disclosure]),
      ...kept.params,
    ],
  }
})

// Weighted by shares over `transactions` stating both shares and a price.
const averagePrice = (transactions: ReadonlyArray<Transaction>) =>
  Effect.sync(() => {
    let shares = 0
    let value = 0
    for (const each of transactions)
      if (each.shares !== null && each.price !== null && each.shares > 0) {
        shares += each.shares
        value += each.shares * each.price
      }
    return shares === 0 ? undefined : value / shares
  })

const sums = Effect.fnUntraced(function* (
  transactions: ReadonlyArray<Transaction>
) {
  const of = (kind: Transaction["kind"]) =>
    transactions.filter((each) => each.kind === kind)
  const buys = of("buy")
  const sells = of("sell")
  const days = transactions.flatMap(({ date }) => date ?? []).sort()
  return {
    buys: buys.length,
    sells: sells.length,
    others: of("other").length,
    averageBuyPrice: yield* averagePrice(buys),
    averageSellPrice: yield* averagePrice(sells),
    firstDay: days[0],
    lastDay: days.at(-1),
    purposes: [
      ...new Set(
        transactions.flatMap(({ purpose }) =>
          purpose === null || purpose.trim() === "" ? [] : [purpose]
        )
      ),
    ],
    indirect: transactions.some(({ ownership }) => ownership === "indirect"),
  }
})

// A holder's row of `change`, `transactions` its own.
const rowOf = Effect.fnUntraced(function* (
  change: typeof Change.Type,
  holder: typeof Holder.Type,
  transactions: ReadonlyArray<Transaction>,
  sources: ReadonlyArray<typeof InsiderSource.Type>,
  correction: boolean,
  ksei: FiledRow["ksei"],
  evidence: Parameters<typeof insiderTransactions>[2]
) {
  const before = holder.sharesBefore ?? undefined
  const after = holder.sharesAfter ?? undefined
  const summed = yield* sums(transactions)
  return {
    kind: "filed" as const,
    disclosure: change.disclosure,
    number: holder.number,
    day: change.day,
    publishedAt: change.publishedAt,
    holder: holder.holder,
    holderKey: holder.holderKey,
    role: yield* roleOf(holder.director),
    sharesBefore: before,
    sharesAfter: after,
    percentBefore: holder.percentBefore ?? undefined,
    percentAfter: holder.percentAfter ?? undefined,
    netChange:
      before === undefined || after === undefined ? undefined : after - before,
    ...summed,
    addsUp: holder.addsUp === 1,
    correction,
    sources,
    ksei,
    ...(yield* insiderTransactions(transactions, summed.purposes, evidence)),
  }
})

// The older and newer pages' keys around `entries`, newest first, read
// toward older or newer ones; `more` when a further one was there. A page
// that reads nothing, its key a disclosure's that no ownership change has or a
// place with nothing past it, has the newest page as its Newer.
const linksOf = (
  entries: ReadonlyArray<ListEntry>,
  toward: "older" | "newer",
  keyed: boolean,
  more: boolean
) =>
  Effect.sync((): Pick<OwnershipChangesPage, "older" | "newer"> => {
    const newest = entries[0]
    const oldest = entries.at(-1)
    if (newest === undefined || oldest === undefined)
      return { older: undefined, newer: keyed ? {} : undefined }
    const further = (side: typeof toward) => (toward === side ? more : keyed)
    return {
      older: further("older") ? { older: oldest.key } : undefined,
      newer: further("newer") ? { newer: newest.key } : undefined,
    }
  })

const readPage = Effect.fnUntraced(function* (
  code: StockCode,
  page: PageKey | undefined,
  filter: InsiderFilter,
  reports: ReadonlySet<string> | undefined
) {
  const kept = yield* keptOf(filter, reports)
  const { sql: withPage, params } = yield* pageOf(code, page, kept)
  const [
    changes = [],
    holders = [],
    transactions = [],
    oldest = [],
    keyed = [],
    matches = [],
  ] = yield* (yield* HoldingsDb).batch([
    {
      sql: `${withPage} SELECT disclosure_key AS disclosure, day,
        published_at AS publishedAt, path FROM page`,
      params,
    },
    {
      sql: `${withPage} SELECT h.disclosure_key AS disclosure, h.number,
        h.holder, h.holder_key AS holderKey,
        h.director_or_commissioner AS director,
        h.shares_before AS sharesBefore, h.shares_after AS sharesAfter,
        h.percent_before AS percentBefore, h.percent_after AS percentAfter,
        h.adds_up AS addsUp
        FROM page JOIN ownership_change_holder h USING (disclosure_key)
        WHERE ${kept.sql}
        ORDER BY h.disclosure_key, h.number`,
      params: [...params, ...kept.params],
    },
    {
      sql: `${withPage} SELECT t.disclosure_key AS disclosure,
        t.holder_number AS holderNumber, t.kind, t.ownership, t.shares,
        t.price, t.date, t.purpose
        FROM page JOIN ownership_change_transaction t USING (disclosure_key)
        ORDER BY t.disclosure_key, t.holder_number, t.number`,
      params,
    },
    {
      sql:
        "SELECT MIN(day) AS day FROM ownership_change_read " +
        "WHERE parser_version = ?",
      params: [OWNERSHIP_PARSER_VERSION],
    },
    {
      sql: "SELECT day FROM ownership_change WHERE disclosure_key = ?",
      params: [page?.older ?? page?.newer ?? ""],
    },
    { sql: `${withPage} ${yield* matchesIn("page")}`, params },
  ])
  const [read] = yield* decodeRows(Oldest)(oldest)
  const [change] = yield* decodeRows(Oldest)(keyed)
  return {
    oldestRead: read?.day ?? undefined,
    // The day of the change the page is keyed on, any stock's, as pageOf
    // takes its place: undefined for no key, a KSEI move's or one none has.
    keyedDay: change?.day ?? undefined,
    changes: yield* decodeRows(Change)(changes),
    holders: yield* groupBy(
      yield* decodeRows(Holder)(holders),
      ({ disclosure }) => disclosure
    ),
    transactions: yield* groupBy(
      yield* decodeRows(Transaction)(transactions),
      ({ disclosure, holderNumber }) =>
        Effect.runSync(reportKey(disclosure, holderNumber))
    ),
    matches,
  }
})

// What the disclosure index in ArchiveDb says for a page: which of `keys` are
// corrections, and the day of the oldest ownership change of any stock, for
// which MIN takes the first entry of
// disclosure_version_category_day (archive-migrations/0025_parsed_category.sql).
const indexedOf = Effect.fnUntraced(function* (
  keys: ReadonlyArray<DisclosureKey>
) {
  const [titles = [], oldest = []] = yield* (yield* ArchiveDb).batch([
    yield* titlesOf(keys),
    {
      sql:
        "SELECT MIN(day) AS day FROM disclosure_version " +
        "WHERE language = 'id' AND category = 'ownership-change'",
      params: [],
    },
  ])
  const corrections = yield* correctionsIn(titles)
  const [change] = yield* decodeRows(Oldest)(oldest)
  return { corrections, oldestChange: change?.day ?? undefined }
})

// One page of `code`'s ownership changes and KSEI moves, `page` the newest when
// undefined, the rows `filter` keeps. One HoldingsDb batch, so a change a
// parse run replaces meanwhile reads whole, then one of ArchiveDb. The stock's
// brokers are read beside them, over its whole list, or with a broker filter
// before them: the page is then cut from the rows it keeps, so it is as full,
// and its keys name the same places, as with any other filter.
export const stockOwnershipChanges = Effect.fnUntraced(function* (
  code: StockCode,
  page: PageKey | undefined,
  filter: InsiderFilter
) {
  const whole = yield* Effect.cached(stockBrokers(code, filter.broker))
  const reports =
    filter.broker === undefined
      ? Effect.succeed(undefined)
      : Effect.map(whole, ({ kept }) => kept)
  const [read, { records, built, codes }] = yield* Effect.all(
    [
      Effect.flatMap(reports, (kept) => readPage(code, page, filter, kept)),
      whole,
    ],
    { concurrency: "unbounded" }
  )
  const inferredOf = yield* inferredBrokers(read.matches, built)
  const { toward, entries, more } = yield* listPage(
    page,
    read.keyedDay,
    read.changes,
    yield* movesKept(records.unfiled, filter),
    PAGE_SIZE
  )
  const { corrections, oldestChange } = yield* indexedOf(
    entries.flatMap(({ change }) => change?.disclosure ?? [])
  )
  const rows: Array<InsiderRow> = []
  for (const { change, move } of entries) {
    if (change === undefined) {
      rows.push(yield* kseiMoveRow(move))
      continue
    }
    const sources = [{ label: "IDX", url: yield* attachmentUrl(change.path) }]
    for (const holder of read.holders.get(change.disclosure) ?? []) {
      const report = yield* reportKey(change.disclosure, holder.number)
      const record = yield* records.recordOf(report)
      rows.push(
        yield* rowOf(
          change,
          holder,
          read.transactions.get(report) ?? [],
          sources,
          corrections.has(change.disclosure),
          record?.ksei,
          {
            reported: record?.reported,
            inferred: (side, day) => inferredOf(report, side, day),
          }
        )
      )
    }
  }
  return OwnershipChangesPage.make({
    rows,
    ...(yield* linksOf(
      entries,
      toward,
      page?.older !== undefined || page?.newer !== undefined,
      more
    )),
    catchUp: yield* catchUpOf(read.oldestRead, oldestChange),
    brokers: codes,
  })
})
