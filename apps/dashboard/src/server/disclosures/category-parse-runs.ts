// A parsed category's parse runs on the shared run machinery
// (../archive/): rows in ArchiveDb, starts, last runs and the scheduled run,
// each on the category's own Workflow, which the machinery uses as its
// ArchiveWorkflow. The register-report and ownership-change parse runs are
// its kinds.
//
// Decision: each parsed category has a parse run of its own
// (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)
import { type Context, type DateTime, Effect } from "effect"

import { PARSING_OFF } from "../../lib/disclosure-run-log.ts"
import { recentRunsRead } from "../archive/history.ts"
import type {
  ArchiveSource,
  RunBase,
  RunId,
  RunSummaryBase,
} from "../archive/run.ts"
import { writeRunRow } from "../archive/run-rows.ts"
import {
  lastRunsRead,
  runRead,
  scheduledRun,
  startRunOf,
} from "../archive/runs.ts"
import {
  type ArchiveWorkflow,
  onWorkflow,
  readOnWorkflow,
} from "../archive/workflow.ts"
import { isParsing, type ParsedCategory } from "./parsed-categories.ts"

// A plain function, not an Effect, as ../holdings/parse-runs.ts's
// parseRunsOf: each kind calls it once at module load, and it only returns
// the kind's reads and starts as Effects, doing no work and never failing.
export const categoryParseRunsOf = <
  Self,
  Summary extends RunSummaryBase,
  Result extends RunBase,
>(
  category: ParsedCategory,
  workflow: Context.Key<Self, Context.Service.Shape<typeof ArchiveWorkflow>>,
  source: ArchiveSource<"cron" | "admin", Summary, Result>
) => {
  const onParseWorkflow = onWorkflow(workflow)
  // A read with the run's own Workflow as its ArchiveWorkflow.
  const onOwn = readOnWorkflow(workflow)
  return {
    write: (result: Result) => writeRunRow(source, result),
    // The last run and the last finished one, for the admin page.
    last: onOwn(lastRunsRead(source)),
    // The runs started in the 30 days to `now`, newest first, for the run
    // log.
    recent: (now: DateTime.Utc) => onOwn(recentRunsRead(source, now)),
    // The run with `id`, for the run log to open: undefined without one.
    byId: (id: RunId) => onOwn(runRead(source, id)),
    start: (id: RunId, trigger: "cron" | "admin") =>
      onParseWorkflow(startRunOf(source, id, trigger)),
    // What each parse cron firing runs (../shareholding/parse-runs.ts), and
    // the ownership-change catch-up cron's: a run named by the source's
    // runIdAt from the scheduled time, unless a run is still in progress or
    // an admin turned parsing the category off.
    scheduled: Effect.fnUntraced(function* (scheduledTime: number) {
      if (!(yield* isParsing(category)))
        return yield* Effect.logInfo(
          `${source.runName} skipped: ${PARSING_OFF[category]}`
        )
      yield* onParseWorkflow(scheduledRun(source, scheduledTime))
    }),
  }
}
