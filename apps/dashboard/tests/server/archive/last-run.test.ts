import { assert, describe, it } from "@effect/vitest"
import { STEP_RESULT_BYTES } from "@workspace/server"
import { DateTime, Effect, Layer } from "effect"
import { TestClock } from "effect/testing"

import { ArchiveDb, ArchiveDbError } from "@/server/archive/archive-db"
import { ArchiveBucket } from "@/server/archive/bucket"
import { IMPORT_BATCHES, RECORDS_AT_ONCE } from "@/server/archive/run-import"
import { hourlyRunIdAt, RunId } from "@/server/archive/run"
import { lastRecordedRead } from "@/server/archive/runs"
import {
  ArchiveRunResult,
  ArchiveTrigger,
  runningResult,
  RunSummary,
} from "@/server/shareholding/run-result"
import {
  lastRuns as lastRunsRead,
  listReadAt as listReadAtRead,
  recentRuns as recentRunsRead,
  startRun,
} from "@/server/shareholding/runs"

import type { FakeInstance, FakeWorkflow } from "./fake-workflow.ts"
import { everySplit } from "../../interleaved"

import {
  latestRunId,
  runCount,
  runStores,
  SHAREHOLDING_ARCHIVE,
  seedRun,
} from "./runs.ts"
import { invocationLimits } from "./invocation-limits.ts"
import { readAlone } from "./read-alone.ts"

const lastRuns = readAlone(lastRunsRead)
const lastRun = Effect.map(lastRuns, ({ last }) => last)

const lastRecorded = readAlone(
  lastRecordedRead({
    ...SHAREHOLDING_ARCHIVE,
    runName: "Archive run",
    runsPrefix: "runs/",
    triggers: ArchiveTrigger.literals,
    runIdAt: hourlyRunIdAt,
    result: ArchiveRunResult,
    summary: RunSummary,
    summaryCounts: { notStoredCount: "notStored" },
    readersPastRetention: {},
    running: runningResult,
  })
)

const recentRuns = Effect.flatMap(DateTime.now, (now) =>
  readAlone(recentRunsRead(now))
)

const listReadAt = readAlone(listReadAtRead)

const RUNNING: ArchiveRunResult = {
  id: RunId.make("admin-1763125032000"),
  trigger: "admin",
  startedAt: "2026-11-14T13:17:12.000Z",
  finishedAt: null,
  outcome: "running",
  reportsAdded: 0,
  newVersions: 0,
  reportsChecked: 0,
  notStored: [],
  other: [],
  error: null,
}

const COMPLETE: ArchiveRunResult = {
  ...RUNNING,
  id: RunId.make("cron-2026-11-14T13"),
  trigger: "cron",
  startedAt: "2026-11-14T13:00:00.000Z",
  finishedAt: "2026-11-14T13:01:12.000Z",
  outcome: "complete",
  reportsAdded: 2,
  reportsChecked: 147,
}

type Stores = ReturnType<typeof runStores>

const seed = ({ db }: Stores, run: ArchiveRunResult) =>
  seedRun(db, SHAREHOLDING_ARCHIVE, run, { latest: true })

const instance = (workflow: FakeWorkflow, id: string) => {
  const created: FakeInstance = {
    options: {
      id: RunId.make(id),
      params: { trigger: "admin" },
      retention: { successRetention: "30 days", errorRetention: "30 days" },
    },
    status: "queued",
  }
  workflow.instances.set(id, created)
  return created
}

const provide = ({ layer }: Stores) => Effect.provide(layer)

// Shortly after RUNNING started.
const AFTER_START = Date.parse("2026-11-14T13:18:00.000Z")

