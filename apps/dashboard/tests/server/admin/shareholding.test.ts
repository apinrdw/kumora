import type { SQLInputValue } from "node:sqlite"

import { assert, describe, it } from "@effect/vitest"
import {
  Conflict,
  NotFound,
  STEP_RESULT_BYTES,
  Unauthorized,
  WorkerEnv,
} from "@workspace/server"
import type { StageKind } from "@workspace/deploy"
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Layer, Logger, References, Schema } from "effect"
import { TestClock } from "effect/testing"

import {
  parseAbove1Now,
  parseAbove5Now,
  parseClassificationNow,
  parseInvestorTypeNow,
  runArchiveNow,
  shareholdingArchivePage,
  shareholdingRun,
  shareholdingStocksParsed,
} from "@/server/admin/shareholding"
import type { Mail } from "@/server/auth/mailer"
import { ArchiveDb } from "@/server/archive/archive-db"
import { ArchiveBucket } from "@/server/archive/bucket"
import { RunId } from "@/server/archive/run"
import { ArchiveWorkflow } from "@/server/archive/workflow"
import type { Statement } from "@/server/d1"
import { ABOVE_1_TABLES } from "@/server/holdings/above-1"
import { ABOVE_5_TABLES } from "@/server/holdings/above-5"
import { CLASSIFICATION_TABLES } from "@/server/holdings/classification"
import { INVESTOR_TYPE_TABLES } from "@/server/holdings/investor-type"
import type { MonthTables } from "@/server/holdings/months-to-parse"
import type { ParseRunResult } from "@/server/holdings/parse-run-result"
import type { ProfileSnapshotResult } from "@/server/profile-snapshots/run-result"
import { ProfileSnapshotWorkflow } from "@/server/profile-snapshots/runs"
import { Above1ParseWorkflow } from "@/server/shareholding/above-1-parse"
import { Above5ParseWorkflow } from "@/server/shareholding/above-5-parse"
import { ClassificationParseWorkflow } from "@/server/shareholding/classification-parse"
import { InvestorTypeParseWorkflow } from "@/server/shareholding/investor-type-parse"
import type { Attention } from "@/server/shareholding/archive-status"
import { recordKey, reportKey } from "@/server/shareholding/keys"
import {
  PARSED_KINDS,
  type ParsedKind,
  ParsedReportKey,
} from "@/server/shareholding/kind"
import type { ReportKind } from "@/server/shareholding/listing"
import type { LoggedRunKey } from "@/server/shareholding/logged-runs"
import { shareholdingIndex } from "@/server/shareholding/report-index"
import {
  type ArchiveRunResult,
  RunSummary,
} from "@/server/shareholding/run-result"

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
import { type MemoryBucket, memoryBucket } from "../archive/memory-bucket.ts"
import {
  latestRunId,
  PROFILE_SNAPSHOT,
  SHAREHOLDING_ARCHIVE,
  seedRun,
  shareholdingParse,
} from "../archive/runs.ts"
import {
  type MemoryHoldingsDb,
  memoryHoldingsDb,
} from "../holdings/memory-holdings-db.ts"
import { queryPlan } from "../memory-d1.ts"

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

const RUNNING: ArchiveRunResult = {
  id: RunId.make("cron-2026-11-14T13"),
  trigger: "cron",
  startedAt: "2026-11-14T13:00:00.000Z",
  finishedAt: null,
  outcome: "running",
  reportsAdded: 0,
  newVersions: 0,
  reportsChecked: 0,
  notStored: [],
  other: [],
  error: null,
}

const seedLatest = (db: MemoryArchiveDb, run: ArchiveRunResult) =>
  seedRun(db, SHAREHOLDING_ARCHIVE, run, { latest: true })

// A version of a report as an archive run stores it: its file, then its
// record.
const storeReport = (
  bucket: MemoryBucket,
  kind: ReportKind,
  dataDate: string,
  sha256: string,
  file: string,
  record = "{}"
) =>
  Effect.gen(function* () {
    const put = (key: string, body: string) =>
      bucket.objects.set(key, {
        body,
        contentType: "application/octet-stream",
        customMetadata: {},
      })
    put(yield* reportKey(kind, dataDate, sha256), file)
    put(
      yield* recordKey(kind, dataDate, sha256, "2026-11-14T13:00:00.000Z", {
        sourceUrl: `https://www.idx.co.id/Media/${sha256}.xlsx`,
        etag: null,
      }),
      record
    )
  })

const archive = (stageKind: StageKind = "preview") => {
  const auth = seam()
  const bucket = memoryBucket()
  const db = memoryArchiveDb()
  const workflow = fakeWorkflow()
  // Each parse run's own Workflow.
  const classificationWorkflow = fakeWorkflow()
  const investorTypeWorkflow = fakeWorkflow()
  const above1Workflow = fakeWorkflow()
  const above5Workflow = fakeWorkflow()
  const profileSnapshotWorkflow = fakeWorkflow()
  const holdings = memoryHoldingsDb()
  return {
    ...auth,
    bucket,
    db,
    holdings,
    workflow,
    classificationWorkflow,
    investorTypeWorkflow,
    above1Workflow,
    above5Workflow,
    profileSnapshotWorkflow,
    // The report index gains what the bucket holds, as the next archive
    // run's `plan` would index it.
    indexed: Effect.gen(function* () {
      yield* shareholdingIndex.heal(
        yield* (yield* ArchiveBucket).list("reports/")
      )
    }).pipe(Effect.provide(Layer.merge(bucket.layer, db.layer))),
    layer: Layer.mergeAll(
      auth.layer,
      Layer.succeed(WorkerEnv)({
        STAGE_KIND: stageKind,
      } as unknown as WorkerEnv["Service"]),
      bucket.layer,
      db.layer,
      holdings.layer,
      workflow.layer,
      Layer.effect(
        ClassificationParseWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(classificationWorkflow.layer)),
      Layer.effect(
        InvestorTypeParseWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(investorTypeWorkflow.layer)),
      Layer.effect(Above1ParseWorkflow, Effect.service(ArchiveWorkflow)).pipe(
        Layer.provide(above1Workflow.layer)
      ),
      Layer.effect(Above5ParseWorkflow, Effect.service(ArchiveWorkflow)).pipe(
        Layer.provide(above5Workflow.layer)
      ),
      Layer.effect(
        ProfileSnapshotWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(profileSnapshotWorkflow.layer))
    ),
  }
}

const createdIds = (workflow: FakeWorkflow) => [...workflow.instances.keys()]

const runningInstance = (workflow: FakeWorkflow, id: string) =>
  workflow.instances.set(id, {
    options: {
      id: RunId.make(id),
      params: { trigger: "cron" },
      retention: { successRetention: "30 days", errorRetention: "30 days" },
    },
    status: "running",
  })

