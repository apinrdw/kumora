import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import {
  Conflict,
  jsonBytes,
  NotFound,
  Unauthorized,
  WorkerEnv,
} from "@workspace/server"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"

import {
  disclosureArchivePage,
  setCategoryParsing,
  runDisclosuresNow,
} from "@/server/admin/disclosures"
import { disclosureDayPage } from "@/server/admin/disclosure-days"
import {
  openedDisclosureRun,
  olderDisclosureRunsPage,
} from "@/server/admin/disclosure-runs"
import type { Mail } from "@/server/auth/mailer"
import { MAX_RUN_ERROR_LENGTH, RunId } from "@/server/archive/run"
import { ArchiveWorkflow } from "@/server/archive/workflow"
import { MAX_COVERAGE_BYTES } from "@/server/disclosures/coverage"
import { MAX_DAY_BYTES, MAX_DAY_PATHS } from "@/server/disclosures/day-detail"
import {
  type DisclosureCategories,
  MAX_UNAVAILABLE_BYTES,
  MAX_UNAVAILABLE_SHOWN,
} from "@/server/disclosures/disclosure-index"
import { DisclosureKey } from "@/server/disclosures/key"
import { MAX_KEY_LENGTH, MAX_PATH_LENGTH } from "@/server/disclosures/listing"
import type { DisclosureRunResult } from "@/server/disclosures/run-result"
import type { RegisterReportResult } from "@/server/register-reports/run-result"
import type { OwnershipChangeResult } from "@/server/ownership-changes/run-result"
import { OwnershipChangeParseWorkflow } from "@/server/ownership-changes/runs"
import { RegisterReportParseWorkflow } from "@/server/register-reports/runs"
import type { AttachmentMigrationResult } from "@/server/attachment-migration/run-result"
import { AttachmentMigrationWorkflow } from "@/server/attachment-migration/runs"
import {
  MAX_STUCK_BYTES,
  MAX_STUCK_DAYS,
  MAX_UNLISTED_DAYS,
} from "@/server/disclosures/stuck"

import {
  ADMIN_EMAIL,
  cookiesFrom,
  linkIn,
  post,
  seam,
  send,
} from "../auth/seam.ts"
import { fakeWorkflow, type FakeWorkflow } from "../archive/fake-workflow.ts"
import {
  type MemoryArchiveDb,
  memoryArchiveDb,
} from "../archive/memory-archive-db.ts"
import { memoryBucket } from "../archive/memory-bucket.ts"
import {
  ATTACHMENT_MIGRATION,
  OWNERSHIP_CHANGE_PARSE,
  REGISTER_REPORT_PARSE,
  seedRun,
} from "../archive/runs.ts"
import { seedHistory } from "../disclosures/seed-history.ts"

const DISCLOSURE_RUN = { archive: "disclosure", runKind: "archive" } as const

const seedResult = (
  db: MemoryArchiveDb,
  result: DisclosureRunResult,
  options?: { readonly latest: boolean }
) => seedRun(db, DISCLOSURE_RUN, result, options)

const headers = (cookie?: string) =>
  new Headers(cookie === undefined ? {} : { cookie })

const verified = (mails: ReadonlyArray<Mail>) =>
  Effect.fnUntraced(function* (email: string, name: string) {
    yield* post("/sign-up/email", {
      email,
      password: "correct horse",
      name,
      callbackURL: "/",
    })
    return cookiesFrom(yield* send(linkIn(mails.at(-1))))
  })

const PARTIAL: DisclosureRunResult = {
  id: RunId.make("admin-1795662000000"),
  trigger: "admin",
  startedAt: "2026-11-26T03:00:00.000Z",
  finishedAt: "2026-11-26T03:04:00.000Z",
  outcome: "partial",
  days: [WibDate.make("2026-11-26")],
  backfillDays: [WibDate.make("2023-07-03")],
  unlistedDays: [],
  fieldsFilled: 0,
  versionsAdded: 380,
  revisionsAdded: 0,
  entriesSkipped: 1,
  skipped: [
    "IDX listed a disclosure on 2026-11-26 (en) whose Id2 isn't a publish time and number: 20261126090000-C/1",
  ],
  attachmentsStored: 610,
  attachmentsWaiting: 1,
  notStored: [
    {
      disclosure: DisclosureKey.make("20261126090000-B/3"),
      path: "/StaticData/x.pdf",
      message: "IDX answered 503",
    },
  ],
  error: null,
}

const PARSED: RegisterReportResult = {
  id: RunId.make("cron-2026-11-30"),
  trigger: "cron",
  startedAt: "2026-11-30T14:00:00.000Z",
  finishedAt: "2026-11-30T14:06:00.000Z",
  outcome: "partial",
  reportsParsed: 940,
  reportsPassedOver: 3,
  reportsFailed: 1,
  failures: [
    {
      disclosure: DisclosureKey.make("20261110101500-E009/TYRE"),
      stockCode: StockCode.make("TYRE"),
      message: "The PDF has over 100 pages",
    },
  ],
  more: false,
  error: null,
}

// An attachment migration run that moved what was left.
const MIGRATED: AttachmentMigrationResult = {
  id: RunId.make("admin-1796130000000"),
  trigger: "admin",
  startedAt: "2026-11-26T03:00:00.000Z",
  finishedAt: "2026-11-26T03:30:00.000Z",
  outcome: "complete",
  attachmentsMoved: 3,
  attachmentsFailed: 0,
  failures: [],
  more: false,
  error: null,
}

const CHANGES_READ: OwnershipChangeResult = {
  id: RunId.make("cron-2026-11-25"),
  trigger: "cron",
  startedAt: "2026-11-25T14:00:00.000Z",
  finishedAt: "2026-11-25T14:10:00.000Z",
  outcome: "complete",
  changesParsed: 12,
  changesNotAddingUp: 1,
  changesFailed: 0,
  changesWaiting: 0,
  changesRefused: 0,
  changesOverCap: 0,
  refusalError: null,
  failures: [],
  costTicks: 900_000_000,
  more: false,
  error: null,
}

const archive = (stageKind: "preview" | "production" = "preview") => {
  const auth = seam()
  const db = memoryArchiveDb()
  const workflow = fakeWorkflow()
  const parseWorkflow = fakeWorkflow()
  const migrationWorkflow = fakeWorkflow()
  return {
    ...auth,
    db,
    workflow,
    parseWorkflow,
    migrationWorkflow,
    layer: Layer.mergeAll(
      auth.layer,
      Layer.succeed(WorkerEnv)({
        STAGE_KIND: stageKind,
      } as unknown as WorkerEnv["Service"]),
      memoryBucket().layer,
      db.layer,
      workflow.layer,
      Layer.effect(
        RegisterReportParseWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(parseWorkflow.layer)),
      Layer.effect(
        OwnershipChangeParseWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(fakeWorkflow().layer)),
      Layer.effect(
        AttachmentMigrationWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(migrationWorkflow.layer))
    ),
  }
}

const createdIds = (workflow: FakeWorkflow) => [...workflow.instances.keys()]

// A disclosure day a run listed after it ended, complete or not.
const seedDay = (
  db: MemoryArchiveDb,
  day: string,
  { complete }: { readonly complete: boolean }
) =>
  db.database
    .prepare(
      "INSERT INTO disclosure_day (day, listed_at, complete_at) VALUES (?, ?, ?)"
    )
    .run(day, `${day}T20:00:00.000Z`, complete ? `${day}T20:00:00.000Z` : null)

// An attachment of `disclosure`'s Indonesian version, stored or waiting.
const seedAttachment = (
  db: MemoryArchiveDb,
  disclosure: string,
  path: string,
  { stored }: { readonly stored: boolean }
) => {
  const day = `${disclosure.slice(0, 4)}-${disclosure.slice(4, 6)}-${disclosure.slice(6, 8)}`
  db.database
    .prepare(
      "INSERT OR IGNORE INTO disclosure_version " +
        "(disclosure_key, language, day, object_key, stored_at) VALUES (?, 'id', ?, ?, ?)"
    )
    .run(
      disclosure,
      day,
      `disclosures/${disclosure}/id.json`,
      `${day}T20:00:00.000Z`
    )
  db.database
    .prepare(
      "INSERT INTO disclosure_attachment (disclosure_key, path, day, object_key, stored_at) " +
        "VALUES (?, ?, ?, ?, ?)"
    )
    .run(
      disclosure,
      path,
      day,
      `disclosures/${disclosure}/files${path}`,
      stored ? `${day}T20:00:00.000Z` : null
    )
}

// IDX's answer in a failed download's message, as a run records it; null
// for a failure with no answer.
const statusOf = (message: string) => {
  const answer = /^IDX answered (\d+)$/.exec(message)?.[1]
  return answer === undefined ? null : Number(answer)
}

// An attachment of `disclosure` a run recorded unavailable on `day` at
// 10:00 WIB, a week after its first failure, its last download failing
// with `message`.
const seedUnavailable = (
  db: MemoryArchiveDb,
  disclosure: string,
  path: string,
  day: string,
  message = "IDX answered 500"
) => {
  seedAttachment(db, disclosure, path, { stored: false })
  const at = Date.parse(`${day}T03:00:00.000Z`)
  db.database
    .prepare(
      "UPDATE disclosure_attachment SET first_failed_at = ?, " +
        "last_error = ?, last_status = ?, unavailable_at = ? " +
        "WHERE disclosure_key = ? AND path = ?"
    )
    .run(
      new Date(at - 7 * 24 * 60 * 60_000).toISOString(),
      message,
      statusOf(message),
      new Date(at).toISOString(),
      disclosure,
      path
    )
}

