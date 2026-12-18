import type { StockCode } from "@workspace/client"
import { Effect } from "effect"

import { KDataTable, type KColumn } from "@/components/k/data-table"
import { Delta } from "@/components/k/delta"
import { sortRows, type KSort } from "@/components/k/sort"
import { compact, plain, price, rupiah, toneClass } from "@/lib/format"
import type { BreadthGroup, BreadthRow } from "@/lib/market-strip"

// Each group's order until a sort is picked (spec apinrdw/kumora#1022,
// "Default sorts"): the strongest movers first, and the busiest flat codes.
const DEFAULT_SORT: Record<BreadthGroup, KSort<BreadthRow>> = {
  up: { key: "changePercent", dir: "desc" },
  down: { key: "changePercent", dir: "asc" },
  unchanged: { key: "value", dir: "desc" },
}

const byCode = (a: BreadthRow, b: BreadthRow) =>
  a.code < b.code ? -1 : a.code > b.code ? 1 : 0

// `rows` in `sort`, ties by code A to Z: the sort is stable, so codes
// sorted first keep their order within a tie.
const breadthOrder = (
  rows: ReadonlyArray<BreadthRow>,
  sort: KSort<BreadthRow>
) => sortRows([...rows].sort(byCode), sort)

const figure = (format: (n: number) => Effect.Effect<string>) => (n: number) =>
  Effect.runSync(format(n))

// Decision: a change shows ▲/▼ and no sign; a balance keeps its sign
// (apps/dashboard/docs/adr/0168-only-a-change-gets-a-triangle-a-balance-keeps-its-sign.md)
const COLUMNS: ReadonlyArray<KColumn<BreadthRow>> = [
  { key: "code", label: "Code", cell: "ticker" },
  {
    key: "last",
    label: "Last",
    align: "right",
    cell: (row) => figure(price)(row.last),
  },
  {
    key: "change",
    label: "Change",
    align: "right",
    // Beside its % change, the rupiah change keeps only its colour.
    cell: (row) => (
      <span className={Effect.runSync(toneClass(row.change))}>
        {figure(price)(Math.abs(row.change))}
      </span>
    ),
  },
  {
    key: "changePercent",
    label: "Change %",
    align: "right",
    cell: (row) => <Delta value={row.changePercent} />,
  },
  {
    key: "value",
    label: "Value",
    align: "right",
    cell: (row) => figure(rupiah)(row.value),
  },
  {
    key: "volume",
    label: "Volume (lot)",
    align: "right",
    cell: (row) => figure(compact)(row.volume),
  },
  {
    key: "frequency",
    label: "Freq",
    align: "right",
    cell: (row) => figure(plain)(row.frequency),
  },
]

const NAMES: Record<BreadthGroup, string> = {
  up: "Up",
  down: "Down",
  unchanged: "Unchanged",
}

/**
 * A Breadth group's codes (spec apinrdw/kumora#1022), in its default sort:
 * each row's figures, the `selected` code's row marked. Clicking a row
 * selects its code.
 */
export function BreadthList({
  group,
  rows,
  selected,
  onSelect,
}: {
  group: BreadthGroup
  rows: ReadonlyArray<BreadthRow>
  selected: StockCode
  onSelect: (code: StockCode) => void
}) {
  const sorted = Effect.runSync(breadthOrder(rows, DEFAULT_SORT[group]))
  return (
    <KDataTable
      label={`${NAMES[group]} codes`}
      columns={COLUMNS}
      rows={sorted}
      getRowId={(row) => row.code}
      selectedId={selected}
      onRowClick={(row) => onSelect(row.code)}
      stickyFirst
      state={
        rows.length === 0
          ? {
              status: "empty",
              kind: "no-data",
              title: `No codes are ${NAMES[group].toLowerCase()}`,
              description:
                "A code lists here once it trades today against a known previous close.",
            }
          : { status: "ready" }
      }
      className="min-h-0 overflow-auto"
    />
  )
}
