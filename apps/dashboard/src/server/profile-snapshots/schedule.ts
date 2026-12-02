// The profile snapshot cron and when it next starts a run, for
// ../stage-crons.ts and the admin page. Free of server imports.
import { nextRunOf } from "../archive/schedule.ts"

// Weekly, Saturday 01:05 WIB: Cloudflare counts Sunday as 1, so 6 is Friday,
// and 18:05 UTC is past midnight in Jakarta. No other IDX run starts in that
// hour but the disclosure run, which starts on the quarters (minutes 0, 15,
// 30 and 45). A run takes about 950 requests, at least 16 minutes.
// stageCrons sets it on Production only, and runCron (../crons.ts) tells it
// apart by this expression, which no other cron shares.
// Decision: the owner accepted IDX terms-of-use exposure for its crons
// (apps/dashboard/docs/adr/0009-the-owner-accepted-idx-s-terms-of-use-exposure.md)
export const PROFILE_SNAPSHOT_CRON = "5 18 * * 6"

export const nextProfileSnapshotRun = (now: Date) =>
  nextRunOf(PROFILE_SNAPSHOT_CRON, now)
