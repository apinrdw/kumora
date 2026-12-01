// The KSEI crons and when each next starts a run, for alchemy.run.ts and the
// admin page.
import { DateTime, Effect } from "effect"

import { nextRunOf, runsLeftToday } from "../archive/schedule.ts"

// The KSEI archive cron (UTC): 10:00 WIB every day. alchemy.run.ts sets it
// on Production only, and runCron (../crons.ts) tells it from the
// shareholding archive's cron by this expression.
// Daily, after KSEI's uploads at about 07:08 WIB on the first
// weekday after a period end, so a new month's files are archived the
// morning they appear. See apinrdw/kumora#322.
export const KSEI_CRON = "0 3 * * *"

export const nextKseiRun = (now: Date) => nextRunOf(KSEI_CRON, now)

// The deadline of `month`'s (YYYY-MM) reports, an ISO instant: the KSEI
// archive run on the seventh day of the next month (GLOSSARY.md, "Late KSEI
// report").
// Decision: a KSEI report is late only once its kind's list was read past its deadline
// (apps/dashboard/docs/adr/0156-a-ksei-report-is-late-only-once-its-kinds-list-was-read-past-its-deadline.md)
export const kseiDeadline = Effect.fnUntraced(function* (month: string) {
  const seventh = DateTime.add(DateTime.makeUnsafe(`${month}-07T00:00:00Z`), {
    months: 1,
  })
  return (yield* nextKseiRun(DateTime.toDateUtc(seventh))).toISOString()
})

// The KSEI parse cron (UTC): 11:00 WIB every day, one hour after the KSEI
// archive cron, so a file archived that morning is parsed the same morning.
// alchemy.run.ts sets it on Production only, and runCron (../crons.ts) tells
// it from the archive crons by this expression.
// Decision: parse runs are runs of their own, not steps of an archive run
// (apps/dashboard/docs/adr/0010-parse-runs-are-runs-of-their-own.md)
export const KSEI_PARSE_CRON = "0 4 * * *"

export const nextKseiParseRun = (now: Date) => nextRunOf(KSEI_PARSE_CRON, now)

/** A cron time still to come. */
export interface ScheduledKseiRun {
  readonly job: "archive" | "parse"
  // An ISO instant.
  readonly at: string
}

// The crons' times left on the WIB day of `now`, the latest first, as the day
// log orders its rows.
export const scheduledKseiLeftToday = Effect.fnUntraced(function* (now: Date) {
  const left = (job: ScheduledKseiRun["job"], cron: string) =>
    Effect.map(runsLeftToday(cron, now), (runs) =>
      runs.map((run): ScheduledKseiRun => ({ job, at: run.toISOString() }))
    )
  return [
    ...(yield* left("archive", KSEI_CRON)),
    ...(yield* left("parse", KSEI_PARSE_CRON)),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
})
