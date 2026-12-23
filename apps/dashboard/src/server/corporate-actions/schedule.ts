// The corporate-action check cron. Free of server imports, so
// ../stage-crons.ts can read it.

// The check cron (UTC): 00:00 WIB every day, an hour after the Special
// Monitoring Board cron (23:00), so their IDX reads never overlap. It checks
// the held corporate actions against IDX's day summaries (idx-check.ts).
// stageCrons sets it on Production only, and runCron (../crons.ts) tells it
// apart by this expression.
// Decision: the owner accepted IDX terms-of-use exposure for its crons
// (apps/dashboard/docs/adr/0009-the-owner-accepted-idx-s-terms-of-use-exposure.md)
export const CORPORATE_ACTION_CHECK_CRON = "0 17 * * *"
