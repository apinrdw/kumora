// The KSEI archive cron and when it next starts a run, for alchemy.run.ts
// and the admin page. Free of server imports, so the page's components can
// word the schedule from it.
import { DateTime, Effect } from "effect"

import { nextRunOf, timesWib } from "../archive/schedule.ts"

// The KSEI archive cron (UTC): 10:00 WIB every day. alchemy.run.ts sets it
// on Production only, and runCron (../crons.ts) tells it from the
// shareholding archive's cron by this expression.
// Daily, after KSEI's uploads at about 07:08 WIB on the first
// weekday after a period end, so a new month's files are archived the
// morning they appear. See apinrdw/kumora#322.
export const KSEI_CRON = "0 3 * * *"

// "10:00 WIB"
export const KSEI_TIMES_WIB = Effect.runSync(timesWib(KSEI_CRON))

export const nextKseiRun = (now: Date) => nextRunOf(KSEI_CRON, now)

// The deadline of `month`'s (YYYY-MM) reports, an ISO instant: the KSEI
// archive run on the seventh day of the next month (GLOSSARY.md, "Late KSEI
// report").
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

// "11:00 WIB"
export const KSEI_PARSE_TIMES_WIB = Effect.runSync(timesWib(KSEI_PARSE_CRON))

export const nextKseiParseRun = (now: Date) => nextRunOf(KSEI_PARSE_CRON, now)
