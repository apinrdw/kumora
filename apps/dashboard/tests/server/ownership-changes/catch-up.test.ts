// What a catch-up cron firing starts: an ownership-change parse run, only
// while ownership change is parsed, no run of it is in progress, and the
// last one ended leaving more.
import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"

import { RunId } from "@/server/archive/run"
import { ArchiveWorkflow } from "@/server/archive/workflow"
import { setParsing } from "@/server/disclosures/parsed-categories"
import type { OwnershipChangeResult } from "@/server/ownership-changes/run-result"
import {
  catchUpOwnershipChangeRun,
  OwnershipChangeParseWorkflow,
  scheduledOwnershipChangeRun,
} from "@/server/ownership-changes/runs"

import { fakeWorkflow } from "../archive/fake-workflow.ts"
import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBucket } from "../archive/memory-bucket.ts"
import { OWNERSHIP_CHANGE_PARSE, seedRun } from "../archive/runs.ts"

// The parse cron's run of 14 Nov 2026, which read a run's bound and left
// more, as Production's first runs do.
const LEFT_MORE: OwnershipChangeResult = {
  id: RunId.make("cron-2026-11-14"),
  trigger: "cron",
  startedAt: "2026-11-14T14:00:00.000Z",
  finishedAt: "2026-11-14T14:20:00.000Z",
  outcome: "complete",
  changesParsed: 400,
  changesNotAddingUp: 0,
  changesFailed: 0,
  changesWaiting: 0,
  changesRefused: 0,
  changesOverCap: 0,
  refusalError: null,
  failures: [],
  costTicks: 81_000_000,
  more: true,
  error: null,
}

const catchUp = () => {
  const db = memoryArchiveDb()
  const ownershipChange = fakeWorkflow()
  return {
    db,
    ownershipChange,
    layer: Layer.mergeAll(
      memoryBucket().layer,
      db.layer,
      Layer.effect(
        OwnershipChangeParseWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(ownershipChange.layer))
    ),
  }
}

const hour = (at: string) => Date.parse(`2026-11-14T${at}:00Z`)

const parsing = setParsing({ category: "ownership-change", parsing: true })

describe("the catch-up cron", () => {
  it.effect(
    "starts an ownership-change parse run the hour after one left more, named by its hour",
    () => {
      const { db, layer, ownershipChange } = catchUp()
      seedRun(db, OWNERSHIP_CHANGE_PARSE, LEFT_MORE, { latest: true })
      return Effect.gen(function* () {
        yield* parsing
        yield* TestClock.setTime(hour("15:00"))
        yield* catchUpOwnershipChangeRun(hour("15:00"))
        assert.deepStrictEqual(
          [...ownershipChange.instances.keys()],
          ["cron-2026-11-14T15"]
        )
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect("starts none once the last run left nothing more", () => {
    const { db, layer, ownershipChange } = catchUp()
    seedRun(
      db,
      OWNERSHIP_CHANGE_PARSE,
      { ...LEFT_MORE, more: false },
      { latest: true }
    )
    return Effect.gen(function* () {
      yield* parsing
      yield* TestClock.setTime(hour("15:00"))
      yield* catchUpOwnershipChangeRun(hour("15:00"))
      assert.deepStrictEqual([...ownershipChange.instances.keys()], [])
    }).pipe(Effect.provide(layer))
  })

  it.effect("starts none before any run", () => {
    const { layer, ownershipChange } = catchUp()
    return Effect.gen(function* () {
      yield* parsing
      yield* TestClock.setTime(hour("15:00"))
      yield* catchUpOwnershipChangeRun(hour("15:00"))
      assert.deepStrictEqual([...ownershipChange.instances.keys()], [])
    }).pipe(Effect.provide(layer))
  })

  it.effect("starts none while ownership change isn't parsed", () => {
    const { db, layer, ownershipChange } = catchUp()
    seedRun(db, OWNERSHIP_CHANGE_PARSE, LEFT_MORE, { latest: true })
    return Effect.gen(function* () {
      yield* TestClock.setTime(hour("15:00"))
      yield* catchUpOwnershipChangeRun(hour("15:00"))
      assert.deepStrictEqual([...ownershipChange.instances.keys()], [])
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "starts none while one is in progress, and the next hour after it left more",
    () => {
      const { db, layer, ownershipChange } = catchUp()
      seedRun(db, OWNERSHIP_CHANGE_PARSE, LEFT_MORE, { latest: true })
      return Effect.gen(function* () {
        yield* parsing
        yield* TestClock.setTime(hour("15:00"))
        yield* catchUpOwnershipChangeRun(hour("15:00"))
        const running = ownershipChange.instances.get("cron-2026-11-14T15")
        assert.isDefined(running)
        running.status = "running"

        yield* TestClock.setTime(hour("16:00"))
        yield* catchUpOwnershipChangeRun(hour("16:00"))
        assert.deepStrictEqual(
          [...ownershipChange.instances.keys()],
          ["cron-2026-11-14T15"]
        )

        running.status = "complete"
        seedRun(
          db,
          OWNERSHIP_CHANGE_PARSE,
          {
            ...LEFT_MORE,
            id: RunId.make("cron-2026-11-14T15"),
            startedAt: "2026-11-14T15:00:00.000Z",
            finishedAt: "2026-11-14T16:10:00.000Z",
          },
          { latest: true }
        )
        yield* TestClock.setTime(hour("17:00"))
        yield* catchUpOwnershipChangeRun(hour("17:00"))
        assert.deepStrictEqual(
          [...ownershipChange.instances.keys()],
          ["cron-2026-11-14T15", "cron-2026-11-14T17"]
        )
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "and the parse cron start one run between them when both fire at 14:00",
    () => {
      const { db, layer, ownershipChange } = catchUp()
      seedRun(
        db,
        OWNERSHIP_CHANGE_PARSE,
        {
          ...LEFT_MORE,
          id: RunId.make("cron-2026-11-14T13"),
          startedAt: "2026-11-14T13:00:00.000Z",
          finishedAt: "2026-11-14T13:20:00.000Z",
        },
        { latest: true }
      )
      return Effect.gen(function* () {
        yield* parsing
        yield* TestClock.setTime(hour("14:00"))
        yield* catchUpOwnershipChangeRun(hour("14:00"))
        // The parse cron's ownership-change run (parse-runs.ts).
        yield* scheduledOwnershipChangeRun(hour("14:00"))
        assert.deepStrictEqual(
          [...ownershipChange.instances.keys()],
          ["cron-2026-11-14T14"]
        )
      }).pipe(Effect.provide(layer))
    }
  )
})
