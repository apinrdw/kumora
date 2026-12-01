// Seeds disclosure runs and the disclosure index into the Test stage's
// ArchiveDb, as a start and its run's steps would write them.
import type { DisclosureRunResult } from "../../dashboard/src/server/disclosures/run-result.ts"
import { putObject } from "./archive-bucket"
import { replaceTables, writeTo } from "./local-d1"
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

/** Empties the disclosure index and the disclosure runs. */
export function emptyDisclosures() {
  replaceTables(
    "ArchiveDb",
    ["disclosure_attachment", "disclosure_version", "disclosure_day"],
    (db) => {
      db.prepare("DELETE FROM run WHERE archive = 'disclosure'").run()
    }
  )
}

/**
 * The whole history as a backfill leaves it once done: every day from IDX's
 * first to `today` listed, the older ones complete, and a disclosure of the
 * first.
 */
export function seedDisclosureHistory(today: string) {
  writeTo("ArchiveDb", (db) => {
    db.prepare(
      "WITH RECURSIVE days(day) AS (SELECT '2023-07-03' UNION ALL " +
        "SELECT date(day, '+1 day') FROM days WHERE day < ?) " +
        "INSERT OR REPLACE INTO disclosure_day (day, listed_at, complete_at) " +
        "SELECT day, day || 'T20:00:00.000Z', " +
        "CASE WHEN day < date(?, '-6 days') THEN day || 'T20:00:00.000Z' END FROM days"
    ).run(today, today)
    db.prepare(
      "INSERT OR REPLACE INTO disclosure_version " +
        "(disclosure_key, language, day, object_key, stored_at) VALUES " +
        "('20230703090000-E2E/0', 'id', '2023-07-03', 'disclosures/e2e-0/id.json', '2023-07-03T20:00:00.000Z')"
    ).run()
  })
}

/** Records that the waiting attachments of `day` failed to download since
 * `firstFailedAt`. */
export function seedFailedDownloads(day: string, firstFailedAt: string) {
  writeTo("ArchiveDb", (db) => {
    db.prepare(
      "UPDATE disclosure_attachment SET first_failed_at = ?, " +
        "last_error = 'IDX answered 404' " +
        "WHERE day = ? AND stored_at IS NULL AND unavailable_at IS NULL"
    ).run(firstFailedAt, day)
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

/**
 * The attachment's object in the disclosure bucket, as a try that wrote it
 * and failed to index it leaves it: the next try stores it without asking
 * IDX.
 */
export async function seedAttachmentObject(disclosure: string, path: string) {
  await putObject(
    "DisclosureArchiveBucket",
    `disclosures/${encodeURIComponent(disclosure)}/files${path}`,
    "%PDF-1.4 e2e",
    "application/pdf"
  )
}

/** Writes the run's row as the last run. */
export async function seedLatestDisclosureRun(run: SeededDisclosureRun) {
  seedRunRow("disclosure", "archive", run, { latest: true })
}
