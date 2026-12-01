// The archive cron and the parse cron, and when each starts runs, for
// alchemy.run.ts and the admin page. Free of server imports.
import type { WibDate } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { nextRunOf, runsLeftToday, timesWib } from "../archive/schedule.ts"
import { PROFILE_SNAPSHOT_CRON } from "../profile-snapshots/schedule.ts"

// The archive cron (UTC). alchemy.run.ts sets it on Production only.
export const ARCHIVE_CRON = "0 6,13 * * *"

// The last of ARCHIVE_CRON's runs on `date`, an ISO instant: what a report's
// deadline is (expected-reports.ts).
export const eveningArchiveRun = Effect.fnUntraced(function* (date: WibDate) {
  const midnight = DateTime.toDateUtc(
    DateTime.makeUnsafe(`${date}T00:00:00+07:00`)
  )
  const last = (yield* runsLeftToday(ARCHIVE_CRON, midnight)).at(-1)
  return (yield* Effect.orDie(Effect.fromNullishOr(last))).toISOString()
})

export const nextScheduledRun = (now: Date) => nextRunOf(ARCHIVE_CRON, now)

// The parse cron (UTC): 21:00 WIB every day, an hour after the evening
// archive run, so a report archived that evening is parsed the same evening.
// Each firing starts a parse run of each kind (parse-runs.ts). alchemy.run.ts
// sets it on Production only, and runCron (../crons.ts) tells it from the
// archive crons by this expression.
// Decision: parse runs are runs of their own, not steps of an archive run
// (apps/dashboard/docs/adr/0010-parse-runs-are-runs-of-their-own.md)
export const PARSE_CRON = "0 14 * * *"

// "21:00 WIB"
export const PARSE_TIMES_WIB = Effect.runSync(timesWib(PARSE_CRON))

export const nextParseRun = (now: Date) => nextRunOf(PARSE_CRON, now)

/** A cron time still to come: an archive run, a parse run of each kind, or a
 * profile snapshot run. */
export interface ScheduledRuns {
  readonly job: "archive" | "parse" | "profile-snapshot"
  // An ISO instant.
  readonly at: string
}

// The crons' times left on the WIB day of `now`, the latest first, as the day
// log orders its rows.
export const scheduledLeftToday = Effect.fnUntraced(function* (now: Date) {
  const left = (job: ScheduledRuns["job"], cron: string) =>
    Effect.map(runsLeftToday(cron, now), (runs) =>
      runs.map((run): ScheduledRuns => ({ job, at: run.toISOString() }))
    )
  return [
    ...(yield* left("archive", ARCHIVE_CRON)),
    ...(yield* left("parse", PARSE_CRON)),
    ...(yield* left("profile-snapshot", PROFILE_SNAPSHOT_CRON)),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
})