describe("the shareholding archive page", () => {
  it.effect("sends a visitor with no session to sign-in", () => {
    const { layer } = archive()
    return Effect.gen(function* () {
      const error = yield* Effect.flip(shareholdingArchivePage(headers()))
      assert.deepStrictEqual(
        error,
        new Unauthorized({
          redirectTo: "/sign-in?redirect=%2Fadmin%2Fshareholding",
        })
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("answers not found to a member, and starts no run for one", () => {
    const {
      layer,
      mails,
      workflow,
      classificationWorkflow,
      investorTypeWorkflow,
      above1Workflow,
      above5Workflow,
    } = archive()
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)("ayu@example.com", "Ayu")
      const page = yield* Effect.flip(shareholdingArchivePage(headers(cookie)))
      assert.strictEqual(page._tag, "NotFound")
      const run = yield* Effect.flip(runArchiveNow(headers(cookie)))
      assert.strictEqual(run._tag, "NotFound")
      const parse = yield* Effect.flip(parseClassificationNow(headers(cookie)))
      assert.strictEqual(parse._tag, "NotFound")
      const parseTypes = yield* Effect.flip(
        parseInvestorTypeNow(headers(cookie))
      )
      assert.strictEqual(parseTypes._tag, "NotFound")
      assert.deepStrictEqual(createdIds(workflow), [])
      assert.deepStrictEqual(createdIds(classificationWorkflow), [])
      assert.deepStrictEqual(createdIds(investorTypeWorkflow), [])
      const parseAbove1 = yield* Effect.flip(parseAbove1Now(headers(cookie)))
      assert.strictEqual(parseAbove1._tag, "NotFound")
      assert.deepStrictEqual(createdIds(above1Workflow), [])
      const parseAbove5 = yield* Effect.flip(parseAbove5Now(headers(cookie)))
      assert.strictEqual(parseAbove5._tag, "NotFound")
      assert.deepStrictEqual(createdIds(above5Workflow), [])
    }).pipe(Effect.provide(layer))
  })

  for (const stage of ["staging", "preview", "dev", "test"] as const)
    it.effect(`shows no schedule on a ${stage} stage`, () => {
      const { layer, mails } = archive(stage)
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T07:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const page = yield* shareholdingArchivePage(headers(cookie))
        assert.deepStrictEqual(page.scheduledRuns, [])
        assert.isNull(page.status.schedule)
        assert.isNull(page.nextProfileSnapshotRun)
        assert.deepStrictEqual(page.status.attention, [])
      }).pipe(Effect.provide(layer))
    })

  it.effect(
    "shows today's runs to come and the missed ones on Production",
    () => {
      const { layer, mails, db } = archive("production")
      seedLatest(db, {
        ...RUNNING,
        id: RunId.make("cron-2026-11-14T06"),
        startedAt: "2026-11-14T06:00:01.000Z",
        finishedAt: "2026-11-14T06:01:00.000Z",
        outcome: "complete",
      })
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T07:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const page = yield* shareholdingArchivePage(headers(cookie))
        // 20:00 and 21:00 WIB.
        assert.deepStrictEqual(page.scheduledRuns, [
          { job: "parse", at: "2026-11-14T14:00:00.000Z" },
          { job: "archive", at: "2026-11-14T13:00:00.000Z" },
        ])
        assert.deepStrictEqual(page.status.schedule, {
          nextParseRun: "2026-11-14T14:00:00.000Z",
        })
        // Saturday 01:05 WIB, a week on.
        assert.strictEqual(
          page.nextProfileSnapshotRun,
          "2026-11-20T18:05:00.000Z"
        )
        // The archive run started at its time, and nothing else ever ran.
        assert.deepStrictEqual(
          page.status.attention.map((each) => "job" in each && each.job),
          [
            "above-5",
            "above-1",
            "investor-type",
            "investor-classification",
            "profile-snapshot",
            "sectors",
          ]
        )
      }).pipe(Effect.provide(layer))
    }
  )

  // Above 5% held on 5 and 9 November: Friday the 6th's deadline is the
  // evening of Tuesday the 10th.
  const withGap = Effect.fnUntraced(function* (bucket: MemoryBucket) {
    for (const date of ["2026-11-05", "2026-11-09"])
      yield* storeReport(bucket, "above-5", date, "a".repeat(64), "xlsx")
  })
  const archiveRunAt = (
    startedAt: string,
    outcome: ArchiveRunResult["outcome"]
  ): ArchiveRunResult => ({
    ...RUNNING,
    id: RunId.make(`cron-${startedAt.slice(0, 13)}`),
    startedAt,
    finishedAt: startedAt,
    outcome,
  })
  const DEADLINE = "2026-11-10T13:00:00.000Z"
  const lateOf = (page: {
    readonly status: { readonly attention: ReadonlyArray<Attention> }
  }) => page.status.attention.filter(({ _tag }) => _tag === "LateReports")
  const LATE: Attention = {
    _tag: "LateReports",
    kind: "above-5",
    reports: [{ date: "2026-11-06", deadline: DEADLINE }],
  }

  for (const [name, stage, runs, late] of [
    ["is late once a run read the list", "production", ["partial"], true],
    [
      "is not late while the runs since failed",
      "production",
      ["failed"],
      false,
    ],
    [
      "is late by the newest run that read it",
      "production",
      ["complete", "failed"],
      true,
    ],
    ["is never late elsewhere", "staging", ["complete"], false],
  ] as const)
    it.effect(`a report past its deadline ${name}`, () => {
      const { layer, mails, db, bucket, indexed } = archive(stage)
      seedRun(
        db,
        SHAREHOLDING_ARCHIVE,
        archiveRunAt("2026-11-10T06:00:00.000Z", "complete")
      )
      runs.forEach((outcome, hour) =>
        seedRun(
          db,
          SHAREHOLDING_ARCHIVE,
          archiveRunAt(`2026-11-10T1${3 + hour}:00:00.000Z`, outcome),
          { latest: hour === runs.length - 1 }
        )
      )
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-10T15:00:00.000Z"))
        yield* withGap(bucket)
        yield* indexed
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const page = yield* shareholdingArchivePage(headers(cookie))
        assert.deepStrictEqual(lateOf(page), late ? [LATE] : [])
        const day = page.above5ParseCoverage[0]?.days[5]
        assert.deepStrictEqual(day, {
          date: "2026-11-06",
          state: "missing",
          deadline: DEADLINE,
          late,
        })
        // Tuesday the 10th's.
        assert.strictEqual(
          page.nextDeadlines["above-5"],
          stage === "production" ? "2026-11-12T13:00:00.000Z" : null
        )
      }).pipe(Effect.provide(layer))
    })

  it.effect(
    "proves a report late by a run older than the 30 days it reads, in its one batch",
    () => {
      const { layer, mails, db, bucket, indexed } = archive("production")
      seedRun(db, SHAREHOLDING_ARCHIVE, archiveRunAt(DEADLINE, "complete"), {
        latest: true,
      })
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-12-20T15:00:00.000Z"))
        yield* withGap(bucket)
        yield* indexed
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        // The first load imports the runs.
        yield* shareholdingArchivePage(headers(cookie))
        const before = db.batches
        const page = yield* shareholdingArchivePage(headers(cookie))
        assert.strictEqual(db.batches, before + 1)
        assert.lengthOf(page.loggedRuns, 0)
        assert.deepStrictEqual(lateOf(page), [LATE])
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "loads in a year with no trading calendar, with nothing late",
    () => {
      const { layer, mails, db, bucket, indexed } = archive("production")
      seedRun(
        db,
        SHAREHOLDING_ARCHIVE,
        archiveRunAt("2028-03-01T06:00:00.000Z", "complete"),
        { latest: true }
      )
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2028-03-01T15:00:00.000Z"))
        for (const date of ["2028-01-03", "2028-01-31"])
          yield* storeReport(bucket, "above-5", date, "a".repeat(64), "xlsx")
        yield* indexed
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const page = yield* shareholdingArchivePage(headers(cookie))
        assert.deepStrictEqual(lateOf(page), [])
        assert.isNull(page.nextDeadlines["above-5"])
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect("shows an admin no run yet", () => {
    const { layer, mails } = archive()
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-14T07:00:00.000Z"))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const page = yield* shareholdingArchivePage(headers(cookie))
      assert.isUndefined(page.lastRun)
      assert.isUndefined(page.lastClassificationParseRun)
      assert.isUndefined(page.lastInvestorTypeParseRun)
      assert.isUndefined(page.lastAbove1ParseRun)
      assert.isUndefined(page.lastAbove5ParseRun)
      assert.isUndefined(page.lastProfileSnapshotRun)
      assert.deepStrictEqual(page.loggedRuns, [])
      assert.strictEqual(page.totals.reports, 0)
    }).pipe(Effect.provide(layer))
  })

  it.effect("shows an admin the logged runs and the archive totals", () => {
    const { layer, mails, bucket, db, indexed } = archive()
    const finished: ArchiveRunResult = {
      ...RUNNING,
      finishedAt: "2026-11-14T13:01:12.000Z",
      outcome: "complete",
      reportsAdded: 1,
    }
    seedLatest(db, finished)
    return Effect.gen(function* () {
      yield* storeReport(
        bucket,
        "above-1",
        "2026-10-31",
        "a".repeat(64),
        "xlsx"
      )
      // Two versions of one report.
      yield* storeReport(
        bucket,
        "above-5",
        "2026-11-13",
        "b".repeat(64),
        "xlsx22"
      )
      yield* storeReport(
        bucket,
        "above-5",
        "2026-11-13",
        "c".repeat(64),
        "xlsx333"
      )
      yield* indexed
      // Stored after the index healed, so not yet counted.
      bucket.objects.set("reports/other/2026-11-12/dd.xlsx", {
        body: "unindexed",
        contentType: "application/octet-stream",
        customMetadata: {},
      })
      yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const page = yield* shareholdingArchivePage(headers(cookie))
      assert.deepStrictEqual(page.loggedRuns, [
        {
          ...RunSummary.make({
            id: finished.id,
            trigger: "cron",
            startedAt: "2026-11-14T13:00:00.000Z",
            finishedAt: "2026-11-14T13:01:12.000Z",
            outcome: "complete",
            reportsAdded: 1,
            newVersions: 0,
            notStoredCount: 0,
          }),
          kind: "archive",
        },
      ])
      assert.deepStrictEqual(page.totals, {
        kinds: {
          "above-5": { dates: 1, newest: "2026-11-13" },
          "above-1": { dates: 1, newest: "2026-10-31" },
          "investor-type": { dates: 0, newest: null },
          "investor-classification": { dates: 0, newest: null },
        },
        reports: 3,
        other: 0,
        // 17 bytes of files and three 2-byte records.
        bytes: 23,
      })
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "shows the runs a stage held only in R2 on first load, and reads R2 for none on the second",
    () => {
      const { layer, mails, bucket } = archive()
      const finished: ArchiveRunResult = {
        ...RUNNING,
        finishedAt: "2026-11-14T13:01:12.000Z",
        outcome: "complete",
        reportsAdded: 1,
      }
      for (const [key, value] of [
        [`runs/${finished.id}.json`, finished],
        ["runs/latest.json", { id: finished.id }],
      ] as const)
        bucket.objects.set(key, {
          body: JSON.stringify(value),
          contentType: "application/json",
          customMetadata: {},
        })
      const runReads = () =>
        bucket.gets.filter((key) => !key.startsWith("reports/"))
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const first = yield* shareholdingArchivePage(headers(cookie))
        assert.deepStrictEqual(first.lastRun?.result, finished)
        assert.deepStrictEqual(
          first.loggedRuns.map(({ id }) => id),
          [finished.id]
        )
        assert.isNotEmpty(runReads())

        bucket.gets.length = 0
        const second = yield* shareholdingArchivePage(headers(cookie))
        assert.deepStrictEqual(second.lastRun, first.lastRun)
        assert.deepStrictEqual(second.loggedRuns, first.loggedRuns)
        assert.deepStrictEqual(runReads(), [])
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect("shows each parsed kind's months' or days' parse coverage", () => {
    const { layer, mails, bucket, indexed } = archive()
    const store = (kind: ReportKind, date: string) =>
      storeReport(bucket, kind, date, "a".repeat(64), "xlsx")
    // Twelve cells of 2026, with `state` in `month` (1-based) only.
    const only = (month: number, date: string) => [
      {
        year: 2026,
        months: Array.from({ length: 12 }, (_, i) =>
          i === month - 1
            ? {
                date,
                state: "not-parsed" as const,
                newestSha256: "a".repeat(64),
                parsed: null,
                staleCauses: [],
                failure: null,
              }
            : null
        ),
      },
    ]
    return Effect.gen(function* () {
      yield* store("investor-classification", "2026-10-30")
      yield* store("investor-type", "2026-09-30")
      yield* store("above-1", "2026-08-31")
      yield* store("above-5", "2026-11-13")
      yield* indexed
      yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const page = yield* shareholdingArchivePage(headers(cookie))
      assert.deepStrictEqual(
        page.classificationParseCoverage,
        only(10, "2026-10-30")
      )
      assert.deepStrictEqual(
        page.investorTypeParseCoverage,
        only(9, "2026-09-30")
      )
      assert.deepStrictEqual(page.above1ParseCoverage, only(8, "2026-08-31"))
      // A daily kind's: November's row, its 13th the archived day.
      assert.deepStrictEqual(page.above5ParseCoverage, [
        {
          month: "2026-11",
          days: Array.from({ length: 13 }, (_, i) =>
            i === 12
              ? {
                  date: "2026-11-13",
                  state: "not-parsed" as const,
                  newestSha256: "a".repeat(64),
                  parsed: null,
                  staleCauses: [],
                  failure: null,
                }
              : null
          ),
        },
      ])
    }).pipe(Effect.provide(layer))
  })
})

// Each parsed kind's tables.
const PARSED_TABLES = {
  "above-5": ABOVE_5_TABLES,
  "above-1": ABOVE_1_TABLES,
  "investor-type": INVESTOR_TYPE_TABLES,
  "investor-classification": CLASSIFICATION_TABLES,
} as const satisfies Record<ParsedKind, MonthTables>

describe("the shareholding archive page's HoldingsDb reads", () => {
  // The above-5% holders alone gain thousands of rows a trading day.
  it.effect("go through no table of holders or stocks", () => {
    const { layer, mails, holdings } = archive()
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      yield* shareholdingArchivePage(headers(cookie))
      const plans = holdings.statements.flatMap((statement) =>
        queryPlan(holdings, statement)
      )
      assert.include(plans.join("\n"), ABOVE_5_TABLES.month)
      for (const { stock } of Object.values(PARSED_TABLES))
        assert.notInclude(plans.join("\n"), stock)
    }).pipe(Effect.provide(layer))
  })
})

describe("the stocks of a parsed report", () => {
  const DATE = WibDate.make("2026-11-20")
  const OTHER = WibDate.make("2026-11-19")

  // `rows` rows in `kind`'s stock table for each stock of `codes` on `date`,
  // every column it needs besides set to a value its checks take.
  const seedStocks = (
    { database }: MemoryHoldingsDb,
    kind: ParsedKind,
    date: string,
    codes: ReadonlyArray<string>,
    rows = 1
  ) => {
    const { stock } = PARSED_TABLES[kind]
    const columns = database
      .prepare(
        `SELECT name, type, "notnull" AS needed FROM pragma_table_info(?)`
      )
      .all(stock)
      .filter(({ needed }) => needed === 1)
    database.exec("PRAGMA ignore_check_constraints = ON")
    for (const code of codes)
      for (let row = 1; row <= rows; row++)
        database
          .prepare(
            `INSERT INTO ${stock} (${columns.map(({ name }) => name).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`
          )
          .run(
            ...columns.map(({ name, type }) =>
              name === "data_date"
                ? date
                : name === "stock_code"
                  ? code
                  : type === "TEXT"
                    ? "x"
                    : row
            )
          )
  }

  it.effect("sends a visitor with no session to sign-in", () => {
    const { layer, holdings } = archive()
    return Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* Effect.flip(
          shareholdingStocksParsed(headers(), { kind: "above-5", date: DATE })
        ),
        new Unauthorized({
          redirectTo: "/sign-in?redirect=%2Fadmin%2Fshareholding",
        })
      )
      assert.deepStrictEqual(holdings.statements, [])
    }).pipe(Effect.provide(layer))
  })

  it.effect("are not found for a member, and none are counted", () => {
    const { layer, mails, holdings } = archive()
    seedStocks(holdings, "above-5", DATE, ["BBCA"])
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)("ayu@example.com", "Ayu")
      for (const kind of PARSED_KINDS)
        assert.deepStrictEqual(
          yield* Effect.flip(
            shareholdingStocksParsed(headers(cookie), { kind, date: DATE })
          ),
          new NotFound({ message: "" })
        )
      assert.deepStrictEqual(holdings.statements, [])
    }).pipe(Effect.provide(layer))
  })

  it.effect("are each kind's own on that date, each stock once", () => {
    const { layer, mails, holdings } = archive()
    const codes = ["AADI", "BBCA", "BMRI", "TLKM"]
    PARSED_KINDS.forEach((kind, index) => {
      // The holder tables hold a row per holder.
      const rows = kind === "above-5" || kind === "above-1" ? 3 : 1
      seedStocks(holdings, kind, DATE, codes.slice(index), rows)
      seedStocks(holdings, kind, OTHER, ["GOTO", "UNVR"], rows)
    })
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const counts = yield* Effect.forEach(PARSED_KINDS, (kind) =>
        shareholdingStocksParsed(headers(cookie), { kind, date: DATE })
      )
      assert.deepStrictEqual(counts, [4, 3, 2, 1])
      // By the date its primary key starts with, never the whole table.
      for (const statement of holdings.statements)
        assert.match(
          queryPlan(holdings, statement)[0] ?? "",
          /^SEARCH \w+ USING .*\(data_date=\?\)$/
        )
    }).pipe(Effect.provide(layer))
  })

  it.effect("are asked for by a parsed kind and a calendar date alone", () =>
    Effect.gen(function* () {
      const accepts = Schema.is(ParsedReportKey)
      assert.isTrue(accepts({ kind: "above-5", date: "2026-11-20" }))
      for (const refused of [
        { kind: "other", date: "2026-11-20" },
        { kind: "above_5_holder", date: "2026-11-20" },
        { kind: "above-5", date: "2026-11-31" },
        { kind: "above-5", date: "2026-11" },
        { kind: "above-5" },
        undefined,
      ])
        assert.isFalse(accepts(refused))
    })
  )
})

