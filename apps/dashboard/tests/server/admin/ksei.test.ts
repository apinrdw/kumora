import { assert, describe, it } from "@effect/vitest"
import type { StageKind } from "@workspace/deploy"
import { WibDate } from "@workspace/relay"
import { Conflict, NotFound, Unauthorized, WorkerEnv } from "@workspace/server"
import { Effect, Layer, Logger, References } from "effect"
import { TestClock } from "effect/testing"

import {
  deepBackfillKsei,
  kseiArchivePage,
  kseiRun,
  kseiStocksParsed,
  parseKseiNow,
  runKseiNow,
} from "@/server/admin/ksei"
import type { Mail } from "@/server/auth/mailer"
import { ArchiveBucket, MAX_LISTED_OBJECTS } from "@/server/archive/bucket"
import { RunId } from "@/server/archive/run"
import { IMPORT_BATCHES, RECORDS_AT_ONCE } from "@/server/archive/run-import"
import { RETENTION } from "@/server/archive/retention"
import { ArchiveWorkflow } from "@/server/archive/workflow"
import { recordKey, reportKey } from "@/server/ksei/keys"
import type { KseiReportKind } from "@/server/ksei/kind"
import { KseiParseWorkflow } from "@/server/ksei/parse-runs"
import type { KseiLoggedRunKey } from "@/server/ksei/logged-runs"
import { kseiIndex } from "@/server/ksei/report-index"
import type { KseiRunResult } from "@/server/ksei/run-result"
import { KSEI_PARSER_VERSION, KSEI_TABLES } from "@/server/holdings/ksei"
import type { ParseRunResult } from "@/server/holdings/parse-run-result"

import {
  ADMIN_EMAIL,
  cookiesFrom,
  linkIn,
  post,
  seam,
  send,
} from "../auth/seam.ts"
import { fakeWorkflow, type FakeWorkflow } from "../archive/fake-workflow.ts"
import { type MemoryBucket, memoryBucket } from "../archive/memory-bucket.ts"
import {
  archiveDbOf,
  KSEI_ARCHIVE,
  KSEI_PARSE,
  runCount,
  seedRun as seedRunRow,
} from "../archive/runs.ts"
import { retainedHeap } from "../../support/retained-heap.ts"
import { memoryHoldingsDb } from "../holdings/memory-holdings-db.ts"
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

// Three SHA-256s.
const A = "a".repeat(64)
const B = "b".repeat(64)
const C = "c".repeat(64)

const RUNNING: KseiRunResult = {
  id: RunId.make("cron-2026-11-14"),
  trigger: "cron",
  startedAt: "2026-11-14T03:00:00.000Z",
  finishedAt: null,
  outcome: "running",
  reportsAdded: 0,
  newVersions: 0,
  reportsChecked: 0,
  md5Mismatches: [],
  listingFailures: [],
  notStored: [],
  error: null,
  deep: null,
}

const seedRun = (bucket: MemoryBucket, run: KseiRunResult) =>
  seedRunRow(archiveDbOf(bucket), KSEI_ARCHIVE, run)

const seedLatest = (bucket: MemoryBucket, run: KseiRunResult) =>
  seedRunRow(archiveDbOf(bucket), KSEI_ARCHIVE, run, { latest: true })

const seedObject = (bucket: MemoryBucket, key: string, body: string) =>
  bucket.objects.set(key, {
    body,
    contentType: "application/octet-stream",
    customMetadata: {},
  })

// A stage whose KSEI runs were only in R2 when ArchiveDb began to hold them.
const inR2 = (
  bucket: MemoryBucket,
  run: KseiRunResult | ParseRunResult,
  prefix = "runs/"
) => putJson(bucket, `${prefix}${run.id}.json`, run)

const putJson = (bucket: MemoryBucket, key: string, value: unknown) =>
  bucket.objects.set(key, {
    body: JSON.stringify(value),
    contentType: "application/json",
    customMetadata: {},
  })

// A Deep backfill that started at `startedAt` and ended with its finds.
const deepBackfillAt = (startedAt: string): KseiRunResult => ({
  ...RUNNING,
  id: RunId.make(`deep-${Date.parse(startedAt)}`),
  trigger: "deep",
  startedAt,
  finishedAt: startedAt,
  outcome: "complete",
  deep: {
    foundFromSeed: [],
    foundByProbing: [],
    monthsNotFound: {
      "securities-statistics": [],
      "securities-holdings": [],
    },
    probeFailures: [],
  },
})

// A Run now that started and ended at `at`.
const adminAt = (at: number): KseiRunResult => ({
  ...RUNNING,
  id: RunId.make(`admin-${at}`),
  trigger: "admin",
  startedAt: new Date(at).toISOString(),
  finishedAt: new Date(at).toISOString(),
  outcome: "complete",
})

// Run nows a minute apart from `from`, one fewer than a load's import reads.
const fillALoad = (bucket: MemoryBucket, from: string) => {
  for (let run = 1; run < IMPORT_BATCHES * RECORDS_AT_ONCE; run++)
    inR2(bucket, adminAt(Date.parse(from) + run * 60_000))
}

// What a page or a start answers while its runs are still importing.
const IMPORTING = new Conflict({
  message:
    "This archive's runs are still being copied into ArchiveDb. Try again to continue.",
})

// A version of a KSEI report as a run stores it: its file, then its record.
const storeReport = (
  bucket: MemoryBucket,
  kind: KseiReportKind,
  periodEnd: string,
  sha256: string,
  file: string,
  record = "{}"
) =>
  Effect.gen(function* () {
    seedObject(bucket, yield* reportKey(kind, periodEnd, sha256), file)
    seedObject(
      bucket,
      yield* recordKey(kind, periodEnd, sha256, "2026-11-14T03:00:00.000Z", {
        filename: `${sha256}.zip`,
        etag: null,
      }),
      record
    )
  })

