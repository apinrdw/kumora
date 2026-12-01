import { ArchiveRecentRunsCard } from "@/components/admin/archive/history-cards"
import type { KColumn } from "@/components/k"
import type { RunSummary } from "@/server/shareholding/run-result"

const COUNT_COLUMNS: ReadonlyArray<KColumn<RunSummary>> = [
  { key: "reportsAdded", label: "Added", align: "right" },
  { key: "newVersions", label: "New versions", align: "right" },
]

/** The runs of the past 30 days, newest first. */
export function RecentRunsCard({ runs }: { runs: ReadonlyArray<RunSummary> }) {
  return <ArchiveRecentRunsCard runs={runs} counts={COUNT_COLUMNS} />
}
