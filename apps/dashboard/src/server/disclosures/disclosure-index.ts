// The disclosure archive's index in ArchiveDb
// (archive-migrations/0005_disclosure_index.sql): a row per stored disclosure
// version, as its current revision, a row per revision it superseded
// (0035_disclosure_revision.sql), a row per attachment any of its revisions
// list, once per disclosure and path, and when a run last listed each
// disclosure day and when the day became complete. A run decides from it what
// the archive lacks, and never lists the bucket.
import { StockCode, WibDate } from "@workspace/relay"
import { DateTime, Duration, Effect, Schema } from "effect"

import { ArchiveDb } from "../archive/archive-db.ts"
import type { PageRead } from "../archive/page-read.ts"
import type { RunId } from "../archive/run.ts"
import { type AttachmentFile, blobSha256 } from "./attachment-file.ts"
import {
  CATEGORY_RULES,
  categoryOf,
  type DisclosureCategory,
  CountedCategory,
  POSSIBLE_TITLES,
  StoredCategory,
} from "./disclosure-category.ts"
import { decodeRows, jsonChunks, type SqlValue, type Statement } from "../d1.ts"
import {
  attachmentKey,
  DisclosureKey,
  type DisclosureLanguage,
  Revision,
  versionKey,
} from "./key.ts"
import { UNAVAILABLE_AFTER } from "./disclosure-day.ts"
import type { VersionContent, VersionFields } from "./listing.ts"

// The most statements one batch sends: 10 chunks of at most 90,000 bytes.
const STATEMENTS_A_BATCH = 10

const INSERT_VERSIONS =
  "INSERT OR IGNORE INTO disclosure_version " +
  "(disclosure_key, language, day, object_key, stored_at, run_id, " +
  "stock_code, title, form_id, fields, fields_error, category, " +
  "category_rules, digest, paths) " +
  "SELECT value->>0, value->>1, value->>2, value->>3, value->>4, " +
  "value->>5, value->>6, value->>7, value->>8, value->>9, value->>10, " +
  "value->>11, value->>12, value->>13, value->>14 FROM json_each(?)"

// The rows `statement` answers, decoded with `row`.
const queryRows = Effect.fnUntraced(function* <A, I>(
  row: Schema.Codec<A, I>,
  statement: Statement
) {
  const [rows = []] = yield* (yield* ArchiveDb).batch([statement])
  return yield* decodeRows(row)(rows)
})

// Whether an attachment is the main one is the Indonesian version's to say,
// so it reaches a row the English version added first. WHERE true keeps
// SQLite from reading ON as a join's.
const INSERT_ATTACHMENTS =
  "INSERT INTO disclosure_attachment " +
  "(disclosure_key, path, day, object_key, is_main) " +
  "SELECT value->>0, value->>1, value->>2, value->>3, value->>4 " +
  "FROM json_each(?) WHERE true " +
  "ON CONFLICT (disclosure_key, path) DO UPDATE SET " +
  "is_main = excluded.is_main WHERE excluded.is_main IS NOT NULL"

// The version columns `fields` fills, from stock_code to fields_error.
const fieldColumns = Effect.fnUntraced(function* (
  fields: VersionFields | undefined
): Effect.fn.Return<ReadonlyArray<SqlValue>> {
  if (fields === undefined) return [null, null, null, null, null]
  return fields.read
    ? [fields.stockCode, fields.title, fields.formId, "read", null]
    : [null, null, null, "unreadable", fields.error]
})

// The version columns its category fills, category and category_rules: an
// Indonesian version's is decided once its fields are read, unreadable ones
// too, and an English version's never is.
// Decision: a disclosure category is decided from its listing alone
// (apps/dashboard/docs/adr/0194-a-disclosure-category-is-decided-from-its-listing-alone.md)
const categoryColumns = Effect.fnUntraced(function* (
  fields: VersionFields | undefined
): Effect.fn.Return<ReadonlyArray<SqlValue>> {
  if (fields === undefined) return [null, 0]
  return [yield* categoryOf(fields.read ? fields.title : null), CATEGORY_RULES]
})

// Whether `path` is the version's main attachment; null when its fields
// don't say.
const isMain = Effect.fnUntraced(function* (
  fields: VersionFields | undefined,
  path: string
): Effect.fn.Return<SqlValue> {
  if (fields === undefined || !fields.read) return null
  const main = fields.attachments.get(path)
  return main === undefined ? null : Number(main)
})

// Runs `statements` in order, a batch at a time.
const runBatches = Effect.fnUntraced(function* (
  statements: ReadonlyArray<Statement>
) {
  const db = yield* ArchiveDb
  for (let start = 0; start < statements.length; start += STATEMENTS_A_BATCH)
    yield* db.batch(statements.slice(start, start + STATEMENTS_A_BATCH))
})

// A version the index holds, as its current revision: which one it is,
// where its reply is, and its listing's digest, null until a run reads it;
// and the digests of the revisions it superseded.
const IndexedVersion = Schema.Struct({
  key: DisclosureKey,
  revision: Revision,
  objectKey: Schema.String,
  digest: Schema.NullOr(Schema.String),
  earlier: Schema.fromJsonString(Schema.Array(Schema.String)),
})
export type IndexedVersion = typeof IndexedVersion.Type

// The versions of `keys` in `language` the index holds, by key, whatever
// day each is of: IDX may list a disclosure under a day other than its
// key's (ADR 0136).
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
export const indexedVersions = Effect.fnUntraced(function* (
  keys: ReadonlyArray<DisclosureKey>,
  language: DisclosureLanguage
) {
  const rows = yield* queryRows(IndexedVersion, {
    sql:
      "SELECT disclosure_key AS key, revision, object_key AS objectKey, " +
      "digest, (SELECT json_group_array(r.digest) " +
      "FROM disclosure_revision AS r WHERE r.disclosure_key = v.disclosure_key " +
      "AND r.language = v.language) AS earlier " +
      "FROM disclosure_version AS v WHERE language = ? " +
      "AND disclosure_key IN (SELECT value FROM json_each(?))",
    params: [language, JSON.stringify(keys)],
  })
  return new Map(rows.map((row) => [row.key, row]))
})

// A version's digest and paths read from its stored reply.
export interface ReadDigest {
  readonly key: DisclosureKey
  readonly language: DisclosureLanguage
  readonly digest: string
  readonly paths: ReadonlyArray<string>
}

