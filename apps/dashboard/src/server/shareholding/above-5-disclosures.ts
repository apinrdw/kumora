// The days IDX published its holders-above-5% list as a PDF, before its xlsx
// reports (29 May 2026 on): each a disclosure titled `Pemegang Saham di atas
// 5% (KSEI)`, from 7 Dec 2023, KSEI's letter its main attachment and the list
// another. The above-5% parse run (above-5-parse.ts) reads each new file's
// own title for its trading day, since a list was published one to twelve
// days after it, then parses a day from its PDF where the shareholding
// archive holds no report of it. Issue apinrdw/kumora#1175.
// Decision: the above-5% list is read from its PDF before the xlsx reports
// (apps/dashboard/docs/adr/0202-the-above-5-list-is-read-from-its-pdf-before-the-xlsx-reports.md)
import type { WorkflowSteps } from "@workspace/server"
import { Context, DateTime, Effect, Layer, Schema } from "effect"

import type { ArchiveDb } from "../archive/archive-db.ts"
import { ArchiveBucket } from "../archive/bucket.ts"
import { sha256Hex } from "../archive/hash.ts"
import type { NewestVersion } from "../archive/report-index.ts"
import { ParseFailure, runError } from "../archive/run.ts"
import { decodeRows, jsonChunks, type SqlValue } from "../d1.ts"
import { readFile } from "../disclosures/attachment-file.ts"
import {
  type Above5List,
  above5Lists,
} from "../disclosures/disclosure-index.ts"
import { attachmentKey, DisclosureKey } from "../disclosures/key.ts"
import {
  ABOVE_5_PDF,
  ABOVE_5_PDF_VERSION,
  Above5PdfUnreadable,
  above5PdfDay,
} from "../holdings/above-5-pdf.ts"
import { HoldingsDb } from "../holdings/db.ts"
import type { OtherReports } from "../holdings/parse-steps.ts"
import { tooLarge } from "../holdings/pdf.ts"

// The disclosure archive's bucket, beside the shareholding archive's, which
// the run reads as its ArchiveBucket.
class DisclosureBucket extends Context.Service<
  DisclosureBucket,
  Context.Service.Shape<typeof ArchiveBucket>
>()("dashboard/shareholding/DisclosureBucket") {}

// `bucket`, the disclosure archive's, as that service.
export const disclosureBucketOf = <R>(
  bucket: Layer.Layer<ArchiveBucket, never, R>
) =>
  Layer.effect(DisclosureBucket, Effect.service(ArchiveBucket)).pipe(
    Layer.provide(bucket)
  )

// Files a `date:` step reads, one at a time: each at most
// ABOVE_5_PDF.maxBytes, and ~0.1 s of CPU against a step's 30.
const FILES_PER_STEP = 10

// The bytes of a list's file; undefined when the bucket doesn't hold it.
const readList = Effect.fnUntraced(function* ({
  disclosure,
  path,
}: Above5List) {
  const message = yield* tooLarge(ABOVE_5_PDF.maxBytes)
  return yield* readFile(
    yield* attachmentKey(disclosure, path),
    ABOVE_5_PDF.maxBytes,
    () => new Above5PdfUnreadable({ message })
  ).pipe(
    Effect.provideServiceEffect(ArchiveBucket, Effect.service(DisclosureBucket))
  )
})

const ReadRow = Schema.Struct({
  disclosure_key: DisclosureKey,
  path: Schema.String,
})

const FORGET =
  "DELETE FROM above_5_disclosure WHERE (disclosure_key, path) IN " +
  "(SELECT value->>0, value->>1 FROM json_each(?))"

// The stored lists whose day this version of the reader hasn't read, in
// publish order. A file read before that is no list any more, as when a
// revision of its disclosure replaced it, is forgotten; a day parsed from it
// alone keeps its holders. None of the 576 disclosures of the list had been
// revised by 27 Dec 2026.
const unread = Effect.gen(function* () {
  const db = yield* HoldingsDb
  const [rows = []] = yield* db.batch([
    {
      sql: "SELECT disclosure_key, path, reader_version FROM above_5_disclosure",
      params: [],
    },
  ])
  const read = new Map(
    (yield* decodeRows(
      Schema.Struct({ ...ReadRow.fields, reader_version: Schema.Number })
    )(rows)).map((row) => [
      JSON.stringify([row.disclosure_key, row.path]),
      row.reader_version,
    ])
  )
  const lists = (yield* above5Lists).map((list) => ({
    list,
    key: JSON.stringify([list.disclosure, list.path]),
  }))
  const listed = new Set(lists.map(({ key }) => key))
  const gone = [...read.keys()].filter((key) => !listed.has(key))
  if (gone.length > 0)
    yield* db.batch([{ sql: FORGET, params: [`[${gone.join(",")}]`] }])
  return lists
    .filter(({ key }) => read.get(key) !== ABOVE_5_PDF_VERSION)
    .map(({ list }) => list)
})

const COLUMNS = [
  "disclosure_key",
  "path",
  "sha256",
  "reader_version",
  "data_date",
  "message",
  "read_at",
] as const

