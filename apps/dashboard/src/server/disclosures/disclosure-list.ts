// The Disclosure list (GLOSSARY.md) as the disclosure index answers it
// (spec apinrdw/kumora#1132, ticket #1133): a page of disclosures, newest
// first, filtered by one category, a stock code, a WIB day range and any
// part of its title.
//
// A disclosure is its Indonesian version, or, while that isn't stored, its
// English one: Uncategorized, with no title or stock code. Its key starts
// with its WIB publish time (key.ts), so the list orders by key, its
// published time is the key's, a day range is a key range, and the keyset
// cursor is the key itself. Each filter of a category or a stock code takes
// its own index of the Indonesian versions in key order
// (archive-migrations/0031_disclosure_list.sql), so a page reads about
// LIST_PAGE + 1 index rows at any depth.
//
// Decision: a disclosure is keyed by IDX's Id2 without its language
// (apps/dashboard/docs/adr/0136-a-disclosure-is-keyed-by-id2-without-its-language.md)
import { type DateTime, Effect, Option, Schema } from "effect"

import type { DisclosureListSearch } from "@/lib/disclosure-list-search"

import { ArchiveDb } from "../archive/archive-db.ts"
import { decodeRows, type SqlValue, type Statement } from "../d1.ts"
import { HoldingsDb } from "../holdings/db.ts"
import {
  CATEGORY_RULES,
  DisclosureCategory,
  NOT_CATEGORIZED_YET,
  StoredCategory,
} from "./disclosure-category.ts"
import { NOT_FOUND } from "./disclosure-index.ts"
import { DisclosureKey, publishedAt } from "./key.ts"
import { parsingRead } from "./parsed-categories.ts"
import { Parse, parseReadsStatement, parsesOf } from "./parsed-rows.ts"
import { STUCK, stuckBefore } from "./stuck.ts"

export const LIST_PAGE = 50

// One more than a page, to know whether another lies past it.
const READ = LIST_PAGE + 1

// What became of an attachment: stored, or why it isn't. Not found is IDX's
// last answer of 404, whether or not it is unavailable yet.
// Decision: a not found attachment never asks for attention
// (apps/dashboard/docs/adr/0183-a-not-found-attachment-never-asks-for-attention.md)
const AttachmentState = Schema.Literals([
  "stored",
  "waiting",
  "stuck",
  "unavailable",
  "not-found",
])
export type AttachmentState = typeof AttachmentState.Type

const ListedAttachment = Schema.Struct({
  // Its path on IDX's site.
  path: Schema.String,
  // Whether the Indonesian version lists it as its main one.
  main: Schema.Boolean,
  state: AttachmentState,
})
export type ListedAttachment = typeof ListedAttachment.Type

const Fields = Schema.NullOr(Schema.Literals(["read", "unreadable"]))

const DisclosureListRow = Schema.Struct({
  key: DisclosureKey,
  // An ISO instant, from the key.
  publishedAt: Schema.String,
  // Only the English version is stored: no title, stock code or category.
  englishOnly: Schema.Boolean,
  stockCode: Schema.NullOr(Schema.String),
  title: Schema.NullOr(Schema.String),
  // Whether its fields were read; null while they aren't yet.
  fields: Fields,
  // Null while it is Not categorized yet, or English only.
  category: Schema.NullOr(StoredCategory),
  // Decided under older rules than the current ones: a run decides it again.
  olderRules: Schema.Boolean,
  // The main one first, then by path.
  attachments: Schema.Array(ListedAttachment),
  // What the parse runs read of it (parsed-rows.ts); null when nothing was
  // read and it waits for no run.
  parse: Schema.NullOr(Parse),
})
export type DisclosureListRow = typeof DisclosureListRow.Type

export interface DisclosureListPage {
  readonly rows: ReadonlyArray<DisclosureListRow>
  // The cursors of the pages either side: the key to page older than, or
  // newer than; null at either end.
  readonly older: DisclosureKey | null
  readonly newer: DisclosureKey | null
  // How many disclosures the category holds, when it is the only filter.
  readonly total: number | null
  // How many disclosures are Not categorized yet, filtered or not.
  readonly notCategorizedYet: number
  // The retired categories still stored, which the filter offers too.
  readonly retired: ReadonlyArray<StoredCategory>
}