// Writes the digest and paths of versions stored before revisions, each
// read from its stored reply; a version a run has given them keeps its own.
export const recordDigests = Effect.fnUntraced(function* (
  read: ReadonlyArray<ReadDigest>
) {
  yield* runBatches(
    (yield* jsonChunks(
      read.map(({ key, language, digest, paths }) => [
        key,
        language,
        digest,
        JSON.stringify(paths),
      ])
    )).map((chunk) => ({
      sql:
        "UPDATE disclosure_version SET digest = read.value->>2, " +
        "paths = read.value->>3 FROM json_each(?) AS read " +
        "WHERE disclosure_key = read.value->>0 " +
        "AND language = read.value->>1 AND digest IS NULL",
      params: [chunk],
    }))
  )
})

// A version just stored in the bucket.
export interface StoredVersion extends VersionContent {
  readonly key: DisclosureKey
  readonly language: DisclosureLanguage
  readonly day: WibDate
}

// A row of disclosure_attachment for each of `version`'s attachments.
const attachmentRowsOf = Effect.fnUntraced(function* (version: StoredVersion) {
  const rows: Array<ReadonlyArray<SqlValue>> = []
  for (const path of version.paths)
    rows.push([
      version.key,
      path,
      version.day,
      yield* attachmentKey(version.key, path),
      yield* isMain(version.fields, path),
    ])
  return rows
})

// The statements that index `rows` of attachments and reopen the complete
// days of `days` an attachment waits on again.
const attachmentStatements = Effect.fnUntraced(function* (
  rows: ReadonlyArray<ReadonlyArray<SqlValue>>,
  days: ReadonlyArray<WibDate>
) {
  const statements: Array<Statement> = (yield* jsonChunks(rows)).map(
    (chunk) => ({ sql: INSERT_ATTACHMENTS, params: [chunk] })
  )
  if (rows.length > 0)
    statements.push({
      sql: REOPEN_DAYS,
      params: [JSON.stringify([...new Set(days)])],
    })
  return statements
})

// Indexes each version as `run`'s, and each of its attachments the index
// lacks, to be stored. A row already there stays as it is, but for whether
// its attachment is the main one.
// Decision: D1 inserts go in json_each chunks under D1's statement limits
// (apps/dashboard/docs/adr/0018-d1-inserts-go-in-json-each-chunks-under-statement-limits.md)
export const indexVersions = Effect.fnUntraced(function* (
  versions: ReadonlyArray<StoredVersion>,
  storedAt: string,
  run: RunId
) {
  const versionRows: Array<ReadonlyArray<SqlValue>> = []
  const attachmentRows: Array<ReadonlyArray<SqlValue>> = []
  for (const version of versions) {
    versionRows.push([
      version.key,
      version.language,
      version.day,
      yield* versionKey(version.key, version.language),
      storedAt,
      run,
      ...(yield* fieldColumns(version.fields)),
      ...(yield* categoryColumns(version.fields)),
      version.digest,
      JSON.stringify(version.paths),
    ])
    attachmentRows.push(...(yield* attachmentRowsOf(version)))
  }
  // Attachments first, then the days they reopen: a version indexed is one
  // whose attachments wait to be stored on a day not complete, should the
  // batch after this one fail.
  yield* runBatches([
    ...(yield* attachmentStatements(
      attachmentRows,
      versions.map(({ day }) => day)
    )),
    ...(yield* jsonChunks(versionRows)).map((chunk) => ({
      sql: INSERT_VERSIONS,
      params: [chunk],
    })),
  ])
})

// A version's revision just stored in the bucket at `objectKey`, after the
// one the index holds as current.
export interface RevisedVersion extends StoredVersion {
  readonly revision: Revision
  readonly objectKey: string
}

// Indexes `version` as its version's current revision, `run`'s, in one
// batch: the revision before it kept in disclosure_revision, its
// attachments the index lacks indexed to be stored, reopening their day
// when it is complete, and an Indonesian one's fields written, its
// category left to be decided again, as one decided under older rules is,
// and an attachment it doesn't list no longer main: the main attachment is
// the current Indonesian revision's to say.
// Each statement holds only while the index's current revision is the one
// before `version`, so a retry, or a version listed twice, indexes it once.
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
//
// Decision: a disclosure category is decided from its listing alone
// (apps/dashboard/docs/adr/0194-a-disclosure-category-is-decided-from-its-listing-alone.md)
export const indexRevision = Effect.fnUntraced(function* (
  version: RevisedVersion,
  storedAt: string,
  run: RunId
) {
  const previous = [version.key, version.language, version.revision - 1]
  const paths = JSON.stringify(version.paths)
  const indonesian = version.language === "id"
  const fields = indonesian
    ? {
        sql:
          ", stock_code = ?, title = ?, form_id = ?, fields = ?, " +
          "fields_error = ?, category_rules = 0",
        params: yield* fieldColumns(version.fields),
      }
    : { sql: "", params: [] }
  yield* (yield* ArchiveDb).batch([
    {
      sql:
        "INSERT OR IGNORE INTO disclosure_revision (disclosure_key, " +
        "language, revision, object_key, stored_at, run_id, title, paths, " +
        "digest, superseded_at) SELECT disclosure_key, language, revision, " +
        "object_key, stored_at, run_id, title, paths, digest, ? " +
        "FROM disclosure_version " +
        "WHERE disclosure_key = ? AND language = ? AND revision = ?",
      params: [storedAt, ...previous],
    },
    ...(yield* attachmentStatements(yield* attachmentRowsOf(version), [
      version.day,
    ])),
    ...(indonesian
      ? [
          {
            sql:
              "UPDATE disclosure_attachment SET is_main = 0 " +
              "WHERE disclosure_key = ?1 AND is_main = 1 " +
              "AND path NOT IN (SELECT value FROM json_each(?2)) " +
              "AND EXISTS (SELECT 1 FROM disclosure_version " +
              "WHERE disclosure_key = ?1 AND language = 'id' AND revision = ?3)",
            params: [version.key, paths, version.revision - 1],
          },
        ]
      : []),
    {
      sql:
        "UPDATE disclosure_version SET revision = ?, object_key = ?, " +
        `stored_at = ?, run_id = ?, digest = ?, paths = ?${fields.sql} ` +
        "WHERE disclosure_key = ? AND language = ? AND revision = ?",
      params: [
        version.revision,
        version.objectKey,
        storedAt,
        run,
        version.digest,
        paths,
        ...fields.params,
        ...previous,
      ],
    },
  ])
})

// A version the backfill fills: an Indonesian one stored without its fields,
// of any day. The index disclosure_version_fields_pending has the same terms
// (archive-migrations/0023_disclosure_fields_all_days.sql).
//
// Decision: a disclosure version's fields are read from what is stored, and fail no run
// (apps/dashboard/docs/adr/0153-a-disclosure-versions-fields-are-read-from-what-is-stored.md)
const FIELDS_PENDING = "language = 'id' AND fields IS NULL"