const archive = (stageKind: StageKind = "preview") => {
  const auth = seam()
  const bucket = memoryBucket()
  const db = archiveDbOf(bucket)
  const workflow = fakeWorkflow()
  // The KSEI parse run's own Workflow.
  const parseWorkflow = fakeWorkflow()
  const holdings = memoryHoldingsDb()
  return {
    ...auth,
    bucket,
    holdings,
    workflow,
    parseWorkflow,
    // The report index gains what the bucket holds, as the next KSEI
    // archive run's `plan` would index it.
    indexed: Effect.gen(function* () {
      yield* kseiIndex.heal(yield* (yield* ArchiveBucket).list("reports/"))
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
      Layer.effect(KseiParseWorkflow, Effect.service(ArchiveWorkflow)).pipe(
        Layer.provide(parseWorkflow.layer)
      )
    ),
  }
}

const createdIds = (workflow: FakeWorkflow) => [...workflow.instances.keys()]

describe("the KSEI archive page", () => {
  it.effect("sends a visitor with no session to sign-in", () => {
    const { layer } = archive()
    return Effect.gen(function* () {
      const error = yield* Effect.flip(kseiArchivePage(headers()))
      assert.deepStrictEqual(
        error,
        new Unauthorized({ redirectTo: "/sign-in?redirect=%2Fadmin%2Fksei" })
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("answers not found to a member, and starts no run for one", () => {
    const { layer, mails, workflow, parseWorkflow } = archive()
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)("ayu@example.com", "Ayu")
      const page = yield* Effect.flip(kseiArchivePage(headers(cookie)))
      assert.strictEqual(page._tag, "NotFound")
      const run = yield* Effect.flip(runKseiNow(headers(cookie)))
      assert.strictEqual(run._tag, "NotFound")
      const deep = yield* Effect.flip(deepBackfillKsei(headers(cookie)))
      assert.strictEqual(deep._tag, "NotFound")
      const parse = yield* Effect.flip(parseKseiNow(headers(cookie)))
      assert.strictEqual(parse._tag, "NotFound")
      assert.deepStrictEqual(createdIds(workflow), [])
      assert.deepStrictEqual(createdIds(parseWorkflow), [])
    }).pipe(Effect.provide(layer))
  })

  it.effect("shows an admin no run yet, and nothing archived", () => {
    const { layer, mails } = archive()
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-14T04:00:00.000Z"))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const page = yield* kseiArchivePage(headers(cookie))
      assert.isUndefined(page.lastRun)
      assert.isUndefined(page.lastParseRun)
      assert.deepStrictEqual(page.status, {
        state: "nothing-archived",
        attention: [],
        waiting: { inProgress: [], toParse: [] },
        newest: null,
        due: null,
        schedule: null,
      })
      assert.deepStrictEqual(page.recentRuns, [])
      assert.strictEqual(page.totals.reports, 0)
      assert.isUndefined(page.lastDeepBackfill)
      assert.isUndefined(page.lastDeepEnd)
    }).pipe(Effect.provide(layer))
  })

  it.effect("totals the reports and their size", () => {
    const { layer, mails, bucket, indexed } = archive()
    return Effect.gen(function* () {
      // Two versions of October, one of September, each with its record.
      const statistics = "securities-statistics"
      yield* storeReport(bucket, statistics, "2026-10-30", A, "zip1")
      yield* storeReport(bucket, statistics, "2026-10-30", B, "zip22")
      yield* storeReport(bucket, "securities-holdings", "2026-09-30", C, "z333")
      yield* indexed
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const { totals } = yield* kseiArchivePage(headers(cookie))
      // 13 bytes of zips, 6 of records.
      assert.deepStrictEqual(totals, { reports: 2, bytes: 19 })
    }).pipe(Effect.provide(layer))
  })
})

describe("the KSEI archive page's ArchiveDb reads", () => {
  it.effect(
    "reads the runs, Deep backfill, parse runs, totals and coverage in one ArchiveDb batch a load",
    () => {
      const { layer, mails, bucket, indexed, workflow, parseWorkflow } =
        archive()
      const db = archiveDbOf(bucket)
      const deep: KseiRunResult = {
        ...RUNNING,
        id: RunId.make("deep-1763000000000"),
        trigger: "deep",
        startedAt: "2026-11-13T02:13:20.000Z",
        finishedAt: "2026-11-13T03:00:00.000Z",
        outcome: "complete",
        deep: {
          foundFromSeed: [],
          foundByProbing: [],
          monthsNotFound: {
            "securities-statistics": [],
            "securities-holdings": ["2026-09"],
          },
          probeFailures: [],
        },
      }
      const parsed: ParseRunResult = {
        id: RunId.make("cron-2026-11-14"),
        trigger: "cron",
        startedAt: "2026-11-14T04:00:00.000Z",
        finishedAt: "2026-11-14T04:01:00.000Z",
        outcome: "partial",
        monthsParsed: 0,
        parseFailures: [{ date: "2026-10-30", message: "No sheet" }],
        error: null,
      }
      return Effect.gen(function* () {
        seedRunRow(db, KSEI_ARCHIVE, deep)
        seedLatest(bucket, RUNNING)
        seedRunRow(db, KSEI_PARSE, parsed, { latest: true })
        yield* storeReport(
          bucket,
          "securities-holdings",
          "2026-10-30",
          "a".repeat(64),
          "zip"
        )
        yield* indexed
        yield* TestClock.setTime(Date.parse("2026-11-14T05:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const before = db.batches
        const page = yield* kseiArchivePage(headers(cookie))
        assert.strictEqual(db.batches - before, 1)
        // Only a row that says running needs its Workflow instance's status.
        assert.deepStrictEqual(workflow.statusReads, [RUNNING.id, RUNNING.id])
        assert.deepStrictEqual(parseWorkflow.statusReads, [])
        assert.strictEqual(page.lastRun?.result.id, RUNNING.id)
        assert.deepStrictEqual(
          page.recentRuns.map(({ kind, id }) => [kind, id]),
          [
            ["parse-securities-holdings", parsed.id],
            ["archive", RUNNING.id],
            ["archive", deep.id],
          ]
        )
        assert.deepStrictEqual(page.lastDeepBackfill, {
          id: deep.id,
          finishedAt: deep.finishedAt,
        })
        assert.deepStrictEqual(page.lastParseRun?.result, parsed)
        assert.strictEqual(page.totals.reports, 1)
        assert.strictEqual(
          stateOf(page.coverage, HOLDINGS, "2026-10"),
          "parse-failed"
        )
        assert.strictEqual(
          stateOf(page.coverage, HOLDINGS, "2023-10"),
          "never-looked-for"
        )
      }).pipe(Effect.provide(layer))
    }
  )
})

describe("the KSEI archive page's HoldingsDb reads", () => {
  it.effect("go through no table of stocks", () => {
    const { layer, mails, holdings } = archive()
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      yield* kseiArchivePage(headers(cookie))
      const plans = holdings.statements.flatMap((statement) =>
        queryPlan(holdings, statement)
      )
      assert.include(plans.join("\n"), KSEI_TABLES.month)
      assert.notInclude(plans.join("\n"), KSEI_TABLES.stock)
    }).pipe(Effect.provide(layer))
  })
})

describe("the stocks of a parsed KSEI month", () => {
  const key = { date: WibDate.make("2026-10-30") }

  it.effect("are refused to a visitor and to a member, uncounted", () => {
    const { layer, mails, holdings } = archive()
    return Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* Effect.flip(kseiStocksParsed(headers(), key)),
        new Unauthorized({ redirectTo: "/sign-in?redirect=%2Fadmin%2Fksei" })
      )
      const cookie = yield* verified(mails)("ayu@example.com", "Ayu")
      assert.deepStrictEqual(
        yield* Effect.flip(kseiStocksParsed(headers(cookie), key)),
        new NotFound({ message: "" })
      )
      assert.deepStrictEqual(holdings.statements, [])
    }).pipe(Effect.provide(layer))
  })

  it.effect("are counted for an admin from that month's rows alone", () => {
    const { layer, mails, holdings } = archive()
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      assert.strictEqual(yield* kseiStocksParsed(headers(cookie), key), 0)
      assert.deepStrictEqual(
        holdings.statements.map(
          (statement) => queryPlan(holdings, statement)[0]
        ),
        ["SEARCH ksei_stock_month USING PRIMARY KEY (period_end=?)"]
      )
    }).pipe(Effect.provide(layer))
  })
})

describe("the KSEI archive page's Deep backfill", () => {
  it.effect(
    "finds the latest Deep backfill with finds behind more Deep backfills without them than one read takes",
    () => {
      const { layer, mails, bucket } = archive()
      const db = archiveDbOf(bucket)
      const deepAt = (epochMs: number, finds: boolean): KseiRunResult => ({
        ...RUNNING,
        id: RunId.make(`deep-${epochMs}`),
        trigger: "deep",
        startedAt: new Date(epochMs).toISOString(),
        finishedAt: new Date(epochMs + 60_000).toISOString(),
        outcome: finds ? "complete" : "failed",
        deep: finds
          ? {
              foundFromSeed: [],
              foundByProbing: [],
              monthsNotFound: {
                "securities-statistics": [],
                "securities-holdings": [],
              },
              probeFailures: [],
            }
          : null,
      })
      const found = deepAt(1_750_000_000_000, true)
      return Effect.gen(function* () {
        seedRunRow(db, KSEI_ARCHIVE, found)
        // Fifty later Deep backfills that ended without finds.
        for (let day = 1; day <= 50; day++)
          seedRunRow(
            db,
            KSEI_ARCHIVE,
            deepAt(1_750_000_000_000 + day * 86_400_000, false)
          )
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const page = yield* kseiArchivePage(headers(cookie))
        assert.deepStrictEqual(page.lastDeepBackfill, {
          id: found.id,
          finishedAt: found.finishedAt,
        })
        // The last of them to end.
        assert.deepStrictEqual(page.lastDeepEnd, {
          startedAt: new Date(
            1_750_000_000_000 + 50 * 86_400_000
          ).toISOString(),
          finishedAt: new Date(
            1_750_000_000_000 + 50 * 86_400_000 + 60_000
          ).toISOString(),
          outcome: "failed",
        })
      }).pipe(Effect.provide(layer))
    }
  )
})

describe("the KSEI archive page's last Deep backfill to end", () => {
  const found = deepBackfillAt("2026-11-01T03:00:00.000Z")
  const unrecorded: KseiRunResult = {
    ...RUNNING,
    id: RunId.make("deep-1763000000000"),
    trigger: "deep",
    startedAt: "2026-11-13T02:13:20.000Z",
  }
  // The page while a Deep backfill after `found` says running, its Workflow
  // instance as `status`.
  const pageWith = (status: "errored" | "running") => {
    const stage = archive()
    seedRun(stage.bucket, found)
    seedLatest(stage.bucket, unrecorded)
    stage.workflow.instances.set(unrecorded.id, {
      options: {
        id: unrecorded.id,
        params: { trigger: "deep" },
        retention: RETENTION,
      },
      status,
    })
    return pageAt(NOW, stage)
  }

  it.effect("is one that died unrecorded", () =>
    Effect.gen(function* () {
      const page = yield* pageWith("errored")
      assert.deepStrictEqual(page.lastDeepEnd, {
        startedAt: unrecorded.startedAt,
        finishedAt: null,
        outcome: "failed",
      })
      assert.strictEqual(page.lastDeepBackfill?.id, found.id)
    })
  )

  it.effect("isn't one in progress", () =>
    Effect.gen(function* () {
      const page = yield* pageWith("running")
      assert.deepStrictEqual(page.lastDeepEnd, {
        startedAt: found.startedAt,
        finishedAt: found.finishedAt,
        outcome: "complete",
      })
    })
  )
})

describe("the KSEI archive page's timing", () => {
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
      yield* kseiArchivePage(headers(cookie))
      assert.sameMembers(
        lines.map(({ part }) => part),
        [
          "authorize",
          "archiveDb",
          "lastRun",
          "recentRuns",
          "recentParseRuns",
          "listsRead",
          "reportIndex",
          "lastDeepBackfill",
          "lastParseRun",
          "parseCoverage",
          "reads",
          "coverage",
        ]
      )
      for (const line of lines) {
        assert.strictEqual(line.page, "ksei")
        assert.isNumber(line.ms)
      }
    }).pipe(Effect.provide(layer), Effect.provide(Logger.layer([capture])))
  })
})

describe("KSEI's Run now", () => {
  it.effect("starts an admin run, then refuses while it runs", () => {
    const { layer, mails, workflow } = archive()
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      yield* TestClock.setTime(1_763_125_032_000)
      assert.deepStrictEqual(yield* runKseiNow(headers(cookie)), {
        id: "admin-1763125032000",
      })
      assert.deepStrictEqual(
        workflow.instances.get("admin-1763125032000")?.options.params,
        { trigger: "admin" }
      )
      const page = yield* kseiArchivePage(headers(cookie))
      assert.isTrue(page.lastRun?.inProgress)
      const again = yield* Effect.flip(runKseiNow(headers(cookie)))
      assert.deepStrictEqual(
        again,
        new Conflict({ message: "A run is in progress." })
      )
      assert.deepStrictEqual(createdIds(workflow), ["admin-1763125032000"])
    }).pipe(Effect.provide(layer))
  })

  it.effect("is refused while the seeded latest run is running", () => {
    const { layer, mails, workflow, bucket } = archive()
    seedLatest(bucket, RUNNING)
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse(RUNNING.startedAt) + 60_000)
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const error = yield* Effect.flip(runKseiNow(headers(cookie)))
      assert.strictEqual(error._tag, "Conflict")
      assert.deepStrictEqual(createdIds(workflow), [])
    }).pipe(Effect.provide(layer))
  })
  it.effect(
    "refuses Run now and Deep backfill while the archive's runs are still importing, and starts once they are in",
    () => {
      const { layer, mails, workflow, bucket } = archive()
      // More Run nows of the past 30 days than two starts' imports read.
      for (const from of ["2026-11-01", "2026-11-05"])
        fillALoad(bucket, `${from}T00:00:00.000Z`)
      for (let run = 0; run < 2 * RECORDS_AT_ONCE; run++)
        inR2(bucket, adminAt(Date.parse("2026-11-09") + run * 60_000))
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        for (const start of [runKseiNow, deepBackfillKsei])
          assert.deepStrictEqual(
            yield* Effect.flip(start(headers(cookie))),
            IMPORTING
          )
        assert.deepStrictEqual(createdIds(workflow), [])
        assert.deepStrictEqual(yield* runKseiNow(headers(cookie)), {
          id: "admin-1794664800000",
        })
      }).pipe(Effect.provide(layer))
    }
  )
})

