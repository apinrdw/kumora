import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer } from "effect"

import {
  ProfileSnapshotWorkflow,
  scheduledProfileSnapshotRun,
} from "@/server/profile-snapshots/runs"
import { RunId } from "@/server/archive/run"
import { ArchiveWorkflow } from "@/server/archive/workflow"
import { startRun } from "@/server/shareholding/runs"

import { PROFILE_SNAPSHOT, runStores, storedRun } from "../archive/runs.ts"

const FRIDAY = Date.parse("2026-12-04T18:05:00Z")
const WEEK_MS = 7 * 24 * 60 * 60 * 1000

const onWorkflow = ({ layer, workflow }: ReturnType<typeof runStores>) =>
  Layer.merge(
    layer,
    Layer.effect(ProfileSnapshotWorkflow, Effect.service(ArchiveWorkflow)).pipe(
      Layer.provide(workflow.layer)
    )
  )

describe("the profile snapshot cron", () => {
  it.effect("starts a run named after its day, one a week", () =>
    Effect.gen(function* () {
      const stores = runStores()
      const fire = (at: number) =>
        scheduledProfileSnapshotRun(at).pipe(Effect.provide(onWorkflow(stores)))
      yield* fire(FRIDAY)
      // A second firing for the same time, and one while it still runs.
      yield* fire(FRIDAY)
      yield* fire(FRIDAY + WEEK_MS)
      assert.deepStrictEqual(
        [...stores.workflow.instances.keys()],
        ["cron-2026-12-04"]
      )
      assert.deepInclude(
        storedRun(stores.db, PROFILE_SNAPSHOT, "cron-2026-12-04"),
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
        Effect.provide(onWorkflow(snapshots))
      )
      assert.strictEqual(snapshots.workflow.instances.size, 1)
    })
  )
})