// A WHERE clause's terms and their values, in order.
interface Terms {
  readonly sql: ReadonlyArray<string>
  readonly params: ReadonlyArray<SqlValue>
}

const and = (...terms: ReadonlyArray<Terms>): Terms => ({
  sql: terms.flatMap((each) => each.sql),
  params: terms.flatMap((each) => each.params),
})

const term = (sql: string, ...params: ReadonlyArray<SqlValue>): Terms => ({
  sql: [sql],
  params,
})

const NONE: Terms = { sql: [], params: [] }

const whereOf = ({ sql }: Terms) =>
  sql.length === 0 ? "" : `WHERE ${sql.join(" AND ")}`

// A key's first eight digits are its WIB day. A key of `through` ends past
// them in digits, and ':' follows '9'.
const compact = (day: string) => day.replaceAll("-", "")

// The keys a search's days and cursor leave, of `column`.
const keyRange = (search: DisclosureListSearch, column: string) =>
  and(
    search.from === undefined
      ? NONE
      : term(`${column} >= ?`, compact(search.from)),
    search.through === undefined
      ? NONE
      : term(`${column} < ?`, `${compact(search.through)}:`),
    search.older === undefined ? NONE : term(`${column} < ?`, search.older),
    search.newer === undefined ? NONE : term(`${column} > ?`, search.newer)
  )

// The Indonesian versions a search's category and stock code leave.
const indonesianTerms = (search: DisclosureListSearch) =>
  and(
    term("v.language = 'id'"),
    search.category === undefined
      ? NONE
      : search.category === NOT_CATEGORIZED_YET
        ? term("v.category IS NULL")
        : term("v.category = ?", search.category),
    search.stockCode === undefined
      ? NONE
      : term("v.stock_code = ?", search.stockCode),
    keyRange(search, "v.disclosure_key")
  )

// Newest first, but for a page newer than its cursor, read from the cursor
// up and turned round.
const directionOf = (search: DisclosureListSearch) =>
  search.newer === undefined ? "DESC" : "ASC"

const IndonesianRow = Schema.Struct({
  key: DisclosureKey,
  stockCode: Schema.NullOr(Schema.String),
  title: Schema.NullOr(Schema.String),
  fields: Fields,
  category: Schema.NullOr(StoredCategory),
  rules: Schema.Number,
})

// The index a search's rows are read by. Either filter's own reads only the
// rows it matches within the key range, but SQLite may prefer the primary
// key's range of a few days on its statistics; with both, a stock's
// disclosures are fewer than a category's.
const indexOf = ({ stockCode, category }: DisclosureListSearch) =>
  stockCode !== undefined
    ? " INDEXED BY disclosure_version_stock_key"
    : category !== undefined
      ? " INDEXED BY disclosure_version_category_key"
      : ""

// The term as one FTS5 phrase, each character of it literal: a trigram
// phrase matches wherever its characters run together, case ignored.
const phraseOf = (title: string) => `"${title.replaceAll('"', '""')}"`

// Where a search's Indonesian versions come from. A title search starts at
// its matches in the trigram index, then each one's version by its key:
// SQLite would otherwise run the MATCH again for every version a category,
// a stock or the key range leaves. It reads and sorts every match, so a
// term most titles hold costs about as many rows as there are titles.
// Decision: disclosure title search is a rebuildable FTS5 table in ArchiveDb
// (apps/dashboard/docs/adr/0197-disclosure-title-search-is-a-rebuildable-fts5-table-in-archivedb.md)
const sourceOf = (search: DisclosureListSearch): Terms =>
  search.title === undefined
    ? term(`disclosure_version AS v${indexOf(search)}`)
    : term(
        "disclosure_title_search CROSS JOIN disclosure_title AS t " +
          "ON t.id = disclosure_title_search.rowid " +
          "CROSS JOIN disclosure_version AS v " +
          "ON v.disclosure_key = t.disclosure_key " +
          "AND disclosure_title_search MATCH ?",
        phraseOf(search.title)
      )