describe("KSEI's Parse now", () => {
  it.effect(
    "starts a parse run, then refuses while it runs, apart from Run now",
    () => {
      const { layer, mails, workflow, parseWorkflow } = archive()
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        yield* TestClock.setTime(1_763_125_032_000)
        assert.deepStrictEqual(yield* parseKseiNow(headers(cookie)), {
          id: "admin-1763125032000",
        })
        assert.deepStrictEqual(
          parseWorkflow.instances.get("admin-1763125032000")?.options.params,
          { trigger: "admin" }
        )
        const page = yield* kseiArchivePage(headers(cookie))
        assert.isTrue(page.lastParseRun?.inProgress)
        assert.deepInclude(page.lastParseRun?.result, {
          trigger: "admin",
          outcome: "running",
          monthsParsed: 0,
          parseFailures: [],
        })
        // The KSEI archive run has a run store of its own.
        assert.isUndefined(page.lastRun)

        yield* TestClock.adjust("1 second")
        assert.deepStrictEqual(
          yield* Effect.flip(parseKseiNow(headers(cookie))),
          new Conflict({ message: "A parse run is in progress." })
        )
        assert.deepStrictEqual(createdIds(parseWorkflow), [
          "admin-1763125032000",
        ])
        // A KSEI archive run starts while the parse run runs.
        assert.deepStrictEqual(yield* runKseiNow(headers(cookie)), {
          id: "admin-1763125033000",
        })
        assert.deepStrictEqual(createdIds(workflow), ["admin-1763125033000"])

        // Once the parse run's instance has ended, Parse now starts another.
        const instance = parseWorkflow.instances.get("admin-1763125032000")
        assert.isDefined(instance)
        instance.status = "complete"
        yield* TestClock.adjust("1 second")
        assert.deepStrictEqual(yield* parseKseiNow(headers(cookie)), {
          id: "admin-1763125034000",
        })
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "refuses Parse now while the parse run's runs are still importing, and starts once they are in",
    () => {
      const { layer, mails, parseWorkflow, bucket } = archive()
      // More parse runs of the past 30 days than one start's import reads.
      for (let run = 0; run < IMPORT_BATCHES * RECORDS_AT_ONCE + 50; run++) {
        const at = Date.parse("2026-11-01T00:00:00.000Z") + run * 60_000
        const parsed: ParseRunResult = {
          id: RunId.make(`admin-${at}`),
          trigger: "admin",
          startedAt: new Date(at).toISOString(),
          finishedAt: new Date(at).toISOString(),
          outcome: "complete",
          monthsParsed: 0,
          parseFailures: [],
          error: null,
        }
        inR2(bucket, parsed, "parse-runs/")
      }
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        assert.deepStrictEqual(
          yield* Effect.flip(parseKseiNow(headers(cookie))),
          IMPORTING
        )
        assert.deepStrictEqual(createdIds(parseWorkflow), [])
        assert.deepStrictEqual(yield* parseKseiNow(headers(cookie)), {
          id: "admin-1794664800000",
        })
      }).pipe(Effect.provide(layer))
    }
  )
})

describe("KSEI's Deep backfill", () => {
  it.effect(
    "starts a Deep backfill, then refuses either start while it runs",
    () => {
      const { layer, mails, workflow } = archive()
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        yield* TestClock.setTime(1_763_125_032_000)
        assert.deepStrictEqual(yield* deepBackfillKsei(headers(cookie)), {
          id: "deep-1763125032000",
        })
        assert.deepStrictEqual(
          workflow.instances.get("deep-1763125032000")?.options.params,
          { trigger: "deep" }
        )
        const conflict = new Conflict({ message: "A run is in progress." })
        assert.deepStrictEqual(
          yield* Effect.flip(deepBackfillKsei(headers(cookie))),
          conflict
        )
        assert.deepStrictEqual(
          yield* Effect.flip(runKseiNow(headers(cookie))),
          conflict
        )
        assert.deepStrictEqual(createdIds(workflow), ["deep-1763125032000"])
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "gives the page the latest ended Deep backfill's months not found, however old",
    () => {
      const { layer, mails, bucket } = archive()
      const ended = (id: string, startedAt: string, notFound: string) => ({
        ...RUNNING,
        id: RunId.make(id),
        trigger: "deep" as const,
        startedAt,
        finishedAt: startedAt,
        outcome: "complete" as const,
        deep: {
          foundFromSeed: [],
          foundByProbing: [],
          monthsNotFound: {
            "securities-statistics": [notFound],
            "securities-holdings": [],
          },
          probeFailures: [],
        },
      })
      seedRun(
        bucket,
        ended("deep-1700000000000", "2023-11-14T22:13:20.000Z", "2019-05")
      )
      seedRun(
        bucket,
        ended("deep-1750000000000", "2025-06-15T15:06:40.000Z", "2020-07")
      )
      // Still running: no finds yet.
      seedRun(bucket, {
        ...RUNNING,
        id: RunId.make("deep-1763125032000"),
        trigger: "deep",
        startedAt: "2026-11-14T13:57:12.000Z",
      })
      seedRun(bucket, {
        ...RUNNING,
        finishedAt: RUNNING.startedAt,
        outcome: "complete",
      })
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const page = yield* kseiArchivePage(headers(cookie))
        assert.deepStrictEqual(page.lastDeepBackfill, {
          id: RunId.make("deep-1750000000000"),
          finishedAt: "2025-06-15T15:06:40.000Z",
        })
        // The older Deep backfill's month is no longer known as not found.
        assert.strictEqual(
          stateOf(page.coverage, STATISTICS, "2019-05"),
          "never-looked-for"
        )
        assert.strictEqual(
          stateOf(page.coverage, STATISTICS, "2020-07"),
          "not-found"
        )
      }).pipe(Effect.provide(layer))
    }
  )
})

describe("the KSEI archive page after the cutover", () => {
  it.effect(
    "shows the last run, the recent runs and a Deep backfill older than 30 days a stage held only in R2",
    () => {
      const { layer, mails, bucket } = archive()
      const deep: KseiRunResult = {
        ...RUNNING,
        id: RunId.make("deep-1750000000000"),
        trigger: "deep",
        startedAt: "2025-06-15T15:06:40.000Z",
        finishedAt: "2025-06-15T16:00:00.000Z",
        outcome: "complete",
        deep: {
          foundFromSeed: [],
          foundByProbing: [],
          monthsNotFound: {
            "securities-statistics": ["2020-07"],
            "securities-holdings": [],
          },
          probeFailures: [],
        },
      }
      const last: KseiRunResult = {
        ...RUNNING,
        finishedAt: "2026-11-14T03:05:00.000Z",
        outcome: "complete",
      }
      for (const [key, value] of [
        [`runs/${deep.id}.json`, deep],
        [`runs/${last.id}.json`, last],
        ["runs/latest.json", { id: last.id }],
      ] as const)
        bucket.objects.set(key, {
          body: JSON.stringify(value),
          contentType: "application/json",
          customMetadata: {},
        })
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        for (const load of [1, 2]) {
          bucket.gets.length = 0
          const page = yield* kseiArchivePage(headers(cookie))
          assert.deepStrictEqual(page.lastRun?.result, last, `load ${load}`)
          assert.deepStrictEqual(
            page.recentRuns.map(({ id }) => id),
            [last.id]
          )
          assert.deepStrictEqual(page.lastDeepBackfill, {
            id: deep.id,
            finishedAt: deep.finishedAt,
          })
        }
        // The second load read no run from R2.
        assert.deepStrictEqual(
          bucket.gets.filter((key) => key.includes("runs/")),
          []
        )
      }).pipe(Effect.provide(layer))
    }
  )
})

