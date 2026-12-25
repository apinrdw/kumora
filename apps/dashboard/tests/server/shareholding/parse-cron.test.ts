// What a parse cron firing starts: a classification parse run, an
// investor-type parse run, an above-1% parse run, an above-5% parse run, a
// register-report parse run and, while it is on, an ownership-change parse
// run, each apart from the others.
import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"

import { ArchiveWorkflow } from "@/server/archive/workflow"
import { setParsing } from "@/server/disclosures/parsed-categories"
import { OwnershipChangeParseWorkflow } from "@/server/ownership-changes/runs"
import { RegisterReportParseWorkflow } from "@/server/register-reports/runs"
import { Above1ParseWorkflow } from "@/server/shareholding/above-1-parse"
import { Above5ParseWorkflow } from "@/server/shareholding/above-5-parse"
import { ClassificationParseWorkflow } from "@/server/shareholding/classification-parse"
import { InvestorTypeParseWorkflow } from "@/server/shareholding/investor-type-parse"
import { scheduledParseRuns } from "@/server/shareholding/parse-runs"

import { fakeWorkflow } from "../archive/fake-workflow.ts"
import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBucket } from "../archive/memory-bucket.ts"

const parseCron = () => {
  const bucket = memoryBucket()
  const classification = fakeWorkflow()
  const investorType = fakeWorkflow()
  const above1 = fakeWorkflow()
  const above5 = fakeWorkflow()
  const registerReport = fakeWorkflow()
  const ownershipChange = fakeWorkflow()
  return {
    bucket,
    classification,
    investorType,
    above1,
    above5,
    registerReport,
    ownershipChange,
    // One ArchiveDb holds every kind's runs, as on a stage.
    layer: Layer.mergeAll(
      bucket.layer,
      memoryArchiveDb().layer,
      Layer.effect(
        ClassificationParseWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(classification.layer)),
      Layer.effect(
        InvestorTypeParseWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(investorType.layer)),
      Layer.effect(Above1ParseWorkflow, Effect.service(ArchiveWorkflow)).pipe(
        Layer.provide(above1.layer)
      ),
      Layer.effect(Above5ParseWorkflow, Effect.service(ArchiveWorkflow)).pipe(
        Layer.provide(above5.layer)
      ),
      Layer.effect(
        RegisterReportParseWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(registerReport.layer)),
      Layer.effect(
        OwnershipChangeParseWorkflow,
        Effect.service(ArchiveWorkflow)
      ).pipe(Layer.provide(ownershipChange.layer))
    ),
  }
}

// 21:00 WIB on 14 Nov 2026.
const firing = Date.parse("2026-11-14T14:00:00Z")

describe("the parse cron", () => {
  it.effect("starts a parse run of each kind, named by its date", () => {
    const {
      layer,
      classification,
      investorType,
      above1,
      above5,
      registerReport,
    } = parseCron()
    return Effect.gen(function* () {
      yield* TestClock.setTime(firing)
      yield* scheduledParseRuns(firing)
      for (const kind of [
        classification,
        investorType,
        above1,
        above5,
        registerReport,
      ])
        assert.deepStrictEqual([...kind.instances.keys()], ["cron-2026-11-14"])
    }).pipe(Effect.provide(layer))
  })

  it.effect("starts an ownership-change parse run only while it is on", () => {
    const { layer, ownershipChange } = parseCron()
    return Effect.gen(function* () {
      yield* TestClock.setTime(firing)
      yield* scheduledParseRuns(firing)
      assert.deepStrictEqual([...ownershipChange.instances.keys()], [])

      yield* setParsing({ category: "ownership-change", parsing: true })
      yield* scheduledParseRuns(firing)
      // Named by its hour, as the catch-up cron's runs are.
      assert.deepStrictEqual(
        [...ownershipChange.instances.keys()],
        ["cron-2026-11-14T14"]
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "starts an investor-type parse run while a classification one runs",
    () => {
      const { layer, classification, investorType } = parseCron()
      return Effect.gen(function* () {
        yield* TestClock.setTime(firing)
        yield* scheduledParseRuns(firing)
        const running = classification.instances.get("cron-2026-11-14")
        assert.isDefined(running)
        running.status = "running"
        const done = investorType.instances.get("cron-2026-11-14")
        assert.isDefined(done)
        done.status = "complete"

        const next = firing + 24 * 60 * 60 * 1000
        yield* TestClock.setTime(next)
        yield* scheduledParseRuns(next)
        assert.deepStrictEqual(
          [...classification.instances.keys()],
          ["cron-2026-11-14"]
        )
        assert.deepStrictEqual(
          [...investorType.instances.keys()],
          ["cron-2026-11-14", "cron-2026-11-15"]
        )
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "starts the investor-type parse run when the classification one can't start",
    () => {
      const { layer, classification, investorType } = parseCron()
      classification.refuseCreate = true
      return Effect.gen(function* () {
        yield* TestClock.setTime(firing)
        const failure = yield* Effect.flip(scheduledParseRuns(firing))
        assert.strictEqual(failure._tag, "WorkflowError")
        assert.deepStrictEqual(
          [...investorType.instances.keys()],
          ["cron-2026-11-14"]
        )
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "starts the other parse runs when the above-1% one can't start",
    () => {
      const {
        layer,
        classification,
        investorType,
        above1,
        above5,
        registerReport,
      } = parseCron()
      above1.refuseCreate = true
      return Effect.gen(function* () {
        yield* TestClock.setTime(firing)
        const failure = yield* Effect.flip(scheduledParseRuns(firing))
        assert.strictEqual(failure._tag, "WorkflowError")
        for (const kind of [
          classification,
          investorType,
          above5,
          registerReport,
        ])
          assert.deepStrictEqual(
            [...kind.instances.keys()],
            ["cron-2026-11-14"]
          )
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "starts the other parse runs when the above-5% one can't start",
    () => {
      const {
        layer,
        classification,
        investorType,
        above1,
        above5,
        registerReport,
      } = parseCron()
      above5.refuseCreate = true
      return Effect.gen(function* () {
        yield* TestClock.setTime(firing)
        const failure = yield* Effect.flip(scheduledParseRuns(firing))
        assert.strictEqual(failure._tag, "WorkflowError")
        for (const kind of [
          classification,
          investorType,
          above1,
          registerReport,
        ])
          assert.deepStrictEqual(
            [...kind.instances.keys()],
            ["cron-2026-11-14"]
          )
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "starts the other parse runs when the register-report one can't start",
    () => {
      const { layer, above5, registerReport } = parseCron()
      registerReport.refuseCreate = true
      return Effect.gen(function* () {
        yield* TestClock.setTime(firing)
        const failure = yield* Effect.flip(scheduledParseRuns(firing))
        assert.strictEqual(failure._tag, "WorkflowError")
        assert.deepStrictEqual(
          [...above5.instances.keys()],
          ["cron-2026-11-14"]
        )
      }).pipe(Effect.provide(layer))
    }
  )
})
