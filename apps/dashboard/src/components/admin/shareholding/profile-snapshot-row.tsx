import { Effect } from "effect"

import { JobRow } from "@/components/admin/archive/job-row"
import { RowRunAction } from "@/components/admin/archive/row-action"
import { count } from "@/lib/format"
import { runProfileSnapshotNowFn } from "@/server/admin/profile-snapshots.functions"
import type { RunView } from "@/server/archive/run-view"
import type { ProfileSnapshotResult } from "@/server/profile-snapshots/run-result"

// "948 companies read, 12 changed, 936 unchanged, 2 failed"
const resultOf = Effect.fnUntraced(function* ({
  changed,
  unchanged,
  failures,
}: ProfileSnapshotResult) {
  return [
    `${yield* count(changed + unchanged, "company", "companies")} read`,
    `${changed} changed`,
    `${unchanged} unchanged`,
    `${failures.length} failed`,
  ].join(", ")
})

/** The last profile snapshot run and Run now: a row of Other jobs. */
export function ProfileSnapshotRow({
  lastRun,
  nextRun,
  now,
}: {
  lastRun: RunView<ProfileSnapshotResult> | undefined
  // When the schedule next starts one, an ISO instant; null where none runs.
  nextRun: string | null
  // When the page read the run, for a running run's time so far.
  now: string
}) {
  return (
    <JobRow
      name="Profile snapshots"
      description="Keeps each company's profile on IDX"
      lastRun={lastRun}
      nextRun={nextRun}
      now={now}
      result={(result) => (
        <span className="num">{Effect.runSync(resultOf(result))}</span>
      )}
      action={
        <RowRunAction
          label="Run now"
          job="Profile snapshots"
          inProgress={lastRun?.inProgress ?? false}
          start={runProfileSnapshotNowFn}
        />
      }
    />
  )
}