describe("the KSEI cutover import's Deep backfill", () => {
  it.effect(
    "stops at a Deep backfill of the past 30 days, reading no older one",
    () => {
      const { layer, mails, bucket } = archive()
      const older = deepBackfillAt("2025-06-15T15:06:40.000Z")
      const recent = deepBackfillAt("2026-11-10T15:06:40.000Z")
      for (const run of [older, recent]) inR2(bucket, run)
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const page = yield* kseiArchivePage(headers(cookie))
        assert.strictEqual(page.lastDeepBackfill?.id, recent.id)
        assert.notInclude(bucket.gets, `runs/${older.id}.json`)
        assert.strictEqual(runCount(archiveDbOf(bucket), KSEI_ARCHIVE), 1)
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "keeps the Deep backfill it found when the import spans loads, reading no older one, and answers a Conflict until then",
    () => {
      const { layer, mails, bucket } = archive()
      const older = deepBackfillAt("2025-06-15T15:06:40.000Z")
      const recent = deepBackfillAt("2026-11-10T15:06:40.000Z")
      inR2(bucket, older)
      inR2(bucket, recent)
      // With the Deep backfill they fill the first load's import, so the
      // pointer's run waits for the second load.
      fillALoad(bucket, "2026-11-01T00:00:00.000Z")
      const pointed: KseiRunResult = {
        ...RUNNING,
        id: RunId.make("cron-2026-09-01"),
        trigger: "cron",
        startedAt: "2026-09-01T03:00:00.000Z",
        finishedAt: "2026-09-01T03:05:00.000Z",
        outcome: "complete",
      }
      inR2(bucket, pointed)
      putJson(bucket, "runs/latest.json", { id: pointed.id })
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const importing = yield* Effect.flip(kseiArchivePage(headers(cookie)))
        assert.deepStrictEqual(importing, IMPORTING)
        const page = yield* kseiArchivePage(headers(cookie))
        assert.strictEqual(page.lastRun?.result.id, pointed.id)
        assert.strictEqual(page.lastDeepBackfill?.id, recent.id)
        assert.notInclude(bucket.gets, `runs/${older.id}.json`)
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "keeps a Deep backfill named at the cutoff that its Workflow started just before",
    () => {
      const { layer, mails, bucket } = archive()
      // The load at 14:30 puts the cutoff at 14:30, 30 days before. A
      // start names its run by the Worker's clock, and the run's Workflow
      // dates its start by its own, here a quarter second behind.
      const cutoff = Date.parse("2026-10-15T14:30:00.000Z")
      const atCutoff: KseiRunResult = {
        ...deepBackfillAt(new Date(cutoff - 250).toISOString()),
        id: RunId.make(`deep-${cutoff}`),
      }
      inR2(bucket, deepBackfillAt("2025-06-15T15:06:40.000Z"))
      inR2(bucket, atCutoff)
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T14:30:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const page = yield* kseiArchivePage(headers(cookie))
        assert.strictEqual(page.lastDeepBackfill?.id, atCutoff.id)
        assert.deepStrictEqual(page.recentRuns, [])
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "finds the newest Deep backfill when the cutoff passes it between two loads of one import",
    () => {
      const { layer, mails, bucket } = archive()
      // Both started just inside the first load's 30 days. The Run nows
      // fill that load's import, which reads the first of the two at most.
      const first = deepBackfillAt("2026-10-15T14:01:00.000Z")
      const newest = deepBackfillAt("2026-10-15T14:02:00.000Z")
      inR2(bucket, first)
      inR2(bucket, newest)
      fillALoad(bucket, "2026-11-01T00:00:00.000Z")
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const importing = yield* Effect.flip(kseiArchivePage(headers(cookie)))
        assert.instanceOf(importing, Conflict)
        // Both Deep backfills are older than 30 days by the second load.
        yield* TestClock.adjust("5 minutes")
        const page = yield* kseiArchivePage(headers(cookie))
        assert.strictEqual(page.lastDeepBackfill?.id, newest.id)
      }).pipe(Effect.provide(layer))
    }
  )
  it.effect(
    "shows a last run that its trigger's reader passes over, and the older run the reader takes",
    () => {
      const { layer, mails, bucket } = archive()
      // The pointer names a Deep backfill that failed before its finds, older
      // than 30 days: only the latest scan keeps it.
      const pointed: KseiRunResult = {
        ...deepBackfillAt("2026-09-01T03:00:00.000Z"),
        outcome: "failed",
        error: "KSEI answered 503",
        deep: null,
      }
      const withFinds = deepBackfillAt("2025-06-15T15:06:40.000Z")
      inR2(bucket, pointed)
      inR2(bucket, withFinds)
      putJson(bucket, "runs/latest.json", { id: pointed.id })
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const page = yield* kseiArchivePage(headers(cookie))
        assert.deepStrictEqual(page.lastRun?.result, pointed)
        assert.strictEqual(page.lastDeepBackfill?.id, withFinds.id)
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "resumes a reader's scan on the next load, reading no record twice",
    () => {
      const { layer, mails, bucket } = archive()
      // More Deep backfills without finds, all older than 30 days, than one
      // load's import reads, and behind them the one with finds.
      const withFinds = deepBackfillAt("2025-06-15T15:06:40.000Z")
      inR2(bucket, withFinds)
      const without = IMPORT_BATCHES * RECORDS_AT_ONCE + 50
      for (let run = 0; run < without; run++)
        inR2(bucket, {
          ...deepBackfillAt(
            new Date(
              Date.parse("2026-01-01T00:00:00.000Z") + run * 3_600_000
            ).toISOString()
          ),
          deep: null,
        })
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const importing = yield* Effect.flip(kseiArchivePage(headers(cookie)))
        assert.instanceOf(importing, Conflict)
        const page = yield* kseiArchivePage(headers(cookie))
        assert.strictEqual(page.lastDeepBackfill?.id, withFinds.id)
        const reads = bucket.gets.filter((key) => key.startsWith("runs/deep-"))
        assert.strictEqual(reads.length, without + 1)
        assert.strictEqual(new Set(reads).size, without + 1)
        assert.strictEqual(runCount(archiveDbOf(bucket), KSEI_ARCHIVE), 1)
      }).pipe(Effect.provide(layer))
    }
  )
})

describe("the KSEI cutover import's reads of KSEI's lists", () => {
  for (const trigger of ["cron", "admin"] as const)
    it.effect(`brings along a ${trigger} run older than 30 days`, () => {
      const stage = archive("production")
      const runOn = (day: string): KseiRunResult => {
        const startedAt = `${day}T03:00:00.000Z`
        return {
          ...RUNNING,
          id: RunId.make(
            trigger === "cron"
              ? `cron-${day}`
              : `admin-${Date.parse(startedAt)}`
          ),
          trigger,
          startedAt,
          finishedAt: startedAt,
          outcome: "complete",
        }
      }
      inR2(stage.bucket, runOn("2026-10-08"))
      // Newer ones that didn't read both lists, older than 30 days too.
      inR2(stage.bucket, {
        ...runOn("2026-10-09"),
        outcome: "partial",
        listingFailures: [{ kind: HOLDINGS, message: "405" }],
      })
      inR2(stage.bucket, { ...runOn("2026-10-10"), outcome: "failed" })
      return Effect.gen(function* () {
        yield* record(stage.bucket, STATISTICS, "2026-08-31")
        const { coverage } = yield* pageAt(NOW, stage)
        // September's deadline is October 7.
        assert.strictEqual(stateOf(coverage, HOLDINGS, "2026-09"), "late")
        assert.strictEqual(stateOf(coverage, STATISTICS, "2026-09"), "late")
        assert.strictEqual(
          stateOf(coverage, HOLDINGS, "2026-10"),
          "not-archived-yet"
        )
      })
    })
})

