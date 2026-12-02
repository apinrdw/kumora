// A job's row of an archive page's Other jobs.
import { Effect } from "effect"
import { type ReactNode, useId } from "react"

import { dateTime } from "@/lib/format"
import type { RunBase } from "@/server/archive/run"
import type { RunView } from "@/server/archive/run-view"

import {
  archiveRowGroup,
  type ArchiveColumn,
  ArchiveTableCell,
  ArchiveTableRow,
  LastRunOutcome,
  Nothing,
} from "./archive-table"
import { JobName } from "./job-name"

/** The columns of an Other jobs table. */
export const JOB_COLUMNS = [
  { label: "Job" },
  { label: "Last run", className: "w-[12rem]" },
  { label: "Result", className: "w-[38%]" },
] as const satisfies ReadonlyArray<ArchiveColumn>

/** A job's last run and its result, with its action. */
export function JobRow<Result extends RunBase>({
  name,
  description,
  lastRun,
  nextRun = null,
  now,
  result,
  action,
}: {
  name: string
  description: string
  lastRun: RunView<Result> | undefined
  // When the schedule next starts one, an ISO instant; null to say nothing.
  nextRun?: string | null
  // When the page read the run, for a running run's time so far.
  now: string
  result: (result: Result) => ReactNode
  action: ReactNode
}) {
  const id = useId()
  return (
    <tbody aria-labelledby={id} className={archiveRowGroup}>
      <ArchiveTableRow
        name={
          <JobName id={id} description={description}>
            {name}
          </JobName>
        }
        action={action}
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
          {lastRun === undefined ? <Nothing /> : result(lastRun.result)}
        </ArchiveTableCell>
      </ArchiveTableRow>
    </tbody>
  )
}