const indonesianStatement = (search: DisclosureListSearch): Statement => {
  const source = sourceOf(search)
  const terms = indonesianTerms(search)
  return {
    sql:
      "SELECT v.disclosure_key AS key, v.stock_code AS stockCode, v.title, " +
      "v.fields, v.category, v.category_rules AS rules " +
      `FROM ${source.sql.join("")} ${whereOf(terms)} ` +
      `ORDER BY v.disclosure_key ${directionOf(search)} LIMIT ${READ}`,
    params: [...source.params, ...terms.params],
  }
}

// Whether the search may take an English-only disclosure: one with no
// category, stock code or title.
const takesEnglishOnly = ({
  category,
  stockCode,
  title,
}: DisclosureListSearch) =>
  stockCode === undefined &&
  title === undefined &&
  (category === undefined || category === "uncategorized")

// The English-only disclosures a page may hold. A page past the last
// Indonesian version READ reads never holds one, so the scan of the English
// versions ends there; only a page with fewer left reads on to the range's
// end.
const englishOnlyStatement = (search: DisclosureListSearch): Statement => {
  const direction = directionOf(search)
  const indonesian = indonesianTerms(search)
  const range = keyRange(search, "e.disclosure_key")
  return {
    sql:
      "SELECT e.disclosure_key AS key FROM disclosure_version AS e " +
      `${whereOf(and(term("e.language = 'en'"), range))} ` +
      `AND e.disclosure_key ${direction === "DESC" ? ">" : "<"} COALESCE(` +
      `(SELECT v.disclosure_key FROM disclosure_version AS v ${whereOf(indonesian)} ` +
      `ORDER BY v.disclosure_key ${direction} LIMIT 1 OFFSET ${LIST_PAGE}), ` +
      `${direction === "DESC" ? "''" : "'~'"}) ` +
      "AND NOT EXISTS (SELECT 1 FROM disclosure_version AS i " +
      "WHERE i.disclosure_key = e.disclosure_key AND i.language = 'id') " +
      `ORDER BY e.disclosure_key ${direction} LIMIT ${READ}`,
    params: [...range.params, ...indonesian.params],
  }
}

const decodeIndonesian = decodeRows(IndonesianRow)
const decodeKeys = decodeRows(Schema.Struct({ key: DisclosureKey }))
// How many disclosures each category holds, Not categorized yet's apart, as
// the triggers keep them (archive-migrations/0032_not_categorized_yet_count.sql).
const COUNTS: Statement = {
  sql:
    "SELECT category, disclosures FROM disclosure_category_count " +
    "WHERE disclosures > 0",
  params: [],
}
const decodeCounts = decodeRows(
  Schema.Struct({ category: Schema.String, disclosures: Schema.Number })
)
const isCurrent = Schema.is(DisclosureCategory)

// Whether the search filters by its category alone, which its count totals.
const totalled = ({
  category,
  stockCode,
  title,
  from,
  through,
}: DisclosureListSearch) =>
  category !== undefined &&
  stockCode === undefined &&
  title === undefined &&
  from === undefined &&
  through === undefined

const AttachmentRow = Schema.Struct({
  key: DisclosureKey,
  path: Schema.String,
  main: Schema.Number,
  state: AttachmentState,
})
const decodeAttachments = decodeRows(AttachmentRow)

// The attachments of `keys` at `now`, in no order.
const attachmentsStatement = (
  keys: ReadonlyArray<DisclosureKey>,
  now: DateTime.Utc
): Statement => ({
  sql:
    "SELECT disclosure_key AS key, path, COALESCE(is_main, 0) AS main, " +
    "CASE WHEN stored_at IS NOT NULL THEN 'stored' " +
    `WHEN last_status IS ${NOT_FOUND} THEN 'not-found' ` +
    "WHEN unavailable_at IS NOT NULL THEN 'unavailable' " +
    `WHEN ${STUCK} THEN 'stuck' ELSE 'waiting' END AS state ` +
    "FROM disclosure_attachment " +
    "WHERE disclosure_key IN (SELECT value FROM json_each(?2))",
  params: [stuckBefore(now), JSON.stringify(keys)],
})