describe("the KSEI cutover import's parse runs", () => {
  it.effect(
    "shows a last parse run that started on the cutoff's day, before the past 30 days, and its parse failures",
    () => {
      const { layer, mails, bucket, indexed } = archive()
      // The load at 14:30 puts the cutoff at 14:30, 30 days before. The
      // daily cron's run of that day started at 04:00.
      const atCutoff: ParseRunResult = {
        id: RunId.make("cron-2026-10-15"),
        trigger: "cron",
        startedAt: "2026-10-15T04:00:00.000Z",
        finishedAt: "2026-10-15T04:01:00.000Z",
        outcome: "partial",
        monthsParsed: 0,
        parseFailures: [{ date: "2026-09-30", message: "No sheet" }],
        error: null,
      }
      inR2(bucket, atCutoff, "parse-runs/")
      putJson(bucket, "parse-runs/latest.json", { id: atCutoff.id })
      return Effect.gen(function* () {
        yield* storeReport(
          bucket,
          "securities-holdings",
          "2026-09-30",
          "a".repeat(64),
          "zip"
        )
        yield* indexed
        yield* TestClock.setTime(Date.parse("2026-11-14T14:30:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const page = yield* kseiArchivePage(headers(cookie))
        assert.deepStrictEqual(page.lastParseRun?.result, atCutoff)
        const september = monthOf(page.coverage, HOLDINGS, "2026-09")
        assert.strictEqual(september?.state, "parse-failed")
        assert.deepInclude(september, {
          parse: {
            date: "2026-09-30",
            state: "failed",
            newestSha256: A,
            parsed: null,
            staleCauses: [],
            failure: { message: "No sheet", run: atCutoff.id },
          },
        })
      }).pipe(Effect.provide(layer))
    }
  )
})

type Coverage = Effect.Success<ReturnType<typeof kseiArchivePage>>["coverage"]

const monthOf = (coverage: Coverage, kind: KseiReportKind, month: string) =>
  coverage.years
    .flatMap(({ months }) => months)
    .find((cell) => cell?.month === month)?.kinds[kind]

const stateOf = (coverage: Coverage, kind: KseiReportKind, month: string) =>
  monthOf(coverage, kind, month)?.state

const monthNames = (coverage: Coverage) =>
  coverage.years.flatMap(({ months }) =>
    months.flatMap((cell) => (cell === null ? [] : [cell.month]))
  )

const STATISTICS = "securities-statistics"
const HOLDINGS = "securities-holdings"

const record = (
  bucket: MemoryBucket,
  kind: KseiReportKind,
  periodEnd: string
) => storeReport(bucket, kind, periodEnd, A, "z")

// The page as an admin reads it at `now`.
const pageAt = (
  now: string,
  { layer, mails, indexed }: ReturnType<typeof archive>
) =>
  Effect.gen(function* () {
    yield* indexed
    yield* TestClock.setTime(Date.parse(now))
    const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
    return yield* kseiArchivePage(headers(cookie))
  }).pipe(Effect.provide(layer))

const NOW = "2026-11-14T14:00:00.000Z"

describe("the KSEI coverage", () => {
  const deepBackfill = (
    finds: Partial<NonNullable<KseiRunResult["deep"]>>,
    startedAt = RUNNING.startedAt
  ): KseiRunResult => ({
    ...deepBackfillAt(startedAt),
    deep: {
      foundFromSeed: [],
      foundByProbing: [],
      monthsNotFound: { [STATISTICS]: [], [HOLDINGS]: [] },
      probeFailures: [],
      ...finds,
    },
  })

  it.effect("runs from November 2018 to the last ended month", () =>
    Effect.gen(function* () {
      const { coverage } = yield* pageAt(NOW, archive())
      const months = monthNames(coverage)
      assert.strictEqual(months[0], "2018-11")
      assert.strictEqual(months.at(-1), "2026-10")
      assert.strictEqual(coverage.newestEnded, "2026-10")
      // 2018's first ten months are blank.
      assert.strictEqual(coverage.years[0]?.months.length, 12)
      assert.strictEqual(months.length, 2 + 7 * 12 + 10)
    })
  )

  it.effect("ends with the month that ended at midnight WIB", () =>
    Effect.gen(function* () {
      // 23:59 WIB on Nov 30, then 00:00 on Dec 1.
      const before = yield* pageAt("2026-11-30T16:59:00.000Z", archive())
      assert.strictEqual(before.coverage.newestEnded, "2026-10")
      const after = yield* pageAt("2026-11-30T17:00:00.000Z", archive())
      assert.strictEqual(after.coverage.newestEnded, "2026-11")
      assert.strictEqual(monthNames(after.coverage).at(-1), "2026-11")
    })
  )

  it.effect(
    "has the running month once either kind holds it, the newest ended month still the one before",
    () =>
      Effect.gen(function* () {
        const held = archive()
        yield* record(held.bucket, HOLDINGS, "2026-11-13")
        const { coverage } = yield* pageAt(NOW, held)
        assert.strictEqual(monthNames(coverage).at(-1), "2026-11")
        assert.strictEqual(coverage.newestEnded, "2026-10")
        assert.strictEqual(stateOf(coverage, HOLDINGS, "2026-11"), "not-parsed")
        assert.deepStrictEqual(monthOf(coverage, STATISTICS, "2026-11"), {
          state: "not-archived-yet",
          deadline: "2026-12-07T03:00:00.000Z",
        })
      })
  )

  it.effect(
    "shows a month in the KSEI listing range as not archived yet, with its deadline",
    () =>
      Effect.gen(function* () {
        // An older Deep backfill probed to December 2023 whatever the range.
        const stage = archive()
        seedRun(
          stage.bucket,
          deepBackfill(
            {
              monthsNotFound: { [STATISTICS]: ["2023-11"], [HOLDINGS]: [] },
            },
            "2025-06-15T15:06:40.000Z"
          )
        )
        const { coverage } = yield* pageAt(NOW, stage)
        assert.deepStrictEqual(monthOf(coverage, STATISTICS, "2023-11"), {
          state: "not-archived-yet",
          deadline: "2023-12-07T03:00:00.000Z",
        })
        assert.deepStrictEqual(monthOf(coverage, HOLDINGS, "2023-12"), {
          state: "not-archived-yet",
          deadline: "2024-01-07T03:00:00.000Z",
        })
        assert.strictEqual(
          stateOf(coverage, HOLDINGS, "2026-10"),
          "not-archived-yet"
        )
        assert.strictEqual(
          stateOf(coverage, STATISTICS, "2023-10"),
          "never-looked-for"
        )
      })
  )

  it.effect("takes a month out of the range as the next one enters it", () =>
    Effect.gen(function* () {
      const { coverage } = yield* pageAt("2026-12-01T03:00:00.000Z", archive())
      assert.strictEqual(
        stateOf(coverage, STATISTICS, "2023-11"),
        "never-looked-for"
      )
      assert.strictEqual(
        stateOf(coverage, STATISTICS, "2023-12"),
        "not-archived-yet"
      )
      assert.strictEqual(
        stateOf(coverage, STATISTICS, "2026-11"),
        "not-archived-yet"
      )
    })
  )

  it.effect(
    "shows an older month not found by the latest Deep backfill, else never looked for",
    () =>
      Effect.gen(function* () {
        const stage = archive()
        seedRun(
          stage.bucket,
          deepBackfill({
            monthsNotFound: {
              [STATISTICS]: ["2018-12"],
              [HOLDINGS]: ["2019-03", "2019-05"],
            },
          })
        )
        yield* record(stage.bucket, STATISTICS, "2018-11-30")
        // Stored after the Deep backfill looked: held wins.
        yield* record(stage.bucket, HOLDINGS, "2019-03-29")
        // A zip without its record is not a complete version.
        seedObject(
          stage.bucket,
          yield* reportKey(HOLDINGS, "2019-04-30", B),
          "z"
        )
        // Before the archive's first month: not shown, though held.
        yield* record(stage.bucket, HOLDINGS, "2018-10-31")
        const { coverage } = yield* pageAt(NOW, stage)
        assert.isUndefined(monthOf(coverage, HOLDINGS, "2018-10"))
        assert.strictEqual(stateOf(coverage, STATISTICS, "2018-11"), "held")
        assert.deepStrictEqual(monthOf(coverage, STATISTICS, "2018-12"), {
          state: "not-found",
        })
        assert.strictEqual(stateOf(coverage, HOLDINGS, "2019-03"), "not-parsed")
        assert.deepStrictEqual(monthOf(coverage, HOLDINGS, "2019-04"), {
          state: "never-looked-for",
          probe: { outcome: "nothing-stored" },
        })
        assert.strictEqual(stateOf(coverage, HOLDINGS, "2019-05"), "not-found")
      })
  )

  it.effect("says why a month's probe failed, in the kind and year alone", () =>
    Effect.gen(function* () {
      const stage = archive()
      seedRun(
        stage.bucket,
        deepBackfill({
          monthsNotFound: { [STATISTICS]: [], [HOLDINGS]: ["2021-02"] },
          probeFailures: [
            { kind: HOLDINGS, year: 2021, message: "timed out" },
            { kind: HOLDINGS, year: 2023, message: "answered 429" },
          ],
        })
      )
      const { coverage } = yield* pageAt("2026-12-01T03:00:00.000Z", stage)
      assert.deepStrictEqual(monthOf(coverage, HOLDINGS, "2021-08"), {
        state: "never-looked-for",
        probe: { outcome: "failed", message: "timed out" },
      })
      assert.strictEqual(stateOf(coverage, HOLDINGS, "2021-02"), "not-found")
      assert.deepStrictEqual(monthOf(coverage, STATISTICS, "2021-08"), {
        state: "never-looked-for",
        probe: { outcome: "nothing-stored" },
      })
      assert.deepInclude(monthOf(coverage, HOLDINGS, "2023-10"), {
        probe: { outcome: "failed", message: "answered 429" },
      })
      // In the KSEI listing range when the run started, but until December 2026
      // a Deep backfill probed every month to the end of 2023.
      assert.deepInclude(monthOf(coverage, HOLDINGS, "2023-11"), {
        probe: { outcome: "failed", message: "answered 429" },
      })
    })
  )

  it.effect(
    "gives a month the Deep backfill left to KSEI's lists no failed probe",
    () =>
      Effect.gen(function* () {
        const stage = archive()
        seedRun(
          stage.bucket,
          deepBackfill(
            {
              probeFailures: [
                { kind: HOLDINGS, year: 2024, message: "timed out" },
              ],
            },
            "2027-03-14T03:00:00.000Z"
          )
        )
        const { coverage } = yield* pageAt("2027-04-01T03:00:00.000Z", stage)
        assert.deepInclude(monthOf(coverage, HOLDINGS, "2024-02"), {
          probe: { outcome: "failed", message: "timed out" },
        })
        assert.deepInclude(monthOf(coverage, HOLDINGS, "2024-03"), {
          state: "never-looked-for",
          probe: null,
        })
      })
  )

  it.effect(
    "says which file the Deep backfill couldn't store of a month, in the kind alone",
    () =>
      Effect.gen(function* () {
        const stage = archive()
        seedRun(stage.bucket, {
          ...deepBackfill({
            probeFailures: [
              { kind: STATISTICS, year: 2021, message: "timed out" },
            ],
          }),
          outcome: "partial",
          notStored: [
            "BalanceposEfek20210831.zip",
            "StatisEfek20210930.txt.zip",
            // Listed when the run started, and no more.
            "BalanceposEfek20231130.zip",
          ],
        })
        const { coverage } = yield* pageAt("2026-12-01T03:00:00.000Z", stage)
        const notStored = (filename: string) => ({
          state: "never-looked-for" as const,
          probe: { outcome: "not-stored" as const, filename },
        })
        assert.deepStrictEqual(
          monthOf(coverage, HOLDINGS, "2021-08"),
          notStored("BalanceposEfek20210831.zip")
        )
        assert.deepInclude(monthOf(coverage, STATISTICS, "2021-08"), {
          probe: { outcome: "failed", message: "timed out" },
        })
        assert.deepStrictEqual(
          monthOf(coverage, STATISTICS, "2021-09"),
          notStored("StatisEfek20210930.txt.zip")
        )
        assert.deepStrictEqual(
          monthOf(coverage, HOLDINGS, "2023-11"),
          notStored("BalanceposEfek20231130.zip")
        )
      })
  )

  it.effect(
    "lists every version of a held month, newest first, with no R2 read",
    () =>
      Effect.gen(function* () {
        const stage = archive()
        const version = (
          periodEnd: string,
          sha256: string,
          at: string,
          zip: string
        ) =>
          Effect.gen(function* () {
            seedObject(
              stage.bucket,
              yield* reportKey(STATISTICS, periodEnd, sha256),
              zip
            )
            seedObject(
              stage.bucket,
              yield* recordKey(STATISTICS, periodEnd, sha256, at, {
                filename: `${sha256}.zip`,
                etag: at,
              }),
              "{}"
            )
          })
        yield* version("2026-10-30", A, "2026-11-01T03:00:00.000Z", "z")
        yield* version("2026-10-30", B, "2026-11-03T03:00:00.000Z", "zip")
        // The first file again, under another ETag: still one version.
        yield* version("2026-10-30", A, "2026-11-02T03:00:00.000Z", "z")
        const { coverage } = yield* pageAt(NOW, stage)
        assert.deepStrictEqual(
          stage.bucket.gets.filter((key) => key.startsWith("reports/")),
          []
        )
        assert.deepStrictEqual(monthOf(coverage, STATISTICS, "2026-10"), {
          state: "held",
          versions: [
            {
              date: "2026-10-30",
              sha256: B,
              key: `reports/securities-statistics/2026-10-30/${B}.zip`,
              archivedAt: "2026-11-03T03:00:00.000Z",
              bytes: 3,
            },
            {
              date: "2026-10-30",
              sha256: A,
              key: `reports/securities-statistics/2026-10-30/${A}.zip`,
              archivedAt: "2026-11-02T03:00:00.000Z",
              bytes: 1,
            },
          ],
          parse: null,
        })
      })
  )

  it.effect(
    "lists every version of the largest archive the bucket lists, in 16 MiB",
    () =>
      Effect.gen(function* () {
        const stage = archive()
        const largest = MAX_LISTED_OBJECTS / 2
        // Every version of one month, which the page renders in one list.
        for (let n = 0; n < largest; n++)
          yield* storeReport(
            stage.bucket,
            STATISTICS,
            "2026-10-30",
            n.toString(16).padStart(64, "0"),
            "z"
          )
        const before = yield* retainedHeap
        const { coverage } = yield* pageAt(NOW, stage)
        // What seeds the index is counted with the page.
        const retained = ((yield* retainedHeap) - before) / 2 ** 20
        const october = monthOf(coverage, STATISTICS, "2026-10")
        assert.lengthOf(
          october !== undefined && "versions" in october
            ? october.versions
            : [],
          largest
        )
        assert.isBelow(retained, 16, `${retained.toFixed(1)} MiB retained`)
        // What the page sends the browser.
        assert.isBelow(JSON.stringify(coverage).length, 2 * 2 ** 20)
      }),
    { timeout: 30_000 }
  )

  it.effect("gives a held Securities holdings month its parse coverage", () =>
    Effect.gen(function* () {
      const stage = archive()
      yield* record(stage.bucket, HOLDINGS, "2026-09-30")
      yield* record(stage.bucket, HOLDINGS, "2026-10-30")
      const parsed: ParseRunResult = {
        id: RunId.make("cron-2026-11-14"),
        trigger: "cron",
        startedAt: "2026-11-14T04:00:00.000Z",
        finishedAt: "2026-11-14T04:01:00.000Z",
        outcome: "partial",
        monthsParsed: 0,
        parseFailures: [{ date: "2026-10-30", message: "No sheet" }],
        error: null,
      }
      seedRunRow(archiveDbOf(stage.bucket), KSEI_PARSE, parsed, {
        latest: true,
      })
      const { coverage } = yield* pageAt(NOW, stage)
      assert.deepInclude(monthOf(coverage, HOLDINGS, "2026-10"), {
        state: "parse-failed",
        parse: {
          date: "2026-10-30",
          state: "failed",
          newestSha256: A,
          parsed: null,
          staleCauses: [],
          failure: { message: "No sheet", run: parsed.id },
        },
      })
      assert.strictEqual(stateOf(coverage, HOLDINGS, "2026-09"), "not-parsed")
    })
  )
})

describe("an empty holdings report", () => {
  // A KSEI parse run read `periodEnd`'s version `sha256` and found it an
  // empty holdings report.
  const readEmpty = (
    { holdings }: ReturnType<typeof archive>,
    periodEnd: string,
    sha256: string
  ) =>
    holdings.database
      .prepare(
        "INSERT INTO unparsed_month VALUES ('ksei_month', ?, ?, ?, 'empty', NULL, 'cron-2026-11-14', '2026-11-14T04:00:00.000Z')"
      )
      .run(periodEnd, sha256, KSEI_PARSER_VERSION)

  const emptyMonths = (attention: ReadonlyArray<{ readonly _tag: string }>) =>
    attention.filter(({ _tag }) => _tag === "EmptyMonths")

  it.effect(
    "makes a month empty when all its reports are, and asks for a Deep backfill",
    () =>
      Effect.gen(function* () {
        const stage = archive()
        yield* record(stage.bucket, HOLDINGS, "2021-12-31")
        readEmpty(stage, "2021-12-31", A)
        const { coverage, status } = yield* pageAt(NOW, stage)
        assert.deepInclude(monthOf(coverage, HOLDINGS, "2021-12"), {
          state: "empty",
          lookedForAgain: false,
        })
        assert.strictEqual(status.state, "needs-attention")
        assert.deepStrictEqual<ReadonlyArray<unknown>>(
          emptyMonths(status.attention),
          [{ _tag: "EmptyMonths", months: ["2021-12"] }]
        )
      })
  )

  it.effect("is no month's report beside a non-empty one", () =>
    Effect.gen(function* () {
      const stage = archive()
      yield* record(stage.bucket, HOLDINGS, "2021-12-31")
      yield* storeReport(stage.bucket, HOLDINGS, "2021-12-30", B, "z")
      readEmpty(stage, "2021-12-31", A)
      const { coverage, status } = yield* pageAt(NOW, stage)
      const december = monthOf(coverage, HOLDINGS, "2021-12")
      assert.strictEqual(december?.state, "not-parsed")
      assert.strictEqual(
        december !== undefined && "parse" in december
          ? december.parse?.date
          : undefined,
        "2021-12-30"
      )
      assert.deepStrictEqual(emptyMonths(status.attention), [])
    })
  )

  it.effect(
    "asks nothing more once a later Deep backfill found nothing else",
    () =>
      Effect.gen(function* () {
        const stage = archive()
        yield* record(stage.bucket, HOLDINGS, "2021-12-31")
        readEmpty(stage, "2021-12-31", A)
        // It ended after the report was archived, and probed December.
        const deep = deepBackfillAt("2026-11-14T05:00:00.000Z")
        seedLatest(stage.bucket, {
          ...deep,
          deep: deep.deep && {
            ...deep.deep,
            monthsNotFound: {
              "securities-statistics": [],
              "securities-holdings": ["2021-12"],
            },
          },
        })
        const { coverage, status } = yield* pageAt(NOW, stage)
        assert.deepInclude(monthOf(coverage, HOLDINGS, "2021-12"), {
          state: "empty",
          lookedForAgain: true,
        })
        assert.deepStrictEqual(emptyMonths(status.attention), [])
      })
  )

  it.effect("still asks after a Deep backfill that ended before it", () =>
    Effect.gen(function* () {
      const stage = archive()
      yield* record(stage.bucket, HOLDINGS, "2021-12-31")
      readEmpty(stage, "2021-12-31", A)
      const deep = deepBackfillAt("2026-11-13T05:00:00.000Z")
      seedLatest(stage.bucket, {
        ...deep,
        deep: deep.deep && {
          ...deep.deep,
          monthsNotFound: {
            "securities-statistics": [],
            "securities-holdings": ["2021-12"],
          },
        },
      })
      const { status } = yield* pageAt(NOW, stage)
      assert.lengthOf(emptyMonths(status.attention), 1)
    })
  )
})

describe("late KSEI reports", () => {
  const NOT_YET = "not-archived-yet" as const
  // 10:00 WIB on Nov 7: October's deadline.
  const DEADLINE = "2026-11-07T03:00:00.000Z"
  const BEFORE = "2026-11-07T02:59:59.999Z"

  const ended = (
    startedAt: string,
    run: Partial<KseiRunResult> = {}
  ): KseiRunResult => ({
    ...RUNNING,
    id: RunId.make(`admin-${Date.parse(startedAt)}`),
    trigger: "admin",
    startedAt,
    finishedAt: startedAt,
    outcome: "complete",
    ...run,
  })
  const unread = (kind: KseiReportKind): Partial<KseiRunResult> => ({
    outcome: "partial",
    listingFailures: [{ kind, message: "KSEI answered 405" }],
  })

  // Both kinds' states of October, and of `month`, in an archive that holds
  // one report and saw `runs`.
  const octoberAfter = (
    runs: ReadonlyArray<KseiRunResult>,
    {
      stage = "production",
      now = NOW,
      held = ["2026-09-30"],
      month = "2026-10",
    }: {
      stage?: StageKind
      now?: string
      held?: ReadonlyArray<string>
      month?: string
    } = {}
  ) =>
    Effect.gen(function* () {
      const stores = archive(stage)
      for (const periodEnd of held)
        yield* record(stores.bucket, STATISTICS, periodEnd)
      runs.forEach((run, index) =>
        seedRunRow(archiveDbOf(stores.bucket), KSEI_ARCHIVE, run, {
          latest: index === runs.length - 1,
        })
      )
      const page = yield* pageAt(now, stores)
      return {
        page,
        states: [
          stateOf(page.coverage, STATISTICS, month),
          stateOf(page.coverage, HOLDINGS, month),
        ],
        late: page.status.attention.filter(
          ({ _tag }) => _tag === "LateReports"
        ),
      }
    })

  it.effect("are late once a run at their deadline read their list", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        (yield* octoberAfter([ended(BEFORE)], { now: DEADLINE })).states,
        [NOT_YET, NOT_YET]
      )
      // The deadline alone proves nothing.
      assert.deepStrictEqual((yield* octoberAfter([ended(BEFORE)])).states, [
        NOT_YET,
        NOT_YET,
      ])
      const { page, states } = yield* octoberAfter([ended(DEADLINE)], {
        now: "2026-11-07T03:01:00.000Z",
      })
      assert.deepStrictEqual(states, ["late", "late"])
      assert.deepStrictEqual(monthOf(page.coverage, HOLDINGS, "2026-10"), {
        state: "late",
        deadline: DEADLINE,
      })
      assert.strictEqual(page.status.state, "needs-attention")
    })
  )

  const RUNS: ReadonlyArray<
    readonly [
      name: string,
      run: Partial<KseiRunResult>,
      states: ReadonlyArray<"late" | typeof NOT_YET>,
    ]
  > = [
    ["failed", { outcome: "failed", error: "405" }, [NOT_YET, NOT_YET]],
    [
      "is in progress",
      { outcome: "running", finishedAt: null },
      [NOT_YET, NOT_YET],
    ],
    ["couldn't read statistics' list", unread(STATISTICS), [NOT_YET, "late"]],
    ["couldn't read holdings' list", unread(HOLDINGS), ["late", NOT_YET]],
    [
      "couldn't store a report of a list it read",
      { outcome: "partial", notStored: ["StatisEfek20261030.txt.zip"] },
      ["late", "late"],
    ],
    [
      "was a Deep backfill with a failed probe",
      {
        outcome: "partial",
        trigger: "deep",
        deep: {
          foundFromSeed: [],
          foundByProbing: [],
          monthsNotFound: { [STATISTICS]: [], [HOLDINGS]: [] },
          probeFailures: [{ kind: HOLDINGS, year: 2021, message: "429" }],
        },
      },
      ["late", "late"],
    ],
    [
      "was a Deep backfill that couldn't read holdings' list",
      { ...unread(HOLDINGS), trigger: "deep" },
      ["late", NOT_YET],
    ],
  ]
  for (const [name, run, states] of RUNS)
    it.effect(`are judged by a run at the deadline that ${name}`, () =>
      Effect.gen(function* () {
        const judged = yield* octoberAfter([
          ended(BEFORE),
          ended(DEADLINE, run),
        ])
        assert.deepStrictEqual(judged.states, [...states])
      })
    )

  it.effect("stay late after runs that read no list", () =>
    Effect.gen(function* () {
      const { states } = yield* octoberAfter([
        ended(DEADLINE, unread(STATISTICS)),
        ended("2026-11-08T03:00:00.000Z", unread(HOLDINGS)),
        ended("2026-11-09T03:00:00.000Z", { outcome: "failed" }),
      ])
      assert.deepStrictEqual(states, ["late", "late"])
    })
  )

  it.effect("are judged by a run older than the day log", () =>
    Effect.gen(function* () {
      const { page, states } = yield* octoberAfter(
        [
          ended(DEADLINE),
          ended("2026-12-13T03:00:00.000Z", { outcome: "failed" }),
        ],
        { now: "2026-12-14T14:00:00.000Z" }
      )
      assert.lengthOf(page.recentRuns, 1)
      assert.deepStrictEqual(states, ["late", "late"])
      assert.strictEqual(stateOf(page.coverage, STATISTICS, "2026-11"), NOT_YET)
    })
  )

  it.effect("are late to the range's edge, however old", () =>
    Effect.gen(function* () {
      const run = ended("2026-11-14T03:00:00.000Z")
      const oldest = yield* octoberAfter([run], { month: "2023-11" })
      assert.deepStrictEqual(oldest.states, ["late", "late"])
      assert.deepStrictEqual(
        (yield* octoberAfter([run], { month: "2023-10" })).states,
        ["never-looked-for", "never-looked-for"]
      )
      assert.deepStrictEqual(
        (yield* octoberAfter([run], {
          month: "2023-11",
          now: "2026-12-01T03:00:00.000Z",
        })).states,
        ["never-looked-for", "never-looked-for"]
      )
      // A whole range of one kind, and September of the other held.
      const months = (kind: KseiReportKind) =>
        oldest.late.flatMap((each) =>
          each._tag === "LateReports" && each.kind === kind ? each.months : []
        )
      assert.lengthOf(oldest.late, 2)
      assert.lengthOf(months(HOLDINGS), 36)
      assert.lengthOf(months(STATISTICS), 35)
      assert.deepStrictEqual(months(HOLDINGS)[0], {
        month: "2026-10",
        deadline: DEADLINE,
      })
      assert.strictEqual(months(HOLDINGS).at(-1)?.month, "2023-11")
    })
  )

  it.effect("are judged across a year's end", () =>
    Effect.gen(function* () {
      const december = (startedAt: string) =>
        octoberAfter([ended(startedAt)], {
          now: "2027-01-08T14:00:00.000Z",
          month: "2026-12",
        })
      assert.deepStrictEqual(
        (yield* december("2027-01-07T02:59:59.999Z")).states,
        [NOT_YET, NOT_YET]
      )
      const { page, states } = yield* december("2027-01-07T03:00:00.000Z")
      assert.deepStrictEqual(states, ["late", "late"])
      assert.deepInclude(monthOf(page.coverage, STATISTICS, "2026-12"), {
        deadline: "2027-01-07T03:00:00.000Z",
      })
    })
  )

  it.effect("are never of the running month", () =>
    Effect.gen(function* () {
      const { states } = yield* octoberAfter([ended(NOW)], {
        held: ["2026-11-13"],
        month: "2026-11",
      })
      assert.deepStrictEqual(states, ["held", NOT_YET])
    })
  )

  it.effect("are none while the archive is empty", () =>
    Effect.gen(function* () {
      const { page, states, late } = yield* octoberAfter([ended(NOW)], {
        held: [],
      })
      assert.strictEqual(page.status.state, "nothing-archived")
      assert.deepStrictEqual(late, [])
      assert.deepStrictEqual(states, [NOT_YET, NOT_YET])
    })
  )

  for (const stage of ["staging", "preview", "dev", "test"] as const)
    it.effect(`are none, nor a schedule, on a ${stage} stage`, () =>
      Effect.gen(function* () {
        const { page, states } = yield* octoberAfter([ended(DEADLINE)], {
          stage,
        })
        assert.deepStrictEqual(states, [NOT_YET, NOT_YET])
        assert.deepStrictEqual(page.status.attention, [])
        assert.isNull(page.status.schedule)
        assert.deepStrictEqual(page.scheduledRuns, [])
      })
    )
})

