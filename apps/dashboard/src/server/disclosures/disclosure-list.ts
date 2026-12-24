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
import { type DateTime, Effect, Schema } from "effect"

import type { DisclosureListSearch } from "@/lib/disclosure-list-search"

import { ArchiveDb } from "../archive/archive-db.ts"
import { decodeRows, type SqlValue, type Statement } from "../d1.ts"
import { HoldingsDb } from "../holdings/db.ts"
import {
  CATEGORY_RULES,
  type CountedCategory,
  DisclosureCategory,
  NOT_CATEGORIZED_YET,
  StoredCategory,
} from "./disclosure-category.ts"
import {
  CURRENT_ATTACHMENT,
  decodeCategoryCounts,
  NOT_FOUND,
} from "./disclosure-index.ts"
import {
  DisclosureKey,
  DisclosureLanguage,
  publishedAt,
  Revision,
} from "./key.ts"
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

// A revision a later one superseded, with the attachments it listed.
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
const EarlierRevision = Schema.Struct({
  language: DisclosureLanguage,
  revision: Revision,
  // The Indonesian version's title as read; null for an English one.
  title: Schema.NullOr(Schema.String),
  // The main one first, then by path.
  attachments: Schema.Array(ListedAttachment),
})
export type EarlierRevision = typeof EarlierRevision.Type