// The disclosure keys of up to `limit` versions the backfill fills, the
// newest day's first.
export const pendingFields = Effect.fnUntraced(function* (limit: number) {
  const rows = yield* queryRows(
    Schema.Struct({ disclosure_key: DisclosureKey }),
    {
      sql:
        "SELECT disclosure_key FROM disclosure_version " +
        `WHERE ${FIELDS_PENDING} ORDER BY day DESC, disclosure_key DESC LIMIT ?`,
      params: [limit],
    }
  )
  return rows.map(({ disclosure_key }) => disclosure_key)
})

const FILL_ATTACHMENTS =
  "UPDATE disclosure_attachment SET is_main = listed.value->>2 " +
  // json_each has a `path` column of its own.
  "FROM json_each(?) AS listed " +
  "WHERE disclosure_attachment.disclosure_key = listed.value->>0 " +
  "AND disclosure_attachment.path = listed.value->>1"

// Writes the fields of an Indonesian version stored without them.
export const fillFields = Effect.fnUntraced(function* (
  key: DisclosureKey,
  fields: VersionFields
) {
  const attachments = fields.read ? [...fields.attachments] : []
  // Attachments first: a version filled is one whose attachments are, should
  // the batch after this one fail.
  yield* runBatches([
    ...(yield* jsonChunks(
      attachments.map(([path, main]) => [key, path, Number(main)])
    )).map((chunk) => ({ sql: FILL_ATTACHMENTS, params: [chunk] })),
    {
      sql:
        "UPDATE disclosure_version SET stock_code = ?, title = ?, " +
        "form_id = ?, fields = ?, fields_error = ?, category = ?, " +
        "category_rules = ? WHERE disclosure_key = ? AND language = 'id'",
      params: [
        ...(yield* fieldColumns(fields)),
        ...(yield* categoryColumns(fields)),
        key,
      ],
    },
  ])
})

// A version a run decides the category of again: an Indonesian one whose
// fields are read, decided under older rules than the run's, or none. The
// index disclosure_version_category_rules has the same terms
// (archive-migrations/0024_disclosure_category.sql). One whose fields aren't
// read yet is the fields backfill's to decide.
// Decision: a disclosure category is decided from its listing alone
// (apps/dashboard/docs/adr/0194-a-disclosure-category-is-decided-from-its-listing-alone.md)
const CATEGORIES_LEFT =
  "language = 'id' AND fields IS NOT NULL AND category_rules < ?"

// Up to `limit` versions decided under older rules, with their titles.
export const olderCategories = Effect.fnUntraced(function* (limit: number) {
  return yield* queryRows(
    Schema.Struct({
      disclosure: DisclosureKey,
      title: Schema.NullOr(Schema.String),
    }),
    {
      sql:
        "SELECT disclosure_key AS disclosure, title FROM disclosure_version " +
        `WHERE ${CATEGORIES_LEFT} LIMIT ?`,
      params: [CATEGORY_RULES, limit],
    }
  )
})

// Records each version's category as decided under the current rules.
export const recordCategories = Effect.fnUntraced(function* (
  decided: ReadonlyArray<{
    readonly disclosure: DisclosureKey
    readonly category: DisclosureCategory
  }>
) {
  yield* runBatches(
    (yield* jsonChunks(
      decided.map(({ disclosure, category }) => [disclosure, category])
    )).map((chunk) => ({
      sql:
        "UPDATE disclosure_version SET category = decided.value->>1, " +
        "category_rules = ? FROM json_each(?) AS decided " +
        "WHERE disclosure_key = decided.value->>0 AND language = 'id'",
      params: [CATEGORY_RULES, chunk],
    }))
  )
})

// How many disclosures a category holds, or Not categorized yet, which no
// category is.
const CategoryCount = Schema.Struct({
  category: CountedCategory,
  disclosures: Schema.Number,
})

// Rows of disclosure_category_count, as the triggers keep them
// (archive-migrations/0032_not_categorized_yet_count.sql).
export const decodeCategoryCounts = decodeRows(CategoryCount)

const DisclosureCategories = Schema.Struct({
  // Each category with any disclosure, the largest first; Uncategorized and
  // Not categorized yet among them.
  categories: Schema.Array(CategoryCount),
  // The versions decided under older rules, which runs decide again.
  olderRules: Schema.Number,
})
export type DisclosureCategories = typeof DisclosureCategories.Type

// The categories' counts as a part of an admin page's read: a row a
// category, and a count of the partial index of versions on older rules,
// none once every one is decided.
export const disclosureCategoriesRead = {
  kinds: [],
  statements: [
    {
      sql:
        "SELECT category, disclosures FROM disclosure_category_count " +
        "WHERE disclosures > 0 ORDER BY disclosures DESC, category",
      params: [],
    },
    {
      sql: `SELECT COUNT(*) AS olderRules FROM disclosure_version WHERE ${CATEGORIES_LEFT}`,
      params: [CATEGORY_RULES],
    },
  ],
  read: ([counts = [], older = []]) =>
    Effect.gen(function* () {
      const [row] = yield* decodeRows(
        Schema.Struct({ olderRules: Schema.Number })
      )(older)
      return DisclosureCategories.make({
        categories: yield* decodeCategoryCounts(counts),
        olderRules: row?.olderRules ?? 0,
      })
    }),
} satisfies PageRead<DisclosureCategories>

// A register report's version: an Indonesian one its category puts there,
// decided under the current rules, so a run never reads one on older rules.
// The index disclosure_version_category_day takes it
// (archive-migrations/0025_parsed_category.sql).
//
// Decision: each parsed category has a parse run of its own
// (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)
const IS_REGISTER_REPORT =
  "language = 'id' AND category = 'register-report' AND category_rules = ?"

// Whether the attachment `a` is a current revision's: no superseded
// revision lists it, or a current one whose paths are read does. A version
// whose paths aren't read yet vouches for none, so an unread English
// version keeps no file the Indonesian revision dropped. A superseded
// revision's attachment stays indexed, and waits as any does, but is no
// longer the disclosure's.
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
export const CURRENT_ATTACHMENT =
  "(NOT EXISTS (SELECT 1 FROM disclosure_revision AS r " +
  "WHERE r.disclosure_key = a.disclosure_key " +
  "AND a.path IN (SELECT value FROM json_each(r.paths))) " +
  "OR EXISTS (SELECT 1 FROM disclosure_version AS c " +
  "WHERE c.disclosure_key = a.disclosure_key " +
  "AND a.path IN (SELECT value FROM json_each(c.paths))))"