describe("the KSEI schedule on Production", () => {
  it.effect("shows today's runs to come, and the missed ones", () =>
    Effect.gen(function* () {
      const at = (now: string) =>
        Effect.gen(function* () {
          const stage = archive("production")
          seedLatest(stage.bucket, {
            ...RUNNING,
            finishedAt: "2026-11-14T03:01:00.000Z",
            outcome: "complete",
          })
          return yield* pageAt(now, stage)
        })
      // 10:30 WIB: the KSEI archive run started, and no parse run ever did.
      const morning = yield* at("2026-11-14T03:30:00.000Z")
      assert.deepStrictEqual(morning.scheduledRuns, [
        { job: "parse", at: "2026-11-14T04:00:00.000Z" },
      ])
      assert.deepStrictEqual(morning.status.schedule, {
        nextParseRun: "2026-11-14T04:00:00.000Z",
      })
      assert.deepStrictEqual(morning.status.attention, [
        {
          _tag: "MissedRun",
          job: "parse",
          at: "2026-11-13T04:00:00.000Z",
          next: "2026-11-14T04:00:00.000Z",
        },
      ])
      // 00:30 WIB the next day: both are still to come.
      const night = yield* at("2026-11-14T17:30:00.000Z")
      assert.deepStrictEqual(night.scheduledRuns, [
        { job: "parse", at: "2026-11-15T04:00:00.000Z" },
        { job: "archive", at: "2026-11-15T03:00:00.000Z" },
      ])
    })
  )
})