const DisclosureListRow = Schema.Struct({
  key: DisclosureKey,
  // An ISO instant, from the key (publishedAt, key.ts).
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
  // Its current revisions' attachments, the main one first, then by path.
  attachments: Schema.Array(ListedAttachment),
  // The revisions either version had before its current one, the newest first, the Indonesian before the
  // English.
  revisions: Schema.Array(EarlierRevision),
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

const NONE: Terms = { sql: [], params: [] }

const and = Effect.fnUntraced(function* (...terms: ReadonlyArray<Terms>) {
  return {
    sql: terms.flatMap((each) => each.sql),
    params: terms.flatMap((each) => each.params),
  } satisfies Terms
})

const term = Effect.fnUntraced(function* (
  sql: string,
  ...params: ReadonlyArray<SqlValue>
) {
  return { sql: [sql], params } satisfies Terms
})

const whereOf = Effect.fnUntraced(function* ({ sql }: Terms) {
  return sql.length === 0 ? "" : `WHERE ${sql.join(" AND ")}`
})

// The keys a search's days and cursor leave, of `column`. A key's first
// eight digits are its WIB day; a key of `through` ends past them in
// digits, and ':' follows '9'.
const keyRange = Effect.fnUntraced(function* (
  { from, through, older, newer }: DisclosureListSearch,
  column: string
) {
  return yield* and(
    from === undefined
      ? NONE
      : yield* term(`${column} >= ?`, from.replaceAll("-", "")),
    through === undefined
      ? NONE
      : yield* term(`${column} < ?`, `${through.replaceAll("-", "")}:`),
    older === undefined ? NONE : yield* term(`${column} < ?`, older),
    newer === undefined ? NONE : yield* term(`${column} > ?`, newer)
  )
})

// The Indonesian versions a search's category and stock code leave.
const indonesianTerms = Effect.fnUntraced(function* (
  search: DisclosureListSearch
) {
  const { category, stockCode } = search
  return yield* and(
    yield* term("v.language = 'id'"),
    category === undefined
      ? NONE
      : category === NOT_CATEGORIZED_YET
        ? yield* term("v.category IS NULL")
        : yield* term("v.category = ?", category),
    stockCode === undefined ? NONE : yield* term("v.stock_code = ?", stockCode),
    yield* keyRange(search, "v.disclosure_key")
  )
})

// Newest first, but for a page newer than its cursor, read from the cursor
// up and turned round.
const directionOf = Effect.fnUntraced(function* ({
  newer,
}: DisclosureListSearch) {
  return newer === undefined ? "DESC" : "ASC"
})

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
const indexOf = Effect.fnUntraced(function* ({
  stockCode,
  category,
}: DisclosureListSearch) {
  return stockCode !== undefined
    ? " INDEXED BY disclosure_version_stock_key"
    : category !== undefined
      ? " INDEXED BY disclosure_version_category_key"
      : ""
})

// Where a search's Indonesian versions come from. A title search starts at
// its matches in the trigram index, then each one's version by its key:
// SQLite would otherwise run the MATCH again for every version a category,
// a stock or the key range leaves. It reads and sorts every match, so a
// term most titles hold costs about as many rows as there are titles. The
// term goes in as one FTS5 phrase, each character of it literal: a trigram
// phrase matches wherever its characters run together, case ignored.
// Decision: disclosure title search is a rebuildable FTS5 table in ArchiveDb
// (apps/dashboard/docs/adr/0197-disclosure-title-search-is-a-rebuildable-fts5-table-in-archivedb.md)
const sourceOf = Effect.fnUntraced(function* (search: DisclosureListSearch) {
  return search.title === undefined
    ? yield* term(`disclosure_version AS v${yield* indexOf(search)}`)
    : yield* term(
        "disclosure_title_search CROSS JOIN disclosure_title AS t " +
          "ON t.id = disclosure_title_search.rowid " +
          "CROSS JOIN disclosure_version AS v " +
          "ON v.disclosure_key = t.disclosure_key " +
          "AND disclosure_title_search MATCH ?",
        `"${search.title.replaceAll('"', '""')}"`
      )
})

const indonesianStatement = Effect.fnUntraced(function* (
  search: DisclosureListSearch
) {
  const source = yield* sourceOf(search)
  const terms = yield* indonesianTerms(search)
  return {
    sql:
      "SELECT v.disclosure_key AS key, v.stock_code AS stockCode, v.title, " +
      "v.fields, v.category, v.category_rules AS rules " +
      `FROM ${source.sql.join("")} ${yield* whereOf(terms)} ` +
      `ORDER BY v.disclosure_key ${yield* directionOf(search)} LIMIT ${READ}`,
    params: [...source.params, ...terms.params],
  } satisfies Statement
})

// Whether the search may take an English-only disclosure: one with no
// category, stock code or title.
const takesEnglishOnly = Effect.fnUntraced(function* ({
  category,
  stockCode,
  title,
}: DisclosureListSearch) {
  return (
    stockCode === undefined &&
    title === undefined &&
    (category === undefined || category === "uncategorized")
  )
})

// The English-only disclosures a page may hold. A page past the last
// Indonesian version READ reads never holds one, so the scan of the English
// versions ends there; only a page with fewer left reads on to the range's
// end.
//
// It walks the primary key on from the page's place, English and
// Indonesian versions alike, to find the few English-only ones: 2,808 of
// about 264,000 disclosures in Production on 2026-12-24. A page reads about
// 5,000 rows, and up to about 520,000 when few Indonesian versions bound it,
// as Uncategorized's deep pages are; the owner accepted that for an admin
// page (spec apinrdw/kumora#1132), so no index keeps them apart.
const englishOnlyStatement = Effect.fnUntraced(function* (
  search: DisclosureListSearch
) {
  const direction = yield* directionOf(search)
  const indonesian = yield* indonesianTerms(search)
  const range = yield* keyRange(search, "e.disclosure_key")
  return {
    sql:
      "SELECT e.disclosure_key AS key FROM disclosure_version AS e " +
      `${yield* whereOf(yield* and(yield* term("e.language = 'en'"), range))} ` +
      `AND e.disclosure_key ${direction === "DESC" ? ">" : "<"} COALESCE(` +
      `(SELECT v.disclosure_key FROM disclosure_version AS v ${yield* whereOf(indonesian)} ` +
      `ORDER BY v.disclosure_key ${direction} LIMIT 1 OFFSET ${LIST_PAGE}), ` +
      `${direction === "DESC" ? "''" : "'~'"}) ` +
      "AND NOT EXISTS (SELECT 1 FROM disclosure_version AS i " +
      "WHERE i.disclosure_key = e.disclosure_key AND i.language = 'id') " +
      `ORDER BY e.disclosure_key ${direction} LIMIT ${READ}`,
    params: [...range.params, ...indonesian.params],
  } satisfies Statement
})

// How many disclosures each category holds, Not categorized yet's apart.
const COUNTS: Statement = {
  sql:
    "SELECT category, disclosures FROM disclosure_category_count " +
    "WHERE disclosures > 0",
  params: [],
}
const decodeIndonesian = decodeRows(IndonesianRow)
const decodeKeys = decodeRows(Schema.Struct({ key: DisclosureKey }))
const isCurrent = Schema.is(DisclosureCategory)

// Whether the search filters by its category alone, which its count totals.
const totalled = Effect.fnUntraced(function* ({
  category,
  stockCode,
  title,
  from,
  through,
}: DisclosureListSearch) {
  return (
    category !== undefined &&
    stockCode === undefined &&
    title === undefined &&
    from === undefined &&
    through === undefined
  )
})

const AttachmentRow = Schema.Struct({
  key: DisclosureKey,
  path: Schema.String,
  main: Schema.Number,
  state: AttachmentState,
  // 1 when a current revision lists it.
  current: Schema.Number,
})
const decodeAttachments = decodeRows(AttachmentRow)

// The attachments of `keys` at `now`, in no order.
const attachmentsStatement = Effect.fnUntraced(function* (
  keys: ReadonlyArray<DisclosureKey>,
  now: DateTime.Utc
) {
  return {
    sql:
      "SELECT disclosure_key AS key, path, COALESCE(is_main, 0) AS main, " +
      "CASE WHEN stored_at IS NOT NULL THEN 'stored' " +
      `WHEN last_status IS ${NOT_FOUND} THEN 'not-found' ` +
      "WHEN unavailable_at IS NOT NULL THEN 'unavailable' " +
      `WHEN ${STUCK} THEN 'stuck' ELSE 'waiting' END AS state, ` +
      `${CURRENT_ATTACHMENT} AS current ` +
      "FROM disclosure_attachment AS a " +
      "WHERE disclosure_key IN (SELECT value FROM json_each(?2))",
    params: [stuckBefore(now), JSON.stringify(keys)],
  } satisfies Statement
})

const RevisionRow = Schema.Struct({
  key: DisclosureKey,
  language: DisclosureLanguage,
  revision: Revision,
  title: Schema.NullOr(Schema.String),
  paths: Schema.fromJsonString(Schema.Array(Schema.String)),
})
const decodeRevisions = decodeRows(RevisionRow)

// The earlier revisions of `keys`, in no order.
const revisionsStatement = Effect.fnUntraced(function* (
  keys: ReadonlyArray<DisclosureKey>
) {
  return {
    sql:
      "SELECT disclosure_key AS key, language, revision, title, paths " +
      "FROM disclosure_revision " +
      "WHERE disclosure_key IN (SELECT value FROM json_each(?))",
    params: [JSON.stringify(keys)],
  } satisfies Statement
})

type Listed = Omit<
  DisclosureListRow,
  "attachments" | "revisions" | "publishedAt" | "parse"
>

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

// `attachments`, the main one first, then by path.
const inOrder = Effect.fnUntraced(function* (
  attachments: ReadonlyArray<ListedAttachment>
) {
  return [...attachments].sort((a, b) =>
    a.main === b.main ? (a.path < b.path ? -1 : 1) : a.main ? -1 : 1
  )
})

// An attachment the index holds, and whether a current revision lists it.
interface IndexedAttachment extends ListedAttachment {
  readonly current: boolean
}

// Each disclosure's attachments, by path.
const attachmentsOf = Effect.fnUntraced(function* (
  rows: ReadonlyArray<Record<string, unknown>>
) {
  const attachments = new Map<DisclosureKey, Map<string, IndexedAttachment>>()
  for (const { key, path, main, state, current } of yield* decodeAttachments(
    rows
  )) {
    const each = attachments.get(key) ?? new Map()
    each.set(path, { path, main: main === 1, state, current: current === 1 })
    attachments.set(key, each)
  }
  return attachments
})

// Each disclosure's rows of revisionsStatement.
const revisionsByKey = Effect.fnUntraced(function* (
  rows: ReadonlyArray<Record<string, unknown>>
) {
  const revisions = new Map<DisclosureKey, Array<typeof RevisionRow.Type>>()
  for (const row of yield* decodeRevisions(rows)) {
    const each = revisions.get(row.key) ?? []
    each.push(row)
    revisions.set(row.key, each)
  }
  return revisions
})

// A disclosure's current attachments and earlier revisions, from its
// `indexed` attachments (attachmentsOf) and its `revisions`
// (revisionsByKey). A revision lists the attachments its paths name, each
// as it stands now.
const revisionsOf = Effect.fnUntraced(function* (
  indexed: ReadonlyMap<string, IndexedAttachment> = new Map(),
  revisions: ReadonlyArray<typeof RevisionRow.Type> = []
) {
  const listed = (paths: Iterable<string>) =>
    inOrder(
      [...paths].flatMap((path) => {
        const attachment = indexed.get(path)
        return attachment === undefined
          ? []
          : [
              {
                path,
                main: attachment.main,
                state: attachment.state,
              } satisfies ListedAttachment,
            ]
      })
    )
  const earlier: Array<EarlierRevision> = []
  const newestFirst = [...revisions].sort((a, b) =>
    a.revision === b.revision
      ? a.language === "id"
        ? -1
        : 1
      : b.revision - a.revision
  )
  for (const { language, revision, title, paths } of newestFirst)
    earlier.push({
      language,
      revision,
      title,
      attachments: yield* listed(paths),
    })
  return {
    attachments: yield* listed(
      [...indexed.values()]
        .filter(({ current }) => current)
        .map(({ path }) => path)
    ),
    revisions: earlier,
  }
})

// The page of `search` at `now`.
export const disclosureList = Effect.fn("disclosureList")(function* (
  search: DisclosureListSearch,
  now: DateTime.Utc
) {
  const db = yield* ArchiveDb
  const [indonesian = [], counted = [], englishOnly = []] = yield* db.batch([
    yield* indonesianStatement(search),
    COUNTS,
    ...((yield* takesEnglishOnly(search))
      ? [yield* englishOnlyStatement(search)]
      : []),
  ])
  const newer = search.newer !== undefined
  const listed = yield* listedOf(indonesian, englishOnly, newer)
  const more = listed.length > LIST_PAGE
  const page = listed.slice(0, LIST_PAGE)
  if (newer) page.reverse()
  const keys = page.map(({ key }) => key)
  const [[attached = [], revisionRows = [], parsingRows = []], [reads = []]] =
    page.length === 0
      ? [[], []]
      : yield* Effect.all(
          [
            db.batch([
              yield* attachmentsStatement(keys, now),
              yield* revisionsStatement(keys),
              ...parsingRead.statements,
            ]),
            Effect.flatMap(
              Effect.all([HoldingsDb, parseReadsStatement(keys)]),
              ([holdings, statement]) => holdings.batch([statement])
            ),
          ],
          { concurrency: "unbounded" }
        )
  const attachments = yield* attachmentsOf(attached)
  const revisions = yield* revisionsByKey(revisionRows)
  const parseOf = yield* parsesOf(reads, yield* parsingRead.read([parsingRows]))
  const counts = yield* decodeCategoryCounts(counted)
  const countOf = (category: CountedCategory) =>
    counts.find((each) => each.category === category)?.disclosures ?? 0
  const first = page.at(0)?.key ?? null
  const last = page.at(-1)?.key ?? null
  return {
    rows: yield* Effect.forEach(page, (row) =>
      Effect.map(
        Effect.all([
          publishedAt(row.key),
          parseOf(row.key, row.category),
          revisionsOf(attachments.get(row.key), revisions.get(row.key)),
        ]),
        ([at, parse, current]) => ({
          ...row,
          ...current,
          publishedAt: at,
          parse,
        })
      )
    ),
    // Older than a page read newer, there is always the cursor's own page.
    older: newer || more ? last : null,
    newer: search.older !== undefined || (newer && more) ? first : null,
    total:
      search.category !== undefined && (yield* totalled(search))
        ? countOf(search.category)
        : null,
    notCategorizedYet: countOf(NOT_CATEGORIZED_YET),
    retired: counts
      .map(({ category }) => category)
      .filter(
        (category): category is StoredCategory =>
          category !== NOT_CATEGORIZED_YET && !isCurrent(category)
      ),
  } satisfies DisclosureListPage
})