// Records that storing a waiting attachment failed, first at `firstAt`.
const seedStorageFailure = (
  db: MemoryArchiveDb,
  disclosure: string,
  path: string,
  firstAt: string,
  message: string
) =>
  db.database
    .prepare(
      "UPDATE disclosure_attachment SET storage_first_failed_at = ?, " +
        "storage_error = ? WHERE disclosure_key = ? AND path = ?"
    )
    .run(firstAt, message, disclosure, path)

// Records failed downloads of a waiting attachment, the first at `firstAt`.
const seedFailure = (
  db: MemoryArchiveDb,
  disclosure: string,
  path: string,
  firstAt: string,
  message: string
) =>
  db.database
    .prepare(
      "UPDATE disclosure_attachment SET first_failed_at = ?, last_error = ?, " +
        "last_status = ? WHERE disclosure_key = ? AND path = ?"
    )
    .run(firstAt, message, statusOf(message), disclosure, path)

describe("the Disclosures admin page", () => {
  it.effect("sends a visitor with no session to sign-in", () => {
    const { layer } = archive()
    return Effect.gen(function* () {
      const error = yield* Effect.flip(disclosureArchivePage(headers()))
      assert.deepStrictEqual(
        error,
        new Unauthorized({
          redirectTo: "/sign-in?redirect=%2Fadmin%2Fdisclosures",
        })
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("answers not found to a member, and starts no run for one", () => {
    const { layer, mails, workflow } = archive()
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)("ayu@example.com", "Ayu")
      const page = yield* Effect.flip(disclosureArchivePage(headers(cookie)))
      assert.strictEqual(page._tag, "NotFound")
      const run = yield* Effect.flip(runDisclosuresNow(headers(cookie)))
      assert.strictEqual(run._tag, "NotFound")
      assert.deepStrictEqual(createdIds(workflow), [])
    }).pipe(Effect.provide(layer))
  })

  it.effect("shows an admin no run yet", () => {
    const { layer, mails } = archive()
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      yield* TestClock.setTime(Date.parse("2026-11-26T03:07:00.000Z"))
      const page = yield* disclosureArchivePage(headers(cookie))
      assert.deepInclude(page.status, {
        state: "nothing-archived",
        attention: [],
        runs: { running: null, last: null },
        schedule: null,
      })
      assert.deepStrictEqual(page.recentRuns, [])
    }).pipe(Effect.provide(layer))
  })

  it.effect("names the cron's next quarter hour on Production alone", () => {
    const { layer, mails } = archive("production")
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      yield* TestClock.setTime(Date.parse("2026-11-26T03:07:00.000Z"))
      const { status } = yield* disclosureArchivePage(headers(cookie))
      assert.deepStrictEqual(status.schedule, {
        nextRun: "2026-11-26T03:15:00.000Z",
      })
    }).pipe(Effect.provide(layer))
  })

  it.effect("shows the last run and the run history", () => {
    const { layer, mails, db } = archive()
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
      seedRun(db, DISCLOSURE_RUN, PARTIAL, { latest: true })
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const page = yield* disclosureArchivePage(headers(cookie))
      assert.deepStrictEqual(page.status.runs, {
        running: null,
        last: {
          startedAt: PARTIAL.startedAt,
          finishedAt: PARTIAL.finishedAt,
          outcome: "partial",
          budgetSpent: false,
        },
      })
      assert.deepStrictEqual(page.recentRuns, [
        {
          id: PARTIAL.id,
          trigger: "admin",
          startedAt: PARTIAL.startedAt,
          finishedAt: PARTIAL.finishedAt,
          outcome: "partial",
          versionsAdded: 380,
          revisionsAdded: 0,
          entriesSkipped: 1,
          attachmentsStored: 610,
          notStoredCount: 1,
          unlistedCount: 0,
        },
      ])
    }).pipe(Effect.provide(layer))
  })

  it.effect("shows the runs started in the last 7 WIB days", () => {
    const { layer, mails, db } = archive()
    return Effect.gen(function* () {
      // 00:30 WIB on 26 November: the 7 days start on the 20th in WIB.
      yield* TestClock.setTime(Date.parse("2026-11-25T17:30:00.000Z"))
      const seeded = (id: string, startedAt: string) =>
        seedRun(db, DISCLOSURE_RUN, {
          ...PARTIAL,
          id: RunId.make(id),
          startedAt,
        })
      seeded("cron-2026-11-19T1645", "2026-11-19T16:45:00.000Z")
      seeded("cron-2026-11-19T1700", "2026-11-19T17:00:00.000Z")
      seeded("cron-2026-11-25T1715", "2026-11-25T17:15:00.000Z")
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")

      const { recentRuns } = yield* disclosureArchivePage(headers(cookie))

      assert.deepStrictEqual(
        recentRuns.map(({ id }) => id),
        [RunId.make("cron-2026-11-25T1715"), RunId.make("cron-2026-11-19T1700")]
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("cuts each run to its counts in ArchiveDb", () => {
    const { layer, mails, db } = archive()
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
      const message = "e".repeat(MAX_RUN_ERROR_LENGTH)
      const run: DisclosureRunResult = {
        ...PARTIAL,
        unlistedDays: [
          { day: WibDate.make("2023-07-04"), message },
          { day: WibDate.make("2023-07-03"), message },
        ],
        notStored: Array.from({ length: 50 }, (_, n) => ({
          disclosure: DisclosureKey.make("20261126090000-B/3"),
          path: `/${n}.pdf`,
          message,
        })),
      }
      seedRun(db, DISCLOSURE_RUN, run, { latest: true })
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")

      const { recentRuns } = yield* disclosureArchivePage(headers(cookie))

      assert.deepInclude(recentRuns[0], {
        notStoredCount: 50,
        unlistedCount: 2,
      })
      assert.isAtMost(yield* jsonBytes(recentRuns), 1024)
    }).pipe(Effect.provide(layer))
  })

  it.effect("shows a run that ended without recording it as failed", () => {
    const { layer, mails, db } = archive()
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
      seedRun(db, DISCLOSURE_RUN, {
        ...PARTIAL,
        finishedAt: null,
        outcome: "running",
      })
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")

      const { recentRuns } = yield* disclosureArchivePage(headers(cookie))

      assert.deepInclude(recentRuns[0], { outcome: "failed", finishedAt: null })
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "counts each recent day's disclosures and stored attachments",
    () => {
      const { layer, mails, db } = archive()
      return Effect.gen(function* () {
        // 00:30 WIB on 26 November.
        yield* TestClock.setTime(Date.parse("2026-11-25T17:30:00.000Z"))
        // The day before the recent ones, and the one after today.
        seedAttachment(db, "20261119235959-A/1", "/a.pdf", { stored: true })
        seedAttachment(db, "20261127000000-A/2", "/b.pdf", { stored: true })
        seedAttachment(db, "20261120000000-B/1", "/c.pdf", { stored: true })
        seedAttachment(db, "20261126001000-C/1", "/d.pdf", { stored: true })
        seedAttachment(db, "20261126001000-C/1", "/e.pdf", { stored: true })
        seedAttachment(db, "20261126001000-C/1", "/f.pdf", { stored: false })
        seedAttachment(db, "20261126002000-C/2", "/g.pdf", { stored: true })
        // C/2's English version is the same disclosure, and C/3 has no file.
        for (const [key, language] of [
          ["20261126002000-C/2", "en"],
          ["20261126002500-C/3", "id"],
        ])
          db.database
            .prepare(
              "INSERT INTO disclosure_version " +
                "(disclosure_key, language, day, object_key, stored_at) " +
                "VALUES (?, ?, '2026-11-26', 'x', 'y')"
            )
            .run(String(key), String(language))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")

        const { recentDays } = yield* disclosureArchivePage(headers(cookie))

        assert.deepStrictEqual(recentDays, [
          { date: WibDate.make("2026-11-20"), disclosures: 1, stored: 1 },
          { date: WibDate.make("2026-11-26"), disclosures: 3, stored: 3 },
        ])
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "reads ArchiveDb in one batch, and of the whole history's index only the recent days' rows",
    () => {
      const { layer, mails, db } = archive()
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
        seedHistory(db, "2026-11-26")
        // Past the cutover import, as a stage that has run is.
        seedRun(db, DISCLOSURE_RUN, PARTIAL, { latest: true })
        seedRun(db, REGISTER_REPORT_PARSE, PARSED, { latest: true })
        seedRun(db, ATTACHMENT_MIGRATION, MIGRATED, { latest: true })
        seedRun(db, OWNERSHIP_CHANGE_PARSE, CHANGES_READ, { latest: true })
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const before = db.batches
        const sent = db.statements.length

        const { recentDays } = yield* disclosureArchivePage(headers(cookie))

        assert.strictEqual(db.batches - before, 1)
        assert.lengthOf(recentDays, 7)
        const plans: Array<string> = []
        for (const { sql, params } of db.statements.slice(sent)) {
          const plan = db.database
            .prepare(`EXPLAIN QUERY PLAN ${sql}`)
            .all(...(params as Array<string | number>))
            .map(({ detail }) => String(detail))
          plans.push(...plan)
          for (const step of plan)
            // MIN reads the first entry of its index.
            if (
              /SCAN disclosure_(version|attachment)/.test(step) &&
              !sql.includes("MIN(day)") &&
              !step.includes("disclosure_attachment_unavailable") &&
              // The waiting attachments alone.
              !step.includes("disclosure_attachment_waiting")
            )
              assert.fail(`${sql}: ${step}`)
        }
        // Each index made for it is one a read of it takes, but the one the
        // attachment migration run pages through
        // (tests/server/attachment-migration/migration-run.test.ts).
        const made = db.database
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'index' " +
              "AND tbl_name = 'disclosure_attachment' AND sql IS NOT NULL"
          )
          .all()
          .map(({ name }) => String(name))
        assert.deepStrictEqual(
          made.filter(
            (name) =>
              name !== "disclosure_attachment_unmoved" &&
              !plans.some((step) => step.includes(name))
          ),
          []
        )
      }).pipe(Effect.provide(layer))
    },
    { timeout: 60_000 }
  )

  it.effect(
    "shows each day's coverage from IDX's first disclosure day, and the earliest day held",
    () => {
      const { layer, mails, db } = archive()
      return Effect.gen(function* () {
        // 11:00 WIB on 12 July 2023: the recent days start on the 6th.
        yield* TestClock.setTime(Date.parse("2023-07-12T04:00:00.000Z"))
        seedDay(db, "2023-07-03", { complete: true })
        seedDay(db, "2023-07-04", { complete: false })
        seedDay(db, "2023-07-06", { complete: false })
        seedAttachment(db, "20230704090000-A/1", "/a.pdf", { stored: true })
        seedAttachment(db, "20230704090000-A/1", "/b.pdf", { stored: false })
        seedAttachment(db, "20230704090000-A/1", "/c.pdf", { stored: false })
        seedAttachment(db, "20230706090000-A/2", "/d.pdf", { stored: false })
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")

        const { coverage } = yield* disclosureArchivePage(headers(cookie))

        assert.deepInclude(coverage, {
          earliestDay: WibDate.make("2023-07-04"),
          recentFrom: WibDate.make("2023-07-06"),
          complete: 1,
          incomplete: 1,
          recent: 1,
          // The 5th, and the six recent days no run has listed.
          notListed: 7,
          // The 4th and the 5th.
          backfillLeft: 2,
          stuck: 0,
        })
        assert.deepStrictEqual(
          coverage.months.map(({ month }) => month),
          ["2023-07"]
        )
        const days = coverage.months[0]?.days ?? []
        assert.lengthOf(days, 12)
        assert.deepStrictEqual(days.slice(0, 7), [
          null,
          null,
          {
            date: WibDate.make("2023-07-03"),
            state: "complete",
            waiting: 0,
            stuckAttachments: 0,
          },
          {
            date: WibDate.make("2023-07-04"),
            state: "incomplete",
            waiting: 2,
            stuckAttachments: 0,
          },
          {
            date: WibDate.make("2023-07-05"),
            state: "not-listed",
            waiting: 0,
            stuckAttachments: 0,
          },
          {
            date: WibDate.make("2023-07-06"),
            state: "recent",
            waiting: 1,
            stuckAttachments: 0,
          },
          {
            date: WibDate.make("2023-07-07"),
            state: "not-listed",
            waiting: 0,
            stuckAttachments: 0,
          },
        ])
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect("has no backfill left once every older day is complete", () => {
    const { layer, mails, db } = archive()
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2023-07-12T04:00:00.000Z"))
      for (const day of ["2023-07-03", "2023-07-04", "2023-07-05"])
        seedDay(db, day, { complete: true })
      seedDay(db, "2023-07-12", { complete: false })
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")

      const { coverage } = yield* disclosureArchivePage(headers(cookie))

      assert.deepInclude(coverage, { complete: 3, backfillLeft: 0 })
    }).pipe(Effect.provide(layer))
  })

  it.effect("marks no recent day complete", () => {
    const { layer, mails, db } = archive()
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
      seedDay(db, "2026-11-19", { complete: true })
      seedDay(db, "2026-11-20", { complete: true })
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")

      const { coverage } = yield* disclosureArchivePage(headers(cookie))

      assert.deepInclude(coverage, { complete: 1, recent: 1 })
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "counts each category, and waits on the disclosures on older rules",
    () => {
      const { layer, mails, db } = archive()
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
        seedDay(db, "2026-11-19", { complete: true })
        seedAttachment(db, "20261119090000-A/1", "/a.pdf", { stored: true })
        seedAttachment(db, "20261119090000-B/2", "/b.pdf", { stored: true })
        // As runs before categories stored them, their fields read.
        db.database.exec(
          "UPDATE disclosure_version SET title = 'Lain-lain', fields = 'read'"
        )
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")

        const { categories, status } = yield* disclosureArchivePage(
          headers(cookie)
        )

        // Not categorized yet: none of them was decided.
        assert.deepStrictEqual(categories, {
          categories: [{ category: "not-categorized-yet", disclosures: 2 }],
          olderRules: 2,
        })
        assert.strictEqual(status.state, "waiting")
        assert.strictEqual(status.waiting.olderRules, 2)
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "reads each stored category as a category, and one the rules no longer have as retired",
    () => {
      const { layer, mails, db } = archive()
      return Effect.gen(function* () {
        db.database.exec(
          "INSERT INTO disclosure_category_count (category, disclosures) " +
            "VALUES ('fund-report', 3), ('old-kind', 2)"
        )
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")

        const { categories } = yield* disclosureArchivePage(headers(cookie))

        assert.deepStrictEqual(
          categories.categories.map((each) => Object.values(each)),
          [
            ["fund-report", 3],
            ["old-kind", 2],
          ]
        )
        // @ts-expect-error a stored category is parsed, never a bare string
        const bare: DisclosureCategories["categories"][number]["category"] =
          "old-kind"
        assert.isDefined(bare)
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "shows whether each parsed category is parsing, register reports on until an admin turns them off",
    () => {
      const { layer, mails } = archive()
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const parsing = Effect.map(
          disclosureArchivePage(headers(cookie)),
          (page) => page.parsing
        )

        assert.deepStrictEqual(yield* parsing, [
          { category: "register-report", parsing: true },
          { category: "ownership-change", parsing: false },
        ])
        for (const on of [false, true, false]) {
          yield* setCategoryParsing(headers(cookie), {
            category: "register-report",
            parsing: on,
          })
          assert.deepStrictEqual(yield* parsing, [
            { category: "register-report", parsing: on },
            { category: "ownership-change", parsing: false },
          ])
        }
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "keeps the whole history's coverage within its stated size",
    () => {
      const { layer, mails, db } = archive()
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
        seedHistory(db, "2026-11-25")
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")

        const { coverage } = yield* disclosureArchivePage(headers(cookie))

        assert.deepInclude(coverage, {
          earliestDay: WibDate.make("2023-07-03"),
          complete: 1236,
          incomplete: 0,
          recent: 6,
          notListed: 1,
          backfillLeft: 0,
        })
        assert.isAtMost(yield* jsonBytes(coverage), MAX_COVERAGE_BYTES)
      }).pipe(Effect.provide(layer))
    },
    { timeout: 60_000 }
  )

  it.effect(
    "lists unavailable attachments newest first, with their disclosure and last failure",
    () => {
      const { layer, mails, db } = archive()
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
        seedAttachment(db, "20261101090000-A/1", "/a.pdf", { stored: true })
        seedAttachment(db, "20261101090000-A/1", "/b.pdf", { stored: false })
        seedUnavailable(db, "20261101090000-A/1", "/c.pdf", "2026-11-10")
        seedUnavailable(db, "20261102090000-B/2", "/d.pdf", "2026-11-12")
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")

        const { unavailable } = yield* disclosureArchivePage(headers(cookie))

        assert.deepStrictEqual(unavailable, {
          total: 2,
          newly: 0,
          attachments: [
            {
              disclosure: DisclosureKey.make("20261102090000-B/2"),
              path: "/d.pdf",
              day: WibDate.make("2026-11-02"),
              firstFailedAt: "2026-11-05T03:00:00.000Z",
              unavailableAt: "2026-11-12T03:00:00.000Z",
              lastError: "IDX answered 500",
              lastStatus: 500,
            },
            {
              disclosure: DisclosureKey.make("20261101090000-A/1"),
              path: "/c.pdf",
              day: WibDate.make("2026-11-01"),
              firstFailedAt: "2026-11-03T03:00:00.000Z",
              unavailableAt: "2026-11-10T03:00:00.000Z",
              lastError: "IDX answered 500",
              lastStatus: 500,
            },
          ],
        })
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "keeps the unavailable list within its stated cap and size over the whole history",
    () => {
      const { layer, mails, db } = archive()
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
        seedHistory(db, "2026-11-25")
        // 6,000 unavailable, 1% of the history's files, each with its key,
        // path and error at their longest.
        db.database
          .prepare(
            "WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 5999) " +
              "INSERT INTO disclosure_attachment (disclosure_key, path, day, object_key, " +
              "first_failed_at, last_error, unavailable_at) " +
              "SELECT '20261101090000-' || printf('%.*c', ?, 'k') || i, " +
              "'/' || printf('%.*c', ?, 'p') || i, " +
              "'2026-11-01', 'x/' || i, '2026-11-03T03:00:00.000Z', printf('%.*c', ?, 'e'), " +
              "'2026-11-10T03:00:00.000Z' FROM n"
          )
          .run(MAX_KEY_LENGTH - 19, MAX_PATH_LENGTH - 5, MAX_RUN_ERROR_LENGTH)
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")

        const { unavailable } = yield* disclosureArchivePage(headers(cookie))

        assert.strictEqual(unavailable.total, 6000)
        // All of them became so on 10 November.
        assert.strictEqual(unavailable.newly, 0)
        assert.lengthOf(unavailable.attachments, MAX_UNAVAILABLE_SHOWN)
        assert.isAtMost(yield* jsonBytes(unavailable), MAX_UNAVAILABLE_BYTES)
      }).pipe(Effect.provide(layer))
    },
    { timeout: 60_000 }
  )

  it.effect("shows no earliest day before the archive holds one", () => {
    const { layer, mails } = archive()
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2023-07-03T04:00:00.000Z"))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const page = yield* disclosureArchivePage(headers(cookie))
      assert.deepInclude(page.coverage, { earliestDay: null, notListed: 1 })
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "starts a run for an admin, and refuses a second while it runs",
    () => {
      const { layer, mails, workflow } = archive()
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const { id } = yield* runDisclosuresNow(headers(cookie))
        assert.strictEqual(id, "admin-1795665600000")
        assert.deepStrictEqual(createdIds(workflow), [id])

        yield* TestClock.adjust("1 second")
        const refused = yield* Effect.flip(runDisclosuresNow(headers(cookie)))
        assert.deepStrictEqual(
          refused,
          new Conflict({ message: "A run is in progress." })
        )
        assert.deepStrictEqual(createdIds(workflow), [id])
      }).pipe(Effect.provide(layer))
    }
  )
})

describe("one disclosure day, for the admin page", () => {
  const DAY = WibDate.make("2026-11-10")

  it.effect("sends a visitor with no session to sign-in", () => {
    const { layer } = archive()
    return Effect.gen(function* () {
      const error = yield* Effect.flip(disclosureDayPage(headers(), DAY))
      assert.deepStrictEqual(
        error,
        new Unauthorized({
          redirectTo: "/sign-in?redirect=%2Fadmin%2Fdisclosures",
        })
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("answers not found to a member", () => {
    const { layer, mails } = archive()
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)("ayu@example.com", "Ayu")
      const error = yield* Effect.flip(disclosureDayPage(headers(cookie), DAY))
      assert.strictEqual(error._tag, "NotFound")
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "answers not found for a day before IDX's first, or after today in WIB",
    () => {
      const { layer, mails } = archive()
      return Effect.gen(function* () {
        // 00:30 WIB on 26 November.
        yield* TestClock.setTime(Date.parse("2026-11-25T17:30:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        for (const day of ["2023-07-02", "2026-11-27"]) {
          const error = yield* Effect.flip(
            disclosureDayPage(headers(cookie), WibDate.make(day))
          )
          assert.strictEqual(error._tag, "NotFound")
        }
        for (const day of ["2023-07-03", "2026-11-26"])
          assert.deepInclude(
            yield* disclosureDayPage(headers(cookie), WibDate.make(day)),
            { state: "not-listed" }
          )
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "reads that day only, and its runs only while one may list it",
    () => {
      const { layer, mails, db } = archive()
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
        seedDay(db, "2026-11-09", { complete: true })
        seedDay(db, DAY, { complete: false })
        seedDay(db, "2026-11-26", { complete: false })
        // Past the cutover import, as a stage that has run is.
        seedResult(db, PARTIAL)
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const sentFor = (day: string) =>
          Effect.gen(function* () {
            const sent = db.statements.length
            yield* disclosureDayPage(headers(cookie), WibDate.make(day))
            return db.statements.slice(sent)
          })
        const readsRuns = (sent: Effect.Success<ReturnType<typeof sentFor>>) =>
          sent.some(({ sql }) => sql.includes("FROM run"))

        const older = yield* sentFor(DAY)
        for (const { sql, params } of older)
          assert.isTrue(
            params.includes(DAY) || params.includes("20261110"),
            sql
          )
        assert.isTrue(readsRuns(older))
        // Every run lists a recent day again, so none can be unlisted.
        assert.isFalse(readsRuns(yield* sentFor("2026-11-26")))
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect("says what the day holds, waits for and lacks", () => {
    const { layer, mails, db } = archive()
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
      seedDay(db, DAY, { complete: false })
      seedAttachment(db, "20261110090000-A/1", "/a.pdf", { stored: true })
      seedAttachment(db, "20261110090000-A/1", "/b.pdf", { stored: true })
      seedAttachment(db, "20261110235959-B/2", "/c.pdf", { stored: false })
      seedAttachment(db, "20261110235959-B/2", "/d.pdf", { stored: false })
      seedFailure(
        db,
        "20261110235959-B/2",
        "/d.pdf",
        "2026-11-25T10:00:00.000Z",
        "IDX answered 503"
      )
      seedUnavailable(db, "20261110090000-A/1", "/e.pdf", "2026-11-20")
      // B/2's English version is the same disclosure.
      db.database
        .prepare(
          "INSERT INTO disclosure_version " +
            "(disclosure_key, language, day, object_key, stored_at) " +
            "VALUES ('20261110235959-B/2', 'en', '2026-11-10', 'x', 'y')"
        )
        .run()
      // The days beside it.
      seedAttachment(db, "20261109235959-C/3", "/f.pdf", { stored: false })
      seedAttachment(db, "20261111000000-D/4", "/g.pdf", { stored: true })
      seedUnavailable(db, "20261111000000-D/4", "/h.pdf", "2026-11-20")
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")

      assert.deepStrictEqual(yield* disclosureDayPage(headers(cookie), DAY), {
        date: DAY,
        state: "incomplete",
        disclosures: 2,
        stored: 2,
        waiting: 2,
        stuckAttachments: 0,
        unlisted: null,
        unavailable: 1,
        listedAt: "2026-11-10T20:00:00.000Z",
        completeAt: null,
        // A failed one first.
        waitingAttachments: [
          {
            disclosure: DisclosureKey.make("20261110235959-B/2"),
            path: "/d.pdf",
            firstFailedAt: "2026-11-25T10:00:00.000Z",
            lastError: "IDX answered 503",
            storageFirstFailedAt: null,
            storageError: null,
          },
          {
            disclosure: DisclosureKey.make("20261110235959-B/2"),
            path: "/c.pdf",
            firstFailedAt: null,
            lastError: null,
            storageFirstFailedAt: null,
            storageError: null,
          },
        ],
        unavailableAttachments: [
          {
            disclosure: DisclosureKey.make("20261110090000-A/1"),
            path: "/e.pdf",
            unavailableAt: "2026-11-20T03:00:00.000Z",
            lastError: "IDX answered 500",
          },
        ],
      })
    }).pipe(Effect.provide(layer))
  })

  it.effect("says when a complete day was completed", () => {
    const { layer, mails, db } = archive()
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
      seedDay(db, DAY, { complete: true })
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      assert.deepInclude(yield* disclosureDayPage(headers(cookie), DAY), {
        state: "complete",
        completeAt: "2026-11-10T20:00:00.000Z",
        waitingAttachments: [],
        unavailableAttachments: [],
      })
    }).pipe(Effect.provide(layer))
  })

  it.effect("marks a listed day of the last 7 recent", () => {
    const { layer, mails, db } = archive()
    return Effect.gen(function* () {
      // 00:30 WIB on 26 November.
      yield* TestClock.setTime(Date.parse("2026-11-25T17:30:00.000Z"))
      seedDay(db, "2026-11-19", { complete: false })
      seedDay(db, "2026-11-20", { complete: false })
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const stateOf = (day: string) =>
        Effect.map(
          disclosureDayPage(headers(cookie), WibDate.make(day)),
          ({ state }) => state
        )
      assert.strictEqual(yield* stateOf("2026-11-19"), "incomplete")
      assert.strictEqual(yield* stateOf("2026-11-20"), "recent")
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "lists the waiting that failed first, to download or to be stored",
    () => {
      const { layer, mails, db } = archive()
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
        seedDay(db, DAY, { complete: false })
        const disclosure = "20261110090000-A/1"
        for (const path of ["/a.pdf", "/b.pdf", "/c.pdf", "/d.pdf"])
          seedAttachment(db, disclosure, path, { stored: false })
        seedFailure(db, disclosure, "/b.pdf", "2026-11-23T03:00:00.000Z", "IDX")
        seedFailure(db, disclosure, "/d.pdf", "2026-11-25T03:00:00.000Z", "IDX")
        const refused = db.database.prepare(
          "UPDATE disclosure_attachment SET storage_first_failed_at = ?, " +
            "storage_error = 'The bucket failed' WHERE path = ?"
        )
        refused.run("2026-11-24T03:00:00.000Z", "/c.pdf")
        refused.run("2026-11-22T03:00:00.000Z", "/d.pdf")
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")

        const day = yield* disclosureDayPage(headers(cookie), DAY)

        assert.deepStrictEqual(
          day.waitingAttachments.map(({ path }) => path),
          ["/d.pdf", "/b.pdf", "/c.pdf", "/a.pdf"]
        )
        assert.deepInclude(day.waitingAttachments[0], {
          firstFailedAt: "2026-11-25T03:00:00.000Z",
          storageFirstFailedAt: "2026-11-22T03:00:00.000Z",
          storageError: "The bucket failed",
        })
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "keeps a day's paths within their stated cap and size at their longest",
    () => {
      const { layer, mails, db } = archive()
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
        seedDay(db, DAY, { complete: false })
        // 3,000 waiting and 3,000 unavailable, past any day IDX has had.
        db.database
          .prepare(
            "WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 5999) " +
              "INSERT INTO disclosure_attachment (disclosure_key, path, day, object_key, " +
              "first_failed_at, last_error, unavailable_at, " +
              "storage_first_failed_at, storage_error) " +
              "SELECT '20261110090000-' || printf('%.*c', ?, 'k') || printf('%04d', i), " +
              "'/' || printf('%.*c', ?, 'p') || printf('%04d', i), " +
              "'2026-11-10', 'x/' || i, '2026-11-12T03:00:00.000Z', printf('%.*c', ?, 'e'), " +
              "CASE WHEN i % 2 = 0 THEN '2026-11-19T03:00:00.000Z' END, " +
              "'2026-11-12T03:00:00.000Z', printf('%.*c', ?, 'e') FROM n"
          )
          .run(
            MAX_KEY_LENGTH - 19,
            MAX_PATH_LENGTH - 5,
            MAX_RUN_ERROR_LENGTH,
            MAX_RUN_ERROR_LENGTH
          )
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")

        const day = yield* disclosureDayPage(headers(cookie), DAY)

        assert.deepInclude(day, { waiting: 3000, unavailable: 3000 })
        assert.lengthOf(day.waitingAttachments, MAX_DAY_PATHS)
        assert.lengthOf(day.unavailableAttachments, MAX_DAY_PATHS)
        assert.isAtMost(yield* jsonBytes(day), MAX_DAY_BYTES)
      }).pipe(Effect.provide(layer))
    }
  )
})

describe("the disclosure runs of days 8 to 30, for the admin page", () => {
  const seeded = (db: MemoryArchiveDb, startedAt: string) =>
    seedRun(db, DISCLOSURE_RUN, {
      ...PARTIAL,
      id: RunId.make(`cron-${startedAt.replaceAll(":", "")}`),
      startedAt,
    })

  it.effect("sends a visitor with no session to sign-in", () => {
    const { layer } = archive()
    return Effect.gen(function* () {
      const error = yield* Effect.flip(olderDisclosureRunsPage(headers()))
      assert.deepStrictEqual(
        error,
        new Unauthorized({
          redirectTo: "/sign-in?redirect=%2Fadmin%2Fdisclosures",
        })
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("answers not found to a member", () => {
    const { layer, mails } = archive()
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)("ayu@example.com", "Ayu")
      const error = yield* Effect.flip(olderDisclosureRunsPage(headers(cookie)))
      assert.strictEqual(error._tag, "NotFound")
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "reads the runs of the 30 WIB days that the page's 7 leave, and the oldest of those 7, newest first",
    () => {
      const { layer, mails, db } = archive()
      return Effect.gen(function* () {
        // 00:30 WIB on 26 November: the 7 days start on the 20th in WIB, and
        // the 30 on 28 October.
        yield* TestClock.setTime(Date.parse("2026-11-25T17:30:00.000Z"))
        for (const startedAt of [
          "2026-10-27T16:45:00.000Z",
          "2026-10-27T17:00:00.000Z",
          "2026-11-19T16:45:00.000Z",
          "2026-11-19T17:00:00.000Z",
          "2026-11-20T17:00:00.000Z",
        ])
          seeded(db, startedAt)
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")

        const older = yield* olderDisclosureRunsPage(headers(cookie))
        const { recentRuns } = yield* disclosureArchivePage(headers(cookie))

        assert.deepStrictEqual(
          older.map(({ startedAt }) => startedAt),
          [
            // The first day to leave the 7, so it is held once it does.
            "2026-11-19T17:00:00.000Z",
            "2026-11-19T16:45:00.000Z",
            "2026-10-27T17:00:00.000Z",
          ]
        )
        assert.deepStrictEqual(
          recentRuns.map(({ startedAt }) => startedAt),
          ["2026-11-20T17:00:00.000Z", "2026-11-19T17:00:00.000Z"]
        )
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect("shows a run that ended without recording it as failed", () => {
    const { layer, mails, db } = archive()
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
      seedRun(db, DISCLOSURE_RUN, {
        ...PARTIAL,
        startedAt: "2026-11-10T03:00:00.000Z",
        finishedAt: null,
        outcome: "running",
      })
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")

      const [older] = yield* olderDisclosureRunsPage(headers(cookie))

      assert.deepInclude(older, { outcome: "failed", finishedAt: null })
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "keeps 30 days of large records within the stated size, in one batch",
    () => {
      const { layer, mails, db } = archive()
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
        const start = Date.parse("2026-10-27T17:00:00.000Z")
        const message = "e".repeat(MAX_RUN_ERROR_LENGTH)
        const largest: DisclosureRunResult = {
          ...PARTIAL,
          error: message,
          notStored: Array.from({ length: 5 }, (_, n) => ({
            disclosure: DisclosureKey.make("20261126090000-B/3"),
            path: `/${n}.pdf`,
            message,
          })),
        }
        // A run each quarter hour, the cron's most.
        for (let slot = 0; slot < 30 * 96; slot++)
          seedRun(db, DISCLOSURE_RUN, {
            ...largest,
            id: RunId.make(`cron-${start + slot * 15 * 60_000}`),
            startedAt: new Date(start + slot * 15 * 60_000).toISOString(),
          })
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const before = db.batches

        const older = yield* olderDisclosureRunsPage(headers(cookie))

        assert.strictEqual(db.batches - before, 1)
        assert.lengthOf(older, 24 * 96)
        assert.isAtMost(yield* jsonBytes(older), 1024 * 1024)
      }).pipe(Effect.provide(layer))
    },
    { timeout: 60_000 }
  )
})

describe("a disclosure run an admin opens", () => {
  const LATER: DisclosureRunResult = {
    ...PARTIAL,
    id: RunId.make("cron-2026-11-26T0315"),
    trigger: "cron",
    startedAt: "2026-11-26T03:15:00.000Z",
    finishedAt: "2026-11-26T03:16:00.000Z",
    outcome: "complete",
  }
  const RUNNING: DisclosureRunResult = {
    ...PARTIAL,
    id: RunId.make("cron-2026-11-26T0330"),
    startedAt: "2026-11-26T03:30:00.000Z",
    finishedAt: null,
    outcome: "running",
  }

  it.effect("sends a visitor with no session to sign-in", () => {
    const { layer, db } = archive()
    seedRun(db, DISCLOSURE_RUN, PARTIAL)
    return Effect.gen(function* () {
      const error = yield* Effect.flip(
        openedDisclosureRun(headers(), PARTIAL.id)
      )
      assert.deepStrictEqual(
        error,
        new Unauthorized({
          redirectTo: "/sign-in?redirect=%2Fadmin%2Fdisclosures",
        })
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("answers not found to a member, with no word of the run", () => {
    const { layer, mails, db } = archive()
    seedRun(db, DISCLOSURE_RUN, PARTIAL)
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)("ayu@example.com", "Ayu")
      const error = yield* Effect.flip(
        openedDisclosureRun(headers(cookie), PARTIAL.id)
      )
      assert.deepStrictEqual(error, new NotFound({ message: "" }))
    }).pipe(Effect.provide(layer))
  })

  it.effect("gives the whole record of a run that isn't the last", () => {
    const { layer, mails, db } = archive()
    seedRun(db, DISCLOSURE_RUN, PARTIAL)
    seedRun(db, DISCLOSURE_RUN, LATER, { latest: true })
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      assert.deepStrictEqual(
        yield* openedDisclosureRun(headers(cookie), PARTIAL.id),
        {
          run: { result: PARTIAL, inProgress: false, workflowStatus: null },
          now: "2026-11-26T04:00:00.000Z",
        }
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("gives a record written before runs filled fields", () => {
    const { layer, mails, db } = archive()
    const { fieldsFilled: _, ...old } = PARTIAL
    seedRun(db, DISCLOSURE_RUN, old)
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const { run } = yield* openedDisclosureRun(headers(cookie), PARTIAL.id)
      assert.deepStrictEqual(run.result, { ...PARTIAL, fieldsFilled: 0 })
    }).pipe(Effect.provide(layer))
  })

  it.effect("judges a run by its Workflow, as the last run is", () => {
    const { layer, mails, db, workflow } = archive()
    seedRun(db, DISCLOSURE_RUN, RUNNING)
    return Effect.gen(function* () {
      // Past the time a start may take.
      yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      workflow.instances.set(RUNNING.id, {
        options: {
          id: RUNNING.id,
          params: { trigger: "cron" },
          retention: { successRetention: "30 days", errorRetention: "30 days" },
        },
        status: "running",
      })
      const open = openedDisclosureRun(headers(cookie), RUNNING.id)
      assert.deepInclude((yield* open).run, {
        inProgress: true,
        workflowStatus: "running",
      })
      workflow.instances.delete(RUNNING.id)
      const { run } = yield* open
      assert.isFalse(run.inProgress)
      assert.deepInclude(run.result, { outcome: "failed", finishedAt: null })
    }).pipe(Effect.provide(layer))
  })

  it.effect("answers not found for a run no longer recorded", () => {
    const { layer, mails, db } = archive()
    seedRun(db, DISCLOSURE_RUN, PARTIAL)
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      assert.deepStrictEqual(
        yield* Effect.flip(
          openedDisclosureRun(
            headers(cookie),
            RunId.make("cron-2026-10-01T0000")
          )
        ),
        new NotFound({ message: "This run is no longer recorded." })
      )
    }).pipe(Effect.provide(layer))
  })
})

describe("what is stuck, for the admin page", () => {
  const NOW = "2026-11-26T04:00:00.000Z"
  const A_DAY_AGO = "2026-11-25T04:00:00.000Z"
  // A millisecond younger.
  const YOUNGER = "2026-11-25T04:00:00.001Z"
  const RECENT = "20261124090000-A/1"
  const OLDER = "20261110090000-B/2"

  const waiting = (db: MemoryArchiveDb, disclosure: string, path: string) =>
    seedAttachment(db, disclosure, path, { stored: false })

  // A run that started at `startedAt` and named each day as not listed.
  const named = (
    db: MemoryArchiveDb,
    startedAt: string,
    days: ReadonlyArray<string>,
    message = "IDX answered 500"
  ) =>
    seedResult(db, {
      ...PARTIAL,
      id: RunId.make(`cron-${startedAt}`),
      startedAt,
      unlistedDays: days.map((day) => ({ day: WibDate.make(day), message })),
    })

  // The page at NOW, or at `at`.
  const pageAt = (
    { mails }: Pick<ReturnType<typeof archive>, "mails">,
    at = NOW
  ) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse(at))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const page = yield* disclosureArchivePage(headers(cookie))
      return {
        ...page,
        stuck: page.status.attention.filter((each) => each._tag === "StuckDay"),
        stateOf: (date: string) =>
          page.coverage.months
            .flatMap(({ days }) => days)
            .find((day) => day?.date === date),
        detail: (date: string) =>
          disclosureDayPage(headers(cookie), WibDate.make(date)),
      }
    })

  it.effect("is a download that first failed 24 hours ago", () => {
    const stage = archive()
    return Effect.gen(function* () {
      seedDay(stage.db, "2026-11-24", { complete: false })
      waiting(stage.db, RECENT, "/a.pdf")
      waiting(stage.db, RECENT, "/b.pdf")
      seedFailure(stage.db, RECENT, "/a.pdf", A_DAY_AGO, "IDX answered 500")
      seedFailure(stage.db, RECENT, "/b.pdf", YOUNGER, "IDX answered 503")
      const page = yield* pageAt(stage)

      assert.strictEqual(page.status.state, "needs-attention")
      assert.deepStrictEqual(page.stuck, [
        {
          _tag: "StuckDay",
          day: WibDate.make("2026-11-24"),
          attachments: {
            total: 1,
            downloads: 1,
            since: A_DAY_AGO,
            unavailableFrom: "2026-12-02T04:00:00.000Z",
          },
          unlisted: null,
          paths: [
            {
              day: WibDate.make("2026-11-24"),
              disclosure: DisclosureKey.make(RECENT),
              path: "/a.pdf",
              lastError: "IDX answered 500",
              storageError: null,
            },
          ],
        },
      ])
      // It outranks Recent.
      assert.deepStrictEqual(page.stateOf("2026-11-24"), {
        date: WibDate.make("2026-11-24"),
        state: "stuck",
        waiting: 2,
        stuckAttachments: 1,
      })
      assert.deepInclude(yield* page.detail("2026-11-24"), {
        state: "stuck",
        waiting: 2,
        stuckAttachments: 1,
      })
    }).pipe(Effect.provide(stage.layer))
  })

  it.effect(
    "isn't a download IDX last answered 404, unless storing it failed too",
    () => {
      const stage = archive()
      return Effect.gen(function* () {
        seedDay(stage.db, "2026-11-24", { complete: false })
        waiting(stage.db, RECENT, "/a.pdf")
        waiting(stage.db, RECENT, "/b.pdf")
        seedFailure(stage.db, RECENT, "/a.pdf", A_DAY_AGO, "IDX answered 404")
        seedFailure(stage.db, RECENT, "/b.pdf", A_DAY_AGO, "IDX answered 404")
        seedStorageFailure(stage.db, RECENT, "/b.pdf", A_DAY_AGO, "Refused")
        const page = yield* pageAt(stage)
        assert.deepStrictEqual(page.stuck[0]?.attachments, {
          total: 1,
          downloads: 0,
          since: A_DAY_AGO,
          unavailableFrom: null,
        })
        assert.deepStrictEqual(
          page.stuck[0]?.paths.map(({ path }) => path),
          ["/b.pdf"]
        )
        assert.deepInclude(yield* page.detail("2026-11-24"), {
          state: "stuck",
          waiting: 2,
          stuckAttachments: 1,
        })
      }).pipe(Effect.provide(stage.layer))
    }
  )

  it.effect("isn't a download IDX last answered 404 alone, which waits", () => {
    const stage = archive()
    return Effect.gen(function* () {
      seedDay(stage.db, "2026-11-24", { complete: false })
      waiting(stage.db, RECENT, "/a.pdf")
      seedFailure(stage.db, RECENT, "/a.pdf", A_DAY_AGO, "IDX answered 404")
      const page = yield* pageAt(stage)
      assert.deepStrictEqual(page.stuck, [])
      assert.strictEqual(page.status.state, "waiting")
      assert.strictEqual(page.stateOf("2026-11-24")?.state, "recent")
    }).pipe(Effect.provide(stage.layer))
  })

  it.effect("isn't a failure younger than 24 hours, which waits", () => {
    const stage = archive()
    return Effect.gen(function* () {
      seedDay(stage.db, "2026-11-24", { complete: false })
      waiting(stage.db, RECENT, "/b.pdf")
      seedFailure(stage.db, RECENT, "/b.pdf", YOUNGER, "IDX answered 503")
      seedStorageFailure(stage.db, RECENT, "/b.pdf", YOUNGER, "Refused")
      const page = yield* pageAt(stage)
      assert.strictEqual(page.status.state, "waiting")
      assert.strictEqual(page.status.waiting.attachments, 1)
      assert.strictEqual(page.stateOf("2026-11-24")?.state, "recent")
    }).pipe(Effect.provide(stage.layer))
  })

  it.effect(
    "is a file storage refused 24 hours ago, which never becomes unavailable",
    () => {
      const stage = archive()
      return Effect.gen(function* () {
        seedDay(stage.db, "2026-11-10", { complete: false })
        waiting(stage.db, OLDER, "/a.pdf")
        seedFailure(stage.db, OLDER, "/a.pdf", YOUNGER, "IDX answered 503")
        seedStorageFailure(stage.db, OLDER, "/a.pdf", A_DAY_AGO, "Refused")
        const page = yield* pageAt(stage)
        assert.deepStrictEqual(page.stuck[0]?.attachments, {
          total: 1,
          downloads: 0,
          since: A_DAY_AGO,
          unavailableFrom: null,
        })
        assert.deepInclude(page.stuck[0]?.paths[0], { storageError: "Refused" })
        // It outranks Incomplete, and stays part of the backfill.
        assert.strictEqual(page.stateOf("2026-11-10")?.state, "stuck")
        assert.deepInclude(page.coverage, {
          incomplete: 0,
          stuck: 1,
          // Every older day, none complete.
          backfillLeft: 1236,
        })
        assert.deepInclude(yield* page.detail("2026-11-10"), { state: "stuck" })
      }).pipe(Effect.provide(stage.layer))
    }
  )

  it.effect("isn't an attachment stored or unavailable since", () => {
    const stage = archive()
    return Effect.gen(function* () {
      seedDay(stage.db, "2026-11-10", { complete: true })
      seedAttachment(stage.db, OLDER, "/a.pdf", { stored: true })
      seedUnavailable(stage.db, OLDER, "/b.pdf", "2026-11-12")
      seedStorageFailure(
        stage.db,
        OLDER,
        "/b.pdf",
        "2026-11-10T04:00:00.000Z",
        "R"
      )
      const page = yield* pageAt(stage)
      assert.deepStrictEqual(page.stuck, [])
      assert.strictEqual(page.stateOf("2026-11-10")?.state, "complete")
    }).pipe(Effect.provide(stage.layer))
  })

  it.effect("is an older day that runs named across 24 hours", () => {
    const stage = archive()
    return Effect.gen(function* () {
      const days = ["2026-11-10", "2026-11-11"]
      named(stage.db, "2026-11-24T02:00:00.000Z", ["2026-11-10"], "first")
      named(stage.db, "2026-11-24T02:00:00.001Z", ["2026-11-11"])
      named(stage.db, "2026-11-25T02:00:00.000Z", days, "last")
      const page = yield* pageAt(stage)
      assert.deepStrictEqual(page.stuck, [
        {
          _tag: "StuckDay",
          day: WibDate.make("2026-11-10"),
          attachments: null,
          unlisted: {
            since: "2026-11-24T02:00:00.000Z",
            days: 2,
            last: "2026-11-25T02:00:00.000Z",
            message: "last",
          },
          paths: [],
        },
      ])
      assert.strictEqual(page.stateOf("2026-11-10")?.state, "stuck")
      // A millisecond under 24 hours.
      assert.strictEqual(page.stateOf("2026-11-11")?.state, "not-listed")
      assert.deepInclude(yield* page.detail("2026-11-10"), {
        state: "stuck",
        stuckAttachments: 0,
        unlisted: {
          since: "2026-11-24T02:00:00.000Z",
          days: 2,
          last: "2026-11-25T02:00:00.000Z",
          message: "last",
        },
      })
      assert.deepInclude(yield* page.detail("2026-11-11"), {
        state: "not-listed",
        unlisted: null,
      })
    }).pipe(Effect.provide(stage.layer))
  })

  it.effect("is no day that one run alone named, however long ago", () => {
    const stage = archive()
    return Effect.gen(function* () {
      named(stage.db, "2026-11-21T02:00:00.000Z", ["2026-11-10"])
      assert.deepStrictEqual((yield* pageAt(stage)).stuck, [])
    }).pipe(Effect.provide(stage.layer))
  })

  it.effect("counts the runs since the day was last listed alone", () => {
    const stage = archive()
    return Effect.gen(function* () {
      for (const at of ["24T02", "25T02", "25T22"])
        named(stage.db, `2026-11-${at}:00:00.000Z`, ["2026-11-10"])
      const listed = (at: string) =>
        stage.db.database
          .prepare(
            "INSERT OR REPLACE INTO disclosure_day (day, listed_at) VALUES ('2026-11-10', ?)"
          )
          .run(at)
      listed("2026-11-24T03:00:00.000Z")
      const page = yield* pageAt(stage)
      assert.strictEqual(page.stateOf("2026-11-10")?.state, "incomplete")
      listed("2026-11-24T01:00:00.000Z")
      assert.deepInclude(yield* page.detail("2026-11-10"), { state: "stuck" })
    }).pipe(Effect.provide(stage.layer))
  })

  it.effect("reads the runs of the 30 WIB days kept, and no recent day", () => {
    const stage = archive()
    return Effect.gen(function* () {
      // 23:59 WIB on 27 October, and midnight of the 28th.
      named(stage.db, "2026-10-27T16:59:00.000Z", ["2026-10-10"])
      named(stage.db, "2026-10-27T17:00:00.000Z", ["2026-10-11", "2026-11-20"])
      named(stage.db, "2026-10-28T16:59:30.000Z", ["2026-10-10"])
      named(stage.db, "2026-10-28T17:00:00.000Z", ["2026-10-11", "2026-11-20"])
      const { stuck } = yield* pageAt(stage)
      assert.deepStrictEqual(
        stuck.map(({ day }) => day),
        [WibDate.make("2026-10-11")]
      )
    }).pipe(Effect.provide(stage.layer))
  })

  it.effect("is a day that runs weeks apart named, as on a Preview", () => {
    const stage = archive()
    return Effect.gen(function* () {
      named(stage.db, "2026-11-07T02:00:00.000Z", ["2026-10-10"])
      named(stage.db, "2026-11-25T02:00:00.000Z", ["2026-10-10"])
      const { stuck, detail } = yield* pageAt(stage)
      const unlisted = {
        since: "2026-11-07T02:00:00.000Z",
        days: 19,
        last: "2026-11-25T02:00:00.000Z",
        message: "IDX answered 500",
      }
      assert.deepStrictEqual(stuck[0]?.unlisted, unlisted)
      assert.deepInclude(yield* detail("2026-10-10"), {
        state: "stuck",
        unlisted,
      })
    }).pipe(Effect.provide(stage.layer))
  })

  it.effect(
    "gives no start to a day named since the first day kept, only how long at least",
    () => {
      const stage = archive()
      return Effect.gen(function* () {
        // The last millisecond of 28 October in WIB, the first day kept, and
        // the first of the 29th.
        named(stage.db, "2026-10-28T16:59:59.999Z", ["2026-10-10"])
        named(stage.db, "2026-10-28T17:00:00.000Z", ["2026-10-11"])
        named(stage.db, "2026-11-25T02:00:00.000Z", [
          "2026-10-10",
          "2026-10-11",
        ])
        const { stuck } = yield* pageAt(stage)
        assert.deepStrictEqual(
          stuck.map(({ day, unlisted }) => [
            day,
            unlisted?.since,
            unlisted?.days,
          ]),
          [
            ["2026-10-11", "2026-10-28T17:00:00.000Z", 28],
            ["2026-10-10", null, 28],
          ]
        )
      }).pipe(Effect.provide(stage.layer))
    }
  )

  it.effect("is one item a day, newest first", () => {
    const stage = archive()
    return Effect.gen(function* () {
      seedDay(stage.db, "2026-11-24", { complete: false })
      waiting(stage.db, RECENT, "/a.pdf")
      seedFailure(stage.db, RECENT, "/a.pdf", A_DAY_AGO, "IDX answered 500")
      waiting(stage.db, OLDER, "/a.pdf")
      waiting(stage.db, OLDER, "/b.pdf")
      seedFailure(stage.db, OLDER, "/a.pdf", A_DAY_AGO, "IDX answered 500")
      seedStorageFailure(
        stage.db,
        OLDER,
        "/b.pdf",
        "2026-11-24T04:00:00.000Z",
        "Refused"
      )
      named(stage.db, "2026-11-24T02:00:00.000Z", ["2026-11-10"])
      named(stage.db, "2026-11-25T02:00:00.000Z", ["2026-11-10"])
      const { stuck } = yield* pageAt(stage)
      assert.deepStrictEqual(
        stuck.map(({ day }) => day),
        [WibDate.make("2026-11-24"), WibDate.make("2026-11-10")]
      )
      const [, older] = stuck
      assert.deepStrictEqual(older?.attachments, {
        total: 2,
        downloads: 1,
        since: "2026-11-24T04:00:00.000Z",
        unavailableFrom: "2026-12-02T04:00:00.000Z",
      })
      assert.isNotNull(older?.unlisted)
      assert.deepStrictEqual(
        older?.paths.map(({ path }) => path),
        ["/b.pdf", "/a.pdf"]
      )
    }).pipe(Effect.provide(stage.layer))
  })

  it.effect(
    "names the first of many, and counts them all, within its stated size",
    () => {
      const stage = archive()
      return Effect.gen(function* () {
        // 5 on each of more days than a read answers, each with its key, path and errors at their
        // longest, and as many days as a read answers not listed.
        stage.db.database
          .prepare(
            "WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ?) " +
              "INSERT INTO disclosure_attachment (disclosure_key, path, day, object_key, " +
              "first_failed_at, last_error, storage_first_failed_at, storage_error) " +
              "SELECT '20261010090000-' || printf('%.*c', ?, 'k') || printf('%04d', i), " +
              "'/' || printf('%.*c', ?, 'p') || printf('%04d', i), " +
              "date('2026-11-20', '-' || (i / 5) || ' days'), 'x/' || i, " +
              "'2026-11-22T03:00:00.000Z', printf('%.*c', ?, 'e'), " +
              "'2026-11-22T03:00:00.000Z', printf('%.*c', ?, 'e') FROM n"
          )
          .run(
            5 * (MAX_STUCK_DAYS + 1) - 1,
            MAX_KEY_LENGTH - 19,
            MAX_PATH_LENGTH - 5,
            MAX_RUN_ERROR_LENGTH,
            MAX_RUN_ERROR_LENGTH
          )
        const unlisted = Array.from(
          { length: MAX_UNLISTED_DAYS + 1 },
          (_, day) =>
            new Date(Date.UTC(2026, 8, 1 + day)).toISOString().slice(0, 10)
        )
        for (const at of ["2026-11-23", "2026-11-25"])
          named(
            stage.db,
            `${at}T02:00:00.000Z`,
            unlisted,
            "e".repeat(MAX_RUN_ERROR_LENGTH)
          )
        const { stuck } = yield* pageAt(stage)
        const held = stuck.filter(({ attachments }) => attachments !== null)
        assert.lengthOf(held, MAX_STUCK_DAYS)
        for (const { attachments } of held)
          assert.strictEqual(attachments?.total, 5)
        assert.lengthOf(
          stuck.filter((day) => day.unlisted !== null),
          MAX_UNLISTED_DAYS
        )
        assert.deepStrictEqual(
          stuck.map(({ paths }) => paths.length).slice(0, 11),
          [...Array.from({ length: 10 }, () => 5), 0]
        )
        assert.isAtMost(yield* jsonBytes(stuck), MAX_STUCK_BYTES)
      }).pipe(Effect.provide(stage.layer))
    }
  )
})

describe("what else asks for an admin, for the admin page", () => {
  it.effect(
    "is a newly unavailable attachment, and entries the last run skipped",
    () => {
      const { layer, mails, db } = archive()
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
        seedRun(db, DISCLOSURE_RUN, PARTIAL, { latest: true })
        seedUnavailable(db, "20261110090000-A/1", "/new.pdf", "2026-11-20")
        seedUnavailable(db, "20261110090000-A/1", "/old.pdf", "2026-11-19")
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const { status, unavailable } = yield* disclosureArchivePage(
          headers(cookie)
        )
        assert.deepStrictEqual(status.attention, [
          { _tag: "Unavailable", attachment: unavailable.attachments[0]! },
          {
            _tag: "SkippedEntries",
            startedAt: PARTIAL.startedAt,
            total: 1,
            skipped: PARTIAL.skipped,
          },
        ])
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "isn't a newly unavailable attachment IDX last answered 404, which stays listed",
    () => {
      const { layer, mails, db } = archive()
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-26T04:00:00.000Z"))
        seedUnavailable(
          db,
          "20261110090000-A/1",
          "/gone.pdf",
          "2026-11-20",
          "IDX answered 404"
        )
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const { status, unavailable } = yield* disclosureArchivePage(
          headers(cookie)
        )
        assert.deepInclude(unavailable, { total: 1, newly: 0 })
        assert.deepInclude(unavailable.attachments[0], {
          path: "/gone.pdf",
          lastStatus: 404,
        })
        assert.deepStrictEqual(status.attention, [])
        assert.strictEqual(status.newlyUnavailable, 0)
        assert.notStrictEqual(status.state, "needs-attention")
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "is each newly unavailable attachment, counted past the newest 100",
    () => {
      const { layer, mails, db } = archive()
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-26T03:00:00.000Z"))
        for (let i = 0; i < 150; i += 1)
          seedUnavailable(db, "20261110090000-A/1", `/${i}.pdf`, "2026-11-20")
        // Unavailable for 7 days to the millisecond.
        seedUnavailable(db, "20261110090000-A/1", "/old.pdf", "2026-11-19")
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const { status, unavailable } = yield* disclosureArchivePage(
          headers(cookie)
        )
        assert.deepInclude(unavailable, { total: 151, newly: 150 })
        assert.strictEqual(status.newlyUnavailable, 150)
        assert.lengthOf(status.attention, MAX_UNAVAILABLE_SHOWN)
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect("is Production's hour without a run that read the lists", () => {
    const { layer, mails, db } = archive("production")
    return Effect.gen(function* () {
      seedResult(db, {
        ...PARTIAL,
        entriesSkipped: 0,
        skipped: [],
      })
      seedResult(
        db,
        {
          ...PARTIAL,
          id: RunId.make("cron-2026-11-26T0330"),
          startedAt: "2026-11-26T03:30:00.000Z",
          finishedAt: "2026-11-26T03:31:00.000Z",
          outcome: "failed",
          entriesSkipped: 0,
          skipped: [],
          error: "IDX answered 503",
        },
        { latest: true }
      )
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const at = (now: string) =>
        Effect.gen(function* () {
          yield* TestClock.setTime(Date.parse(now))
          return (yield* disclosureArchivePage(headers(cookie))).status
        })
      assert.deepStrictEqual(
        (yield* at("2026-11-26T04:03:59.999Z")).attention,
        []
      )
      assert.deepStrictEqual(
        (yield* at("2026-11-26T04:04:00.000Z")).attention,
        [
          {
            _tag: "Unread",
            since: "2026-11-26T03:04:00.000Z",
            failed: 1,
            error: "IDX answered 503",
          },
        ]
      )
    }).pipe(Effect.provide(layer))
  })
})

describe("the register-report parse runs, for the admin page", () => {
  const pageOf = ({ layer, mails }: ReturnType<typeof archive>, at: string) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse(at))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      return yield* disclosureArchivePage(headers(cookie))
    }).pipe(Effect.provide(layer))

  it.effect(
    "shows no run yet, and when the parse cron next fires on Production alone",
    () =>
      Effect.gen(function* () {
        const at = "2026-12-01T13:00:00.000Z"
        const preview = yield* pageOf(archive(), at)
        assert.deepStrictEqual(preview.registerReportRun, {
          lastRun: undefined,
          nextRun: null,
          parsing: true,
        })
        assert.deepStrictEqual(preview.recentRegisterReportRuns, [])
        const production = yield* pageOf(archive("production"), at)
        assert.strictEqual(
          production.registerReportRun.nextRun,
          "2026-12-01T14:00:00.000Z"
        )
        // None ever ran, so none was missed.
        assert.deepStrictEqual(production.status.attention, [])
      })
  )

  it.effect(
    "shows no next run on Production while parsing register reports is off",
    () => {
      const { layer, mails } = archive("production")
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-12-01T13:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        yield* setCategoryParsing(headers(cookie), {
          category: "register-report",
          parsing: false,
        })

        const page = yield* disclosureArchivePage(headers(cookie))

        assert.deepStrictEqual(page.registerReportRun, {
          lastRun: undefined,
          nextRun: null,
          parsing: false,
        })
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "shows the last run, lists it and asks for an admin, by the runs' own Workflow",
    () => {
      const stage = archive()
      seedRun(stage.db, REGISTER_REPORT_PARSE, PARSED)
      const running: RegisterReportResult = {
        ...PARSED,
        id: RunId.make("admin-1796137200000"),
        trigger: "admin",
        startedAt: "2026-12-01T13:59:00.000Z",
        finishedAt: null,
        outcome: "running",
        reportsParsed: 0,
        reportsFailed: 0,
        failures: [],
      }
      seedRun(stage.db, REGISTER_REPORT_PARSE, running, { latest: true })
      seedRun(stage.db, REGISTER_REPORT_PARSE, {
        ...PARSED,
        id: RunId.make("cron-2026-10-01"),
        startedAt: "2026-10-01T14:00:00.000Z",
      })
      stage.parseWorkflow.instances.set(running.id, {
        options: {
          id: running.id,
          params: { trigger: "admin" },
          retention: { successRetention: "30 days", errorRetention: "30 days" },
        },
        status: "running",
      })
      return Effect.gen(function* () {
        const page = yield* pageOf(stage, "2026-12-01T14:00:00.000Z")
        assert.isTrue(page.registerReportRun.lastRun?.inProgress)
        assert.deepStrictEqual(
          page.recentRegisterReportRuns.map(({ id }) => id),
          [running.id, PARSED.id]
        )
        assert.deepStrictEqual(page.recentRegisterReportRuns[1], {
          id: PARSED.id,
          trigger: "cron",
          startedAt: PARSED.startedAt,
          finishedAt: PARSED.finishedAt,
          outcome: "partial",
          reportsParsed: 940,
          reportsFailed: 1,
        })
        assert.deepStrictEqual(page.status.attention, [
          { _tag: "RegisterReports", run: PARSED, rerunning: true },
        ])
        assert.deepStrictEqual(stage.workflow.statusReads, [])
      })
    }
  )

  it.effect("missed the evening's run on Production", () => {
    const stage = archive("production")
    const complete: RegisterReportResult = {
      ...PARSED,
      outcome: "complete",
      reportsFailed: 0,
      failures: [],
    }
    seedRun(stage.db, REGISTER_REPORT_PARSE, complete, { latest: true })
    return Effect.gen(function* () {
      const page = yield* pageOf(stage, "2026-12-01T14:20:00.000Z")
      assert.deepStrictEqual(page.status.attention, [
        {
          _tag: "MissedParse",
          at: "2026-12-01T14:00:00.000Z",
          next: "2026-12-02T14:00:00.000Z",
        },
      ])
    })
  })
})

describe("the ownership-change parse runs, for the admin page", () => {
  // The next run on Production at `at`, ownership change parsed, after the
  // last run `last`.
  const nextRunAt = (at: string, last: OwnershipChangeResult) => {
    const { layer, mails, db } = archive("production")
    seedRun(db, OWNERSHIP_CHANGE_PARSE, last, { latest: true })
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse(at))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      yield* setCategoryParsing(headers(cookie), {
        category: "ownership-change",
        parsing: true,
      })
      return (yield* disclosureArchivePage(headers(cookie))).ownershipChangeRun
        .nextRun
    }).pipe(Effect.provide(layer))
  }

  it.effect(
    "shows the next run within the hour while more wait, and the parse cron's once none do",
    () =>
      Effect.gen(function* () {
        const leftMore: OwnershipChangeResult = { ...CHANGES_READ, more: true }
        assert.strictEqual(
          yield* nextRunAt("2026-11-25T15:30:00.000Z", leftMore),
          "2026-11-25T16:00:00.000Z"
        )
        // The parse cron's 14:00 is the hour's.
        assert.strictEqual(
          yield* nextRunAt("2026-11-26T13:59:00.000Z", leftMore),
          "2026-11-26T14:00:00.000Z"
        )
        assert.strictEqual(
          yield* nextRunAt("2026-11-25T15:30:00.000Z", CHANGES_READ),
          "2026-11-26T14:00:00.000Z"
        )
      })
  )
})

describe("the attachment migration runs, for the admin page", () => {
  const PARTIAL_MIGRATION: AttachmentMigrationResult = {
    id: RunId.make("admin-1796130000000"),
    trigger: "admin",
    startedAt: "2026-12-01T13:00:00.000Z",
    finishedAt: "2026-12-01T19:00:00.000Z",
    outcome: "partial",
    attachmentsMoved: 100_000,
    attachmentsFailed: 0,
    failures: [],
    more: true,
    error: null,
  }

  it.effect("shows no run yet, then the last run, and lists it", () => {
    const stage = archive()
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-12-01T20:00:00.000Z"))
      const cookie = yield* verified(stage.mails)(ADMIN_EMAIL, "Adi")
      const none = yield* disclosureArchivePage(headers(cookie))
      assert.deepStrictEqual(none.attachmentMigrationRun, {
        lastRun: undefined,
      })
      assert.deepStrictEqual(none.recentAttachmentMigrationRuns, [])
      seedRun(stage.db, ATTACHMENT_MIGRATION, PARTIAL_MIGRATION, {
        latest: true,
      })
      const page = yield* disclosureArchivePage(headers(cookie))
      assert.deepInclude(page.attachmentMigrationRun.lastRun, {
        inProgress: false,
      })
      assert.deepStrictEqual(page.recentAttachmentMigrationRuns, [
        {
          id: PARTIAL_MIGRATION.id,
          trigger: "admin",
          startedAt: PARTIAL_MIGRATION.startedAt,
          finishedAt: PARTIAL_MIGRATION.finishedAt,
          outcome: "partial",
          attachmentsMoved: 100_000,
          attachmentsFailed: 0,
          more: true,
          error: null,
        },
      ])
    }).pipe(Effect.provide(stage.layer))
  })
})
