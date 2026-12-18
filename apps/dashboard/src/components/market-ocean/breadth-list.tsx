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
import { compact, plain, price, rupiah, toneClass } from "@/lib/format"
import type { BreadthGroup, BreadthRow } from "@/lib/market-strip"
import { makeSchemaStoredValue } from "@/lib/stored-value"

// Each group's order until a sort is picked (spec apinrdw/kumora#1022,
// "Default sorts"): the strongest movers first, and the busiest flat codes.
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
        key: Schema.Literals([
          "code",
          "last",
          "change",
          "changePercent",
          "value",
          "volume",
          "frequency",
        ]),
        dir: Schema.Literals(["asc", "desc"]),
      })
    ),
    fallback: null,
  })
)

const pick = (sort: KSort<BreadthRow>) =>
  clientRuntime.runSync(pickedSort.write(sort))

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
  { key: "code", label: "Code", sortable: true, cell: "ticker" },
  {
    key: "last",
    label: "Last",
    align: "right",
    sortable: true,
    cell: (row) => figure(price)(row.last),
  },
  {
    key: "change",
    label: "Change",
    align: "right",
    sortable: true,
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
    sortable: true,
    cell: (row) => <Delta value={row.changePercent} />,
  },
  {
    key: "value",
    label: "Value",
    align: "right",
    sortable: true,
    cell: (row) => figure(rupiah)(row.value),
  },
  {
    key: "volume",
    label: "Volume (lot)",
    align: "right",
    sortable: true,
    cell: (row) => figure(compact)(row.volume),
  },
  {
    key: "frequency",
    label: "Freq",
    align: "right",
    sortable: true,
    cell: (row) => figure(plain)(row.frequency),
  },
]

const NAMES: Record<BreadthGroup, string> = {
  up: "Up",
  down: "Down",
  unchanged: "Unchanged",
}

// The rows whose code holds `search`, any case; a blank search keeps them all.
const matching = (rows: ReadonlyArray<BreadthRow>, search: string) => {
  const needle = search.trim().toUpperCase()
  return needle === "" ? rows : rows.filter((r) => r.code.includes(needle))
}

const stateOf = (
  group: BreadthGroup,
  rows: ReadonlyArray<BreadthRow>,
  shown: ReadonlyArray<BreadthRow>,
  search: string
): KDataState =>
  rows.length === 0
    ? {
        status: "empty",
        kind: "no-data",
        title: `No codes are ${NAMES[group].toLowerCase()}`,
        description:
          "A code lists here once it trades today against a known previous close.",
      }
    : shown.length === 0
      ? {
          status: "empty",
          kind: "no-result",
          title: `No ${NAMES[group].toLowerCase()} codes match ${search.trim().toUpperCase()}`,
          description: "Clear the search to see every code.",
        }
      : { status: "ready" }

/**
 * A Breadth group's codes (spec apinrdw/kumora#1022): each row's figures, in
 * the sort picked in any Breadth list or else the group's default, the
 * `selected` code's row marked. Clicking a row selects its code. Given a
 * `search`, it lists the codes that match it; without one it offers its own
 * code search.
 */
export function BreadthList({
  group,
  rows,
  selected,
  onSelect,
  search,
}: {
  group: BreadthGroup
  rows: ReadonlyArray<BreadthRow>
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
  const shown = matching(rows, query)
  const table = (
    <KDataTable
      label={`${NAMES[group]} codes`}
      columns={COLUMNS}
      rows={Effect.runSync(breadthOrder(shown, sort))}
      sort={sort}
      onSort={pick}
      getRowId={(row) => row.code}
      selectedId={selected}
      onRowClick={(row) => onSelect(row.code)}
      stickyFirst
      state={stateOf(group, rows, shown, query)}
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