describe("the last archive run", () => {
  it.effect("is none before any run", () => {
    const archive = runStores()
    return Effect.gen(function* () {
      assert.isUndefined(yield* lastRun)
    }).pipe(provide(archive))
  })

  it.effect("is the run its last start claimed", () => {
    const archive = runStores()
    seed(archive, COMPLETE)
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* lastRun, {
        result: COMPLETE,
        inProgress: false,
        workflowStatus: null,
      })
    }).pipe(provide(archive))
  })

  it.effect(
    "reads a run recorded while archive runs still parsed months",
    () => {
      const archive = runStores()
      const recordedThen: ArchiveRunResult = {
        ...COMPLETE,
        outcome: "partial",
        monthsParsed: 3,
        parseFailures: [{ date: "2026-10-30", message: "No TOTAL SCRIPLESS" }],
      }
      seed(archive, recordedThen)
      return Effect.gen(function* () {
        assert.deepStrictEqual((yield* lastRun)?.result, recordedThen)
      }).pipe(provide(archive))
    }
  )

  it.effect("carries a running run's live Workflow status", () => {
    const archive = runStores()
    seed(archive, RUNNING)
    instance(archive.workflow, RUNNING.id).status = "waiting"
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* lastRun, {
        result: RUNNING,
        inProgress: true,
        workflowStatus: "waiting",
      })
    }).pipe(provide(archive))
  })

  it.effect(
    "shows a run whose Workflow errored as failed, with its error",
    () => {
      const archive = runStores()
      seed(archive, RUNNING)
      const errored = instance(archive.workflow, RUNNING.id)
      errored.status = "errored"
      errored.error = "www.idx.id answered 403"
      return Effect.gen(function* () {
        assert.deepStrictEqual(yield* lastRun, {
          result: {
            ...RUNNING,
            outcome: "failed",
            error: "www.idx.id answered 403",
          },
          inProgress: false,
          workflowStatus: "errored",
        })
      }).pipe(provide(archive))
    }
  )

  it.effect(
    "trusts the record of a running run the Workflow doesn't hold, within its retention",
    () => {
      const archive = runStores()
      seed(archive, RUNNING)
      return Effect.gen(function* () {
        yield* TestClock.setTime(AFTER_START)
        assert.deepStrictEqual(yield* lastRun, {
          result: RUNNING,
          inProgress: true,
          workflowStatus: null,
        })
      }).pipe(provide(archive))
    }
  )

  it.effect(
    "shows a run still running past its retention as failed, so it never blocks a new one",
    () => {
      const archive = runStores()
      seed(archive, RUNNING)
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-12-15T00:00:00.000Z"))
        const run = yield* lastRun
        assert.strictEqual(run?.result.outcome, "failed")
        assert.isFalse(run?.inProgress)
      }).pipe(provide(archive))
    }
  )
})

