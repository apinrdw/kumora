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
import { count } from "@/lib/format"
import { runArchiveNowFn } from "@/server/admin/shareholding.functions"
import type { RunView } from "@/server/archive/run-view"
import type { ArchiveRunResult } from "@/server/shareholding/run-result"

import { JobName } from "./job-name"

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
  const id = useId()
  return (
    <tbody aria-labelledby={id} className={archiveRowGroup}>
      <ArchiveTableRow
        name={
          <JobName id={id} description="Stores the reports IDX lists">
            Archive run
          </JobName>
        }
        action={
          <RowRunAction
            label="Run now"
            job="Archive run"
            inProgress={lastRun?.inProgress ?? false}
            start={runArchiveNowFn}
          />
        }
      >
        <ArchiveTableCell label="Last run">
          <LastRunOutcome lastRun={lastRun} now={now} />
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
