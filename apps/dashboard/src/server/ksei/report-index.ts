// The KSEI archive's rows in the report index (../archive/report-index.ts):
// written by its run's `report:` steps, healed by its `plan`, read by the
// admin page for its totals, its coverage and the parse coverage.
import { Effect, Schema } from "effect"

import { bothReads, mapRead, type PageRead } from "../archive/page-read.ts"
import { reportIndexOf } from "../archive/report-index.ts"
import { decodeRows } from "../d1.ts"
import { reportKey } from "./keys.ts"
import { KseiReportKind } from "./kind.ts"

export const kseiIndex = reportIndexOf({
  name: "ksei",
  kind: KseiReportKind,
  fileKey: reportKey,
})

// A version of a KSEI report: one stored file.
export const KseiVersion = Schema.Struct({
  kind: KseiReportKind,
  // Its period end, YYYY-MM-DD.
  date: Schema.String,
  sha256: Schema.String,
  // Its archive key.
  key: Schema.String,
  // When its newest record was fetched, an ISO instant.
  archivedAt: Schema.String,
  // Its zip's size.
  bytes: Schema.Number,
})
export type KseiVersion = typeof KseiVersion.Type

// Every version, newest first: by period end, then in the order a parse run
// picks by (`newestVersions`, ../archive/report-index.ts). A file with
// several records is one version. Each is a file and a record of reports/, so
// about MAX_LISTED_OBJECTS / 2 at most (../archive/bucket.ts): a run that
// lists more stores none.
const versions = {
  kinds: [],
  statements: [
    {
      sql:
        "SELECT kind, report_date AS date, sha256, file_key AS key, " +
        "MAX(fetched_at) AS archivedAt, MAX(file_bytes) AS bytes " +
        "FROM archived_report WHERE archive = ? " +
        "GROUP BY kind, report_date, sha256, file_key " +
        "ORDER BY report_date DESC, archivedAt DESC, sha256",
      params: [kseiIndex.name],
    },
  ],
  read: ([rows = []]) => decodeRows(KseiVersion)(rows),
} satisfies PageRead<ReadonlyArray<KseiVersion>>

// The archive's totals, and its versions.
export const kseiReportIndex = mapRead(
  bothReads(kseiIndex.kindTotals, versions),
  ([kinds, archived]) =>
    Effect.succeed({
      totals: {
        // Period ends held, each once per kind.
        reports: kinds.reduce((sum, { dates }) => sum + dates, 0),
        // Every object under reports/: files and their records.
        bytes: kinds.reduce((sum, { bytes }) => sum + bytes, 0),
      },
      versions: archived,
    })
)
