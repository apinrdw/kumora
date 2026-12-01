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

/** The archive run and the sector run, a row each. */
export function OtherJobs({
  archiveRun,
  sectors,
}: {
  archiveRun: ComponentProps<typeof ArchiveRunRow>
  sectors: ComponentProps<typeof SectorsRow>
}) {
  return (
    <ArchiveTable title="Other jobs" columns={COLUMNS}>
      <ArchiveRunRow {...archiveRun} />
      <SectorsRow {...sectors} />
    </ArchiveTable>
  )
}
