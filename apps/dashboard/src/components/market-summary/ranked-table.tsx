import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { KDataTable, type KColumn } from "@/components/k/data-table"
import { Delta } from "@/components/k/delta"
import { NONE, compact, plain, price, rupiahShort } from "@/lib/format"
import type { ForeignFlow, Part, RankedCode } from "@/lib/market-summary"

import { CodeLink } from "./code-link"
import { CELL, LIST, TEN_ROWS } from "./list-styles"
import { Net } from "./net"

// A ranked code with its foreign net, absent until broker totals are built.
interface RankedRow extends RankedCode {
  readonly foreignNet?: number
}

type RankedColumn = Exclude<keyof RankedRow, "code">

const FIGURES: Record<RankedColumn, KColumn<RankedRow>> = {
  last: {
    key: "last",
    label: "Last",
    align: "right",
    cell: (row) => Effect.runSync(price(row.last)),
  },
  changePercent: {
    key: "changePercent",
    label: "Change",
    align: "right",
    cell: (row) => <Delta value={row.changePercent} />,
  },
  value: {
    key: "value",
    label: "Value",
    align: "right",
    cell: (row) => Effect.runSync(rupiahShort(row.value)),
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
  foreignNet: {
    key: "foreignNet",
    label: "Foreign net",
    align: "right",
    cell: ({ foreignNet }) =>
      foreignNet === undefined ? NONE : <Net value={foreignNet} />,
  },
}

const CODE: KColumn<RankedRow> = {
  key: "code",
  label: "Code",
  cell: ({ code }) => <CodeLink code={code} />,
}

/**
 * A ranked list's columns: its code, the `figures` named, then its foreign
 * net. A figure in `wideOnly` shows from 200rem. Build them once, outside a
 * render, so the table's rows keep from re-rendering.
 */
export const rankedColumns = (
  figures: ReadonlyArray<RankedColumn>,
  wideOnly?: RankedColumn
) =>
  Effect.succeed(
    [CODE, ...figures.map((figure) => FIGURES[figure]), FIGURES.foreignNet].map(
      (column) => ({
        ...column,
        className: cn(
          CELL,
          column.key === wideOnly && "hidden min-[200rem]:table-cell"
        ),
      })
    )
  )

/**
 * A ranked list of codes in the order given, each code a link to its stock
 * page, with its foreign net from `foreign`; `empty` says why a list has no
 * codes.
 */
export function RankedTable({
  label,
  rows,
  foreign,
  columns,
  empty,
}: {
  label: string
  rows: ReadonlyArray<RankedCode>
  foreign: Part<ForeignFlow>
  columns: ReadonlyArray<KColumn<RankedRow>>
  empty: string
}) {
  return (
    <KDataTable
      label={label}
      columns={columns}
      rows={
        foreign.state === "ready"
          ? // On a built day a code without a foreign net had no foreign trade.
            rows.map((row) => ({
              ...row,
              foreignNet: foreign.value.nets[row.code] ?? 0,
            }))
          : rows
      }
      getRowId={(row) => row.code}
      stickyFirst
      state={
        rows.length === 0
          ? { status: "empty", kind: "no-data", title: empty }
          : { status: "ready" }
      }
      className={cn(LIST, TEN_ROWS)}
    />
  )
}