// A stored register report's main attachment.
const RegisterReportRow = Schema.Struct({
  disclosure: DisclosureKey,
  // The disclosure day it was published on.
  day: WibDate,
  // As IDX's version has it.
  stockCode: Schema.NullOr(Schema.String),
  title: Schema.String,
  // Its Disclosure category, null until one is decided.
  category: Schema.NullOr(StoredCategory),
  // Its Indonesian version's current revision.
  revision: Revision,
  path: Schema.String,
  objectKey: Schema.String,
})

export interface RegisterReport extends Omit<
  typeof RegisterReportRow.Type,
  "stockCode"
> {
  // Null when IDX names none, or no stock's.
  readonly stockCode: StockCode | null
}

const isStockCode = Schema.is(StockCode)

// A version of another category whose title may be a register report's
// (POSSIBLE_TITLES), decided under the current rules. IDX listed 41 from April
// to November 2026. LIKE takes no index, so this reads every version of the
// days: ~12,000 a month.
//
// Decision: a disclosure version's fields are read from what is stored, and fail no run
// (apps/dashboard/docs/adr/0153-a-disclosure-versions-fields-are-read-from-what-is-stored.md)
const MAY_BE_REGISTER_REPORT =
  "language = 'id' AND category <> 'register-report' AND category_rules = ? " +
  `AND (${POSSIBLE_TITLES["register-report"].map(() => "title LIKE ?").join(" OR ")})`

// The most main attachments one read answers, ~400 bytes each. A month has
// ~1,140.
export const REPORTS_A_PAGE = 500

// The last of a page, which the next comes after.
type PageEnd = Pick<RegisterReport, "disclosure" | "path">

const mainAttachments = Effect.fnUntraced(function* (
  where: string,
  params: ReadonlyArray<SqlValue>,
  after: PageEnd | undefined
) {
  const rows = yield* queryRows(RegisterReportRow, {
    sql:
      "SELECT v.disclosure_key AS disclosure, v.day AS day, " +
      "stock_code AS stockCode, title, category, v.revision AS revision, " +
      "path, " +
      "a.object_key AS objectKey " +
      "FROM disclosure_version AS v JOIN disclosure_attachment AS a " +
      "ON a.disclosure_key = v.disclosure_key " +
      `WHERE ${where} ` +
      "AND a.is_main = 1 AND a.stored_at IS NOT NULL " +
      `AND ${CURRENT_ATTACHMENT} ` +
      "AND (v.disclosure_key, path) > (?, ?) " +
      `ORDER BY v.disclosure_key, path LIMIT ${REPORTS_A_PAGE}`,
    params: [...params, after?.disclosure ?? "", after?.path ?? ""],
  })
  return rows.map((row): RegisterReport => ({
    ...row,
    stockCode: isStockCode(row.stockCode) ? row.stockCode : null,
  }))
})

// A page of the stored main attachments of register reports, corrections
// included, published from day `from` to `through`, in publish order, which
// is their keys'.
export const registerReports = (
  from: WibDate,
  through: WibDate,
  after?: PageEnd
) =>
  mainAttachments(
    `${IS_REGISTER_REPORT} AND v.day BETWEEN ? AND ?`,
    [CATEGORY_RULES, from, through],
    after
  )

// The same of the disclosures that may be register reports under another
// title: only the file's own heading says.
export const otherTitledReports = (
  from: WibDate,
  through: WibDate,
  after?: PageEnd
) =>
  mainAttachments(
    `${MAY_BE_REGISTER_REPORT} AND v.day BETWEEN ? AND ?`,
    [CATEGORY_RULES, ...POSSIBLE_TITLES["register-report"], from, through],
    after
  )

// The first page of the stored main attachments of `disclosures`, whatever
// their titles, in publish order.
export const mainAttachmentsOf = (disclosures: ReadonlyArray<DisclosureKey>) =>
  mainAttachments(
    "v.disclosure_key IN (SELECT value FROM json_each(?)) " +
      "AND language = 'id'",
    [JSON.stringify(disclosures)],
    undefined
  )

// A stored ownership change: its Indonesian version, with a file stored,
// and where its main file is: its current revision's first stored
// attachment, the main one first, then by path, as a read takes them.
const OwnershipChangeRow = Schema.Struct({
  disclosure: DisclosureKey,
  day: WibDate,
  stockCode: Schema.NullOr(Schema.String),
  revision: Revision,
  mainKey: Schema.String,
})

export interface OwnershipChange {
  readonly disclosure: DisclosureKey
  readonly day: WibDate
  // Null when IDX names none, or no stock's.
  readonly stockCode: StockCode | null
  // Its main file's SHA-256; null for a whole copy stored before pointers.
  readonly file: string | null
  // Its Indonesian version's current revision.
  readonly revision: Revision
}

// The stored attachments of `v`'s current revisions.
const STORED_CURRENT =
  "disclosure_attachment AS a WHERE a.disclosure_key = v.disclosure_key " +
  `AND a.stored_at IS NOT NULL AND ${CURRENT_ATTACHMENT}`

// A page of the ownership changes, decided under the current rules,
// published from `from` to `through` with any attachment of its current
// revisions stored and none still waiting to be (each stored or
// unavailable), in publish order, after the disclosure `after`. Read while
// its form still downloads, one would fail on its cover letter and never be
// read again. Every attachment counts, not only a main one: an AKSes form's
// is stored as is_main = 0. A superseded revision's attachment waits apart.
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
export const ownershipChanges = Effect.fnUntraced(function* (
  from: WibDate,
  through: WibDate,
  after?: DisclosureKey
) {
  const rows = yield* queryRows(OwnershipChangeRow, {
    sql:
      "SELECT disclosure_key AS disclosure, day, stock_code AS stockCode, " +
      `revision, (SELECT a.object_key FROM ${STORED_CURRENT} ` +
      "ORDER BY a.is_main IS NOT 1, a.path LIMIT 1) AS mainKey " +
      "FROM disclosure_version AS v WHERE language = 'id' " +
      "AND category = 'ownership-change' AND category_rules = ? " +
      "AND day BETWEEN ? AND ? AND disclosure_key > ? " +
      `AND EXISTS (SELECT 1 FROM ${STORED_CURRENT}) ` +
      "AND NOT EXISTS (SELECT 1 FROM disclosure_attachment AS a " +
      "WHERE a.disclosure_key = v.disclosure_key " +
      "AND a.stored_at IS NULL AND a.unavailable_at IS NULL " +
      `AND ${CURRENT_ATTACHMENT}) ` +
      `ORDER BY disclosure_key LIMIT ${REPORTS_A_PAGE}`,
    params: [CATEGORY_RULES, from, through, after ?? ""],
  })
  return yield* Effect.forEach(rows, ({ mainKey, ...row }) =>
    Effect.map(blobSha256(mainKey), (file): OwnershipChange => ({
      ...row,
      stockCode: isStockCode(row.stockCode) ? row.stockCode : null,
      file,
    }))
  )
})

