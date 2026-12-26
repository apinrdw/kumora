// The Insider tab's read (spec apinrdw/kumora#1150, tickets #1151 to #1153):
// a stock's ownership changes in HoldingsDb, newest published first, a row
// for each holder a change reports with its transactions summed, in pages of
// 50 changes, keyed on (published_at, disclosure_key), each row kept or left
// out by the tab's filters.
import { type StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { HolderKey } from "@/domain/holdings"
import { type InsiderFilter, PageKey } from "@/domain/ownership-changes"

import { ArchiveDb } from "../archive/archive-db.ts"
import { decodeRows } from "../d1.ts"
import { isCorrection } from "../disclosures/disclosure-category.ts"
import { attachmentUrl, DisclosureKey } from "../disclosures/key.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { KseiRecord, stockKseiRecords } from "./ksei-moves.ts"
import { InsiderTransaction, insiderTransactions } from "./transactions.ts"
import { OWNERSHIP_PARSER_VERSION } from "./version.ts"

// The most changes a page holds. A change reports one holder or more, so a
// page has a row for each holder of its changes.
const PAGE_SIZE = 50

// What the ownership change says of the holder: a director or commissioner
// of the company, neither, or nothing.
const InsiderRole = Schema.Literals([
  "director-or-commissioner",
  "neither",
  "not-stated",
])
type InsiderRole = typeof InsiderRole.Type

// A link to a file a row was read from, named by its source.
const InsiderSource = Schema.Struct({
  label: Schema.String,
  url: Schema.String,
})

const Stated = Schema.UndefinedOr(Schema.Number)

// Shares and prices are as filed, never adjusted for corporate actions: they
// match the PDF a member checks them against. Undefined where the change
// states none.
const InsiderRow = Schema.Struct({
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
  // Every one, sent with the page rather than read as a row opens. The page
  // reads them all for the sums above; their brokers need the stock's whole
  // KSEI record, which each opening would read again; and one is a few short
  // fields, its purpose held once on the row. insider-tab-heap.test.ts holds
  // the answer at far more than any stock has filed.
  transactions: Schema.Array(InsiderTransaction),
})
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
})
export type OwnershipChangesPage = typeof OwnershipChangesPage.Type

const Change = Schema.Struct({
  disclosure: DisclosureKey,
  day: WibDate,
  publishedAt: Schema.String,
  path: Schema.String,
})

const Holder = Schema.Struct({
  disclosure: Schema.String,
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
  disclosure: Schema.String,
  holderNumber: Schema.Number,
  kind: Schema.Literals(["buy", "sell", "other"]),
  ownership: Schema.NullOr(Schema.String),
  shares: Schema.NullOr(Schema.Number),
  price: Schema.NullOr(Schema.Number),
  date: Schema.NullOr(Schema.String),
  purpose: Schema.NullOr(Schema.String),
})
type Transaction = typeof Transaction.Type

const Oldest = Schema.Struct({ day: Schema.NullOr(WibDate) })

// Caught up once the current parser version has read back to the day of the
// oldest ownership change the disclosure index holds, or while it holds
// none. A parse run reads newest first (parse-run.ts), and a new version
// reads every change again, so the oldest day it read is how far back the
// tab's list goes for every stock. The archive's own first day would not do:
// with no ownership change published on it, no read would ever reach it.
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

const Title = Schema.Struct({
  disclosure: Schema.String,
  title: Schema.NullOr(Schema.String),
})

