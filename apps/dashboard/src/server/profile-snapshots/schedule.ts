// The profile snapshot cron and when it next starts a run, for
// ../stage-crons.ts and the admin page. Free of server imports, so the
// page's components can word the schedule from it.
import { Effect } from "effect"

// Weekly, Saturday 01:05 WIB: Cloudflare counts Sunday as 1, so 6 is Friday,
// and 18:05 UTC is past midnight in Jakarta. No other IDX run starts in that
// hour but the disclosure run, which starts on the quarters (minutes 0, 15,
// 30 and 45). A run takes about 950 requests, at least 16 minutes.
// stageCrons sets it on Production only, and runCron (../crons.ts) tells it
// apart by this expression, which no other cron shares.
// PROFILE_SNAPSHOT_EVERY and A_FIRING say the same time.
// Decision: the owner accepted IDX terms-of-use exposure for its crons
// (apps/dashboard/docs/adr/0009-the-owner-accepted-idx-s-terms-of-use-exposure.md)
export const PROFILE_SNAPSHOT_CRON = "5 18 * * 6"

// How the admin page words when the cron fires.
export const PROFILE_SNAPSHOT_EVERY = "every Saturday at 01:05 WIB"

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

// One firing, to count weeks from: 2 January 1970 was a Friday.
const A_FIRING = Date.UTC(1970, 0, 2, 18, 5)

// The cron's first firing after `now`.
export const nextProfileSnapshotRun = Effect.fnUntraced(function* (now: Date) {
  const weeks = Math.floor((now.getTime() - A_FIRING) / WEEK_MS) + 1
  return new Date(A_FIRING + weeks * WEEK_MS)
})