// A stored attachment of a holders-above-5% list's disclosure, other than its
// main one, KSEI's letter.
const Above5ListRow = Schema.Struct({
  disclosure: DisclosureKey,
  day: WibDate,
  path: Schema.String,
})
export type Above5List = typeof Above5ListRow.Type

// The holders-above-5% lists IDX published as disclosures before its xlsx
// reports, in publish order: ~710 of ~3,900 rows read. A corrected one's
// title goes on past the words, as one's of two lists does. No other
// disclosure has them: the companies' own reports of a holder say `diatas`.
export const above5Lists = queryRows(Above5ListRow, {
  sql:
    "SELECT v.disclosure_key AS disclosure, v.day AS day, a.path AS path " +
    "FROM disclosure_version AS v JOIN disclosure_attachment AS a " +
    "ON a.disclosure_key = v.disclosure_key " +
    "WHERE v.language = 'id' AND v.category = 'shareholder-structure' " +
    "AND v.title LIKE '%Pemegang Saham di atas 5\\% (KSEI)%' ESCAPE '\\' " +
    "AND a.is_main IS NOT 1 AND a.stored_at IS NOT NULL " +
    `AND ${CURRENT_ATTACHMENT} ORDER BY v.disclosure_key, a.path`,
  params: [],
})

// A stored attachment of a disclosure.
const AttachmentRow = Schema.Struct({
  disclosure: DisclosureKey,
  path: Schema.String,
  objectKey: Schema.String,
})

// The stored attachments of `disclosures`' current revisions, each
// disclosure's main one first, then by path.
export const storedAttachmentsOf = (
  disclosures: ReadonlyArray<DisclosureKey>
) =>
  queryRows(AttachmentRow, {
    sql:
      "SELECT disclosure_key AS disclosure, path, object_key AS objectKey " +
      "FROM disclosure_attachment AS a " +
      "WHERE disclosure_key IN (SELECT value FROM json_each(?)) " +
      `AND stored_at IS NOT NULL AND ${CURRENT_ATTACHMENT} ` +
      "ORDER BY disclosure_key, is_main IS NOT 1, path",
    params: [JSON.stringify(disclosures)],
  })

// How many versions of `day` `run` indexed, in either language: read from
// the index, so a retried step counts what its first attempt indexed. A
// version `run` revised is no version added.
export const versionsIndexedBy = Effect.fnUntraced(function* (
  day: WibDate,
  run: RunId
) {
  const [row] = yield* queryRows(Schema.Struct({ added: Schema.Number }), {
    sql:
      "SELECT COUNT(*) AS added FROM disclosure_version " +
      "WHERE day = ? AND run_id = ? AND revision = 1",
    params: [day, run],
  })
  return row?.added ?? 0
})

// How many revisions `run` added: those still current and those a later
// one superseded, each read by its partial index
// (archive-migrations/0035_disclosure_revision.sql).
export const revisionsAddedBy = Effect.fnUntraced(function* (run: RunId) {
  const [row] = yield* queryRows(Schema.Struct({ added: Schema.Number }), {
    sql:
      "SELECT (SELECT COUNT(*) FROM disclosure_version " +
      "WHERE run_id = ?1 AND revision > 1) + (SELECT COUNT(*) " +
      "FROM disclosure_revision WHERE run_id = ?1 AND revision > 1) AS added",
    params: [run],
  })
  return row?.added ?? 0
})

// Records that a run has listed `day` in both languages, comparing each
// version it holds for a revision.
export const recordDayListed = Effect.fnUntraced(function* (
  day: WibDate,
  listedAt: string
) {
  yield* (yield* ArchiveDb).batch([
    {
      sql:
        "INSERT INTO disclosure_day (day, listed_at, revisions_checked_at) " +
        "VALUES (?1, ?2, ?2) ON CONFLICT (day) DO UPDATE SET " +
        "listed_at = excluded.listed_at, " +
        "revisions_checked_at = excluded.revisions_checked_at",
      params: [day, listedAt],
    },
  ])
})

// Records that the pass over the older days has listed `day`, complete,
// for revisions. Its listed_at stays the listing that completed it.
export const recordRevisionsChecked = Effect.fnUntraced(function* (
  day: WibDate,
  checkedAt: string
) {
  yield* (yield* ArchiveDb).batch([
    {
      sql: "UPDATE disclosure_day SET revisions_checked_at = ? WHERE day = ?",
      params: [checkedAt, day],
    },
  ])
})

// Up to `limit` complete days from `from` to before `before` that no run
// has listed for revisions, the newest first.
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
export const uncheckedDays = Effect.fnUntraced(function* (
  from: WibDate,
  before: WibDate,
  limit: number
) {
  const rows = yield* queryRows(Schema.Struct({ day: WibDate }), {
    sql:
      "SELECT day FROM disclosure_day WHERE complete_at IS NOT NULL " +
      "AND revisions_checked_at IS NULL AND day >= ? AND day < ? " +
      "ORDER BY day DESC LIMIT ?",
    params: [from, before, limit],
  })
  return rows.map(({ day }) => day)
})

// An attachment row that waits to be stored: what keeps its day from being
// complete. The one place that says so, for the runs and the coverage alike,
// but for archive-migrations/0014_disclosure_day_reopen_waiting.sql, which
// copies it.
// An unavailable attachment no longer waits.
// Decision: an attachment whose failures span 7 days is unavailable
// (apps/dashboard/docs/adr/0139-an-attachment-failing-for-7-days-is-unavailable.md)
export const WAITING = "stored_at IS NULL AND unavailable_at IS NULL"

// When downloading or storing a waiting attachment first failed, whichever
// came first; null before either. Both are formatIso's, so they compare as
// strings.
export const FIRST_FAILURE =
  "MIN(COALESCE(first_failed_at, storage_first_failed_at), " +
  "COALESCE(storage_first_failed_at, first_failed_at))"

// Rows of the days in a bound JSON array.
const IN_DAYS = "day IN (SELECT value FROM json_each(?))"

// Of the days in a bound JSON array, those complete that an attachment waits
// on again: IDX listed one of their disclosures under another day.
// Decision: a disclosure is keyed by IDX's Id2 without its language
// (apps/dashboard/docs/adr/0136-a-disclosure-is-keyed-by-id2-without-its-language.md)
const REOPEN_DAYS =
  "UPDATE disclosure_day SET complete_at = NULL " +
  `WHERE complete_at IS NOT NULL AND ${IN_DAYS} AND EXISTS (SELECT 1 FROM ` +
  `disclosure_attachment AS a WHERE a.day = disclosure_day.day AND ${WAITING})`

