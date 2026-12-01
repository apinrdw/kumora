import type { ComponentProps } from "react"

import {
  ArchiveTable,
  type ArchiveColumn,
} from "@/components/admin/archive/archive-table"

import { ArchiveRunRow } from "./archive-run-row"
import { SectorsRow } from "./sectors-row"

const COLUMNS = [
  { label: "Job" },
  { label: "Last run", className: "w-[12rem]" },
  { label: "Result", className: "w-[38%]" },
] as const satisfies ReadonlyArray<ArchiveColumn>

// Every column, the action's included.
const COLUMN_COUNT = COLUMNS.length + 1

/** The archive run and the sector run, a row each. */
export function OtherJobs({
  archiveRun,
  sectors,
}: {
  archiveRun: Omit<ComponentProps<typeof ArchiveRunRow>, "columns">
  sectors: Omit<ComponentProps<typeof SectorsRow>, "columns">
}) {
  return (
    <ArchiveTable title="Other jobs" columns={COLUMNS}>
      <ArchiveRunRow {...archiveRun} columns={COLUMN_COUNT} />
      <SectorsRow {...sectors} columns={COLUMN_COUNT} />
    </ArchiveTable>
  )
}