type Listed = Omit<DisclosureListRow, "attachments" | "publishedAt" | "parse">

// The rows read of both kinds, in the order read: newest first, or for a
// page newer than its cursor, oldest first. No key is both.
const listedOf = Effect.fnUntraced(function* (
  indonesian: ReadonlyArray<Record<string, unknown>>,
  englishOnly: ReadonlyArray<Record<string, unknown>>,
  newer: boolean
) {
  const listed = [
    ...(yield* decodeIndonesian(indonesian)).map(
      ({ rules, ...row }): Listed => ({
        ...row,
        englishOnly: false,
        olderRules: row.category !== null && rules < CATEGORY_RULES,
      })
    ),
    ...(yield* decodeKeys(englishOnly)).map(({ key }): Listed => ({
      key,
      englishOnly: true,
      stockCode: null,
      title: null,
      fields: null,
      category: null,
      olderRules: false,
    })),
  ]
  return listed.sort((a, b) => (a.key < b.key === newer ? -1 : 1))
})

// Each disclosure's attachments, its main one first, then by path.
const attachmentsOf = Effect.fnUntraced(function* (
  rows: ReadonlyArray<Record<string, unknown>>
) {
  const attachments = new Map<DisclosureKey, Array<ListedAttachment>>()
  for (const { key, path, main, state } of yield* decodeAttachments(rows))
    attachments.set(key, [
      ...(attachments.get(key) ?? []),
      { path, main: main === 1, state },
    ])
  for (const each of attachments.values())
    each.sort((a, b) =>
      a.main === b.main ? (a.path < b.path ? -1 : 1) : a.main ? -1 : 1
    )
  return attachments
})

// The page of `search` at `now`.
export const disclosureList = Effect.fn("disclosureList")(function* (
  search: DisclosureListSearch,
  now: DateTime.Utc
) {
  const db = yield* ArchiveDb
  const [indonesian = [], counted = [], englishOnly = []] = yield* db.batch([
    indonesianStatement(search),
    COUNTS,
    ...(takesEnglishOnly(search) ? [englishOnlyStatement(search)] : []),
  ])
  const newer = search.newer !== undefined
  const listed = yield* listedOf(indonesian, englishOnly, newer)
  const more = listed.length > LIST_PAGE
  const page = listed.slice(0, LIST_PAGE)
  if (newer) page.reverse()
  const keys = page.map(({ key }) => key)
  const [[attached = [], parsingRows = []], [reads = []]] =
    page.length === 0
      ? [[], []]
      : yield* Effect.all(
          [
            db.batch([
              attachmentsStatement(keys, now),
              ...parsingRead.statements,
            ]),
            Effect.gen(function* () {
              return yield* (yield* HoldingsDb).batch([
                parseReadsStatement(keys),
              ])
            }),
          ],
          { concurrency: "unbounded" }
        )
  const attachments = yield* attachmentsOf(attached)
  const parseOf = yield* parsesOf(reads, yield* parsingRead.read([parsingRows]))
  const counts = new Map(
    (yield* decodeCounts(counted)).map(({ category, disclosures }) => [
      category,
      disclosures,
    ])
  )
  const first = page.at(0)?.key ?? null
  const last = page.at(-1)?.key ?? null
  return {
    rows: yield* Effect.forEach(page, (row) =>
      Effect.map(
        Effect.all([publishedAt(row.key), parseOf(row.key, row.category)]),
        ([at, parse]) => ({
          ...row,
          publishedAt: Option.getOrElse(at, () => ""),
          attachments: attachments.get(row.key) ?? [],
          parse,
        })
      )
    ),
    // Older than a page read newer, there is always the cursor's own page.
    older: newer || more ? last : null,
    newer: search.older !== undefined || (newer && more) ? first : null,
    total: totalled(search) ? (counts.get(search.category ?? "") ?? 0) : null,
    notCategorizedYet: counts.get(NOT_CATEGORIZED_YET) ?? 0,
    retired: [...counts.keys()].filter(
      (category): category is StoredCategory =>
        !isCurrent(category) && category !== NOT_CATEGORIZED_YET
    ),
  } satisfies DisclosureListPage
})
