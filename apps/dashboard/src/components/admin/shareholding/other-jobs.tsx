import type { ComponentProps } from "react"

import { ArchiveTable } from "@/components/admin/archive/archive-table"
import { JOB_COLUMNS } from "@/components/admin/archive/job-row"

import { ArchiveRunRow } from "./archive-run-row"
import { ProfileSnapshotRow } from "./profile-snapshot-row"
import { SectorsRow } from "./sectors-row"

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
    <ArchiveTable title="Other jobs" columns={JOB_COLUMNS}>
      <ArchiveRunRow {...archiveRun} />
      <ProfileSnapshotRow {...profileSnapshots} />
      <SectorsRow {...sectors} />
    </ArchiveTable>
  )
}
