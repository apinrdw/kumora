import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { scheduledProfileSnapshotRun } from "@/server/profile-snapshots/runs"
import { RunId } from "@/server/archive/run"
import { startRun } from "@/server/shareholding/runs"

import { runStores, storedRun } from "../archive/runs.ts"

const SNAPSHOT_RUN = {
  archive: "shareholding",
  runKind: "profile-snapshot",
} as const

const FRIDAY = Date.parse("2026-12-04T18:05:00Z")
const WEEK_MS = 7 * 24 * 60 * 60 * 1000

describe("the profile snapshot cron", () => {
  it.effect("starts a run named after its day, one a week", () =>
    Effect.gen(function* () {
      const stores = runStores()
      const fire = (at: number) =>
        scheduledProfileSnapshotRun(at).pipe(Effect.provide(stores.layer))
      yield* fire(FRIDAY)
      // A second firing for the same time, and one while it still runs.
      yield* fire(FRIDAY)
      yield* fire(FRIDAY + WEEK_MS)
      assert.deepStrictEqual(
        [...stores.workflow.instances.keys()],
        ["cron-2026-12-04"]
      )
      assert.deepInclude(
        storedRun(stores.db, SNAPSHOT_RUN, "cron-2026-12-04"),
        {
          outcome: "running",
          trigger: "cron",
        }
      )
      const first = stores.workflow.instances.get("cron-2026-12-04")
      assert.isDefined(first)
      first.status = "complete"
      yield* fire(FRIDAY + WEEK_MS)
      assert.strictEqual(stores.workflow.instances.size, 2)
    })
  )

  it.effect("starts while an archive run is in progress", () =>
    Effect.gen(function* () {
      const snapshots = runStores()
      const archive = runStores(snapshots.db)
      yield* startRun(RunId.make("admin-1"), "admin").pipe(
        Effect.provide(archive.layer)
      )
      yield* scheduledProfileSnapshotRun(FRIDAY).pipe(
        Effect.provide(snapshots.layer)
      )
      assert.strictEqual(snapshots.workflow.instances.size, 1)
    })
  )
})