// A partial Deep backfill with something of each kind to show.
const PARTIAL_DEEP: KseiRunResult = {
  ...deepBackfillAt("2026-11-10T02:13:20.000Z"),
  outcome: "partial",
  reportsAdded: 2,
  newVersions: 1,
  reportsChecked: 70,
  md5Mismatches: ["BalanceposEfek20260930.zip", "StatisEfek20260930.txt.zip"],
  listingFailures: [{ kind: "securities-holdings", message: "405" }],
  notStored: ["StatisEfek20261030.txt.zip"],
  deep: {
    foundFromSeed: ["StatisEfek20230131.txt.zip"],
    foundByProbing: [],
    monthsNotFound: {
      "securities-statistics": ["2019-05"],
      "securities-holdings": [],
    },
    probeFailures: [
      { kind: "securities-holdings", year: 2021, message: "timed out" },
      { kind: "securities-holdings", year: 2022, message: "timed out" },
    ],
  },
}

const PARSED: ParseRunResult = {
  id: RunId.make("cron-2026-11-13"),
  trigger: "cron",
  startedAt: "2026-11-13T04:00:00.000Z",
  finishedAt: "2026-11-13T04:01:00.000Z",
  outcome: "partial",
  monthsParsed: 1,
  parseFailures: [{ date: "2026-10-30", message: "No sheet" }],
  error: null,
}

