// The broker totals reconcile cron, for ../stage-crons.ts. Free of server
// imports, as the archives' schedules are.

// The hour (UTC) the reconcile runs: 18:00 WIB every day, an hour after the
// seal, so the day just sealed is listed. A sealed day still unbuilt past it
// is a gap day until a batch makes it buildable.
export const RECONCILE_UTC_HOUR = 11

// The reconcile cron (UTC). stageCrons sets it on every stage, and runCron
// (../crons.ts) tells it from the archive crons by this expression.
export const RECONCILE_CRON = `0 ${RECONCILE_UTC_HOUR} * * *`
