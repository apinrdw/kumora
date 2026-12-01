// The shareholding archive's day log: its archive runs and parse runs, each
// result worded from the counts its run recorded.
import { wibDateAt } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { DayLog } from "@/components/admin/archive/day-log"
import type { DayLogFilter, DayLogRun } from "@/lib/day-log"
import { count } from "@/lib/format"
import { PARSED_UNIT } from "@/server/shareholding/kind"
import { type LoggedRun, PARSED_KIND } from "@/server/shareholding/logged-runs"
import type { ScheduledRuns } from "@/server/shareholding/schedule"

import { ShareholdingRunDetail } from "./run-detail"

const NAME = {
  archive: "Archive run",
  "parse-investor-classification": "Classification parse run",
  "parse-investor-type": "Investor-type parse run",
  "parse-above-1": "Above-1% parse run",
  "parse-above-5": "Above-5% parse run",
} as const satisfies Record<LoggedRun["kind"], string>

const SCHEDULED_NAME = {
  archive: NAME.archive,
  parse: "Parse runs, all four",
} as const satisfies Record<ScheduledRuns["job"], string>

// What a run did, as phrases of its counts above 0: none of a run that did
// nothing.
const did = Effect.fnUntraced(function* (run: LoggedRun) {
  if (run.kind === "archive") {
    const stored = [
      ...(run.reportsAdded > 0
        ? [yield* count(run.reportsAdded, "report", "reports")]
        : []),
      ...(run.newVersions > 0
        ? [yield* count(run.newVersions, "new version", "new versions")]
        : []),
    ].join(" and ")
    return [
      ...(stored === "" ? [] : [`stored ${stored}`]),
      ...(run.notStoredCount > 0 ? [`${run.notStoredCount} not stored`] : []),
    ]
  }
  const unit = PARSED_UNIT[PARSED_KIND[run.kind]]
  const parsed = yield* count(run.monthsParsed, unit, `${unit}s`)
  return [
    ...(run.monthsParsed > 0 ? [`parsed ${parsed}`] : []),
    ...(run.parseFailureCount > 0
      ? [yield* count(run.parseFailureCount, "parse failure", "parse failures")]
      : []),
  ]
})

// How a run that recorded no count above 0 reads. A run still running, or
// that ended without recording how, has recorded no counts yet.
const nothing = Effect.fnUntraced(function* (run: LoggedRun) {
  if (run.outcome === "running") return "In progress"
  if (run.finishedAt === null) return "Ended without recording its result"
  if (run.outcome === "complete") return "Nothing new"
  return run.kind === "archive" ? "Nothing stored" : "Nothing parsed"
})

const logRun = Effect.fnUntraced(function* (run: LoggedRun) {
  const phrases = yield* did(run)
  const result = phrases.length === 0 ? yield* nothing(run) : phrases.join(", ")
  return {
    kind: run.kind,
    id: run.id,
    name: NAME[run.kind],
    startedAt: run.startedAt,
    outcome: run.outcome,
    result: result.charAt(0).toUpperCase() + result.slice(1),
    didSomething: phrases.length > 0,
  } satisfies DayLogRun
})

/** Every kind's runs of the past 30 days, by WIB day, and today's still to
 * come. */
export function ShareholdingDayLog({
  runs,
  scheduled,
  now,
  filter,
  onFilter,
}: {
  runs: ReadonlyArray<LoggedRun>
  scheduled: ReadonlyArray<ScheduledRuns>
  // When the page read the runs, an ISO instant.
  now: string
  filter: DayLogFilter
  onFilter: (filter: DayLogFilter) => void
}) {
  return (
    <DayLog
      runs={Effect.runSync(Effect.forEach(runs, logRun))}
      scheduled={scheduled.map(({ job, at }) => ({
        name: SCHEDULED_NAME[job],
        at,
      }))}
      today={Effect.runSync(wibDateAt(DateTime.makeUnsafe(now)))}
      filter={filter}
      onFilter={onFilter}
      detail={(run) => <ShareholdingRunDetail run={run} />}
    />
  )
}
