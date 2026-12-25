// The ownership-change catch-up cron and when the next run starts, for
// ../stage-crons.ts and the admin page. Free of server imports.
import { Effect } from "effect"

import { nextParseRun } from "../shareholding/schedule.ts"

// The catch-up cron (UTC): every hour on the hour. A firing starts an
// ownership-change parse run only once the last ended leaving more
// (catchUpOwnershipChangeRun, runs.ts), so a backlog is read 400 changes an
// hour, and the parse cron's daily run alone starts one after it. At 14:00
// both fire, and as each names its run by the hour they start one between
// them. A cron of its own, not a check in the disclosure cron's 15-minute
// handler, keeps each handler one run kind's. stageCrons sets it on
// Production only, and runCron (../crons.ts) tells it apart by this
// expression, which no other cron shares.
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
export const OWNERSHIP_CHANGE_CATCH_UP_CRON = "0 * * * *"

const HOUR_MS = 60 * 60 * 1000

// The first firing after `now` that starts a run: the catch-up cron's next
// hour while `moreWait` (moreWait, runs.ts), else the parse cron's, whose
// 14:00 is one of those hours.
export const nextOwnershipChangeRun = Effect.fnUntraced(function* (
  now: Date,
  moreWait: boolean
) {
  return moreWait
    ? new Date((Math.floor(now.getTime() / HOUR_MS) + 1) * HOUR_MS)
    : yield* nextParseRun(now)
})
