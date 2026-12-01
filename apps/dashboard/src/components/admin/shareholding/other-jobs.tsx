import type { ComponentProps } from "react"

import {
  ArchiveTable,
  type ArchiveColumn,
} from "@/components/admin/archive/archive-table"

import { ArchiveRunRow } from "./archive-run-row"
import { ProfileSnapshotRow } from "./profile-snapshot-row"
import { SectorsRow } from "./sectors-row"

const COLUMNS = [
  { label: "Job" },
  { label: "Last run", className: "w-[12rem]" },
  { label: "Result", className: "w-[38%]" },
] as const satisfies ReadonlyArray<ArchiveColumn>

/** The archive run, the profile snapshot run and the sector run, a row each. */
export function OtherJobs({
  archiveRun,
  profileSnapshots,
  sectors,
}: {
  archiveRun: ComponentProps<typeof ArchiveRunRow>
  profileSnapshots: ComponentProps<typeof ProfileSnapshotRow>
  sectors: ComponentProps<typeof SectorsRow>
}) {
  return (
    <ArchiveTable title="Other jobs" columns={COLUMNS}>
      <ArchiveRunRow {...archiveRun} />
      <ProfileSnapshotRow {...profileSnapshots} />
      <SectorsRow {...sectors} />
    </ArchiveTable>
  )
}
