import type { StockCode } from "@workspace/client"
import { clientRuntime } from "@workspace/client"
import { Effect, Schema } from "effect"
import { IconSearch } from "@tabler/icons-react"
import { useState, useSyncExternalStore } from "react"

import { KDataTable, type KColumn } from "@/components/k/data-table"
import { Delta } from "@/components/k/delta"
import type { KDataState } from "@/components/k/empty-state"
import { KInput } from "@/components/k/input"
import { sortRows, type KSort } from "@/components/k/sort"
import { RVOL_WARN, rvolText } from "@/lib/book-figures"
import { NONE, compact, plain, price, rupiah, toneClass } from "@/lib/format"
import {
  BREADTH_GROUPS,
  BreadthColumn,
  type BreadthRow,
} from "@/lib/market-strip"
import type { BreadthGroup } from "@/lib/breadth-group"
import { makeSchemaStoredValue } from "@/lib/stored-value"

// Each group's order until a sort is picked (spec apinrdw/kumora#1022,
// "Default sorts"): the biggest gains first, the biggest losses first, and the
// busiest flat codes first.
const DEFAULT_SORT: Record<BreadthGroup, KSort<BreadthRow>> = {
  up: { key: "changePercent", dir: "desc" },
  down: { key: "changePercent", dir: "asc" },
  unchanged: { key: "value", dir: "desc" },
}

// The sort picked in any Breadth list, kept for all of them: nothing stored,
// anything unreadable, or storage blocked reads as null, each group's default.
// Decision: each browser keeps its own settings in localStorage
// (apps/dashboard/docs/adr/0021-each-browser-keeps-its-own-settings-in-localstorage.md)
const pickedSort = Effect.runSync(
  makeSchemaStoredValue<KSort<BreadthRow> | null>({
    key: "kumora:market-ocean:breadth-sort",
    schema: Schema.NullOr(
      Schema.Struct({
        key: BreadthColumn,
        dir: Schema.Literals(["asc", "desc"]),
      })
    ),
    fallback: null,
  })
)

// `rows` in `sort`, ties by code A to Z: the sort is stable, so codes
// sorted first keep their order within a tie.
const breadthOrder = (
  rows: ReadonlyArray<BreadthRow>,
  sort: KSort<BreadthRow>
) =>
  Effect.suspend(() =>
    sortRows(
      [...rows].sort((a, b) =>
        a.code < b.code ? -1 : a.code > b.code ? 1 : 0
      ),
      sort
    )
  )

// Decision: a change shows ▲/▼ and no sign; a balance keeps its sign
// (apps/dashboard/docs/adr/0168-only-a-change-gets-a-triangle-a-balance-keeps-its-sign.md)
const COLUMNS: ReadonlyArray<KColumn<BreadthRow>> = [
  { key: "code", label: "Code", sortable: true, cell: "ticker" },
  {
    key: "last",
    label: "Last",
    align: "right",
    sortable: true,
    cell: (row) => Effect.runSync(price(row.last)),
  },
  {
    key: "change",
    label: "Change",
    align: "right",
    sortable: true,
    // Beside its % change, the rupiah change keeps only its colour.
    cell: (row) => (
      <span className={Effect.runSync(toneClass(row.change))}>
        {Effect.runSync(price(Math.abs(row.change)))}
      </span>
    ),
  },
  {
    key: "changePercent",
    label: "Change %",
    align: "right",
    sortable: true,
    cell: (row) => <Delta value={row.changePercent} />,
  },
  {
    key: "value",
    label: "Value",
    align: "right",
    sortable: true,
    cell: (row) => Effect.runSync(rupiah(row.value)),
  },
  {
    key: "volume",
    label: "Volume (lot)",
    align: "right",
    sortable: true,
    cell: (row) => Effect.runSync(compact(row.volume)),
  },
  {
    key: "rvol",
    label: "RVOL",
    align: "right",
    sortable: true,
    // As the book shows it: amber from 2x, a muted dash without a baseline.
    cell: (row) =>
      row.rvol === undefined ? (
        <span className="text-muted-foreground">{NONE}</span>
      ) : (
        <span className={row.rvol >= RVOL_WARN ? "text-warning" : undefined}>
          {Effect.runSync(rvolText(row.rvol))}
        </span>
      ),
  },
  {
    key: "frequency",
    label: "Freq",
    align: "right",
    sortable: true,
    cell: (row) => Effect.runSync(plain(row.frequency)),
  },
]

// The rows whose code holds `search`, any case; a blank search keeps them all.
const matching = (rows: ReadonlyArray<BreadthRow>, search: string) =>
  Effect.sync(() => {
    const needle = search.trim().toUpperCase()
    return needle === "" ? rows : rows.filter((r) => r.code.includes(needle))
  })

const stateOf = (
  group: BreadthGroup,
  rows: ReadonlyArray<BreadthRow> | undefined,
  shown: ReadonlyArray<BreadthRow>,
  search: string
): Effect.Effect<KDataState> =>
  Effect.sync(() => {
    if (rows === undefined) return { status: "loading" }
    const name = BREADTH_GROUPS[group].name.toLowerCase()
    return rows.length === 0
      ? {
          status: "empty",
          kind: "no-data",
          title: `No codes are ${name}`,
          description:
            "A code lists here once it trades today against a known previous close.",
        }
      : shown.length === 0
        ? {
            status: "empty",
            kind: "no-result",
            title: `No ${name} codes match ${search.trim().toUpperCase()}`,
            description: "Clear the search to see every code.",
          }
        : { status: "ready" }
  })

/**
 * A Breadth group's codes (spec apinrdw/kumora#1022): each row's figures, in
 * the sort picked in any Breadth list or else the group's default, the
 * `selected` code's row marked. Clicking a row selects its code. Given a
 * `search`, it lists the codes that match it; without one it offers its own
 * code search. It loads while there are no `rows` yet.
 */
export function BreadthList({
  group,
  rows,
  selected,
  onSelect,
  search,
}: {
  group: BreadthGroup
  rows: ReadonlyArray<BreadthRow> | undefined
  selected: StockCode
  onSelect: (code: StockCode) => void
  search?: string
}) {
  const [ownSearch, setOwnSearch] = useState("")
  const picked = useSyncExternalStore(
    pickedSort.subscribe,
    pickedSort.snapshot,
    () => null
  )
  const sort = picked ?? DEFAULT_SORT[group]
  const query = search ?? ownSearch
  const shown = Effect.runSync(matching(rows ?? [], query))
  const table = (
    <KDataTable
      label={`${BREADTH_GROUPS[group].name} codes`}
      columns={COLUMNS}
      rows={Effect.runSync(breadthOrder(shown, sort))}
      sort={sort}
      onSort={(next) => clientRuntime.runSync(pickedSort.write(next))}
      getRowId={(row) => row.code}
      selectedId={selected}
      onRowClick={(row) => onSelect(row.code)}
      stickyFirst
      state={Effect.runSync(stateOf(group, rows, shown, query))}
      className="min-h-0 overflow-auto"
    />
  )
  if (search !== undefined) return table
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <CodeSearch value={ownSearch} onChange={setOwnSearch} />
      {table}
    </div>
  )
}

/** A Breadth list's search box: narrows the rows by code. */
export function CodeSearch({
  value,
  onChange,
}: {
  value: string
  onChange: (value: string) => void
}) {
  return (
    <KInput
      type="search"
      label="Find a code"
      hideLabel
      icon={IconSearch}
      placeholder="Find a code"
      value={value}
      enterKeyHint="search"
      onChange={(event) => onChange(event.target.value)}
      className="w-40"
    />
  )
}
