// Seeds disclosure runs and the disclosure index into the Test stage's
// ArchiveDb, as a start and its run's steps would write them.
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"

import { WibDate } from "@workspace/relay"
import { Duration, Effect } from "effect"

import {
  disclosureDayOf,
  FIRST_DISCLOSURE_DAY,
  recentFromOn,
  UNAVAILABLE_AFTER,
} from "../../dashboard/src/server/disclosures/disclosure-day.ts"
import {
  attachmentKey,
  DisclosureKey,
  versionKey,
} from "../../dashboard/src/server/disclosures/key.ts"
import { BLOBS_PREFIX } from "../../dashboard/src/server/archive/bucket.ts"
import { CATEGORY_RULES } from "../../dashboard/src/server/disclosures/disclosure-category.ts"
import { REGISTER_REPORT_TITLE } from "../../dashboard/src/server/disclosures/register-report-title.ts"
import type { DisclosureRunResult } from "../../dashboard/src/server/disclosures/run-result.ts"
import { OWNERSHIP_PARSER_VERSION } from "../../dashboard/src/server/ownership-changes/version.ts"
import { putObject } from "./archive-bucket"
import { replaceTables, writeTo } from "./local-d1"
import { seedRunRow } from "./runs"

/** A disclosure run's result, as its ArchiveDb row holds it. */
export type SeededDisclosureRun = typeof DisclosureRunResult.Encoded

/**
 * Writes the run's row and leaves the last run alone, so the status stays
 * what the test that seeded the last run made it.
 */
export async function seedDisclosureRun(run: SeededDisclosureRun) {
  seedRunRow("disclosure", "archive", run, { latest: false })
}

// Where the archive keeps the Indonesian version of `disclosure`, and its
// attachment at `path`.
const versionObject = (disclosure: string) =>
  Effect.runSync(versionKey(DisclosureKey.make(disclosure), "id"))