const UPSERT =
  `INSERT INTO above_5_disclosure (${COLUMNS.join(", ")}) ` +
  `SELECT ${COLUMNS.map((_, index) => `value->>${index}`).join(", ")} ` +
  "FROM json_each(?) WHERE true " +
  "ON CONFLICT (disclosure_key, path) DO UPDATE SET " +
  COLUMNS.slice(2)
    .map((column) => `${column} = excluded.${column}`)
    .join(", ")

// What a list's file says of its day: the day, or why it names none, with the
// file's SHA-256, empty for one too large to read; null when the bucket
// doesn't hold it.
const dayOf = Effect.fnUntraced(
  function* (list: Above5List) {
    const bytes = yield* readList(list)
    if (bytes === undefined) return null
    const sha256 = yield* sha256Hex(bytes)
    return yield* above5PdfDay(bytes).pipe(
      Effect.map((day) => ({ sha256, day, reason: null })),
      Effect.catch(({ message }) =>
        Effect.succeed({ sha256, day: null, reason: message })
      )
    )
  },
  Effect.catchTag("Above5PdfUnreadable", ({ message }) =>
    Effect.succeed({ sha256: "", day: null, reason: message })
  )
)

// Reads the day each of `lists` names and records it, or why it has none; one
// whose file isn't there is left to the next run. The lists with no day are
// failures by their disclosure's key, not a date: no parse coverage cell can
// show them, and the day they were published may be another list's.
const readDays = Effect.fnUntraced(function* (
  lists: ReadonlyArray<Above5List>
) {
  const rows: Array<ReadonlyArray<SqlValue>> = []
  const failures: Array<typeof ParseFailure.Type> = []
  for (const list of lists) {
    const read = yield* dayOf(list)
    if (read !== null)
      rows.push([
        list.disclosure,
        list.path,
        read.sha256,
        ABOVE_5_PDF_VERSION,
        read.day,
        read.reason,
        DateTime.formatIso(yield* DateTime.now),
      ])
    const reason =
      read === null ? "the disclosure archive has no such file" : read.reason
    if (reason !== null)
      failures.push(
        ParseFailure.make({
          date: list.disclosure,
          message: yield* runError(`The list names no trading day: ${reason}`),
        })
      )
  }
  if (rows.length > 0)
    yield* (yield* HoldingsDb).batch(
      (yield* jsonChunks(rows)).map((chunk) => ({
        sql: UPSERT,
        params: [chunk],
      }))
    )
  return failures
})

// `disclosures`, which picks the lists not read yet, then a `date:` step per
// FILES_PER_STEP of them. A step that fails leaves its files to the next run.
const prepare = Effect.fnUntraced(function* (
  steps: WorkflowSteps<ArchiveDb | HoldingsDb | DisclosureBucket>
) {
  const lists = yield* steps.do("disclosures", unread)
  const failures: Array<typeof ParseFailure.Type> = []
  for (let start = 0; start < lists.length; start += FILES_PER_STEP) {
    const some = lists.slice(start, start + FILES_PER_STEP)
    failures.push(
      ...(yield* steps
        .do(`date:${start / FILES_PER_STEP + 1}`, readDays(some))
        .pipe(
          Effect.catch(({ message }) =>
            Effect.map(runError(message), (reason) => [
              ParseFailure.make({
                date: some[0]?.disclosure ?? "",
                message: `The days of this list and the ${some.length - 1} after it weren't read: ${reason}`,
              }),
            ])
          )
        ))
    )
  }
  return failures
})

const NewestRow = Schema.Struct({ date: Schema.String, sha256: Schema.String })

// Each day a list names, oldest first, with the file of the one published
// last: a disclosure's key starts with when it was.
const newest = Effect.gen(function* () {
  const [rows = []] = yield* (yield* HoldingsDb).batch([
    {
      sql:
        "SELECT data_date AS date, sha256 FROM (SELECT data_date, sha256, " +
        "ROW_NUMBER() OVER (PARTITION BY data_date " +
        "ORDER BY disclosure_key DESC, path DESC) AS nth " +
        "FROM above_5_disclosure WHERE data_date IS NOT NULL) " +
        "WHERE nth = 1 ORDER BY date",
      params: [],
    },
  ])
  return (yield* decodeRows(NewestRow)(
    rows
  )) satisfies ReadonlyArray<NewestVersion>
})

const bytesOf = Effect.fnUntraced(function* (date: string, sha256: string) {
  const [rows = []] = yield* (yield* HoldingsDb).batch([
    {
      sql:
        "SELECT disclosure_key, path FROM above_5_disclosure " +
        "WHERE data_date = ? AND sha256 = ? LIMIT 1",
      params: [date, sha256],
    },
  ])
  const [row] = yield* decodeRows(ReadRow)(rows)
  if (row === undefined) return undefined
  return yield* readList({ disclosure: row.disclosure_key, path: row.path })
})

// The PDFs, as the above-5% parse run takes them beside its archive's
// reports.
export const above5Disclosures: OtherReports<DisclosureBucket> = {
  prepare,
  newest,
  bytes: bytesOf,
}