// A disclosure day a run has listed: when it last did, when the day became
// complete, and how many of its attachments wait to be stored.
const ListedDay = Schema.Struct({
  day: WibDate,
  listed_at: Schema.String,
  complete_at: Schema.NullOr(Schema.String),
  waiting: Schema.Number,
})
export type ListedDay = typeof ListedDay.Type

// One row per listed day from `from` on, oldest first: a row a day, ~1,240
// from IDX's first disclosure day to 2026-11-26. Its waiting count reads
// the partial index of waiting attachments, never the stored ones.
const listedDaysStatement = (from: WibDate): Statement => ({
  sql:
    "SELECT day, listed_at, complete_at, (SELECT COUNT(*) FROM " +
    `disclosure_attachment AS a WHERE a.day = d.day AND ${WAITING}) ` +
    "AS waiting FROM disclosure_day AS d WHERE day >= ? ORDER BY day",
  params: [from],
})

const decodeListedDays = decodeRows(ListedDay)

export const listedDays = (from: WibDate) =>
  queryRows(ListedDay, listedDaysStatement(from))

// listedDays as a part of an admin page's read.
export const listedDaysRead = (from: WibDate) =>
  ({
    kinds: [],
    statements: [listedDaysStatement(from)],
    read: ([rows = []]) => decodeListedDays(rows),
  }) satisfies PageRead<ReadonlyArray<ListedDay>>

// The oldest disclosure day the archive holds a version of, or null. MIN
// reads the first entry of the index disclosure_version_day
// (archive-migrations/0005_disclosure_index.sql), not the table.
export const earliestDayRead = {
  kinds: [],
  statements: [
    { sql: "SELECT MIN(day) AS day FROM disclosure_version", params: [] },
  ],
  read: ([rows = []]) =>
    Effect.map(
      decodeRows(Schema.Struct({ day: Schema.NullOr(WibDate) }))(rows),
      ([row]) => row?.day ?? null
    ),
} satisfies PageRead<WibDate | null>

// Records `days` complete at `completeAt`; one already complete keeps its
// instant.
export const recordDaysComplete = Effect.fnUntraced(function* (
  days: ReadonlyArray<WibDate>,
  completeAt: string
) {
  if (days.length === 0) return
  yield* (yield* ArchiveDb).batch([
    {
      sql:
        "UPDATE disclosure_day SET complete_at = ? " +
        `WHERE complete_at IS NULL AND ${IN_DAYS}`,
      params: [completeAt, JSON.stringify(days)],
    },
  ])
})

// An attachment that waits to be stored.
const WaitingAttachment = Schema.Struct({
  disclosure: DisclosureKey,
  path: Schema.String,
})
export type WaitingAttachment = typeof WaitingAttachment.Type

// How a waiting attachment failed before, if it did: its download, or storing
// it. One that failed both ways is the stores': IDX served it, and only a
// failed download ends its tries.
// Decision: a storage failure is recorded apart and never makes an attachment unavailable
// (apps/dashboard/docs/adr/0157-a-storage-failure-never-makes-an-attachment-unavailable.md)
const FAILED_BEFORE =
  "CASE WHEN storage_first_failed_at IS NOT NULL THEN 'storing' " +
  "WHEN first_failed_at IS NOT NULL THEN 'download' END"

// Up to `limits.files` attachments of `recent` and `older` that wait to be
// stored, in the order the two name their days, `recent` first, and within a
// day the newest disclosure's first. Of `older`'s that failed before, only
// the first `limits.retries` of each failure in that order. Those storing
// failed come last: a refusal ends its `files:` step, so they share one with
// as few others as can be.
// Decision: each disclosure run backfills the newest incomplete days with its leftover budget
// (apps/dashboard/docs/adr/0142-disclosure-runs-backfill-the-newest-incomplete-days.md)
export const waitingAttachments = Effect.fnUntraced(function* (
  recent: ReadonlyArray<WibDate>,
  older: ReadonlyArray<WibDate>,
  limits: { readonly files: number; readonly retries: number }
) {
  return yield* queryRows(WaitingAttachment, {
    sql:
      "WITH waiting AS (" +
      // json_each has a `path` column of its own.
      "SELECT listed.key AS at, a.disclosure_key AS disclosure, a.path AS path, " +
      `${FAILED_BEFORE} AS failed ` +
      "FROM json_each(?) AS listed JOIN disclosure_attachment AS a " +
      `ON a.day = listed.value WHERE ${WAITING}), ` +
      "numbered AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY at >= ?, failed " +
      "ORDER BY at, disclosure DESC, path) AS n FROM waiting), " +
      "taken AS (SELECT * FROM numbered " +
      "WHERE at < ? OR failed IS NULL OR n <= ? " +
      "ORDER BY at, disclosure DESC, path LIMIT ?) " +
      "SELECT disclosure, path FROM taken " +
      "ORDER BY failed IS 'storing', at, disclosure DESC, path",
    params: [
      JSON.stringify([...recent, ...older]),
      recent.length,
      recent.length,
      limits.retries,
      limits.files,
    ],
  })
})

// How many waiting attachments of a day failed before, by how (FAILED_BEFORE).
export interface Failed {
  readonly downloads: number
  readonly storings: number
}

// Those of each day; a day with none has no entry. Reads the waiting
// attachments, never the stored ones.
export const failedCounts = Effect.gen(function* () {
  const rows = yield* queryRows(
    Schema.Struct({
      day: WibDate,
      downloads: Schema.Number,
      storings: Schema.Number,
    }),
    {
      sql:
        `SELECT day, COUNT(*) FILTER (WHERE ${FAILED_BEFORE} = 'download') AS downloads, ` +
        `COUNT(*) FILTER (WHERE ${FAILED_BEFORE} = 'storing') AS storings ` +
        `FROM disclosure_attachment WHERE ${WAITING} ` +
        `AND ${FIRST_FAILURE} IS NOT NULL GROUP BY day`,
      params: [],
    }
  )
  return new Map<WibDate, Failed>(
    rows.map(({ day, ...failed }) => [day, failed])
  )
})

// How many attachments of `days` wait to be stored.
export const waitingCount = Effect.fnUntraced(function* (
  days: ReadonlyArray<WibDate>
) {
  const [row] = yield* queryRows(Schema.Struct({ waiting: Schema.Number }), {
    sql:
      "SELECT COUNT(*) AS waiting FROM disclosure_attachment " +
      `WHERE ${WAITING} AND ${IN_DAYS}`,
    params: [JSON.stringify(days)],
  })
  return row?.waiting ?? 0
})