// A holder row `h` that `filter` keeps, as SQL and its params, `1` with no
// filter set; `exists` keeps a change `c` with such a row, empty with none.
const keptOf = (filter: InsiderFilter) =>
  Effect.sync(() => {
    const terms: Array<string> = []
    const params: Array<string> = []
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

// The page's changes with a row `kept`, and one more, which says a further
// page is there: newest first, or for a newer page oldest first. Ties on
// published_at go by disclosure key, so a page boundary inside a tie skips
// and repeats none.
const pageOf = Effect.fnUntraced(function* (
  code: StockCode,
  page: PageKey | undefined,
  kept: Kept
) {
  const key = page?.older ?? page?.newer
  const [than, order] = page?.newer === undefined ? ["<", "DESC"] : [">", "ASC"]
  const where =
    key === undefined
      ? ""
      : `AND (published_at, disclosure_key) ${than} (SELECT published_at, ` +
        "disclosure_key FROM ownership_change WHERE disclosure_key = ?)"
  return {
    sql: `WITH page AS (
      SELECT disclosure_key, day, published_at, path FROM ownership_change c
      WHERE stock_code = ? ${where} ${kept.exists}
      ORDER BY published_at ${order}, disclosure_key ${order}
      LIMIT ${PAGE_SIZE + 1}
    )`,
    params: [code, ...(key === undefined ? [] : [key]), ...kept.params],
  }
})

const roleOf = (director: number | null) =>
  Effect.succeed<InsiderRole>(
    director === null
      ? "not-stated"
      : director === 1
        ? "director-or-commissioner"
        : "neither"
  )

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

// `items` by `keyOf`, each group in their order.
const groupBy = <A>(items: ReadonlyArray<A>, keyOf: (item: A) => string) =>
  Effect.sync(() => {
    const groups = new Map<string, Array<A>>()
    for (const item of items) {
      const key = keyOf(item)
      const group = groups.get(key)
      if (group === undefined) groups.set(key, [item])
      else group.push(item)
    }
    return groups
  })

// A holder's row of `change`, `transactions` its own.
const rowOf = Effect.fnUntraced(function* (
  change: typeof Change.Type,
  holder: typeof Holder.Type,
  transactions: ReadonlyArray<Transaction>,
  sources: ReadonlyArray<typeof InsiderSource.Type>,
  correction: boolean,
  ksei: InsiderRow["ksei"],
  brokers: Parameters<typeof insiderTransactions>[2]
) {
  const before = holder.sharesBefore ?? undefined
  const after = holder.sharesAfter ?? undefined
  const summed = yield* sums(transactions)
  return {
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
    transactions: yield* insiderTransactions(
      transactions,
      summed.purposes,
      brokers
    ),
  }
})

// The older and newer pages' keys around `changes`, newest first, read
// toward older or newer changes; `more` when a further one was there. A
// page key no change has, or one past the newest, reads nothing: its Newer
// is the newest page.
const linksOf = (
  changes: ReadonlyArray<typeof Change.Type>,
  toward: "older" | "newer",
  keyed: boolean,
  more: boolean
) =>
  Effect.sync((): Pick<OwnershipChangesPage, "older" | "newer"> => {
    const newest = changes[0]
    const oldest = changes.at(-1)
    if (newest === undefined || oldest === undefined)
      return { older: undefined, newer: keyed ? {} : undefined }
    const further = (side: typeof toward) => (toward === side ? more : keyed)
    return {
      older: further("older") ? { older: oldest.disclosure } : undefined,
      newer: further("newer") ? { newer: newest.disclosure } : undefined,
    }
  })

const readPage = Effect.fnUntraced(function* (
  code: StockCode,
  page: PageKey | undefined,
  filter: InsiderFilter
) {
  const kept = yield* keptOf(filter)
  const { sql: withPage, params } = yield* pageOf(code, page, kept)
  const [changes = [], holders = [], transactions = [], oldest = []] =
    yield* (yield* HoldingsDb).batch([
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
    ])
  const [read] = yield* decodeRows(Oldest)(oldest)
  return {
    oldestRead: read?.day ?? undefined,
    changes: yield* decodeRows(Change)(changes),
    holders: yield* groupBy(
      yield* decodeRows(Holder)(holders),
      ({ disclosure }) => disclosure
    ),
    transactions: yield* groupBy(
      yield* decodeRows(Transaction)(transactions),
      ({ disclosure, holderNumber }) => `${disclosure} ${holderNumber}`
    ),
  }
})

// What the disclosure index in ArchiveDb says for a page: which of `keys` are
// corrections, and the day of the oldest ownership change of any stock.
// HoldingsDb keeps no title, so a correction is told from its disclosure's
// Indonesian title, by the markers the categorizer strips
// (disclosure-category.ts): no column to migrate or backfill, and a title
// read later tags its change at once. The titles are read by primary key for
// the page's ≤50, and MIN takes the first entry of
// disclosure_version_category_day (archive-migrations/0025_parsed_category.sql).
const indexedOf = Effect.fnUntraced(function* (
  keys: ReadonlyArray<DisclosureKey>
) {
  const [titles = [], oldest = []] = yield* (yield* ArchiveDb).batch([
    {
      sql:
        "SELECT disclosure_key AS disclosure, title FROM disclosure_version " +
        "WHERE language = 'id' AND disclosure_key IN " +
        "(SELECT value FROM json_each(?))",
      params: [JSON.stringify(keys)],
    },
    {
      sql:
        "SELECT MIN(day) AS day FROM disclosure_version " +
        "WHERE language = 'id' AND category = 'ownership-change'",
      params: [],
    },
  ])
  const corrections = new Set<string>()
  for (const { disclosure, title } of yield* decodeRows(Title)(titles))
    if (yield* isCorrection(title)) corrections.add(disclosure)
  const [change] = yield* decodeRows(Oldest)(oldest)
  return { corrections, oldestChange: change?.day ?? undefined }
})

// One page of `code`'s ownership changes, `page` the newest when undefined,
// the rows `filter` keeps. One HoldingsDb batch, so a change a parse run
// replaces meanwhile reads whole, then one of ArchiveDb. What KSEI's record
// says of the rows is read beside them, over the whole stock.
export const stockOwnershipChanges = Effect.fnUntraced(function* (
  code: StockCode,
  page: PageKey | undefined,
  filter: InsiderFilter
) {
  const [read, records] = yield* Effect.all(
    [readPage(code, page, filter), stockKseiRecords(code)],
    { concurrency: "unbounded" }
  )
  const toward = page?.newer === undefined ? "older" : "newer"
  const kept = read.changes.slice(0, PAGE_SIZE)
  const changes = toward === "older" ? kept : kept.reverse()
  const { corrections, oldestChange } = yield* indexedOf(
    changes.map(({ disclosure }) => disclosure)
  )
  const rows: Array<InsiderRow> = []
  for (const change of changes) {
    const sources = [{ label: "IDX", url: yield* attachmentUrl(change.path) }]
    for (const holder of read.holders.get(change.disclosure) ?? [])
      rows.push(
        yield* rowOf(
          change,
          holder,
          read.transactions.get(`${change.disclosure} ${holder.number}`) ?? [],
          sources,
          corrections.has(change.disclosure),
          records.recordOf(change.disclosure, holder.number),
          records.brokersOf(change.disclosure, holder.number)
        )
      )
  }
  return OwnershipChangesPage.make({
    rows,
    ...(yield* linksOf(
      changes,
      toward,
      page?.older !== undefined || page?.newer !== undefined,
      read.changes.length > PAGE_SIZE
    )),
    catchUp: yield* catchUpOf(read.oldestRead, oldestChange),
  })
})