describe("the last finished archive run", () => {
  const STARTED = Date.parse(RUNNING.startedAt)
  // A run that started `minutes` before RUNNING, not the last.
  const earlier = (
    { db }: Stores,
    minutes: number,
    run: Partial<ArchiveRunResult>
  ) => {
    const startedAt = new Date(STARTED - minutes * 60_000).toISOString()
    const seeded: ArchiveRunResult = {
      ...COMPLETE,
      id: RunId.make(`admin-${Date.parse(startedAt)}`),
      startedAt,
      ...run,
    }
    seedRun(db, SHAREHOLDING_ARCHIVE, seeded)
    return seeded
  }
  const DIED = { outcome: "running", finishedAt: null } as const

  it.effect("is none while the first run is in progress", () => {
    const archive = runStores()
    seed(archive, RUNNING)
    instance(archive.workflow, RUNNING.id)
    return Effect.gen(function* () {
      const { last, lastFinished } = yield* lastRuns
      assert.isTrue(last?.inProgress)
      assert.isUndefined(lastFinished)
    }).pipe(provide(archive))
  })

  it.effect("is the last run once it ended, whatever ran before", () => {
    const archive = runStores()
    earlier(archive, 60, { outcome: "failed" })
    seed(archive, COMPLETE)
    return Effect.gen(function* () {
      const { lastFinished } = yield* lastRuns
      assert.deepStrictEqual(lastFinished?.result, COMPLETE)
    }).pipe(provide(archive))
  })

  it.effect("is the one before a run in progress", () => {
    const archive = runStores()
    earlier(archive, 120, {})
    const failed = earlier(archive, 60, { outcome: "failed" })
    seed(archive, RUNNING)
    instance(archive.workflow, RUNNING.id)
    return Effect.gen(function* () {
      const { last, lastFinished } = yield* lastRuns
      assert.deepStrictEqual(last?.result, RUNNING)
      assert.deepStrictEqual(lastFinished?.result, failed)
    }).pipe(provide(archive))
  })

  it.effect("is a run that died unrecorded before the one in progress", () => {
    const archive = runStores()
    earlier(archive, 120, {})
    const died = earlier(archive, 60, DIED)
    instance(archive.workflow, died.id).status = "errored"
    seed(archive, RUNNING)
    instance(archive.workflow, RUNNING.id)
    return Effect.gen(function* () {
      const { lastFinished } = yield* lastRuns
      assert.strictEqual(lastFinished?.result.id, died.id)
      assert.strictEqual(lastFinished?.result.outcome, "failed")
    }).pipe(provide(archive))
  })

  it.effect("is the last run when it died unrecorded itself", () => {
    const archive = runStores()
    earlier(archive, 60, {})
    seed(archive, RUNNING)
    instance(archive.workflow, RUNNING.id).status = "terminated"
    return Effect.gen(function* () {
      const { lastFinished } = yield* lastRuns
      assert.strictEqual(lastFinished?.result.id, RUNNING.id)
      assert.strictEqual(lastFinished?.result.outcome, "failed")
    }).pipe(provide(archive))
  })

  it.effect(
    "passes over, for the parse coverage, a run that died and a record that no longer decodes",
    () => {
      const archive = runStores()
      const oldest = earlier(archive, 300, { outcome: "partial" })
      for (const minutes of [240, 180])
        earlier(archive, minutes, { outcome: "gone" as "failed" })
      earlier(archive, 60, DIED)
      seed(archive, RUNNING)
      return Effect.gen(function* () {
        assert.deepStrictEqual(yield* lastRecorded, oldest)
      }).pipe(provide(archive))
    }
  )

  it.effect(
    "has no recorded run while the first is in progress, in one batch",
    () => {
      const archive = runStores()
      seed(archive, RUNNING)
      return Effect.gen(function* () {
        assert.isUndefined(yield* lastRecorded)
        assert.strictEqual(archive.db.batches, 1)
      }).pipe(provide(archive))
    }
  )
})

