import { assert, describe, it } from "@effect/vitest"
import { DateTime, Effect } from "effect"
import { TestClock } from "effect/testing"

import { RETENTION_MS } from "@/server/archive/retention"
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
} from "@/server/shareholding/runs"

import type { FakeInstance, FakeWorkflow } from "./fake-workflow.ts"
import { runStores, SHAREHOLDING_ARCHIVE, seedRun } from "./runs.ts"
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

describe("a last archive run older than 30 days", () => {
  it.effect("is still the last run, and no recent one", () => {
    const archive = runStores()
    seed(archive, COMPLETE)
    return Effect.gen(function* () {
      const started = Date.parse(COMPLETE.startedAt)
      // To the millisecond, 30 days after it started.
      yield* TestClock.setTime(started + RETENTION_MS)
      assert.deepStrictEqual(
        (yield* recentRuns).map(({ id }) => id),
        [COMPLETE.id]
      )
      yield* TestClock.adjust("1 millis")
      assert.deepStrictEqual(yield* recentRuns, [])
      assert.deepStrictEqual((yield* lastRun)?.result, COMPLETE)
    }).pipe(provide(archive))
  })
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

describe("when IDX's list was last read", () => {
  it.effect.each([
    { trigger: "cron", outcome: "complete" },
    { trigger: "cron", outcome: "partial" },
    { trigger: "admin", outcome: "complete" },
    { trigger: "admin", outcome: "partial" },
  ] as const)(
    "is the start of the newest $trigger run to end $outcome, however old",
    ({ trigger, outcome }) => {
      const archive = runStores()
      const at = (
        startedAt: string,
        ended: ArchiveRunResult["outcome"],
        latest = false
      ) =>
        Effect.gen(function* () {
          const run = {
            ...COMPLETE,
            trigger,
            startedAt,
            id: yield* hourlyRunIdAt(trigger, Date.parse(startedAt)),
            outcome: ended,
          }
          seedRun(archive.db, SHAREHOLDING_ARCHIVE, run, { latest })
        })
      const read = "2026-10-10T06:00:00.000Z"
      return Effect.gen(function* () {
        yield* TestClock.setTime(AFTER_START)
        yield* at("2026-09-30T06:00:00.000Z", "complete")
        yield* at(read, outcome)
        // What ran since read no list, in the past 30 days or before.
        yield* at("2026-10-11T06:00:00.000Z", "failed")
        yield* at("2026-10-12T06:00:00.000Z", "running")
        yield* at("2026-11-13T06:00:00.000Z", "failed", true)
        assert.strictEqual(yield* listReadAt, Date.parse(read))
      }).pipe(provide(archive))
    }
  )
})
