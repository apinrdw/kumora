import { Link } from "@tanstack/react-router"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { KDataTable, type KColumn } from "@/components/k/data-table"
import { Delta } from "@/components/k/delta"
import { kFocus } from "@/components/k/styles"
import { compact, plain, price, rupiah } from "@/lib/format"
import type { RankedCode } from "@/lib/market-summary"

type RankedColumn = Exclude<keyof RankedCode, "code">

const FIGURES: Record<RankedColumn, KColumn<RankedCode>> = {
  last: {
    key: "last",
    label: "Last",
    align: "right",
    cell: (row) => Effect.runSync(price(row.last)),
  },
  changePercent: {
    key: "changePercent",
    label: "Change %",
    align: "right",
    cell: (row) => <Delta value={row.changePercent} />,
  },
  value: {
    key: "value",
    label: "Value",
    align: "right",
    cell: (row) => Effect.runSync(rupiah(row.value)),
  },
  volume: {
    key: "volume",
    label: "Volume (lot)",
    align: "right",
    cell: (row) => Effect.runSync(compact(row.volume)),
  },
  frequency: {
    key: "frequency",
    label: "Freq",
    align: "right",
    cell: (row) => Effect.runSync(plain(row.frequency)),
  },
}

// Each code opens its stock page.
const CODE: KColumn<RankedCode> = {
  key: "code",
  label: "Code",
  cell: (row) => (
    <Link
      to="/stocks/$code"
      params={{ code: row.code }}
      className={cn("num rounded-xs font-[650] hover:underline", kFocus)}
    >
      {row.code}
    </Link>
  ),
}

/**
 * A ranked list's columns: its code, then the `figures` named. Build them
 * once, outside a render, so the table's rows keep from re-rendering.
 */
export const rankedColumns = (figures: ReadonlyArray<RankedColumn>) =>
  Effect.succeed([CODE, ...figures.map((figure) => FIGURES[figure])])

/**
 * A ranked list of codes in the order given, each code a link to its stock
 * page; `empty` says why a list has no codes.
 */
export function RankedTable({
  label,
  rows,
  columns,
  empty,
}: {
  label: string
  rows: ReadonlyArray<RankedCode>
  columns: ReadonlyArray<KColumn<RankedCode>>
  empty: string
}) {
  return (
    <KDataTable
      label={label}
      columns={columns}
      rows={rows}
      getRowId={(row) => row.code}
      stickyFirst
      state={
        rows.length === 0
          ? { status: "empty", kind: "no-data", title: empty }
          : { status: "ready" }
      }
      className="min-w-0 overflow-x-auto"
    />
  )
}