const PARSE_KINDS = [
  "investor-classification",
  "investor-type",
  "above-1",
  "above-5",
] as const

const finishedParse = (failedOn: string): ParseRunResult => ({
  id: RunId.make("cron-2026-11-14"),
  trigger: "cron",
  startedAt: "2026-11-14T14:00:00.000Z",
  finishedAt: "2026-11-14T14:01:00.000Z",
  outcome: "partial",
  monthsParsed: 0,
  parseFailures: [{ date: failedOn, message: "No sheet" }],
  error: null,
})

const finishedSnapshot: ProfileSnapshotResult = {
  id: RunId.make("cron-2026-11-13"),
  trigger: "cron",
  startedAt: "2026-11-13T18:05:00.000Z",
  finishedAt: "2026-11-13T18:22:30.000Z",
  outcome: "complete",
  companies: 950,
  changed: 12,
  unchanged: 938,
  failures: [],
  kept: [],
  error: null,
}

describe("the shareholding archive page's ArchiveDb reads", () => {
  it.effect(
    "reads the runs, parse runs, totals and parse coverage in one ArchiveDb batch a load",
    () => {
      const {
        layer,
        mails,
        bucket,
        db,
        indexed,
        workflow,
        classificationWorkflow,
        investorTypeWorkflow,
        above1Workflow,
        above5Workflow,
        profileSnapshotWorkflow,
      } = archive()
      const classification = finishedParse("2026-10-31")
      const investorType = finishedParse("2026-09-30")
      const above1 = finishedParse("2026-08-31")
      const above5 = finishedParse("2026-11-20")
      seedLatest(db, RUNNING)
      for (const [kind, run] of [
        ["investor-classification", classification],
        ["investor-type", investorType],
        ["above-1", above1],
        ["above-5", above5],
      ] as const)
        seedRun(db, shareholdingParse(kind), run, { latest: true })
      seedRun(db, PROFILE_SNAPSHOT, finishedSnapshot, { latest: true })
      return Effect.gen(function* () {
        yield* storeReport(
          bucket,
          "investor-classification",
          "2026-10-31",
          "a".repeat(64),
          "xlsx"
        )
        yield* storeReport(
          bucket,
          "investor-type",
          "2026-09-30",
          "b".repeat(64),
          "xlsx"
        )
        yield* indexed
        yield* TestClock.setTime(Date.parse("2026-11-14T15:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const before = db.batches
        const page = yield* shareholdingArchivePage(headers(cookie))
        assert.strictEqual(db.batches - before, 1)
        // Only a row that says running needs its Workflow instance's status.
        assert.deepStrictEqual(workflow.statusReads, [RUNNING.id, RUNNING.id])
        for (const finished of [
          classificationWorkflow,
          investorTypeWorkflow,
          above1Workflow,
          above5Workflow,
          profileSnapshotWorkflow,
        ])
          assert.deepStrictEqual(finished.statusReads, [])
        assert.strictEqual(page.lastRun?.result.id, RUNNING.id)
        assert.deepStrictEqual(
          page.loggedRuns.map(({ kind, id }) => [kind, id]),
          [
            ["parse-investor-classification", classification.id],
            ["parse-investor-type", investorType.id],
            ["parse-above-1", above1.id],
            ["parse-above-5", above5.id],
            ["archive", RUNNING.id],
            ["profile-snapshot", finishedSnapshot.id],
          ]
        )
        assert.deepStrictEqual(
          page.lastClassificationParseRun?.result,
          classification
        )
        assert.deepStrictEqual(
          page.lastInvestorTypeParseRun?.result,
          investorType
        )
        assert.deepStrictEqual(page.lastAbove1ParseRun?.result, above1)
        assert.deepStrictEqual(page.lastAbove5ParseRun?.result, above5)
        assert.deepStrictEqual(
          page.lastProfileSnapshotRun?.result,
          finishedSnapshot
        )
        assert.strictEqual(page.totals.reports, 2)
        assert.deepInclude(page.classificationParseCoverage[0]?.months[9], {
          state: "failed",
          failure: { message: "No sheet", run: classification.id },
        })
        assert.deepInclude(page.investorTypeParseCoverage[0]?.months[8], {
          state: "failed",
          failure: { message: "No sheet", run: investorType.id },
        })
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "lists the archive runs and the parse runs of every kind of the past 30 days, newest first, each cut to its counts",
    () => {
      const { layer, mails, db } = archive()
      const at = (time: string, run: Partial<ParseRunResult> = {}) => ({
        ...finishedParse("2026-10-31"),
        id: RunId.make(`cron-${time.slice(0, 10)}`),
        startedAt: time,
        finishedAt: time,
        ...run,
      })
      for (const kind of PARSE_KINDS) {
        seedRun(db, shareholdingParse(kind), at("2026-11-13T14:00:00.000Z"))
        seedRun(db, shareholdingParse(kind), at("2026-10-15T14:00:00.000Z"))
      }
      seedRun(
        db,
        shareholdingParse("above-1"),
        at("2026-11-14T14:00:00.000Z", {
          parseFailures: [
            { date: "2026-09-30", message: "No sheet" },
            { date: "2026-10-31", message: "No sheet" },
          ],
          monthsParsed: 3,
        })
      )
      seedLatest(db, {
        ...RUNNING,
        startedAt: "2026-11-14T06:00:00.000Z",
        finishedAt: "2026-11-14T06:01:00.000Z",
        outcome: "partial",
        reportsAdded: 1,
        notStored: ["https://www.idx.co.id/a.xlsx"],
      })
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T15:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const { loggedRuns } = yield* shareholdingArchivePage(headers(cookie))
        assert.deepStrictEqual(
          loggedRuns.map(({ kind, startedAt }) => [kind, startedAt]),
          [
            ["parse-above-1", "2026-11-14T14:00:00.000Z"],
            ["archive", "2026-11-14T06:00:00.000Z"],
            ["parse-investor-classification", "2026-11-13T14:00:00.000Z"],
            ["parse-investor-type", "2026-11-13T14:00:00.000Z"],
            ["parse-above-1", "2026-11-13T14:00:00.000Z"],
            ["parse-above-5", "2026-11-13T14:00:00.000Z"],
          ]
        )
        assert.deepStrictEqual(loggedRuns[0], {
          kind: "parse-above-1",
          id: RunId.make("cron-2026-11-14"),
          trigger: "cron",
          startedAt: "2026-11-14T14:00:00.000Z",
          finishedAt: "2026-11-14T14:00:00.000Z",
          outcome: "partial",
          monthsParsed: 3,
          parseFailureCount: 2,
        })
        assert.deepInclude(loggedRuns[1], {
          reportsAdded: 1,
          notStoredCount: 1,
        })
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "lists a parse run that ended without recording it as failed, by its own Workflow",
    () => {
      const { layer, mails, db, above1Workflow, above5Workflow } = archive()
      const running: ParseRunResult = {
        ...finishedParse("2026-10-31"),
        finishedAt: null,
        outcome: "running",
        parseFailures: [],
      }
      seedRun(db, shareholdingParse("above-1"), running, { latest: true })
      seedRun(db, shareholdingParse("above-5"), running, { latest: true })
      runningInstance(above1Workflow, running.id)
      const instance = above1Workflow.instances.get(running.id)
      if (instance !== undefined)
        above5Workflow.instances.set(running.id, {
          ...instance,
          status: "errored",
        })
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T15:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const page = yield* shareholdingArchivePage(headers(cookie))
        assert.deepStrictEqual(
          page.loggedRuns.map(({ kind, outcome }) => [kind, outcome]),
          [
            ["parse-above-1", "running"],
            ["parse-above-5", "failed"],
          ]
        )
        assert.strictEqual(page.lastAbove5ParseRun?.result.outcome, "failed")
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "judges the status by the last finished runs, the runs in progress and the sector run",
    () => {
      const { layer, mails, bucket, db, indexed, holdings, above1Workflow } =
        archive()
      const failed: ArchiveRunResult = {
        ...RUNNING,
        id: RunId.make("cron-2026-11-14T06"),
        startedAt: "2026-11-14T06:00:00.000Z",
        finishedAt: "2026-11-14T06:01:00.000Z",
        outcome: "failed",
        error: "www.idx.id answered 403",
      }
      seedRun(db, SHAREHOLDING_ARCHIVE, failed)
      seedLatest(db, { ...RUNNING, startedAt: "2026-11-14T14:59:00.000Z" })
      // Two parse runs of one kind died unrecorded, one after a partial run,
      // and its rerun is in progress.
      const at = (day: string): ParseRunResult => ({
        ...finishedParse("2026-10-31"),
        id: RunId.make(`cron-${day}`),
        startedAt: `${day}T14:00:00.000Z`,
        finishedAt: null,
        outcome: "running",
        parseFailures: [],
      })
      seedRun(db, shareholdingParse("above-1"), {
        ...finishedParse("2026-10-31"),
        id: RunId.make("cron-2026-11-11"),
        startedAt: "2026-11-11T14:00:00.000Z",
      })
      for (const day of ["2026-11-12", "2026-11-13"])
        seedRun(db, shareholdingParse("above-1"), at(day))
      seedRun(db, shareholdingParse("above-1"), at("2026-11-14"), {
        latest: true,
      })
      runningInstance(above1Workflow, "cron-2026-11-14")
      holdings.database.exec(
        "INSERT INTO sector_run (id, outcome, message, ran_at) " +
          "VALUES (1, 'Failed', 'IDX answered 503', '2026-11-13T15:00:00.000Z')"
      )
      return Effect.gen(function* () {
        yield* storeReport(
          bucket,
          "above-1",
          "2026-10-31",
          "a".repeat(64),
          "xlsx"
        )
        yield* indexed
        yield* TestClock.setTime(Date.parse("2026-11-14T15:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        // The first load imports the kinds with no run seeded.
        yield* shareholdingArchivePage(headers(cookie))
        const before = db.batches
        const page = yield* shareholdingArchivePage(headers(cookie))
        assert.strictEqual(db.batches - before, 1)
        assert.strictEqual(page.lastRun?.result.outcome, "running")
        assert.deepStrictEqual(page.status, {
          state: "needs-attention",
          attention: [
            { _tag: "ArchiveRun", run: failed, rerunning: true },
            {
              _tag: "ParseRun",
              kind: "above-1",
              run: {
                ...at("2026-11-13"),
                outcome: "failed",
                error:
                  "The archive run's Workflow is gone, and it never recorded how the run ended.",
              },
              rerunning: true,
            },
            {
              _tag: "Sectors",
              run: { _tag: "Failed", message: "IDX answered 503" },
              ranAt: "2026-11-13T15:00:00.000Z",
            },
          ],
          waiting: { inProgress: ["archive", "above-1"], toParse: [] },
          schedule: null,
        })
        // The parse coverage keeps the last recorded run's failures, as it did.
        assert.deepInclude(page.above1ParseCoverage[0]?.months[9], {
          state: "failed",
          failure: { message: "No sheet", run: RunId.make("cron-2026-11-11") },
        })
        assert.strictEqual(page.sectors.lastRun?.run._tag, "Failed")
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect("says nothing is archived, and Current once a report is", () => {
    const { layer, mails, bucket, indexed } = archive()
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const empty = yield* shareholdingArchivePage(headers(cookie))
      assert.strictEqual(empty.status.state, "nothing-archived")
      yield* storeReport(bucket, "other", "2026-10-31", "a".repeat(64), "xlsx")
      yield* indexed
      const held = yield* shareholdingArchivePage(headers(cookie))
      assert.strictEqual(held.status.state, "current")
    }).pipe(Effect.provide(layer))
  })

  it.effect("logs how long each part of an admin's load took", () => {
    const { layer, mails } = archive()
    const lines: Array<Readonly<Record<string, unknown>>> = []
    const capture = Logger.make(({ message, fiber }) => {
      const [text] = Array.isArray(message) ? message : [message]
      if (text === "Admin page part timed")
        lines.push(fiber.getRef(References.CurrentLogAnnotations))
    })
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      yield* shareholdingArchivePage(headers(cookie))
      assert.sameMembers(
        lines.map(({ part }) => part),
        [
          "authorize",
          "archiveDb",
          "lastRun",
          "listReadAt",
          "recentRuns",
          "recentClassificationParseRuns",
          "recentInvestorTypeParseRuns",
          "recentAbove1ParseRuns",
          "recentAbove5ParseRuns",
          "recentProfileSnapshotRuns",
          "totals",
          "lastClassificationParseRun",
          "lastInvestorTypeParseRun",
          "lastAbove1ParseRun",
          "lastAbove5ParseRun",
          "lastProfileSnapshotRun",
          "classificationParseCoverage",
          "investorTypeParseCoverage",
          "above1ParseCoverage",
          "above5ParseCoverage",
          "reads",
          "sectors",
        ]
      )
      for (const line of lines) assert.strictEqual(line.page, "shareholding")
    }).pipe(Effect.provide(layer), Effect.provide(Logger.layer([capture])))
  })

  it.effect(
    "reads at most READ_BUDGET of run records in a batch, at 30 days of hourly runs, each kind's newest of the largest record",
    () => {
      const { layer, mails, db } = archive()
      const NOW = Date.parse("2026-11-14T14:00:00.000Z")
      const HOUR = 3_600_000
      const largest = "x".repeat(STEP_RESULT_BYTES - 1024)
      const small = "x".repeat(20 * 1024)
      for (let hour = 0; hour < 30 * 24; hour++) {
        const startedAt = new Date(NOW - (hour + 1) * HOUR).toISOString()
        const run: ArchiveRunResult = {
          ...RUNNING,
          id: RunId.make(`cron-${startedAt.slice(0, 13)}`),
          startedAt,
          finishedAt: startedAt,
          outcome: "partial",
          notStored: [hour < LARGEST_RUNS ? largest : small],
        }
        seedRun(db, SHAREHOLDING_ARCHIVE, run, { latest: hour === 0 })
      }
      // 30 days of daily parse runs of each trigger, each failing a month no
      // report is held for, the newest at the largest message.
      for (const kind of PARSE_KINDS)
        for (const trigger of ["cron", "admin"] as const)
          for (let day = 0; day < 30; day++) {
            const startedAt = new Date(NOW - (day + 1) * 24 * HOUR)
              .toISOString()
              .replace("T14", trigger === "cron" ? "T14" : "T15")
            const run: ParseRunResult = {
              ...finishedParse("2001-01-31"),
              id: RunId.make(`${trigger}-${startedAt.slice(0, 10)}`),
              trigger,
              startedAt,
              finishedAt: startedAt,
              parseFailures: [
                {
                  date: "2001-01-31",
                  message: day < LARGEST_RUNS / 2 ? largest : small,
                },
              ],
            }
            seedRun(db, shareholdingParse(kind), run, {
              latest: trigger === "admin" && day === 0,
            })
          }
      let mostRead = 0
      return Effect.gen(function* () {
        yield* TestClock.setTime(NOW)
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const page = yield* shareholdingArchivePage(headers(cookie))
        assert.lengthOf(page.loggedRuns, 30 * 24 + 4 * 2 * 30)
        assert.isAtMost(mostRead, READ_BUDGET)
      }).pipe(
        Effect.provide(
          Layer.effect(
            ArchiveDb,
            Effect.gen(function* () {
              const inner = yield* ArchiveDb
              return ArchiveDb.of({
                batch: (statements) => {
                  mostRead = Math.max(mostRead, recordBytes(db, statements))
                  // A Worker runs out of memory before it holds the rows.
                  return mostRead > READ_BUDGET
                    ? Effect.die(`${mostRead} bytes of run records`)
                    : inner.batch(statements)
                },
              })
            })
          )
        ),
        Effect.provide(layer)
      )
    },
    30_000
  )
})

// The most bytes of run records one ArchiveDb batch returns: an eighth of
// a Worker's 128 MiB, as each record's row string is parsed and decoded
// beside it.
const READ_BUDGET = 16 * 2 ** 20

// The newest runs of each kind that hold the largest record: every read of
// runs takes the newest first, and one kind's alone pass READ_BUDGET when they
// are read whole. The older runs hold less, since a largest record in all 960
// took ten times as long to seed and proved no more.
const LARGEST_RUNS = 20

// The bytes of run records `statements` return, counted in the database
// without reading them out.
const recordBytes = (
  db: MemoryArchiveDb,
  statements: ReadonlyArray<Statement>
) =>
  statements
    .filter(({ sql }) => /^SELECT .*\brecord\b.* FROM run WHERE/.test(sql))
    .reduce(
      (sum, { sql, params }) =>
        sum +
        Number(
          (
            db.database
              .prepare(
                `SELECT coalesce(sum(length(record)), 0) AS bytes FROM (${sql})`
              )
              .get(...(params as Array<SQLInputValue>)) as { bytes: number }
          ).bytes
        ),
      0
    )

describe("Run now", () => {
  it.effect("starts an admin run named by the time", () => {
    const { layer, mails, workflow, bucket, db } = archive()
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      yield* TestClock.setTime(1_763_125_032_000)
      assert.deepStrictEqual(yield* runArchiveNow(headers(cookie)), {
        id: "admin-1763125032000",
      })
      assert.deepStrictEqual(createdIds(workflow), ["admin-1763125032000"])
      assert.deepStrictEqual(
        workflow.instances.get("admin-1763125032000")?.options.params,
        { trigger: "admin" }
      )
      // The run is in progress from the moment it is created, before its
      // plan step writes the record: a second Run now is refused at once.
      const page = yield* shareholdingArchivePage(headers(cookie))
      assert.strictEqual(page.lastRun?.result.id, "admin-1763125032000")
      assert.isTrue(page.lastRun?.inProgress)
      assert.deepStrictEqual(
        page.loggedRuns.map(({ id, outcome }) => ({ id, outcome })),
        [{ id: "admin-1763125032000", outcome: "running" }]
      )
      const again = yield* Effect.flip(runArchiveNow(headers(cookie)))
      assert.strictEqual(again._tag, "Conflict")
      assert.deepStrictEqual(createdIds(workflow), ["admin-1763125032000"])
      assert.strictEqual(
        latestRunId(db, SHAREHOLDING_ARCHIVE),
        "admin-1763125032000"
      )
      // No run is written to R2 any more.
      assert.deepStrictEqual(
        bucket.puts.filter((key) => !key.startsWith("reports/")),
        []
      )
    }).pipe(Effect.provide(layer))
  })

  for (const status of ["running", "waitingForPause", "paused"] as const)
    it.effect(`is refused while the latest run is ${status}`, () => {
      const { layer, mails, workflow, db } = archive()
      seedLatest(db, RUNNING)
      runningInstance(workflow, RUNNING.id)
      const previous = workflow.instances.get(RUNNING.id)
      if (previous !== undefined) previous.status = status
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const error = yield* runArchiveNow(headers(cookie)).pipe(
          Effect.flatMap(({ id }) =>
            Effect.sync(() =>
              assert.fail(
                `expected Run now to be refused, but it started ${id}`
              )
            )
          ),
          Effect.flip
        )
        assert.deepStrictEqual(
          error,
          new Conflict({ message: "A run is in progress." })
        )
        assert.deepStrictEqual(createdIds(workflow), [RUNNING.id])
      }).pipe(Effect.provide(layer))
    })

  it.effect(
    "is refused while the archive's runs are still importing, and starts once they are in",
    () => {
      const { layer, mails, workflow, bucket } = archive()
      // More Run nows of the past 30 days than one start's import reads.
      for (let run = 0; run < 250; run++) {
        const at = Date.parse("2026-11-01T00:00:00.000Z") + run * 60_000
        const record: ArchiveRunResult = {
          id: RunId.make(`admin-${at}`),
          trigger: "admin",
          startedAt: new Date(at).toISOString(),
          finishedAt: new Date(at).toISOString(),
          outcome: "complete",
          reportsAdded: 0,
          newVersions: 0,
          reportsChecked: 0,
          notStored: [],
          other: [],
          error: null,
        }
        bucket.objects.set(`runs/${record.id}.json`, {
          body: JSON.stringify(record),
          contentType: "application/json",
          customMetadata: {},
        })
      }
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        assert.deepStrictEqual(
          yield* Effect.flip(runArchiveNow(headers(cookie))),
          new Conflict({
            message:
              "This archive's runs are still being copied into ArchiveDb. Try again to continue.",
          })
        )
        assert.deepStrictEqual(createdIds(workflow), [])
        assert.deepStrictEqual(yield* runArchiveNow(headers(cookie)), {
          id: "admin-1794664800000",
        })
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect("starts a run once the running one's Workflow errored", () => {
    const { layer, mails, workflow, db } = archive()
    seedLatest(db, RUNNING)
    runningInstance(workflow, RUNNING.id)
    const previous = workflow.instances.get(RUNNING.id)
    if (previous !== undefined) previous.status = "errored"
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      yield* runArchiveNow(headers(cookie))
      assert.strictEqual(createdIds(workflow).length, 2)
    }).pipe(Effect.provide(layer))
  })
})

describe("Parse now on the classification parse run", () => {
  it.effect(
    "starts a classification parse run, then refuses while it runs, apart from Run now",
    () => {
      const { layer, mails, workflow, classificationWorkflow } = archive()
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        yield* TestClock.setTime(1_763_125_032_000)
        assert.deepStrictEqual(yield* parseClassificationNow(headers(cookie)), {
          id: "admin-1763125032000",
        })
        assert.deepStrictEqual(
          classificationWorkflow.instances.get("admin-1763125032000")?.options
            .params,
          { trigger: "admin" }
        )
        const page = yield* shareholdingArchivePage(headers(cookie))
        assert.isTrue(page.lastClassificationParseRun?.inProgress)
        assert.deepInclude(page.lastClassificationParseRun?.result, {
          trigger: "admin",
          outcome: "running",
          monthsParsed: 0,
          parseFailures: [],
        })
        // The archive run has a run store of its own.
        assert.isUndefined(page.lastRun)

        yield* TestClock.adjust("1 second")
        assert.deepStrictEqual(
          yield* Effect.flip(parseClassificationNow(headers(cookie))),
          new Conflict({ message: "A parse run is in progress." })
        )
        assert.deepStrictEqual(createdIds(classificationWorkflow), [
          "admin-1763125032000",
        ])
        // An archive run starts while the parse run runs.
        assert.deepStrictEqual(yield* runArchiveNow(headers(cookie)), {
          id: "admin-1763125033000",
        })
        assert.deepStrictEqual(createdIds(workflow), ["admin-1763125033000"])

        // Once the parse run's instance has ended, Parse now starts another.
        const instance = classificationWorkflow.instances.get(
          "admin-1763125032000"
        )
        assert.isDefined(instance)
        instance.status = "complete"
        yield* TestClock.adjust("1 second")
        assert.deepStrictEqual(yield* parseClassificationNow(headers(cookie)), {
          id: "admin-1763125034000",
        })
      }).pipe(Effect.provide(layer))
    }
  )
})

describe("Parse now on the investor-type parse run", () => {
  it.effect(
    "starts an investor-type parse run, then refuses while it runs, apart from the classification parse run",
    () => {
      const { layer, mails, classificationWorkflow, investorTypeWorkflow } =
        archive()
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        yield* TestClock.setTime(1_763_125_032_000)
        assert.deepStrictEqual(yield* parseInvestorTypeNow(headers(cookie)), {
          id: "admin-1763125032000",
        })
        assert.deepStrictEqual(
          investorTypeWorkflow.instances.get("admin-1763125032000")?.options
            .params,
          { trigger: "admin" }
        )
        const page = yield* shareholdingArchivePage(headers(cookie))
        assert.isTrue(page.lastInvestorTypeParseRun?.inProgress)
        assert.deepInclude(page.lastInvestorTypeParseRun?.result, {
          trigger: "admin",
          outcome: "running",
          monthsParsed: 0,
          parseFailures: [],
        })
        // The classification parse run has a run store of its own.
        assert.isUndefined(page.lastClassificationParseRun)

        yield* TestClock.adjust("1 second")
        assert.deepStrictEqual(
          yield* Effect.flip(parseInvestorTypeNow(headers(cookie))),
          new Conflict({ message: "A parse run is in progress." })
        )
        assert.deepStrictEqual(createdIds(investorTypeWorkflow), [
          "admin-1763125032000",
        ])
        // A classification parse run starts while it runs.
        assert.deepStrictEqual(yield* parseClassificationNow(headers(cookie)), {
          id: "admin-1763125033000",
        })
        assert.deepStrictEqual(createdIds(classificationWorkflow), [
          "admin-1763125033000",
        ])
      }).pipe(Effect.provide(layer))
    }
  )
})

describe("Parse now on the above-1% parse run", () => {
  it.effect(
    "starts an above-1% parse run, then refuses while it runs, apart from the investor-type parse run",
    () => {
      const { layer, mails, investorTypeWorkflow, above1Workflow } = archive()
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        yield* TestClock.setTime(1_763_125_032_000)
        assert.deepStrictEqual(yield* parseAbove1Now(headers(cookie)), {
          id: "admin-1763125032000",
        })
        assert.deepStrictEqual(
          above1Workflow.instances.get("admin-1763125032000")?.options.params,
          { trigger: "admin" }
        )
        const page = yield* shareholdingArchivePage(headers(cookie))
        assert.isTrue(page.lastAbove1ParseRun?.inProgress)
        assert.deepInclude(page.lastAbove1ParseRun?.result, {
          trigger: "admin",
          outcome: "running",
          monthsParsed: 0,
          parseFailures: [],
        })
        // The investor-type parse run has a run store of its own.
        assert.isUndefined(page.lastInvestorTypeParseRun)

        yield* TestClock.adjust("1 second")
        assert.deepStrictEqual(
          yield* Effect.flip(parseAbove1Now(headers(cookie))),
          new Conflict({ message: "A parse run is in progress." })
        )
        assert.deepStrictEqual(createdIds(above1Workflow), [
          "admin-1763125032000",
        ])
        // An investor-type parse run starts while it runs.
        assert.deepStrictEqual(yield* parseInvestorTypeNow(headers(cookie)), {
          id: "admin-1763125033000",
        })
        assert.deepStrictEqual(createdIds(investorTypeWorkflow), [
          "admin-1763125033000",
        ])
      }).pipe(Effect.provide(layer))
    }
  )
})

