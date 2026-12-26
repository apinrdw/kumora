// What an inferred broker cron firing starts: a run named after its hour, and
// none while the last one can still write (CODING_STANDARDS.md, "Cloudflare
// Workflow steps").
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { TestClock } from "effect/testing"

import type { RunStatus } from "@/server/archive/workflow"
import { scheduledInferredBrokerRun } from "@/server/inferred-brokers/runs"

import { runStores } from "../archive/runs.ts"

const MONDAY = Date.parse("2026-12-14T15:30:00.000Z")
const TUESDAY = MONDAY + 86_400_000

// The runs started when Tuesday's firing finds Monday's run `status`.
const startedAfter = Effect.fnUntraced(function* (status: RunStatus) {
  const stores = runStores()
  const fire = Effect.fnUntraced(function* (at: number) {
    yield* TestClock.setTime(at)
    yield* scheduledInferredBrokerRun(at).pipe(Effect.provide(stores.layer))
  })
  yield* fire(MONDAY)
  stores.workflow.instances.get("cron-2026-12-14T15")!.status = status
  yield* fire(TUESDAY)
  yield* fire(TUESDAY)
  return [...stores.workflow.instances.keys()]
})

describe("the inferred broker cron", () => {
  for (const status of ["complete", "errored", "terminated"] as const)
    it.effect(`starts one run a firing once the last is ${status}`, () =>
      Effect.map(startedAfter(status), (started) =>
        assert.deepStrictEqual(started, [
          "cron-2026-12-14T15",
          "cron-2026-12-15T15",
        ])
      )
    )

  for (const status of [
    "queued",
    "running",
    "waiting",
    "waitingForPause",
    "paused",
  ] as const)
    it.effect(`starts none while the last is ${status}`, () =>
      Effect.map(startedAfter(status), (started) =>
        assert.deepStrictEqual(started, ["cron-2026-12-14T15"])
      )
    )
})