// A row when the attachment is stored, none otherwise.
const storedStatement = (attachment: WaitingAttachment): Statement => ({
  sql:
    "SELECT 1 AS stored FROM disclosure_attachment WHERE disclosure_key = ? " +
    "AND path = ? AND stored_at IS NOT NULL",
  params: [attachment.disclosure, attachment.path],
})

// Whether the attachment is stored already.
export const isAttachmentStored = Effect.fnUntraced(function* (
  attachment: WaitingAttachment
) {
  const rows = yield* queryRows(
    Schema.Struct({ stored: Schema.Number }),
    storedStatement(attachment)
  )
  return rows.length > 0
})

// Records the attachment stored as `file`, unless it is recorded stored
// already: of the writers that store one file at once, the first's record
// stays, as its pointer does. It clears the attachment's failures of both kinds and, as an
// admin may retry an unavailable one, that it was unavailable.
// Decision: a stored disclosure version or attachment is never fetched again
// (apps/dashboard/docs/adr/0137-a-stored-disclosure-is-never-fetched-again.md)
//
// Decision: an attachment whose failures span 7 days is unavailable
// (apps/dashboard/docs/adr/0139-an-attachment-failing-for-7-days-is-unavailable.md)
//
// Decision: a storage failure is recorded apart and never makes an attachment unavailable
// (apps/dashboard/docs/adr/0157-a-storage-failure-never-makes-an-attachment-unavailable.md)
//
// Decision: a disclosure attachment points to its file, stored once by SHA-256
// (apps/dashboard/docs/adr/0187-a-disclosure-attachment-points-to-its-file-stored-once-by-sha-256.md)
export const markAttachmentStored = Effect.fnUntraced(function* (
  attachment: WaitingAttachment,
  storedAt: string,
  { objectKey, bytes }: AttachmentFile
) {
  yield* (yield* ArchiveDb).batch([
    {
      sql:
        "UPDATE disclosure_attachment SET stored_at = ?, object_key = ?, " +
        "bytes = ?, " +
        "first_failed_at = NULL, last_error = NULL, last_status = NULL, " +
        "unavailable_at = NULL, storage_first_failed_at = NULL, " +
        "storage_error = NULL " +
        "WHERE disclosure_key = ? AND path = ? AND stored_at IS NULL",
      params: [
        storedAt,
        objectKey,
        bytes,
        attachment.disclosure,
        attachment.path,
      ],
    },
  ])
})

// An attachment indexed at an object that is no blob: a whole copy stored
// before pointers, a pointer the attachment migration run wrote and couldn't
// index, or, under a row that waits, its own key, which holds nothing unless
// a step stored the file there and failed to index it. The index
// disclosure_attachment_unmoved has the same terms
// (archive-migrations/0013_disclosure_attachment_unmoved.sql).
// Decision: a disclosure attachment points to its file, stored once by SHA-256
// (apps/dashboard/docs/adr/0187-a-disclosure-attachment-points-to-its-file-stored-once-by-sha-256.md)
const UNMOVED = "object_key NOT LIKE 'blobs/%'"

// An attachment the attachment migration run takes up, at `objectKey`:
// stored, or waiting, when `storedAt` is null.
const UnmovedAttachment = Schema.Struct({
  disclosure: DisclosureKey,
  path: Schema.String,
  objectKey: Schema.String,
  storedAt: Schema.NullOr(Schema.String),
})
export type UnmovedAttachment = typeof UnmovedAttachment.Type

// Up to `limit` unmoved attachments after `after`, in key order: a page of
// disclosure_attachment_unmoved.
export const unmovedAttachments = Effect.fnUntraced(function* (
  after: Pick<UnmovedAttachment, "disclosure" | "path"> | undefined,
  limit: number
) {
  return yield* queryRows(UnmovedAttachment, {
    sql:
      "SELECT disclosure_key AS disclosure, path, object_key AS objectKey, " +
      `stored_at AS storedAt FROM disclosure_attachment WHERE ${UNMOVED} ` +
      "AND (disclosure_key, path) > (?, ?) " +
      "ORDER BY disclosure_key, path LIMIT ?",
    params: [after?.disclosure ?? "", after?.path ?? "", limit],
  })
})

// A stored attachment.
export interface StoredAttachment {
  readonly disclosure: DisclosureKey
  readonly path: string
}

// Records a stored attachment's file as moved to `file`, its blob.
export const markAttachmentMoved = Effect.fnUntraced(function* (
  attachment: StoredAttachment,
  { objectKey, bytes }: AttachmentFile
) {
  yield* (yield* ArchiveDb).batch([
    {
      sql:
        "UPDATE disclosure_attachment SET object_key = ?, bytes = ? " +
        "WHERE disclosure_key = ? AND path = ? AND stored_at IS NOT NULL",
      params: [objectKey, bytes, attachment.disclosure, attachment.path],
    },
  ])
})

// The most unavailable attachments the admin page lists, newest first; it
// counts them all.
export const MAX_UNAVAILABLE_SHOWN = 100

// The most bytes the list may take as JSON in the admin page's load: each
// attachment's key, path and last error at their longest (MAX_KEY_LENGTH,
// MAX_PATH_LENGTH, MAX_RUN_ERROR_LENGTH), ~1,750 bytes, ~175 KB in all.
export const MAX_UNAVAILABLE_BYTES = 256 * 1024

const UnavailableAttachment = Schema.Struct({
  disclosure: DisclosureKey,
  path: Schema.String,
  day: WibDate,
  // ISO instants: its first failed download, and the one that made it
  // unavailable.
  firstFailedAt: Schema.String,
  unavailableAt: Schema.String,
  lastError: Schema.String,
  // IDX's answer to its last download; null when that got none.
  lastStatus: Schema.NullOr(Schema.Number),
})

export type UnavailableAttachment = typeof UnavailableAttachment.Type

const UnavailableAttachments = Schema.Struct({
  total: Schema.Number,
  // Those that became unavailable in the last NEWLY_UNAVAILABLE.
  newly: Schema.Number,
  // The newest MAX_UNAVAILABLE_SHOWN.
  attachments: Schema.Array(UnavailableAttachment),
})
export type UnavailableAttachments = typeof UnavailableAttachments.Type

// How long an attachment that became unavailable is a problem (GLOSSARY.md,
// Disclosure status).
const NEWLY_UNAVAILABLE = Duration.days(7)

// IDX's answer that makes an attachment not found (GLOSSARY.md).
export const NOT_FOUND = 404

// When those newly unavailable at `now` became so after. Every instant here is
// formatIso's, so they compare as strings.
const newlyAfter = (now: DateTime.Utc) =>
  DateTime.formatIso(DateTime.subtractDuration(now, NEWLY_UNAVAILABLE))

