import { Effect } from "effect"

import { JobRow } from "@/components/admin/archive/job-row"
import { RowRunAction } from "@/components/admin/archive/row-action"
import { count } from "@/lib/format"
import { runArchiveNowFn } from "@/server/admin/shareholding.functions"
import type { RunView } from "@/server/archive/run-view"
import type { ArchiveRunResult } from "@/server/shareholding/run-result"

// "2 added, 1 new version, 147 checked, 0 not stored"
const resultOf = Effect.fnUntraced(function* ({
  reportsAdded,
  newVersions,
  reportsChecked,
  notStored,
}: ArchiveRunResult) {
  return [
    `${reportsAdded} added`,
    yield* count(newVersions, "new version", "new versions"),
    `${reportsChecked} checked`,
    `${notStored.length} not stored`,
  ].join(", ")
})

/** The last archive run and Run now: a row of Other jobs. */
export function ArchiveRunRow({
  lastRun,
  now,
}: {
  lastRun: RunView<ArchiveRunResult> | undefined
  // When the page read the run, for a running run's time so far.
  now: string
}) {
  return (
    <JobRow
      name="Archive run"
      description="Stores the reports IDX lists"
      lastRun={lastRun}
      now={now}
      result={(result) => (
        <span className="num">{Effect.runSync(resultOf(result))}</span>
      )}
      action={
        <RowRunAction
          label="Run now"
          job="Archive run"
          inProgress={lastRun?.inProgress ?? false}
          start={runArchiveNowFn}
        />
      }
    />
  )
}
