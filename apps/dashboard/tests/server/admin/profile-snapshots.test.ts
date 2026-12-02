import { assert, describe, it } from "@effect/vitest"
import { Conflict, Unauthorized } from "@workspace/server"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"

import { runProfileSnapshotNow } from "@/server/admin/profile-snapshots"
import { RunId } from "@/server/archive/run"
import { ArchiveWorkflow } from "@/server/archive/workflow"
import type { Mail } from "@/server/auth/mailer"
import type { ProfileSnapshotResult } from "@/server/profile-snapshots/run-result"
import { ProfileSnapshotWorkflow } from "@/server/profile-snapshots/runs"

import {
  ADMIN_EMAIL,
  cookiesFrom,
  linkIn,
  post,
  seam,
  send,
} from "../auth/seam.ts"
import {
  latestRunId,
  PROFILE_SNAPSHOT,
  runStores,
  seedRun,
  storedRun,
} from "../archive/runs.ts"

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

const RUNNING: ProfileSnapshotResult = {
  id: RunId.make("cron-2026-12-04"),
  trigger: "cron",
  startedAt: "2026-12-04T18:05:00.000Z",
  finishedAt: null,
  outcome: "running",
  companies: 0,
  changed: 0,
  unchanged: 0,
  failures: [],
  kept: [],
  error: null,
}

const snapshots = () => {
  const { layer: authLayer, mails } = seam()
  const { layer: storesLayer, db, workflow } = runStores()
  return {
    mails,
    db,
    workflow,
    layer: Layer.mergeAll(
      authLayer,
      storesLayer,
      Layer.effect(
        ProfileSnapshotWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(workflow.layer))
    ),
  }
}

const NOW = Date.parse("2026-12-05T02:00:00.000Z")

describe("the profile snapshot run's Run now", () => {
  it.effect("is an admin's alone", () => {
    const { layer, mails, workflow } = snapshots()
    return Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* Effect.flip(runProfileSnapshotNow(headers())),
        new Unauthorized({
          redirectTo: "/sign-in?redirect=%2Fadmin%2Fshareholding",
        })
      )
      const cookie = yield* verified(mails)("ayu@example.com", "Ayu")
      const error = yield* Effect.flip(runProfileSnapshotNow(headers(cookie)))
      assert.strictEqual(error._tag, "NotFound")
      assert.strictEqual(workflow.instances.size, 0)
    }).pipe(Effect.provide(layer))
  })

  it.effect("starts an admin run named by the time, and no second one", () => {
    const { layer, mails, workflow, db } = snapshots()
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      yield* TestClock.setTime(NOW)
      const id = `admin-${NOW}`
      assert.deepStrictEqual(yield* runProfileSnapshotNow(headers(cookie)), {
        id,
      })
      assert.deepStrictEqual(workflow.instances.get(id)?.options.params, {
        trigger: "admin",
      })
      assert.deepInclude(storedRun(db, PROFILE_SNAPSHOT, id), {
        outcome: "running",
        trigger: "admin",
      })
      // The same millisecond's id, then a later one.
      for (const wait of [0, 1000]) {
        yield* TestClock.adjust(wait)
        assert.deepStrictEqual(
          yield* Effect.flip(runProfileSnapshotNow(headers(cookie))),
          new Conflict({ message: "A run is in progress." })
        )
      }
      assert.deepStrictEqual([...workflow.instances.keys()], [id])
      assert.strictEqual(latestRunId(db, PROFILE_SNAPSHOT), id)
    }).pipe(Effect.provide(layer))
  })

  for (const status of ["running", "waitingForPause", "paused"] as const)
    it.effect(`is refused while the cron's run is ${status}`, () => {
      const { layer, mails, workflow, db } = snapshots()
      seedRun(db, PROFILE_SNAPSHOT, RUNNING, { latest: true })
      workflow.instances.set(RUNNING.id, {
        options: {
          id: RUNNING.id,
          params: { trigger: "cron" },
          retention: { successRetention: "30 days", errorRetention: "30 days" },
        },
        status,
      })
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        yield* TestClock.setTime(NOW)
        assert.deepStrictEqual(
          yield* Effect.flip(runProfileSnapshotNow(headers(cookie))),
          new Conflict({ message: "A run is in progress." })
        )
        assert.deepStrictEqual([...workflow.instances.keys()], [RUNNING.id])
      }).pipe(Effect.provide(layer))
    })
})
