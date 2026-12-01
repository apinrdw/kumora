import { Effect } from "effect"
import { useId } from "react"

import {
  archiveRowGroup,
  ArchiveTableCell,
  ArchiveTableRow,
  LastRunOutcome,
  Nothing,
} from "@/components/admin/archive/archive-table"
import { RowRunAction } from "@/components/admin/archive/row-action"
import { count, dateTime } from "@/lib/format"
import { runProfileSnapshotNowFn } from "@/server/admin/profile-snapshots.functions"
import type { RunView } from "@/server/archive/run-view"
import type { ProfileSnapshotResult } from "@/server/profile-snapshots/run-result"

import { JobName } from "./job-name"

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
  const id = useId()
  return (
    <tbody aria-labelledby={id} className={archiveRowGroup}>
      <ArchiveTableRow
        name={
          <JobName id={id} description="Keeps each company's profile on IDX">
            Profile snapshots
          </JobName>
        }
        action={
          <RowRunAction
            label="Run now"
            job="Profile snapshots"
            inProgress={lastRun?.inProgress ?? false}
            start={runProfileSnapshotNowFn}
          />
        }
      >
        <ArchiveTableCell label="Last run">
          <LastRunOutcome lastRun={lastRun} now={now} />
          {nextRun !== null && (
            <p className="num text-xs leading-[18px] text-muted-foreground">
              Next due {Effect.runSync(dateTime(nextRun))}
            </p>
          )}
        </ArchiveTableCell>
        <ArchiveTableCell label="Result">
          {lastRun === undefined ? (
            <Nothing />
          ) : (
            <span className="num">
              {Effect.runSync(resultOf(lastRun.result))}
            </span>
          )}
        </ArchiveTableCell>
      </ArchiveTableRow>
    </tbody>
  )
}
