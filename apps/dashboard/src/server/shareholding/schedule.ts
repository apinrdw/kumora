// The archive cron and the parse cron, and when each next starts a run, for
// alchemy.run.ts and the admin page. Free of server imports.
import { nextRunOf } from "../archive/schedule.ts"

// The archive cron (UTC). alchemy.run.ts sets it on Production only.
export const ARCHIVE_CRON = "0 6,13 * * *"

export const nextScheduledRun = (now: Date) => nextRunOf(ARCHIVE_CRON, now)

// The parse cron (UTC): 21:00 WIB every day, an hour after the evening
// archive run, so a report archived that evening is parsed the same evening.
// Each firing starts a parse run of each kind (parse-runs.ts). alchemy.run.ts
// sets it on Production only, and runCron (../crons.ts) tells it from the
// archive crons by this expression.
// Decision: parse runs are runs of their own, not steps of an archive run
// (apps/dashboard/docs/adr/0010-parse-runs-are-runs-of-their-own.md)
export const PARSE_CRON = "0 14 * * *"

export const nextParseRun = (now: Date) => nextRunOf(PARSE_CRON, now)
