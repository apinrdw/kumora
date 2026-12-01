import { Effect } from "effect"

import { KindTotalsCard } from "@/components/admin/archive/history-cards"
import type { KColumn } from "@/components/k"
import { kindPrefix } from "@/server/shareholding/keys"
import { KIND_LABEL } from "@/server/shareholding/kind"
import type { ArchiveTotals } from "@/server/shareholding/totals"

type KindRow = ArchiveTotals["kinds"][number] & { readonly prefix: string }

const KIND_COLUMNS: ReadonlyArray<KColumn<KindRow>> = [
  { key: "kind", label: "Report kind", cell: (row) => KIND_LABEL[row.kind] },
  {
    key: "prefix",
    label: "Key prefix",
    cell: (row) => <span className="font-data text-xs">{row.prefix}</span>,
  },
  { key: "reports", label: "Reports", align: "right" },
]

/** The archive's stored reports per report kind, with its total and size. */
export function ArchiveTotalsCard({ totals }: { totals: ArchiveTotals }) {
  return (
    <KindTotalsCard
      title="Archive totals"
      reports={totals.reports}
      bytes={totals.bytes}
      emptyMessage="No shareholding report is archived yet."
      label="Reports per kind"
      columns={KIND_COLUMNS}
      rows={totals.kinds.map((row) => ({
        ...row,
        prefix: Effect.runSync(kindPrefix(row.kind)),
      }))}
      getRowId={(row) => row.kind}
    />
  )
}