describe("the KSEI archive status of the page's own reads", () => {
  it.effect(
    "judges the last finished runs while reruns of both are in progress, in one ArchiveDb batch",
    () =>
      Effect.gen(function* () {
        const stage = archive()
        const db = archiveDbOf(stage.bucket)
        const { layer, mails, bucket, indexed, workflow } = stage
        const reparse: ParseRunResult = {
          ...PARSED,
          id: RunId.make("admin-1794625260000"),
          trigger: "admin",
          startedAt: "2026-11-14T03:01:00.000Z",
          finishedAt: null,
          outcome: "running",
          monthsParsed: 0,
          parseFailures: [],
        }
        yield* Effect.gen(function* () {
          yield* storeReport(bucket, HOLDINGS, "2026-09-30", A, "zip")
          yield* storeReport(bucket, HOLDINGS, "2026-10-30", B, "zip")
          yield* indexed
          seedRun(bucket, PARTIAL_DEEP)
          seedLatest(bucket, RUNNING)
          seedRunRow(db, KSEI_PARSE, PARSED)
          seedRunRow(db, KSEI_PARSE, reparse, { latest: true })
          yield* TestClock.setTime(Date.parse("2026-11-14T03:02:00.000Z"))
          const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
          const before = db.batches
          const { status, lastRun, lastParseRun } = yield* kseiArchivePage(
            headers(cookie)
          )
          assert.strictEqual(db.batches - before, 1)
          assert.strictEqual(lastRun?.result.id, RUNNING.id)
          assert.isTrue(lastParseRun?.inProgress)
          assert.deepStrictEqual(createdIds(workflow), [])
          assert.deepStrictEqual(status, {
            state: "needs-attention",
            attention: [
              { _tag: "ArchiveRun", run: PARTIAL_DEEP, rerunning: true },
              { _tag: "ParseRun", run: PARSED, rerunning: true },
            ],
            waiting: {
              inProgress: ["archive", "parse"],
              // October failed to parse, so it doesn't wait.
              toParse: ["2026-09"],
            },
            newest: null,
            due: null,
            schedule: null,
          })
        }).pipe(Effect.provide(layer))
      })
  )

  it.effect("lists a run that died unrecorded as failed", () =>
    Effect.gen(function* () {
      const stage = archive()
      yield* record(stage.bucket, HOLDINGS, "2026-10-30")
      seedLatest(stage.bucket, RUNNING)
      const { status } = yield* pageAt("2026-11-14T05:00:00.000Z", stage)
      assert.deepStrictEqual(
        status.attention.map((each) =>
          each._tag === "ArchiveRun"
            ? [each._tag, each.run.outcome, each.rerunning]
            : each
        ),
        [["ArchiveRun", "failed", false]]
      )
    })
  )

  it.effect("asks nothing for months not found or never looked for", () =>
    Effect.gen(function* () {
      const stage = archive()
      yield* record(stage.bucket, STATISTICS, "2026-10-30")
      const deep = deepBackfillAt("2026-11-13T02:13:20.000Z")
      seedLatest(stage.bucket, {
        ...deep,
        md5Mismatches: ["StatisEfek20261030.txt.zip"],
        deep: deep.deep && {
          ...deep.deep,
          monthsNotFound: {
            "securities-statistics": ["2019-05"],
            "securities-holdings": ["2019-05"],
          },
        },
      })
      const { status } = yield* pageAt(NOW, stage)
      assert.strictEqual(status.state, "current")
      assert.deepStrictEqual(status.attention, [])
    })
  )
})

// A run as the first KSEI archive runs recorded it, before Deep backfill.
const { deep: _, ...FIRST } = {
  ...RUNNING,
  id: RunId.make("cron-2026-11-12"),
  startedAt: "2026-11-12T03:00:00.000Z",
  finishedAt: "2026-11-12T03:01:00.000Z",
  outcome: "complete" as const,
  md5Mismatches: ["StatisEfek20260831.txt.zip"],
}

describe("the KSEI day log's runs", () => {
  it.effect(
    "are the archive runs, Deep backfills and parse runs of the past 30 days, newest first, each cut to its counts",
    () => {
      const { layer, mails, bucket } = archive()
      const db = archiveDbOf(bucket)
      seedRun(bucket, PARTIAL_DEEP)
      seedRunRow(db, KSEI_ARCHIVE, FIRST)
      seedRunRow(db, KSEI_PARSE, PARSED)
      seedRun(bucket, adminAt(Date.parse("2026-10-14T13:00:00.000Z")))
      // It ended without recording how.
      seedLatest(bucket, RUNNING)
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const { recentRuns } = yield* kseiArchivePage(headers(cookie))
        const counts = {
          reportsAdded: 0,
          newVersions: 0,
          md5MismatchCount: 0,
          listingFailureCount: 0,
          notStoredCount: 0,
          probeFailureCount: null,
        }
        assert.deepStrictEqual<ReadonlyArray<unknown>>(recentRuns, [
          {
            ...counts,
            kind: "archive",
            id: RUNNING.id,
            trigger: "cron",
            startedAt: RUNNING.startedAt,
            finishedAt: null,
            outcome: "failed",
          },
          {
            kind: "parse-securities-holdings",
            id: PARSED.id,
            trigger: "cron",
            startedAt: PARSED.startedAt,
            finishedAt: PARSED.finishedAt,
            outcome: "partial",
            monthsParsed: 1,
            parseFailureCount: 1,
          },
          {
            ...counts,
            kind: "archive",
            id: FIRST.id,
            trigger: "cron",
            startedAt: FIRST.startedAt,
            finishedAt: FIRST.finishedAt,
            outcome: "complete",
            md5MismatchCount: 1,
          },
          {
            kind: "archive",
            id: PARTIAL_DEEP.id,
            trigger: "deep",
            startedAt: PARTIAL_DEEP.startedAt,
            finishedAt: PARTIAL_DEEP.finishedAt,
            outcome: "partial",
            reportsAdded: 2,
            newVersions: 1,
            md5MismatchCount: 2,
            listingFailureCount: 1,
            notStoredCount: 1,
            probeFailureCount: 2,
          },
        ])
      }).pipe(Effect.provide(layer))
    }
  )
})

describe("a run the KSEI day log opens", () => {
  const key: KseiLoggedRunKey = { kind: "archive", id: PARTIAL_DEEP.id }

  it.effect("sends a visitor with no session to sign-in", () => {
    const { layer, bucket } = archive()
    seedRun(bucket, PARTIAL_DEEP)
    return Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* Effect.flip(kseiRun(headers(), key)),
        new Unauthorized({ redirectTo: "/sign-in?redirect=%2Fadmin%2Fksei" })
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("answers not found to a member, with no word of the run", () => {
    const { layer, mails, bucket } = archive()
    seedRun(bucket, PARTIAL_DEEP)
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)("ayu@example.com", "Ayu")
      assert.deepStrictEqual(
        yield* Effect.flip(kseiRun(headers(cookie), key)),
        new NotFound({ message: "" })
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("gives each kind's whole record, the last run or not", () => {
    const { layer, mails, bucket } = archive()
    const db = archiveDbOf(bucket)
    seedRun(bucket, PARTIAL_DEEP)
    seedLatest(bucket, { ...RUNNING, outcome: "complete" })
    // Its id is a KSEI archive run's too.
    seedRunRow(db, KSEI_PARSE, { ...PARSED, id: PARTIAL_DEEP.id })
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const shown = { inProgress: false, workflowStatus: null }
      const now = "2026-11-14T14:00:00.000Z"
      assert.deepStrictEqual(yield* kseiRun(headers(cookie), key), {
        kind: "archive",
        run: { result: PARTIAL_DEEP, ...shown },
        now,
      })
      const kind = "parse-securities-holdings"
      assert.deepStrictEqual(
        yield* kseiRun(headers(cookie), { kind, id: PARTIAL_DEEP.id }),
        {
          kind,
          run: { result: { ...PARSED, id: PARTIAL_DEEP.id }, ...shown },
          now,
        }
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("gives a record from before Deep backfill", () => {
    const { layer, mails, bucket } = archive()
    seedRunRow(archiveDbOf(bucket), KSEI_ARCHIVE, FIRST)
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const opened = yield* kseiRun(headers(cookie), {
        kind: "archive",
        id: FIRST.id,
      })
      assert.deepStrictEqual(opened.run.result, { ...FIRST, deep: null })
    }).pipe(Effect.provide(layer))
  })

  it.effect("judges a run by its kind's Workflow", () => {
    const { layer, mails, bucket, workflow, parseWorkflow } = archive()
    const parsing: ParseRunResult = {
      ...PARSED,
      finishedAt: null,
      outcome: "running",
    }
    seedLatest(bucket, RUNNING)
    seedRunRow(archiveDbOf(bucket), KSEI_PARSE, parsing, { latest: true })
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-14T15:00:00.000Z"))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      const archived = yield* kseiRun(headers(cookie), {
        kind: "archive",
        id: RUNNING.id,
      })
      assert.deepInclude(archived.run.result, {
        outcome: "failed",
        finishedAt: null,
        error:
          "The archive run's Workflow is gone, and it never recorded how the run ended.",
      })
      const parsed = yield* kseiRun(headers(cookie), {
        kind: "parse-securities-holdings",
        id: parsing.id,
      })
      assert.strictEqual(parsed.run.result.outcome, "failed")
      assert.deepStrictEqual(workflow.statusReads, [RUNNING.id])
      assert.deepStrictEqual(parseWorkflow.statusReads, [parsing.id])
    }).pipe(Effect.provide(layer))
  })

  it.effect("answers not found for a run its kind has no record of", () => {
    const { layer, mails, bucket } = archive()
    seedRun(bucket, PARTIAL_DEEP)
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      for (const gone of [
        { kind: "archive", id: RunId.make("cron-2026-11-01") },
        // Another kind's id.
        { kind: "parse-securities-holdings", id: PARTIAL_DEEP.id },
      ] as const)
        assert.deepStrictEqual(
          yield* Effect.flip(kseiRun(headers(cookie), gone)),
          new NotFound({ message: "This run is no longer recorded." })
        )
    }).pipe(Effect.provide(layer))
  })

  it.effect("answers a conflict while its kind's runs are importing", () => {
    const { layer, mails, bucket } = archive()
    for (const from of ["2026-11-01", "2026-11-05"])
      fillALoad(bucket, `${from}T00:00:00.000Z`)
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-14T14:00:00.000Z"))
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      assert.deepStrictEqual(
        yield* Effect.flip(kseiRun(headers(cookie), key)),
        IMPORTING
      )
    }).pipe(Effect.provide(layer))
  })
})