describe("Parse now on the above-5% parse run", () => {
  it.effect(
    "starts an above-5% parse run, then refuses while it runs, apart from the above-1% parse run",
    () => {
      const { layer, mails, above1Workflow, above5Workflow } = archive()
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        yield* TestClock.setTime(1_763_125_032_000)
        assert.deepStrictEqual(yield* parseAbove5Now(headers(cookie)), {
          id: "admin-1763125032000",
        })
        assert.deepStrictEqual(
          above5Workflow.instances.get("admin-1763125032000")?.options.params,
          { trigger: "admin" }
        )
        const page = yield* shareholdingArchivePage(headers(cookie))
        assert.isTrue(page.lastAbove5ParseRun?.inProgress)
        assert.deepInclude(page.lastAbove5ParseRun?.result, {
          trigger: "admin",
          outcome: "running",
          monthsParsed: 0,
          parseFailures: [],
        })
        assert.isUndefined(page.lastAbove1ParseRun)

        yield* TestClock.adjust("1 second")
        assert.deepStrictEqual(
          yield* Effect.flip(parseAbove5Now(headers(cookie))),
          new Conflict({ message: "A parse run is in progress." })
        )
        assert.deepStrictEqual(createdIds(above5Workflow), [
          "admin-1763125032000",
        ])
        // An above-1% parse run starts while it runs.
        assert.deepStrictEqual(yield* parseAbove1Now(headers(cookie)), {
          id: "admin-1763125033000",
        })
        assert.deepStrictEqual(createdIds(above1Workflow), [
          "admin-1763125033000",
        ])
      }).pipe(Effect.provide(layer))
    }
  )
})

