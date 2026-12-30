// What each store's error says: a failed step's message is all a run's record
// keeps of it.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { ArchiveDbError } from "@/server/archive/archive-db"
import { BucketError } from "@/server/archive/bucket"
import { RunId } from "@/server/archive/run"
import { WorkflowError } from "@/server/archive/workflow"
import { BrokerTotalsDbError } from "@/server/broker-totals/db"
import { DayCloseDbError } from "@/server/day-close/db"
import { HoldingsDbError } from "@/server/holdings/db"

describe("a store's error", () => {
  const cause = new Error("D1_ERROR: unreachable")
  for (const [error, message] of [
    [
      new HoldingsDbError({ cause }),
      "HoldingsDb failed: D1_ERROR: unreachable",
    ],
    [new ArchiveDbError({ cause }), "ArchiveDb failed: D1_ERROR: unreachable"],
    [
      new BrokerTotalsDbError({ cause }),
      "BrokerTotalsDb failed: D1_ERROR: unreachable",
    ],
    [
      new DayCloseDbError({ cause }),
      "DayCloseDb failed: D1_ERROR: unreachable",
    ],
    [
      new BucketError({
        operation: "get",
        key: "reports/a.xlsx",
        cause: new Error("R2 is unavailable"),
      }),
      "The bucket's get failed: R2 is unavailable",
    ],
    [
      new WorkflowError({
        operation: "create",
        id: RunId.make("cron-2026-11-14"),
        // Not every rejection is an Error.
        cause: "Workflows is unavailable",
      }),
      "The Workflow's create failed: Workflows is unavailable",
    ],
  ] as const)
    it.effect(`${error._tag} names its cause`, () =>
      Effect.sync(() => {
        assert.strictEqual(error.message, message)
      })
    )
})
