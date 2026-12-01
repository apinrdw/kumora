import { KBadge } from "@/components/k"
import { ArchiveRecentRunsCard } from "@/components/admin/archive/history-cards"
import type { KColumn } from "@/components/k"
import type { KseiRunSummary } from "@/server/ksei/run-result"

const COUNT_COLUMNS: ReadonlyArray<KColumn<KseiRunSummary>> = [
  {
    key: "trigger",
    label: "Trigger",
    cell: (run) =>
      run.trigger === "deep" ? (
        <KBadge tone="accent" icon={false}>
          Deep backfill
        </KBadge>
      ) : null,
  },
  { key: "reportsAdded", label: "Added", align: "right" },
  { key: "newVersions", label: "New versions", align: "right" },
]

/** The KSEI archive runs of the past 30 days, newest first. */
export function KseiRecentRunsCard({
  runs,
}: {
  runs: ReadonlyArray<KseiRunSummary>
}) {
  return <ArchiveRecentRunsCard runs={runs} counts={COUNT_COLUMNS} />
}
