// The KSEI archive's day log: its archive runs, Deep backfills and parse runs,
// each result worded from the counts its run recorded.
import { wibDateAt } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { DayLog } from "@/components/admin/archive/day-log"
import { type DayLogFilter, dayLogRun } from "@/lib/day-log"
import { count } from "@/lib/format"
import type { KseiLoggedRun } from "@/server/ksei/logged-runs"
import type { ScheduledKseiRun } from "@/server/ksei/schedule"

import { KseiRunDetail } from "./run-detail"

const JOB_NAME = {
  archive: "Archive run",
  parse: "Parse run",
} as const satisfies Record<ScheduledKseiRun["job"], string>

const name = Effect.fnUntraced(function* (run: KseiLoggedRun) {
  if (run.kind === "parse-securities-holdings") return JOB_NAME.parse
  return run.trigger === "deep" ? "Deep backfill" : JOB_NAME.archive
})

// What a run did, as phrases of its counts above 0: none of a run that did
// nothing.
const did = Effect.fnUntraced(function* (run: KseiLoggedRun) {
  const counted = (n: number, one: string, many: string) =>
    n === 0
      ? Effect.succeed([])
      : Effect.map(count(n, one, many), (phrase) => [phrase])
  if (run.kind === "parse-securities-holdings") {
    const parsed = yield* counted(run.monthsParsed, "month", "months")
    return [
      ...parsed.map((phrase) => `parsed ${phrase}`),
      ...(yield* counted(
        run.parseFailureCount,
        "parse failure",
        "parse failures"
      )),
    ]
  }
  const stored = [
    ...(yield* counted(run.reportsAdded, "report", "reports")),
    ...(yield* counted(run.newVersions, "new version", "new versions")),
  ].join(" and ")
  return [
    ...(stored === "" ? [] : [`stored ${stored}`]),
    ...(yield* counted(run.md5MismatchCount, "MD5 differs", "MD5s differ")),
    ...(yield* counted(run.notStoredCount, "not stored", "not stored")),
    ...(yield* counted(
      run.listingFailureCount,
      "listing not read",
      "listings not read"
    )),
    ...(yield* counted(
      run.probeFailureCount ?? 0,
      "probe failed",
      "probes failed"
    )),
  ]
})

const logRun = Effect.fnUntraced(function* (run: KseiLoggedRun) {
  return yield* dayLogRun(run, yield* name(run), yield* did(run))
})

/** Both kinds' runs of the past 30 days, by WIB day, quiet days folded, and
 * today's still to come. */
export function KseiDayLog({
  runs,
  scheduled,
  now,
  filter,
  onFilter,
}: {
  runs: ReadonlyArray<KseiLoggedRun>
  scheduled: ReadonlyArray<ScheduledKseiRun>
  // When the page read the runs, an ISO instant.
  now: string
  filter: DayLogFilter
  onFilter: (filter: DayLogFilter) => void
}) {
  return (
    <DayLog
      runs={Effect.runSync(Effect.forEach(runs, logRun))}
      scheduled={scheduled.map(({ job, at }) => ({
        name: JOB_NAME[job],
        at,
      }))}
      today={Effect.runSync(wibDateAt(DateTime.makeUnsafe(now)))}
      filter={filter}
      onFilter={onFilter}
      detail={(run) => <KseiRunDetail run={run} />}
      foldQuietDays
    />
  )
}