describe("opening a run of the day log", () => {
  const PARTIAL: ArchiveRunResult = {
    ...RUNNING,
    id: RunId.make("cron-2026-11-12T13"),
    startedAt: "2026-11-12T13:00:00.000Z",
    finishedAt: "2026-11-12T13:06:40.000Z",
    outcome: "partial",
    reportsAdded: 1,
    reportsChecked: 147,
    notStored: ["https://www.idx.co.id/Media/x7qp21ab/lima-persen.xlsx"],
    other: [
      {
        sourceUrl: "https://www.idx.co.id/Media/k2m9/lain.xlsx",
        description: "Laporan Kepemilikan Lainnya",
      },
    ],
  }
  const PARSED: ParseRunResult = {
    ...finishedParse("2026-10-31"),
    id: RunId.make("cron-2026-11-12"),
    startedAt: "2026-11-12T14:00:00.000Z",
    finishedAt: "2026-11-12T14:01:00.000Z",
  }

  it.effect("sends a visitor with no session to sign-in", () => {
    const { layer, db } = archive()
    seedRun(db, SHAREHOLDING_ARCHIVE, PARTIAL)
    return Effect.gen(function* () {
      const error = yield* Effect.flip(
        shareholdingRun(headers(), { kind: "archive", id: PARTIAL.id })
      )
      assert.deepStrictEqual(
        error,
        new Unauthorized({
          redirectTo: "/sign-in?redirect=%2Fadmin%2Fshareholding",
        })
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("answers not found to a member, with no word of the run", () => {
    const { layer, mails, db } = archive()
    seedRun(db, SHAREHOLDING_ARCHIVE, PARTIAL)
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)("ayu@example.com", "Ayu")
      const error = yield* Effect.flip(
        shareholdingRun(headers(cookie), { kind: "archive", id: PARTIAL.id })
      )
      assert.deepStrictEqual(error, new NotFound({ message: "" }))
    }).pipe(Effect.provide(layer))
  })

  it.effect("gives an archive run's whole record, the last run or not", () => {
    const { layer, mails, db } = archive()
    seedRun(db, SHAREHOLDING_ARCHIVE, PARTIAL)
    seedLatest(db, { ...RUNNING, outcome: "complete" })
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      assert.deepStrictEqual(
        yield* shareholdingRun(headers(cookie), {
          kind: "archive",
          id: PARTIAL.id,
        }),
        {
          kind: "archive",
          run: { result: PARTIAL, inProgress: false, workflowStatus: null },
          now: "2026-11-14T14:00:00.000Z",
        }
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("gives each parse kind's own run, though they share an id", () => {
    const { layer, mails, db } = archive()
    for (const [index, kind] of PARSE_KINDS.entries()) {
      const record: ParseRunResult = { ...PARSED, monthsParsed: index + 1 }
      seedRun(db, shareholdingParse(kind), record)
    }
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      for (const [index, kind] of PARSE_KINDS.entries()) {
        const opened = yield* shareholdingRun(headers(cookie), {
          kind: `parse-${kind}`,
          id: PARSED.id,
        })
        assert.strictEqual(opened.kind, `parse-${kind}`)
        assert.deepStrictEqual(opened.run.result, {
          ...PARSED,
          monthsParsed: index + 1,
        })
      }
    }).pipe(Effect.provide(layer))
  })

  it.effect("gives a profile snapshot run, judged by its own Workflow", () => {
    const { layer, mails, db, workflow, profileSnapshotWorkflow } = archive()
    const partial: ProfileSnapshotResult = {
      ...finishedSnapshot,
      outcome: "partial",
      failures: [{ code: StockCode.make("AADI"), message: "IDX answered 500" }],
      kept: [{ code: StockCode.make("EMAS"), lists: ["directors"] }],
    }
    const running: ProfileSnapshotResult = {
      ...finishedSnapshot,
      id: RunId.make("cron-2026-11-14"),
      startedAt: "2026-11-14T14:00:00.000Z",
      finishedAt: null,
      outcome: "running",
    }
    seedRun(db, PROFILE_SNAPSHOT, partial)
    seedRun(db, PROFILE_SNAPSHOT, running, { latest: true })
    runningInstance(profileSnapshotWorkflow, running.id)
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-14T15:00:00.000Z"))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const open = (id: RunId) =>
        shareholdingRun(headers(cookie), { kind: "profile-snapshot", id })
      assert.deepStrictEqual(yield* open(partial.id), {
        kind: "profile-snapshot",
        run: { result: partial, inProgress: false, workflowStatus: null },
        now: "2026-11-14T15:00:00.000Z",
      })
      assert.deepInclude((yield* open(running.id)).run, {
        inProgress: true,
        workflowStatus: "running",
      })
      assert.strictEqual(
        (yield* Effect.flip(open(RunId.make("cron-2026-11-07"))))._tag,
        "NotFound"
      )
      const page = yield* shareholdingArchivePage(headers(cookie))
      assert.deepStrictEqual(page.loggedRuns, [
        {
          kind: "profile-snapshot",
          id: running.id,
          trigger: "cron",
          startedAt: running.startedAt,
          finishedAt: null,
          outcome: "running",
          changed: 12,
          failureCount: 0,
          keptCount: 0,
        },
        {
          kind: "profile-snapshot",
          id: partial.id,
          trigger: "cron",
          startedAt: partial.startedAt,
          finishedAt: partial.finishedAt,
          outcome: "partial",
          changed: 12,
          failureCount: 1,
          keptCount: 1,
        },
      ])
      assert.isTrue(page.lastProfileSnapshotRun?.inProgress)
      assert.deepStrictEqual(page.status.attention, [
        { _tag: "ProfileSnapshot", run: partial, rerunning: true },
      ])
      assert.deepStrictEqual(page.status.waiting.inProgress, [
        "profile-snapshot",
      ])
      assert.deepStrictEqual(workflow.statusReads, [])
    }).pipe(Effect.provide(layer))
  })

  // ADR 0052 keeps the old fields optional.
  it.effect("gives a record written while archive runs parsed", () => {
    const { layer, mails, db } = archive()
    const old: ArchiveRunResult = {
      ...PARTIAL,
      monthsParsed: 3,
      parseFailures: [{ date: "2026-10-30", message: "No header row" }],
    }
    seedRun(db, SHAREHOLDING_ARCHIVE, old)
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const opened = yield* shareholdingRun(headers(cookie), {
        kind: "archive",
        id: old.id,
      })
      assert.deepStrictEqual(opened.run.result, old)
    }).pipe(Effect.provide(layer))
  })

  it.effect("judges a run by its kind's Workflow, as the last run is", () => {
    const { layer, mails, db, workflow, above5Workflow } = archive()
    const running: ParseRunResult = {
      ...PARSED,
      id: RunId.make("cron-2026-11-14"),
      startedAt: "2026-11-14T14:00:00.000Z",
      finishedAt: null,
      outcome: "running",
    }
    seedRun(db, shareholdingParse("above-5"), running)
    seedLatest(db, RUNNING)
    runningInstance(workflow, RUNNING.id)
    runningInstance(above5Workflow, running.id)
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-14T15:00:00.000Z"))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const open = (kind: LoggedRunKey["kind"], id: RunId) =>
        shareholdingRun(headers(cookie), { kind, id })
      assert.deepInclude((yield* open("parse-above-5", running.id)).run, {
        inProgress: true,
        workflowStatus: "running",
      })
      assert.deepInclude((yield* open("archive", RUNNING.id)).run, {
        inProgress: true,
        workflowStatus: "running",
      })
      const instance = above5Workflow.instances.get(running.id)
      assert.isDefined(instance)
      instance.status = "errored"
      instance.error = "Worker exceeded CPU time"
      const ended = yield* open("parse-above-5", running.id)
      assert.isFalse(ended.run.inProgress)
      assert.deepInclude(ended.run.result, {
        outcome: "failed",
        finishedAt: null,
        error: "Worker exceeded CPU time",
      })
    }).pipe(Effect.provide(layer))
  })

  it.effect("answers not found for a run its kind has no record of", () => {
    const { layer, mails, db } = archive()
    seedRun(db, SHAREHOLDING_ARCHIVE, PARTIAL)
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      for (const key of [
        { kind: "archive", id: RunId.make("cron-2026-11-01T13") },
        // Another kind's id.
        { kind: "parse-above-1", id: PARTIAL.id },
      ] as const)
        assert.strictEqual(
          (yield* Effect.flip(shareholdingRun(headers(cookie), key)))._tag,
          "NotFound"
        )
    }).pipe(Effect.provide(layer))
  })

  it.effect("answers a conflict while its kind's runs are importing", () => {
    const { layer, mails, bucket } = archive()
    for (let run = 0; run < 250; run++) {
      const at = Date.parse("2026-11-01T00:00:00.000Z") + run * 60_000
      const record = { ...PARTIAL, id: RunId.make(`admin-${at}`) }
      bucket.objects.set(`runs/${record.id}.json`, {
        body: JSON.stringify(record),
        contentType: "application/json",
        customMetadata: {},
      })
    }
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      assert.strictEqual(
        (yield* Effect.flip(
          shareholdingRun(headers(cookie), { kind: "archive", id: PARTIAL.id })
        ))._tag,
        "Conflict"
      )
    }).pipe(Effect.provide(layer))
  })
})