// A stage whose runs were only in R2 when ArchiveDb began to hold them.
describe("the cutover import", () => {
  const putJson = (
    { bucket }: Stores,
    key: string,
    value: unknown,
    customMetadata: Readonly<Record<string, string>> = {}
  ) =>
    bucket.objects.set(key, {
      body: JSON.stringify(value),
      contentType: "application/json",
      customMetadata,
    })

  const inR2 = (archive: Stores, run: ArchiveRunResult) =>
    putJson(archive, `runs/${run.id}.json`, run)

  const NOW = Date.parse("2026-11-14T14:00:00.000Z")
  const DAY = 24 * 3_600_000

  const old = {
    ...COMPLETE,
    id: RunId.make("cron-2026-10-01T06"),
    startedAt: "2026-10-01T06:00:00.000Z",
  }
  const recent = {
    ...COMPLETE,
    id: RunId.make("cron-2026-11-01T06"),
    startedAt: "2026-11-01T06:00:00.000Z",
  }

  it.effect(
    "shows the latest run and the past 30 days on first load, and imports nothing on the second",
    () => {
      const archive = runStores()
      for (const run of [old, recent, COMPLETE]) inR2(archive, run)
      putJson(archive, "runs/latest.json", { id: COMPLETE.id })
      return Effect.gen(function* () {
        yield* TestClock.setTime(NOW)
        assert.deepStrictEqual((yield* lastRun)?.result, COMPLETE)
        assert.deepStrictEqual(
          (yield* recentRuns).map(({ id }) => id),
          [COMPLETE.id, recent.id]
        )

        // A record R2 gains after the import is never read.
        inR2(archive, {
          ...COMPLETE,
          id: RunId.make("cron-2026-11-14T06"),
          startedAt: "2026-11-14T06:00:00.000Z",
        })
        archive.bucket.gets.length = 0
        archive.bucket.listed.length = 0
        assert.deepStrictEqual((yield* lastRun)?.result, COMPLETE)
        assert.deepStrictEqual(
          (yield* recentRuns).map(({ id }) => id),
          [COMPLETE.id, recent.id]
        )
        assert.deepStrictEqual(archive.bucket.gets, [])
        assert.deepStrictEqual(archive.bucket.listed, [])
      }).pipe(provide(archive))
    }
  )

  it.effect(
    "imports the latest run however old, and leaves R2 as it was",
    () => {
      const archive = runStores()
      inR2(archive, old)
      putJson(archive, "runs/latest.json", { id: old.id })
      const before = new Map(archive.bucket.objects)
      return Effect.gen(function* () {
        yield* TestClock.setTime(NOW + 40 * DAY)
        assert.deepStrictEqual((yield* lastRun)?.result, old)
        assert.deepStrictEqual(yield* recentRuns, [])
        assert.deepStrictEqual(archive.bucket.puts, [])
        assert.deepStrictEqual(archive.bucket.objects, before)
      }).pipe(provide(archive))
    }
  )

  it.effect(
    "shows a latest run that started in the cutoff's hour, before the past 30 days",
    () => {
      const archive = runStores()
      // The load at 14:30 puts the cutoff at 14:30, 30 days before. The
      // hourly cron's run of that hour started at 14:00, and its key is the
      // first the import lists.
      const atCutoff = {
        ...COMPLETE,
        id: RunId.make("cron-2026-10-15T14"),
        startedAt: "2026-10-15T14:00:00.000Z",
        finishedAt: "2026-10-15T14:01:12.000Z",
      }
      inR2(archive, atCutoff)
      putJson(archive, "runs/latest.json", { id: atCutoff.id })
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-11-14T14:30:00.000Z"))
        assert.deepStrictEqual((yield* lastRun)?.result, atCutoff)
        assert.strictEqual(
          latestRunId(archive.db, SHAREHOLDING_ARCHIVE),
          atCutoff.id
        )
        assert.deepStrictEqual(yield* recentRuns, [])
      }).pipe(provide(archive))
    }
  )

  it.effect.each([
    { trigger: "cron", outcome: "complete" },
    { trigger: "cron", outcome: "partial" },
    { trigger: "admin", outcome: "complete" },
    { trigger: "admin", outcome: "partial" },
  ] as const)(
    "brings along $trigger's newest $outcome run, however old, which says when IDX's list was read",
    ({ trigger, outcome }) => {
      const archive = runStores()
      const at = (startedAt: string, run: Partial<ArchiveRunResult>) =>
        Effect.gen(function* () {
          const started = {
            ...COMPLETE,
            trigger,
            startedAt,
            id: yield* hourlyRunIdAt(trigger, Date.parse(startedAt)),
            ...run,
          }
          inR2(archive, started)
          return started
        })
      return Effect.gen(function* () {
        yield* TestClock.setTime(NOW)
        yield* at("2026-09-30T06:00:00.000Z", { outcome: "complete" })
        const read = yield* at("2026-10-10T06:00:00.000Z", { outcome })
        // What ran since read no list, in the past 30 days or before.
        yield* at("2026-10-11T06:00:00.000Z", { outcome: "failed" })
        yield* at("2026-10-12T06:00:00.000Z", { outcome: "running" })
        const failed = yield* at("2026-11-13T06:00:00.000Z", {
          outcome: "failed",
        })
        putJson(archive, "runs/latest.json", { id: failed.id })
        assert.strictEqual(yield* listReadAt, Date.parse(read.startedAt))
        assert.deepStrictEqual(
          (yield* recentRuns).map(({ id }) => id),
          [failed.id]
        )
      }).pipe(provide(archive))
    }
  )

  it.effect(
    "is done before a start claims, so a run in progress in R2 refuses it",
    () => {
      const archive = runStores()
      inR2(archive, RUNNING)
      putJson(archive, "runs/latest.json", { id: RUNNING.id })
      instance(archive.workflow, RUNNING.id).status = "running"
      return Effect.gen(function* () {
        yield* TestClock.setTime(AFTER_START)
        const refused = yield* Effect.flip(
          startRun(RunId.make("admin-1763125100000"), "admin")
        )
        assert.strictEqual(refused._tag, "RunInProgress")
        assert.deepStrictEqual(
          [...archive.workflow.instances.keys()],
          [RUNNING.id]
        )
      }).pipe(provide(archive))
    }
  )

  it.effect(
    "imports again on the next load after an import that failed halfway",
    () => {
      const archive = runStores()
      for (const run of [old, recent, COMPLETE]) inR2(archive, run)
      putJson(archive, "runs/latest.json", { id: COMPLETE.id })
      // The batch that marks the kind imported fails, after its rows went in.
      archive.db.failBatch = (sql) =>
        sql.some((each) => each.includes("INTO run_import"))
      return Effect.gen(function* () {
        yield* TestClock.setTime(NOW)
        const failed = yield* Effect.flip(lastRun)
        assert.strictEqual(failed._tag, "ArchiveDbError")

        archive.db.failBatch = undefined
        assert.deepStrictEqual((yield* lastRun)?.result, COMPLETE)
        assert.deepStrictEqual(
          (yield* recentRuns).map(({ id }) => id),
          [COMPLETE.id, recent.id]
        )
        assert.strictEqual(
          latestRunId(archive.db, SHAREHOLDING_ARCHIVE),
          COMPLETE.id
        )
      }).pipe(provide(archive))
    }
  )

  it.effect(
    "imports once when two first loads race",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW)
        const operations = yield* everySplit({
          setup: Effect.sync(() => {
            const archive = runStores()
            for (const run of [old, recent, COMPLETE]) inR2(archive, run)
            putJson(archive, "runs/latest.json", { id: COMPLETE.id })
            return { archive, seen: [] as Array<unknown> }
          }),
          first: ({ archive, seen }) =>
            Effect.map(lastRun, (view) => seen.push(view?.result.id)).pipe(
              provide(archive)
            ),
          second: ({ archive, seen }) =>
            Effect.map(recentRuns, (runs) =>
              seen.push(runs.map(({ id }) => id))
            ).pipe(provide(archive)),
          check: ({ archive, seen }, at) =>
            Effect.sync(() => {
              assert.sameDeepMembers(
                seen,
                [COMPLETE.id, [COMPLETE.id, recent.id]],
                `split at ${at}`
              )
              assert.strictEqual(
                latestRunId(archive.db, SHAREHOLDING_ARCHIVE),
                COMPLETE.id,
                `split at ${at}`
              )
              assert.strictEqual(
                runCount(archive.db, SHAREHOLDING_ARCHIVE),
                2,
                `split at ${at}`
              )
            }),
        })
        assert.isAbove(operations, 0)
      }),
    20_000
  )

  it.effect(
    "holds at most RECORDS_AT_ONCE records read from R2 and not yet in ArchiveDb, at the largest import",
    () => {
      const archive = runStores()
      // 31 days of hourly cron runs, each record as large as a run's summary
      // step can return. The bucket holds them small, and pads each as it is
      // read, so the test holds no more of them than the import does.
      const HOUR = 3_600_000
      const padding = "x".repeat(STEP_RESULT_BYTES - 1024)
      for (let hour = 0; hour < 31 * 24; hour++) {
        const startedAt = new Date(NOW - hour * HOUR).toISOString()
        inR2(archive, {
          ...COMPLETE,
          id: RunId.make(`cron-${startedAt.slice(0, 13)}`),
          startedAt,
        })
      }
      putJson(archive, "runs/latest.json", { id: "cron-2026-11-14T14" })
      let held = 0
      let mostHeld = 0
      const padded = Layer.effect(
        ArchiveBucket,
        Effect.gen(function* () {
          const inner = yield* ArchiveBucket
          return ArchiveBucket.of({
            ...inner,
            get: (key) =>
              Effect.map(inner.get(key), (object) => {
                if (object === undefined || !key.includes("cron-"))
                  return object
                const body = JSON.stringify({
                  ...JSON.parse(object.body),
                  notStored: [padding],
                })
                held += body.length
                mostHeld = Math.max(mostHeld, held)
                return { ...object, body }
              }),
          })
        })
      ).pipe(Layer.provide(archive.bucket.layer))
      const unpadded = Layer.effect(
        ArchiveDb,
        Effect.gen(function* () {
          const inner = yield* ArchiveDb
          return ArchiveDb.of({
            batch: (statements) =>
              inner.batch(
                statements.map((statement) => {
                  const record = statement.params[6]
                  if (!statement.sql.includes("INTO run (")) return statement
                  if (typeof record !== "string") return statement
                  held -= record.length
                  const params = [...statement.params]
                  params[6] = JSON.stringify({
                    ...JSON.parse(record),
                    notStored: [],
                  })
                  return { ...statement, params }
                })
              ),
          })
        })
      ).pipe(Layer.provide(archive.db.layer))
      return Effect.gen(function* () {
        yield* TestClock.setTime(NOW)
        // Each load imports up to IMPORT_BATCHES of RECORDS_AT_ONCE.
        let shown = yield* Effect.result(lastRun)
        while (shown._tag === "Failure") {
          assert.strictEqual(shown.failure._tag, "RunsImporting")
          shown = yield* Effect.result(lastRun)
        }
        assert.strictEqual(shown.success?.result.id, "cron-2026-11-14T14")
        assert.strictEqual(
          runCount(archive.db, SHAREHOLDING_ARCHIVE),
          30 * 24 + 1
        )
        assert.isAtMost(mostHeld, RECORDS_AT_ONCE * STEP_RESULT_BYTES)
      }).pipe(
        Effect.provide(Layer.mergeAll(padded, unpadded, archive.workflow.layer))
      )
    },
    60_000
  )

  it.effect(
    "finishes across loads within one Worker invocation's limits, reading each R2 record once a scan, at more runs than one invocation can import",
    () => {
      const archive = runStores()
      // 30 days of hourly cron runs and a Run now every 273 seconds, as many
      // as one listing holds: written RECORDS_AT_ONCE a batch, more batches
      // than D1's 1,000 queries an invocation. Two of the Run nows' records
      // no longer decode.
      const HOUR = 3_600_000
      const since = NOW - 30 * DAY
      const ids: Array<string> = []
      for (let hour = 0; hour < 30 * 24; hour++) {
        const startedAt = new Date(NOW - hour * HOUR).toISOString()
        const id = `cron-${startedAt.slice(0, 13)}`
        ids.push(id)
        inR2(archive, { ...COMPLETE, id: RunId.make(id), startedAt })
      }
      for (let at = since + 60_000; at < NOW; at += 273_000) {
        const id = `admin-${at}`
        ids.push(id)
        inR2(archive, {
          ...COMPLETE,
          id: RunId.make(id),
          trigger: "admin",
          startedAt: new Date(at).toISOString(),
        })
      }
      const undecodable = ids.slice(-2)
      for (const id of undecodable)
        putJson(archive, `runs/${id}.json`, { id, trigger: "admin" })
      const newest = ids.at(-3) ?? ""
      putJson(archive, "runs/latest.json", { id: newest })
      const limits = invocationLimits(archive)
      return Effect.gen(function* () {
        yield* TestClock.setTime(NOW)
        const invocation = Layer.merge(limits.layer, archive.workflow.layer)
        let loads = 0
        let shown: string | undefined
        while (shown === undefined && limits.exceeded.length === 0) {
          loads += 1
          assert.isAtMost(loads, 200, "the import never finished")
          const load = yield* Effect.result(
            lastRun.pipe(Effect.provide(invocation))
          )
          if (load._tag === "Success") shown = load.success?.result.id
          else assert.strictEqual(load.failure._tag, "RunsImporting")
          if (loads !== 1) continue
          // A start before the import finishes claims nothing.
          const start = yield* Effect.flip(
            startRun(RunId.make("admin-1763128800000"), "admin").pipe(
              Effect.provide(invocation)
            )
          )
          assert.strictEqual(start._tag, "RunsImporting")
          assert.deepStrictEqual([...archive.workflow.instances.keys()], [])
          assert.isUndefined(latestRunId(archive.db, SHAREHOLDING_ARCHIVE))
        }
        assert.deepStrictEqual(limits.exceeded, [])
        assert.isAbove(loads, 1)
        assert.strictEqual(shown, newest)
        assert.strictEqual(
          runCount(archive.db, SHAREHOLDING_ARCHIVE),
          ids.length - undecodable.length
        )
        const reads = new Map<string, number>()
        for (const key of archive.bucket.gets)
          reads.set(key, (reads.get(key) ?? 0) + 1)
        reads.delete("runs/latest.json")
        // The reader scans read again each trigger's newest record and, past
        // admin's, which no longer decodes, the batch of older ones.
        const reread = [
          ...ids.slice(0, 1),
          ...ids.slice(-1 - RECORDS_AT_ONCE),
        ].map((id) => `runs/${id}.json`)
        assert.sameMembers(
          [...reads].filter(([, count]) => count > 1).map(([key]) => key),
          reread
        )
        assert.isAtMost(Math.max(...reads.values()), 2)
        assert.strictEqual(reads.size, ids.length)
      })
    },
    120_000
  )

  it.effect(
    "moves no scan back when a slower load writes after a faster one",
    () => {
      const archive = runStores()
      // Run nows of the past 30 days, more than two loads' imports read.
      const runs = 2 * IMPORT_BATCHES * RECORDS_AT_ONCE + 50
      for (let run = 0; run < runs; run++) {
        const at = NOW - DAY + run * 60_000
        inR2(archive, {
          ...COMPLETE,
          id: RunId.make(`admin-${at}`),
          trigger: "admin",
          startedAt: new Date(at).toISOString(),
        })
      }
      // A load whose first write of its import waits for a whole other
      // load, and which is cut off before its second.
      let wrote = false
      const slow = Layer.effect(
        ArchiveDb,
        Effect.gen(function* () {
          const inner = yield* ArchiveDb
          return ArchiveDb.of({
            batch: (statements) => {
              if (!statements.some(({ sql }) => sql.includes("INTO run (")))
                return inner.batch(statements)
              if (wrote)
                return Effect.fail(
                  new ArchiveDbError({ cause: new Error("cut off") })
                )
              wrote = true
              return Effect.flatMap(
                Effect.exit(lastRun.pipe(provide(archive))),
                () => inner.batch(statements)
              )
            },
          })
        })
      ).pipe(Layer.provide(archive.db.layer))
      return Effect.gen(function* () {
        yield* TestClock.setTime(NOW)
        const cutOff = yield* Effect.flip(
          lastRun.pipe(
            Effect.provide(
              Layer.mergeAll(slow, archive.bucket.layer, archive.workflow.layer)
            )
          )
        )
        assert.strictEqual(cutOff._tag, "ArchiveDbError")
        let shown = yield* Effect.result(lastRun)
        while (shown._tag === "Failure") {
          assert.strictEqual(shown.failure._tag, "RunsImporting")
          shown = yield* Effect.result(lastRun)
        }
        assert.strictEqual(runCount(archive.db, SHAREHOLDING_ARCHIVE), runs)
        const reads = new Map<string, number>()
        for (const key of archive.bucket.gets)
          reads.set(key, (reads.get(key) ?? 0) + 1)
        reads.delete("runs/latest.json")
        // Only what the slower load read was read twice, by it and by the
        // faster load: the batch it wrote, and the next, read before it was
        // cut off. The newest run alone is read again, by the reader scan.
        assert.strictEqual(
          [...reads].filter(([, count]) => count > 1).length,
          2 * RECORDS_AT_ONCE + 1
        )
      }).pipe(provide(archive))
    }
  )

  it.effect("imports nothing on a fresh stage, and only once", () => {
    const archive = runStores()
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW)
      assert.isUndefined(yield* lastRun)
      archive.bucket.listed.length = 0
      archive.bucket.gets.length = 0
      // Runs left in R2 after the import, as by an older deploy, stay there.
      inR2(archive, recent)
      putJson(archive, "runs/latest.json", { id: recent.id })
      assert.isUndefined(yield* lastRun)
      assert.deepStrictEqual(yield* recentRuns, [])
      assert.deepStrictEqual(archive.bucket.gets, [])
    }).pipe(provide(archive))
  })
})
