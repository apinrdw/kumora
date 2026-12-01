import { ArchiveRecentRunsCard } from "@/components/admin/archive/history-cards"
import type { KColumn } from "@/components/k"
import { RECENT_DAYS } from "@/server/disclosures/disclosure-day"
import type { DisclosureRunSummary } from "@/server/disclosures/run-result"

const COUNT_COLUMNS: ReadonlyArray<KColumn<DisclosureRunSummary>> = [
  { key: "versionsAdded", label: "Versions added", align: "right" },
  { key: "attachmentsStored", label: "Attachments stored", align: "right" },
]

/** The disclosure runs of the recent days, newest first. */
export function DisclosureRecentRunsCard({
  runs,
}: {
  runs: ReadonlyArray<DisclosureRunSummary>
}) {
  return (
    <ArchiveRecentRunsCard
      runs={runs}
      counts={COUNT_COLUMNS}
      days={RECENT_DAYS}
    />
  )
}
