// What each parse cron firing runs (cron.ts): a classification parse run,
// an investor-type parse run, an above-1% parse run, an above-5% parse run,
// a register-report parse run and an ownership-change parse run, one a day
// of each, named after its scheduled date (UTC), the ownership-change one
// after its hour (../ownership-changes/runs.ts), unless one of that kind is
// still in progress. One cron starts all six kinds, not a cron each, and each kind
// starts whether the others did or not: they read only R2, ArchiveDb and
// HoldingsDb and write different tables, so none waits on another. The above-5% parse run
// reads the investor-type holdings' listed shares as they stand when it
// parses a day. See apinrdw/kumora#397, #473, #673 and #848.
import { Effect, Result } from "effect"

import { scheduledOwnershipChangeRun } from "../ownership-changes/runs.ts"
import { scheduledRegisterReportRun } from "../register-reports/runs.ts"
import { above1ParseRuns } from "./above-1-parse.ts"
import { above5ParseRuns } from "./above-5-parse.ts"
import { classificationParseRuns } from "./classification-parse.ts"
import { investorTypeParseRuns } from "./investor-type-parse.ts"

export const scheduledParseRuns = Effect.fnUntraced(function* (
  scheduledTime: number
) {
  const started = yield* Effect.all(
    [
      classificationParseRuns.scheduled(scheduledTime),
      investorTypeParseRuns.scheduled(scheduledTime),
      above1ParseRuns.scheduled(scheduledTime),
      above5ParseRuns.scheduled(scheduledTime),
      scheduledRegisterReportRun(scheduledTime),
      scheduledOwnershipChangeRun(scheduledTime),
    ],
    { concurrency: "unbounded", mode: "result" }
  )
  for (const result of started)
    if (Result.isFailure(result)) return yield* Effect.fail(result.failure)
})
