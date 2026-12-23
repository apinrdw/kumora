// The corporate-action check cron's handler, which runCron (../crons.ts)
// calls for the Worker entry's `scheduled`. The bridge's runner logs a
// failure and settles, as for the board cron.
import { runServerEffectResult } from "@workspace/server"
import { Layer, Effect } from "effect"
import { FetchHttpClient } from "effect/http"

import { archiveDbD1 } from "../archive/archive-db.ts"
import { dayCloseDbD1 } from "../day-close/db.ts"
import { checkHeldAgainstIdx } from "./idx-check.ts"

// Decision: the owner accepted IDX terms-of-use exposure for its crons
// (apps/dashboard/docs/adr/0009-the-owner-accepted-idx-s-terms-of-use-exposure.md)
//
// Its IDX reads go a second apart.
// Decision: a cron runner returns a Promise, standing in for scheduled
// (apps/dashboard/docs/adr/0008-cron-runners-return-a-promise-for-scheduled.md)
export const runCorporateActionCheckCron = () =>
  runServerEffectResult(
    checkHeldAgainstIdx({ spacing: "1 second" }).pipe(
      Effect.provide(
        Layer.mergeAll(archiveDbD1, dayCloseDbD1, FetchHttpClient.layer)
      )
    )
  )
