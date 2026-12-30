// Seeds the Test stage's KSEI archive bucket (archive-bucket.ts), and the
// report index and runs in its ArchiveDb, as a KSEI archive run would.
import * as Effect from "effect/Effect"
import { readFileSync } from "node:fs"

import { sha256Hex } from "../../dashboard/src/server/archive/hash.ts"
import { KSEI_PARSER_VERSION } from "../../dashboard/src/server/holdings/ksei.ts"
import { recordKey, reportKey } from "../../dashboard/src/server/ksei/keys.ts"

import type { ParseRunResult } from "../../dashboard/src/server/holdings/parse-run-result.ts"
import type { KseiRunResult } from "../../dashboard/src/server/ksei/run-result.ts"
import { writeTo } from "./local-d1"
import { seedSizedReport, storeIndexedReport } from "./report-index"
import { seedRunRow } from "./runs"

/** A KSEI archive run's result, as its ArchiveDb row holds it. */
export type SeededKseiRun = typeof KseiRunResult.Encoded

/**
 * Writes the run's row and leaves the last run alone, so it can run beside
 * the specs that make their own run the last.
 */
export async function seedKseiRun(run: SeededKseiRun) {
  seedRunRow("ksei", "archive", run, { latest: false })
}

/** Writes the run's row as the last run. */
export async function seedLatestKseiRun(run: SeededKseiRun) {
  seedRunRow("ksei", "archive", run, { latest: true })
}

// When the KSEI seeds' records were fetched, as their keys say.
const FETCHED_AT = "2026-11-14T03:00:00.000Z"

/**
 * Stores a KSEI report under `reports/<kind>/<period end>/` as a run would:
 * `bytes` bytes of zip, then its record.
 */
export async function seedKseiReport(
  prefix: string,
  hash: string,
  bytes: number
) {
  await seedSizedReport("ksei", {
    prefix,
    hash,
    bytes,
    extension: "zip",
    contentType: "application/zip",
    fetchedAt: FETCHED_AT,
  })
}

/**
 * Stores one of the dashboard's trimmed Kepemilikan Efek fixtures
 * (apps/dashboard/tests/server/ksei/fixtures/), such as
 * `BalanceposEfek20261030.zip`, as a KSEI archive run would: the zip under
 * its SHA-256, then a record whose key the KSEI parse run reads. `filename`,
 * whose period end it is stored under, is the fixture's own unless given.
 * Returns the stored version.
 */
export async function seedKseiHoldingsFixture(
  fixture: string,
  filename = fixture
) {
  const bytes = new Uint8Array(
    readFileSync(
      new URL(
        `../../dashboard/tests/server/ksei/fixtures/${fixture}`,
        import.meta.url
      )
    )
  )
  const [, year, month, day] = /(\d{4})(\d{2})(\d{2})/.exec(filename) ?? []
  const periodEnd = `${year}-${month}-${day}`
  const keys = await Effect.runPromise(
    Effect.gen(function* () {
      const sha256 = yield* sha256Hex(bytes)
      return {
        sha256,
        report: yield* reportKey("securities-holdings", periodEnd, sha256),
        record: yield* recordKey(
          "securities-holdings",
          periodEnd,
          sha256,
          FETCHED_AT,
          { filename, etag: null }
        ),
      }
    })
  )
  await storeIndexedReport("ksei", {
    kind: "securities-holdings",
    reportDate: periodEnd,
    sha256: keys.sha256,
    fetchedAt: FETCHED_AT,
    fileKey: keys.report,
    file: bytes,
    contentType: "application/zip",
    recordKey: keys.record,
    record: JSON.stringify({ filename, sha256: keys.sha256 }),
  })
  return { periodEnd, sha256: keys.sha256 }
}

/**
 * Leaves the stored version of a holdings report as a scheduled KSEI parse
 * run does whose parser, at today's version, rejected it for `message`, and
 * makes that run the last one.
 */
export function seedRejectedKseiHoldings(
  {
    periodEnd,
    sha256,
  }: { readonly periodEnd: string; readonly sha256: string },
  message: string
) {
  const run: typeof ParseRunResult.Encoded = {
    id: "cron-2026-11-14",
    trigger: "cron",
    startedAt: "2026-11-14T04:00:00.000Z",
    finishedAt: "2026-11-14T04:00:20.000Z",
    outcome: "partial",
    monthsParsed: 0,
    parseFailures: [{ date: periodEnd, message }],
    error: null,
  }
  writeTo("HoldingsDb", (db) => {
    db.prepare(
      "INSERT OR REPLACE INTO unparsed_month (month_table, date, sha256, " +
        "parser_version, outcome, message, run, read_at) " +
        "VALUES ('ksei_month', ?, ?, ?, 'rejected', ?, ?, ?)"
    ).run(
      periodEnd,
      sha256,
      KSEI_PARSER_VERSION,
      message,
      run.id,
      run.startedAt
    )
  })
  seedRunRow("ksei", "parse-securities-holdings", run, { latest: true })
}
