// Run now and Parse now on an archive's admin page: each starts a run of one
// kind now, refused while one of that kind is queued or running, or while the
// kind's runs are still importing.
import { Conflict } from "@workspace/server"
import { DateTime, Effect } from "effect"

import { PARSING_OFF } from "@/lib/disclosure-run-log"
import { importingAsConflict } from "@/server/admin/archive-access"
import { dailyRunIdAt, type RunId } from "@/server/archive/run"
import type { startRunOf } from "@/server/archive/runs"
import {
  isParsing,
  type ParsedCategory,
} from "@/server/disclosures/parsed-categories"
import type { ParseRuns } from "@/server/holdings/parse-runs"

// The badge of components/admin/archive/run-archive-button.tsx says the same.
export const RUN_IN_PROGRESS = "A run is in progress."
const PARSE_RUN_IN_PROGRESS = "A parse run is in progress."

type StartError = Effect.Error<ReturnType<typeof startRunOf>>

export const startNow = Effect.fnUntraced(function* <Trigger extends string, R>(
  runs: {
    // How the kind names a run.
    readonly runIdAt: (trigger: Trigger, now: number) => Effect.Effect<RunId>
    readonly start: (
      id: RunId,
      trigger: Trigger
    ) => Effect.Effect<unknown, StartError, R>
  },
  trigger: Trigger,
  inProgress = RUN_IN_PROGRESS
) {
  const id = yield* runs.runIdAt(
    trigger,
    DateTime.toEpochMillis(yield* DateTime.now)
  )
  const refused = () => Effect.fail(new Conflict({ message: inProgress }))
  // DuplicateRunId: another start in the same millisecond took the id.
  yield* runs
    .start(id, trigger)
    .pipe(
      Effect.catchTags({ RunInProgress: refused, DuplicateRunId: refused }),
      importingAsConflict
    )
  return { id }
})

// `runs` are a kind of ../holdings/parse-runs.ts, or ../register-reports/runs.ts.
export const parseNow = <Self>(runs: Pick<ParseRuns<Self>, "start">) =>
  startNow(
    { runIdAt: dailyRunIdAt, start: runs.start },
    "admin",
    PARSE_RUN_IN_PROGRESS
  )

// A parsed category's Parse now, refused too while parsing it is off.
//
// Decision: each parsed category has a parse run of its own
// (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)
export const parseCategoryNow = Effect.fnUntraced(function* <Self>(
  category: ParsedCategory,
  runs: Pick<ParseRuns<Self>, "start">
) {
  if (!(yield* isParsing(category)))
    return yield* new Conflict({ message: PARSING_OFF[category] })
  return yield* parseNow(runs)
})
