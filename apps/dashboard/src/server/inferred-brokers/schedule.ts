// The inferred broker cron. Free of server imports, so ../stage-crons.ts can
// read it.

// The cron (UTC): 22:30 WIB every day, after the broker totals reconcile
// (18:00) and the parse run (21:00), so an ownership change read that evening
// is matched the same night. One read later waits a day. stageCrons sets it on
// every stage, as it reads only the stage's own stores, and runCron
// (../crons.ts) tells it apart by this expression.
export const INFERRED_BROKER_CRON = "30 15 * * *"
