import { Effect } from "effect"

import { KindTotalsCard } from "@/components/admin/archive/history-cards"
import type { KColumn } from "@/components/k"
import { byteSize } from "@/lib/format"
import { kindPrefix } from "@/server/ksei/keys"
import { KIND_LABEL } from "@/server/ksei/kind"
import type { KseiTotals } from "@/server/ksei/totals"

type KindRow = KseiTotals["kinds"][number] & { readonly prefix: string }

const KIND_COLUMNS: ReadonlyArray<KColumn<KindRow>> = [
  {
    key: "kind",
    label: "KSEI report kind",
    cell: (row) => KIND_LABEL[row.kind],
  },
  {
    key: "prefix",
    label: "Key prefix",
    cell: (row) => <span className="font-data text-xs">{row.prefix}</span>,
  },
  { key: "reports", label: "Reports", align: "right" },
  { key: "versions", label: "Versions", align: "right" },
  {
    key: "bytes",
    label: "Size",
    align: "right",
    cell: (row) => Effect.runSync(byteSize(row.bytes)),
  },
]

/** The KSEI archive's reports, versions and size per KSEI report kind. */
export function KseiTotalsCard({ totals }: { totals: KseiTotals }) {
  return (
    <KindTotalsCard
      title="Archive totals"
      reports={totals.reports}
      bytes={totals.bytes}
      emptyMessage="No KSEI report is archived yet."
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
