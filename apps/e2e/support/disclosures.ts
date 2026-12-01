// Seeds disclosure runs and the disclosure index into the Test stage's
// ArchiveDb, as a start and its run's steps would write them.
import { readFileSync } from "node:fs"

import type { DisclosureRunResult } from "../../dashboard/src/server/disclosures/run-result.ts"
import { putObject } from "./archive-bucket"
import { writeTo } from "./local-d1"
import { seedRunRow } from "./runs"

/** A disclosure run's result, as its ArchiveDb row holds it. */
export type SeededDisclosureRun = typeof DisclosureRunResult.Encoded

/**
 * Writes the run's row and leaves the last run alone, so it can run beside
 * the specs that make their own run the last.
 */
export async function seedDisclosureRun(run: SeededDisclosureRun) {
  seedRunRow("disclosure", "archive", run, { latest: false })
}

/**
 * A disclosure day as a run leaves it, listed after it ended: complete or
 * not, with one disclosure whose Indonesian version lists `stored` stored
 * attachments and `waiting` waiting ones.
 */
export function seedDisclosureDay(
  day: string,
  {
    complete,
    stored,
    waiting,
  }: {
    readonly complete: boolean
    readonly stored: number
    readonly waiting: number
  }
) {
  const at = `${day}T20:00:00.000Z`
  const key = `${day.replaceAll("-", "")}090000-E2E/1`
  writeTo("ArchiveDb", (db) => {
    db.prepare(
      "INSERT OR REPLACE INTO disclosure_day (day, listed_at, complete_at) VALUES (?, ?, ?)"
    ).run(day, at, complete ? at : null)
    db.prepare(
      "INSERT OR REPLACE INTO disclosure_version " +
        "(disclosure_key, language, day, object_key, stored_at) VALUES (?, 'id', ?, ?, ?)"
    ).run(key, day, `disclosures/${encodeURIComponent(key)}/id.json`, at)
    for (let n = 0; n < stored + waiting; n++) {
      const path = `/StaticData/e2e/${n}.pdf`
      db.prepare(
        "INSERT OR REPLACE INTO disclosure_attachment " +
          "(disclosure_key, path, day, object_key, stored_at, bytes) VALUES (?, ?, ?, ?, ?, ?)"
      ).run(
        key,
        path,
        day,
        `disclosures/${encodeURIComponent(key)}/files${path}`,
        n < stored ? at : null,
        n < stored ? 1000 : null
      )
    }
  })
}

/**
 * An attachment of `disclosure` a run recorded unavailable at
 * `unavailableAt`, a week after its first failure.
 */
export function seedUnavailableAttachment(
  disclosure: string,
  path: string,
  unavailableAt: string
) {
  const day = `${disclosure.slice(0, 4)}-${disclosure.slice(4, 6)}-${disclosure.slice(6, 8)}`
  const firstFailedAt = new Date(
    Date.parse(unavailableAt) - 7 * 86_400_000
  ).toISOString()
  writeTo("ArchiveDb", (db) => {
    db.prepare(
      "INSERT OR REPLACE INTO disclosure_attachment " +
        "(disclosure_key, path, day, object_key, first_failed_at, last_error, unavailable_at) " +
        "VALUES (?, ?, ?, ?, ?, 'IDX answered 404', ?)"
    ).run(
      disclosure,
      path,
      day,
      `disclosures/${encodeURIComponent(disclosure)}/files${path}`,
      firstFailedAt,
      unavailableAt
    )
  })
}

/** Writes the run's row as the last run. */
export async function seedLatestDisclosureRun(run: SeededDisclosureRun) {
  seedRunRow("disclosure", "archive", run, { latest: true })
}

/**
 * One of the dashboard's trimmed register reports
 * (apps/dashboard/tests/server/register-reports/fixtures/), `emas-2026-10`.
 */
export const registerReportFixture = (name: string) =>
  new Uint8Array(
    readFileSync(
      new URL(
        `../../dashboard/tests/server/register-reports/fixtures/${name}.pdf`,
        import.meta.url
      )
    )
  )

/**
 * Archives `stock`'s register report as a disclosure run would: its PDF, then
 * the disclosure published at `stamp` (YYYYMMDDHHmmss, WIB), whose main
 * attachment it is. A parse run reads it.
 */
export async function seedRegisterReport(
  stock: string,
  stamp: string,
  pdf: Uint8Array<ArrayBuffer>
) {
  const key = `${stamp}-E2E/LBRE/${stock}`
  const day = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`
  const at = `${day}T20:00:00.000Z`
  const path = `/StaticData/e2e/${stock.toLowerCase()}-${stamp}.pdf`
  const prefix = `disclosures/${encodeURIComponent(key)}/`
  const file = `${prefix}files${path}`
  await putObject("DisclosureArchiveBucket", file, pdf, "application/pdf")
  writeTo("ArchiveDb", (db) => {
    db.prepare(
      "INSERT OR REPLACE INTO disclosure_version (disclosure_key, language, " +
        "day, object_key, stored_at, stock_code, title, form_id, fields) " +
        "VALUES (?, 'id', ?, ?, ?, ?, " +
        "'Laporan Bulanan Registrasi Pemegang Efek', '10000', 'read')"
    ).run(key, day, `${prefix}id.json`, at, stock)
    db.prepare(
      "INSERT OR REPLACE INTO disclosure_attachment (disclosure_key, path, " +
        "day, object_key, stored_at, bytes, is_main) " +
        "VALUES (?, ?, ?, ?, ?, ?, 1)"
    ).run(key, path, day, file, at, pdf.length)
  })
}