const attachmentObject = (disclosure: string, path: string) =>
  Effect.runSync(attachmentKey(DisclosureKey.make(disclosure), path))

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
    ).run(key, day, versionObject(key), at)
    for (let n = 0; n < stored + waiting; n++) {
      const path = `/StaticData/e2e/${n}.pdf`
      db.prepare(
        "INSERT OR REPLACE INTO disclosure_attachment " +
          "(disclosure_key, path, day, object_key, stored_at, bytes) VALUES (?, ?, ?, ?, ?, ?)"
      ).run(
        key,
        path,
        day,
        attachmentObject(key, path),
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
    [
      "disclosure_attachment",
      "disclosure_revision",
      "disclosure_version",
      "disclosure_day",
    ],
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
  const first = FIRST_DISCLOSURE_DAY
  const recentFrom = Effect.runSync(recentFromOn(WibDate.make(today)))
  const key = `${first.replaceAll("-", "")}090000-E2E/0`
  writeTo("ArchiveDb", (db) => {
    db.prepare(
      "WITH RECURSIVE days(day) AS (SELECT ? UNION ALL " +
        "SELECT date(day, '+1 day') FROM days WHERE day < ?) " +
        "INSERT OR REPLACE INTO disclosure_day (day, listed_at, complete_at) " +
        "SELECT day, day || 'T20:00:00.000Z', " +
        "CASE WHEN day < ? THEN day || 'T20:00:00.000Z' END FROM days"
    ).run(first, today, recentFrom)
    db.prepare(
      "INSERT OR REPLACE INTO disclosure_version " +
        "(disclosure_key, language, day, object_key, stored_at) VALUES (?, 'id', ?, ?, ?)"
    ).run(key, first, versionObject(key), `${first}T20:00:00.000Z`)
  })
}

/**
 * Stores `count` ownership changes of `day` as a disclosure run decides them,
 * a disclosure of it whose English version alone is stored, and one whose
 * Indonesian version is not categorized yet.
 */
export function seedCategorizedDisclosures(day: string, count: number) {
  const stamp = `${day.replaceAll("-", "")}100000`
  const at = `${day}T20:00:00.000Z`
  writeTo("ArchiveDb", (db) => {
    const version = db.prepare(
      "INSERT OR IGNORE INTO disclosure_version (disclosure_key, language, " +
        "day, object_key, stored_at, title, fields, category, category_rules) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    for (let n = 0; n < count; n++) {
      const key = `${stamp}-E2E/OC/${n}`
      version.run(
        key,
        "id",
        day,
        versionObject(key),
        at,
        "Laporan Kepemilikan Saham",
        "read",
        "ownership-change",
        CATEGORY_RULES
      )
    }
    const english = `${stamp}-E2E/EN/0`
    version.run(
      english,
      "en",
      day,
      versionObject(english),
      at,
      null,
      null,
      null,
      0
    )
    // An Indonesian version stored before its title is read: Not
    // categorized yet, apart from Uncategorized.
    const notCategorizedYet = `${stamp}-E2E/NC/0`
    version.run(
      notCategorizedYet,
      "id",
      day,
      versionObject(notCategorizedYet),
      at,
      null,
      null,
      null,
      0
    )
  })
}

/** A disclosure as the Disclosure list shows it. */
export interface ListedDisclosure {
  readonly key: string
  // Its English version alone, when set.
  readonly englishOnly?: boolean
  readonly stockCode?: string
  // Unset: its fields aren't read yet.
  readonly title?: string
  // Null: Not categorized yet.
  readonly category?: string | null
  // Decided under the rules before the current ones.
  readonly olderRules?: boolean
  // Its current revision's attachments.
  readonly attachments?: ReadonlyArray<ListedAttachment>
  // Its Indonesian version's revisions before the current one, oldest
  // first: unset, it was never revised.
  readonly revisions?: ReadonlyArray<{
    readonly title: string
    readonly attachments: ReadonlyArray<ListedAttachment>
  }>
}

interface ListedAttachment {
  readonly path: string
  readonly main?: boolean
  // Unset: it waits, never failed.
  readonly stored?: boolean
}

/** Stores each disclosure's version and attachments as runs leave them. */
export function seedListedDisclosures(
  disclosures: ReadonlyArray<ListedDisclosure>
) {
  writeTo("ArchiveDb", (db) => {
    const version = db.prepare(
      "INSERT OR REPLACE INTO disclosure_version (disclosure_key, language, " +
        "day, object_key, stored_at, stock_code, title, fields, category, " +
        "category_rules, revision, paths) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    const attachment = db.prepare(
      "INSERT OR REPLACE INTO disclosure_attachment (disclosure_key, path, " +
        "day, object_key, is_main, stored_at, bytes) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
    const revision = db.prepare(
      "INSERT OR REPLACE INTO disclosure_revision (disclosure_key, " +
        "language, revision, object_key, stored_at, run_id, title, paths, " +
        "digest, superseded_at) VALUES (?, 'id', ?, ?, ?, NULL, ?, ?, ?, ?)"
    )
    for (const each of disclosures) {
      const day = `${each.key.slice(0, 4)}-${each.key.slice(4, 6)}-${each.key.slice(6, 8)}`
      const at = `${day}T20:00:00.000Z`
      const category = each.category === undefined ? null : each.category
      if (each.englishOnly === true)
        version.run(
          each.key,
          "en",
          day,
          versionObject(each.key),
          at,
          null,
          null,
          null,
          null,
          0,
          1,
          null
        )
      else
        version.run(
          each.key,
          "id",
          day,
          versionObject(each.key),
          at,
          each.stockCode ?? null,
          each.title ?? null,
          each.title === undefined ? null : "read",
          category,
          category === null
            ? 0
            : each.olderRules === true
              ? CATEGORY_RULES - 1
              : CATEGORY_RULES,
          (each.revisions?.length ?? 0) + 1,
          each.revisions === undefined
            ? null
            : JSON.stringify(
                (each.attachments ?? []).map(({ path }) => path).sort()
              )
        )
      for (const [index, earlier] of (each.revisions ?? []).entries()) {
        revision.run(
          each.key,
          index + 1,
          versionObject(each.key),
          at,
          earlier.title,
          JSON.stringify(earlier.attachments.map(({ path }) => path).sort()),
          `digest of revision ${index + 1}`,
          at
        )
        for (const { path, main, stored } of earlier.attachments)
          attachment.run(
            each.key,
            path,
            day,
            attachmentObject(each.key, path),
            main === undefined ? null : Number(main),
            stored === true ? at : null,
            stored === true ? 1000 : null
          )
      }
      for (const { path, main, stored } of each.attachments ?? [])
        attachment.run(
          each.key,
          path,
          day,
          attachmentObject(each.key, path),
          main === undefined ? null : Number(main),
          stored === true ? at : null,
          stored === true ? 1000 : null
        )
    }
  })
}

/** Makes `costTicks` (1e-10 USD each) Workers AI's whole spend, all of it on the WIB
 * day of now, in one answer. */
export function replaceWorkersAiSpend(costTicks: number) {
  const now = new Date()
  writeTo("ArchiveDb", (db) => {
    db.prepare("DELETE FROM ai_spend").run()
    db.prepare(
      "INSERT INTO ai_spend (day, spent_at, disclosure_key, path, " +
        "parser_version, cost_ticks) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(
      // The WIB date: UTC+7.
      new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10),
      now.toISOString(),
      "20261124101500-E2E/AI",
      "/StaticData/e2e.pdf",
      OWNERSHIP_PARSER_VERSION,
      costTicks
    )
  })
}

/** Records that the waiting attachments of `day` failed to download since
 * `firstFailedAt`, IDX last answering `status`. */
export function seedFailedDownloads(
  day: string,
  firstFailedAt: string,
  status = 503
) {
  writeTo("ArchiveDb", (db) => {
    db.prepare(
      "UPDATE disclosure_attachment SET first_failed_at = ?, " +
        "last_error = ?, last_status = ? " +
        "WHERE day = ? AND stored_at IS NULL AND unavailable_at IS NULL"
    ).run(firstFailedAt, `IDX answered ${status}`, status, day)
  })
}

/**
 * An attachment of `disclosure` a run recorded unavailable at
 * `unavailableAt`, UNAVAILABLE_AFTER its first failure, IDX last answering
 * `status`.
 */
export function seedUnavailableAttachment(
  disclosure: string,
  path: string,
  unavailableAt: string,
  status = 503
) {
  const day = Effect.runSync(disclosureDayOf(DisclosureKey.make(disclosure)))
  const firstFailedAt = new Date(
    Date.parse(unavailableAt) - Duration.toMillis(UNAVAILABLE_AFTER)
  ).toISOString()
  writeTo("ArchiveDb", (db) => {
    db.prepare(
      "INSERT OR REPLACE INTO disclosure_attachment " +
        "(disclosure_key, path, day, object_key, first_failed_at, " +
        "last_error, last_status, unavailable_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(
      disclosure,
      path,
      day,
      attachmentObject(disclosure, path),
      firstFailedAt,
      `IDX answered ${status}`,
      status,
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
    attachmentObject(disclosure, path),
    "%PDF-1.4 e2e",
    "application/pdf"
  )
}

/**
 * The attachment's file as a run stores it (ADR 0187): `body` once at its
 * blob key, and an empty pointer to it at the attachment's own key.
 */
export async function seedAttachmentFile(
  disclosure: string,
  path: string,
  body: string,
  contentType: string
) {
  const bytes = new TextEncoder().encode(body)
  const sha256 = createHash("sha256").update(bytes).digest("hex")
  await putObject(
    "DisclosureArchiveBucket",
    `${BLOBS_PREFIX}${sha256}`,
    bytes,
    contentType
  )
  await putObject(
    "DisclosureArchiveBucket",
    attachmentObject(disclosure, path),
    new Uint8Array(0),
    contentType,
    { sha256, bytes: String(bytes.length) }
  )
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
  const day = Effect.runSync(disclosureDayOf(DisclosureKey.make(key)))
  const at = `${day}T20:00:00.000Z`
  const path = `/StaticData/e2e/${stock.toLowerCase()}-${stamp}.pdf`
  const file = attachmentObject(key, path)
  await putObject("DisclosureArchiveBucket", file, pdf, "application/pdf")
  writeTo("ArchiveDb", (db) => {
    db.prepare(
      "INSERT OR REPLACE INTO disclosure_version (disclosure_key, language, " +
        "day, object_key, stored_at, stock_code, title, form_id, fields, " +
        "category, category_rules) " +
        "VALUES (?, 'id', ?, ?, ?, ?, ?, '10000', 'read', 'register-report', ?)"
    ).run(
      key,
      day,
      versionObject(key),
      at,
      stock,
      REGISTER_REPORT_TITLE,
      CATEGORY_RULES
    )
    db.prepare(
      "INSERT OR REPLACE INTO disclosure_attachment (disclosure_key, path, " +
        "day, object_key, stored_at, bytes, is_main) " +
        "VALUES (?, ?, ?, ?, ?, ?, 1)"
    ).run(key, path, day, file, at, pdf.length)
  })
}
