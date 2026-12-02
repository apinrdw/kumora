// The Sectors row: the last sector run's outcome, what stock_sector holds,
// and Run now (sector-run.tsx).
import { Effect } from "effect"
import { useId } from "react"

import { StatusMark } from "@/components/admin/archive/archive-card"
import {
  archiveRowGroup,
  ArchiveTableCell,
  ArchiveTableRow,
  Nothing,
} from "@/components/admin/archive/archive-table"
import { JobName } from "@/components/admin/archive/job-name"
import { count, dateTime } from "@/lib/format"
import type { LastSectorRun } from "@/server/admin/sectors"
import type { RecordedSectorRun } from "@/server/sectors/sync"

import { type SectorRunNow, SectorRunAction, skippedList } from "./sector-run"

const STATUS = {
  Replaced: { label: "Replaced", className: "text-up" },
  Kept: { label: "Kept the old table", className: "text-warning" },
  Failed: { label: "Failed", className: "text-down" },
} as const satisfies Record<
  RecordedSectorRun["_tag"],
  { label: string; className: string }
>

/** The last sector run, the sector table's rows and last fill, and Run now:
 * a row of Other jobs. */
export function SectorsRow({
  rows,
  fetchedAt,
  lastRun,
  sectorRun,
}: {
  rows: number
  // An ISO instant, or null while the table is empty.
  fetchedAt: string | null
  lastRun: LastSectorRun | null
  sectorRun: SectorRunNow
}) {
  const id = useId()
  return (
    <tbody aria-labelledby={id} className={archiveRowGroup}>
      <ArchiveTableRow
        name={
          <JobName
            id={id}
            description="Fills stock_sector from IDX's company profiles"
          >
            Sectors
          </JobName>
        }
        action={<SectorRunAction sectorRun={sectorRun} place="row" />}
      >
        <ArchiveTableCell label="Last run">
          {lastRun === null ? (
            <Nothing>Never</Nothing>
          ) : (
            <>
              <StatusMark {...STATUS[lastRun.run._tag]} />
              <p className="num text-xs leading-[18px] text-muted-foreground">
                {Effect.runSync(dateTime(lastRun.ranAt))}
              </p>
            </>
          )}
        </ArchiveTableCell>
        <ArchiveTableCell label="Result">
          {rows === 0 ? (
            <Nothing />
          ) : (
            <span className="num">
              {Effect.runSync(count(rows, "row", "rows"))}
              {fetchedAt !== null &&
                `, filled ${Effect.runSync(dateTime(fetchedAt))}`}
            </span>
          )}
          {lastRun?.run._tag === "Replaced" &&
            lastRun.run.skipped.length > 0 && (
              <p className="text-secondary-text">
                Skipped {Effect.runSync(skippedList(lastRun.run.skipped))}
              </p>
            )}
        </ArchiveTableCell>
      </ArchiveTableRow>
    </tbody>
  )
}