// Whether it is newly unavailable at `now`, which one not found never is.
// Decision: a not found attachment never asks for attention
// (apps/dashboard/docs/adr/0183-a-not-found-attachment-never-asks-for-attention.md)
export const isNewlyUnavailable = (
  {
    unavailableAt,
    lastStatus,
  }: Pick<UnavailableAttachment, "unavailableAt" | "lastStatus">,
  now: DateTime.Utc
) =>
  Effect.sync(() => lastStatus !== NOT_FOUND && unavailableAt > newlyAfter(now))

// The unavailable attachments as a part of an admin page's read: how many,
// how many newly (none of them not found), and the newest
// MAX_UNAVAILABLE_SHOWN. All read the partial index of unavailable
// attachments, never the ~600k others.
// Decision: a not found attachment never asks for attention
// (apps/dashboard/docs/adr/0183-a-not-found-attachment-never-asks-for-attention.md)
export const unavailableAttachmentsRead = (now: DateTime.Utc) =>
  ({
    kinds: [],
    statements: [
      {
        sql:
          "SELECT COUNT(*) AS total, " +
          "COUNT(*) FILTER (WHERE unavailable_at > ? " +
          "AND last_status IS NOT ?) AS newly " +
          "FROM disclosure_attachment WHERE unavailable_at IS NOT NULL",
        params: [newlyAfter(now), NOT_FOUND],
      },
      {
        sql:
          "SELECT disclosure_key AS disclosure, path, day, " +
          "first_failed_at AS firstFailedAt, unavailable_at AS unavailableAt, " +
          "last_error AS lastError, last_status AS lastStatus " +
          "FROM disclosure_attachment " +
          "WHERE unavailable_at IS NOT NULL " +
          "ORDER BY unavailable_at DESC, disclosure_key, path LIMIT ?",
        params: [MAX_UNAVAILABLE_SHOWN],
      },
    ],
    read: ([totals = [], rows = []]) =>
      Effect.gen(function* () {
        const [row] = yield* decodeRows(
          Schema.Struct({ total: Schema.Number, newly: Schema.Number })
        )(totals)
        return UnavailableAttachments.make({
          total: row?.total ?? 0,
          newly: row?.newly ?? 0,
          attachments: yield* decodeRows(UnavailableAttachment)(rows),
        })
      }),
  }) satisfies PageRead<UnavailableAttachments>

// The attachment as a part of a read: undefined unless the index holds it as
// unavailable.
export const unavailableAttachmentRead = (attachment: WaitingAttachment) =>
  ({
    kinds: [],
    statements: [
      {
        sql:
          "SELECT disclosure_key AS disclosure, path FROM disclosure_attachment " +
          "WHERE disclosure_key = ? AND path = ? " +
          "AND stored_at IS NULL AND unavailable_at IS NOT NULL",
        params: [attachment.disclosure, attachment.path],
      },
    ],
    read: ([rows = []]) =>
      Effect.map(decodeRows(WaitingAttachment)(rows), ([row]) => row),
  }) satisfies PageRead<WaitingAttachment | undefined>

// Records a failed download: when the first was, and the last's message
// and IDX's status, null when IDX didn't answer. A failure
// UNAVAILABLE_AFTER or more after the first makes it unavailable;
// one already unavailable stays so since the first time. A stored
// attachment is left as it is, and answers true: another writer stored the
// file while this one failed, and one batch says so with the record.
// Decision: an attachment whose failures span 7 days is unavailable
// (apps/dashboard/docs/adr/0139-an-attachment-failing-for-7-days-is-unavailable.md)
//
// Decision: a not found attachment never asks for attention
// (apps/dashboard/docs/adr/0183-a-not-found-attachment-never-asks-for-attention.md)
export const markAttachmentFailed = Effect.fnUntraced(function* (
  attachment: WaitingAttachment,
  failedAt: string,
  message: string,
  status: number | null
) {
  // Both instants are formatIso's, so they compare as strings. The CASE
  // reads first_failed_at as it was before this failure.
  const since = DateTime.formatIso(
    DateTime.subtractDuration(DateTime.makeUnsafe(failedAt), UNAVAILABLE_AFTER)
  )
  const [, stored = []] = yield* (yield* ArchiveDb).batch([
    {
      sql:
        "UPDATE disclosure_attachment SET " +
        "first_failed_at = COALESCE(first_failed_at, ?), last_error = ?, " +
        "last_status = ?, unavailable_at = COALESCE(unavailable_at, " +
        "CASE WHEN first_failed_at <= ? THEN ? END) " +
        "WHERE disclosure_key = ? AND path = ? AND stored_at IS NULL",
      params: [
        failedAt,
        message,
        status,
        since,
        failedAt,
        attachment.disclosure,
        attachment.path,
      ],
    },
    storedStatement(attachment),
  ])
  return stored.length > 0
})

// Records that a waiting attachment failed to be stored: when that first
// happened, and the last failure's message. Its failed downloads, and the
// span of them that makes it unavailable, stay as they are.
// Decision: a storage failure is recorded apart and never makes an attachment unavailable
// (apps/dashboard/docs/adr/0157-a-storage-failure-never-makes-an-attachment-unavailable.md)
export const markStorageFailed = Effect.fnUntraced(function* (
  attachment: WaitingAttachment,
  failedAt: string,
  message: string
) {
  yield* (yield* ArchiveDb).batch([
    {
      sql:
        "UPDATE disclosure_attachment SET storage_first_failed_at = " +
        "COALESCE(storage_first_failed_at, ?), storage_error = ? " +
        `WHERE disclosure_key = ? AND path = ? AND ${WAITING}`,
      params: [failedAt, message, attachment.disclosure, attachment.path],
    },
  ])
})

// Records on each of `attachments` that waits with no failure of either kind
// that the step storing it failed with `message`. One whose download failed
// in that step has that failure, and one the bucket refused its own, so
// neither is given the step's.
// Decision: a storage failure is recorded apart and never makes an attachment unavailable
// (apps/dashboard/docs/adr/0157-a-storage-failure-never-makes-an-attachment-unavailable.md)
export const markStepNotStored = Effect.fnUntraced(function* (
  attachments: ReadonlyArray<WaitingAttachment>,
  failedAt: string,
  message: string
) {
  yield* (yield* ArchiveDb).batch(
    attachments.map(({ disclosure, path }) => ({
      sql:
        "UPDATE disclosure_attachment SET storage_first_failed_at = ?, " +
        `storage_error = ? WHERE disclosure_key = ? AND path = ? AND ${WAITING} ` +
        "AND first_failed_at IS NULL AND storage_first_failed_at IS NULL",
      params: [failedAt, message, disclosure, path],
    }))
  )
})
