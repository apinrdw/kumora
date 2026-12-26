import { IconChevronUp } from "@tabler/icons-react"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import { cn } from "@workspace/ui/lib/utils"
import { Effect, Schema } from "effect"
import {
  Fragment,
  memo,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import type { ComponentProps, ReactNode } from "react"

import { asOf, compactIdr, idr, shares } from "@/lib/format"
import { BoundedRows } from "./bounded-rows"
import { Delta } from "./delta"
import { KStateBody } from "./empty-state"
import type { KDataState } from "./empty-state"
import { KSkeleton } from "./skeleton"
import { KStatusPill } from "./status-pill"
import { Freshness } from "@/domain/freshness"
import { isActivationKey } from "./keyboard"
import { sortRows } from "./sort"
import type { KSort } from "./sort"
import { kFocus } from "./styles"
import type { Density } from "./ticker-row"
import { KTooltip } from "./tooltip"

/** Built-in cell formats. `ticker` shows `row.name` under the symbol when present. */
export type CellKind =
  | "pct"
  | "idr"
  | "compactIdr"
  | "shares"
  | "ticker"
  | "status"
  | "asOf"

export type KColumn<TRow extends object> = {
  key: Extract<keyof TRow, string>
  label: string
  /** Defaults to right for numeric kinds, left otherwise. */
  align?: "left" | "right" | "center"
  sortable?: boolean
  /** Methodology note, shown as the header tooltip. */
  description?: string
  /**
   * A function cell reads only its row, or values captured when a new
   * `columns` array was built: rows skip re-rendering while their fields and
   * `columns` hold, so anything else it reads shows stale.
   */
  cell?: CellKind | ((row: TRow) => ReactNode)
  /** Classes for its header and cells, such as a width in rem. */
  className?: string
}

export type KDataTableProps<TRow extends object> = {
  columns: ReadonlyArray<KColumn<TRow>>
  rows: ReadonlyArray<TRow>
  getRowId: (row: TRow) => string
  /** Accessible name of the table. */
  label: string
  caption?: string
  density?: Density
  defaultSort?: KSort<TRow>
  /** Controlled sort. With `onSort` set the table does not reorder rows itself. */
  sort?: KSort<TRow>
  onSort?: (sort: KSort<TRow>) => void
  /** Keep the first (ticker) column visible on horizontal scroll. */
  stickyFirst?: boolean
  selectedId?: string
  onRowClick?: (row: TRow) => void
  /**
   * Drawn across the table under a row, such as what an open one opens to;
   * undefined for a row with nothing under it.
   */
  detail?: (row: TRow) => ReactNode | undefined
  /** Non-ready states replace the body. Ready with no rows shows `no-result`. */
  state?: KDataState
  className?: string
}

const NUMERIC_KINDS: ReadonlySet<CellKind> = new Set([
  "pct",
  "idr",
  "compactIdr",
  "shares",
  "asOf",
])

type Align = "left" | "right" | "center"

const alignOf = <TRow extends object>(c: KColumn<TRow>): Effect.Effect<Align> =>
  Effect.succeed(
    c.align ??
      (typeof c.cell === "string" && NUMERIC_KINDS.has(c.cell)
        ? "right"
        : "left")
  )

const ALIGN = {
  left: "text-left",
  right: "num text-right",
  center: "text-center",
} as const

const isFreshness = Schema.is(Freshness)

type KindRenderer = (
  v: NonNullable<unknown>,
  row: object
) => Effect.Effect<ReactNode>

const numberCell = (
  v: unknown,
  format: (n: number) => Effect.Effect<ReactNode>
): Effect.Effect<ReactNode> =>
  typeof v === "number" ? format(v) : Effect.succeed("—")

const signTone = (n: number) =>
  Effect.succeed(n > 0 ? "text-up" : n < 0 ? "text-down" : undefined)

function TickerCell({ symbol, row }: { symbol: string; row: object }) {
  return (
    <span className="num font-[650] text-foreground">
      {symbol}
      {"name" in row && typeof row.name === "string" && (
        <span className="text-secondary-text block font-sans text-[11px] leading-[14px] font-normal">
          {row.name}
        </span>
      )}
    </span>
  )
}

const KIND_RENDERERS: Record<CellKind, KindRenderer> = {
  pct: (v) => numberCell(v, (n) => Effect.succeed(<Delta value={n} />)),
  idr: (v) => numberCell(v, idr),
  compactIdr: (v) =>
    numberCell(v, (n) =>
      Effect.gen(function* () {
        const tone = yield* signTone(n)
        return <span className={tone}>{yield* compactIdr(n)}</span>
      })
    ),
  shares: (v) => numberCell(v, shares),
  ticker: (v, row) =>
    Effect.succeed(
      typeof v === "string" ? <TickerCell symbol={v} row={row} /> : "—"
    ),
  status: (v) =>
    Effect.succeed(isFreshness(v) ? <KStatusPill status={v} hideAsOf /> : "—"),
  asOf: (v) => (typeof v === "string" ? asOf(v) : Effect.succeed("—")),
}

const renderKind = (
  kind: CellKind,
  v: unknown,
  row: object
): Effect.Effect<ReactNode> =>
  v === null || v === undefined
    ? Effect.succeed("—")
    : KIND_RENDERERS[kind](v, row)

const plain = (v: unknown): Effect.Effect<ReactNode> =>
  Effect.succeed(typeof v === "string" || typeof v === "number" ? v : "—")

const renderCell = <TRow extends object>(
  c: KColumn<TRow>,
  row: TRow
): Effect.Effect<ReactNode> => {
  const { cell } = c
  if (typeof cell === "function") return Effect.sync(() => cell(row))
  if (cell) return renderKind(cell, row[c.key], row)
  return plain(row[c.key])
}

type SortDir = KSort<object>["dir"]

/** Direction of the active sort on this column, or undefined when it is not the sort key. */
const activeDir = <TRow extends object>(
  c: KColumn<TRow>,
  sort: KSort<TRow> | undefined
): Effect.Effect<SortDir | undefined> =>
  Effect.succeed(sort?.key === c.key ? sort.dir : undefined)

const ariaSortOf = (sortable: boolean | undefined, dir: SortDir | undefined) =>
  Effect.succeed(
    !sortable
      ? undefined
      : !dir
        ? ("none" as const)
        : dir === "asc"
          ? ("ascending" as const)
          : ("descending" as const)
  )

// A header cell's sort direction, alignment and aria-sort.
const headerOf = <TRow extends object>(
  c: KColumn<TRow>,
  sort: KSort<TRow> | undefined
) =>
  Effect.gen(function* () {
    const dir = yield* activeDir(c, sort)
    return {
      dir,
      align: yield* alignOf(c),
      ariaSort: yield* ariaSortOf(c.sortable, dir),
    }
  })

type StateBody = Exclude<KDataState, { status: "ready" }>

/** The state that replaces the body, or null when rows render. */
const bodyState = (
  state: KDataState,
  rowCount: number
): Effect.Effect<StateBody | null> =>
  Effect.succeed(
    state.status !== "ready"
      ? state
      : rowCount === 0
        ? { status: "empty", kind: "no-result" }
        : null
  )

// A header's button reads as its label: ui-sdk draws a tooltip's trigger as a
// boxed button.
const HEADER_BUTTON =
  "h-auto min-h-0 rounded-xs border-0 bg-transparent p-0 [font:inherit] text-inherit hover:bg-transparent hover:text-foreground"

/** Spreads every other button prop so it can serve as a tooltip trigger. */
export function SortButton({
  label,
  align,
  dir,
  className,
  ...buttonProps
}: ComponentProps<"button"> & {
  label: string
  align: "left" | "right" | "center"
  dir: SortDir | undefined
}) {
  return (
    <button
      type="button"
      {...buttonProps}
      className={cn(
        HEADER_BUTTON,
        "inline-flex items-center gap-1",
        align === "right" && "flex-row-reverse",
        kFocus,
        className
      )}
    >
      {label}
      <IconChevronUp
        aria-hidden
        stroke={1.75}
        className={cn(
          "size-3 transition-transform",
          dir ? "text-primary" : "opacity-40",
          dir === "desc" && "rotate-180"
        )}
      />
    </button>
  )
}

function HeaderLabel<TRow extends object>({
  column: c,
  align,
  dir,
  onToggle,
}: {
  column: KColumn<TRow>
  align: "left" | "right" | "center"
  dir: SortDir | undefined
  onToggle: () => void
}) {
  if (!c.sortable && !c.description) return c.label
  const trigger = c.sortable ? (
    <SortButton label={c.label} align={align} dir={dir} onClick={onToggle} />
  ) : (
    <button type="button" className={cn(HEADER_BUTTON, kFocus)}>
      {c.label}
    </button>
  )
  if (!c.description) return trigger
  return (
    <KTooltip explain content={c.description}>
      {trigger}
    </KTooltip>
  )
}

function HeaderCell<TRow extends object>({
  column: c,
  sort,
  sticky,
  onToggle,
}: {
  column: KColumn<TRow>
  sort: KSort<TRow> | undefined
  sticky: boolean
  onToggle: () => void
}) {
  const { dir, align, ariaSort } = Effect.runSync(headerOf(c, sort))
  return (
    <TableHead
      scope="col"
      aria-sort={ariaSort}
      className={cn(
        "bg-surface h-9 border-b border-border px-3 text-xs font-[450] text-muted-foreground",
        dir && "text-foreground",
        ALIGN[align],
        "font-sans",
        sticky && "sticky left-0 z-[2]",
        c.className
      )}
    >
      <HeaderLabel column={c} align={align} dir={dir} onToggle={onToggle} />
    </TableHead>
  )
}

function DataRow<TRow extends object>({
  row,
  columns,
  selected,
  rowHeight,
  stickyFirst,
  onRowClick,
}: {
  row: TRow
  columns: ReadonlyArray<KColumn<TRow>>
  selected: boolean
  rowHeight: string
  stickyFirst: boolean
  onRowClick?: (row: TRow) => void
}) {
  return (
    <TableRow
      aria-selected={selected || undefined}
      tabIndex={onRowClick ? 0 : undefined}
      onClick={onRowClick && (() => onRowClick(row))}
      onKeyDown={
        onRowClick &&
        ((e) => {
          if (!Effect.runSync(isActivationKey(e.key))) return
          e.preventDefault()
          onRowClick(row)
        })
      }
      className={cn(
        "group/row border-0 hover:bg-transparent",
        onRowClick &&
          cn("cursor-pointer", kFocus, "focus-visible:outline-offset-[-2px]")
      )}
    >
      {columns.map((c, ci) => (
        <TableCell
          key={c.key}
          className={cn(
            rowHeight,
            "bg-surface group-hover/row:bg-elevated group-aria-selected/row:bg-selected border-b border-border px-3 py-0 group-last/row:border-b-0",
            ALIGN[Effect.runSync(alignOf(c))],
            ci === 0 && stickyFirst && "sticky left-0 z-[1]",
            c.className
          )}
        >
          {Effect.runSync(renderCell(c, row))}
        </TableCell>
      ))}
    </TableRow>
  )
}

type DataRowProps<TRow extends object> = ComponentProps<typeof DataRow<TRow>>

// A table fed fresh row objects on each update, such as the Breadth lists,
// which the market strip rebuilds each second from the market flow rather than
// a keyed store (CODING_STANDARDS.md, "Live tables"): a row whose fields all
// hold the same values renders as it did, so only the changed rows re-render.
const sameRow = <TRow extends object>(
  a: DataRowProps<TRow>,
  b: DataRowProps<TRow>
) => {
  if (
    a.selected !== b.selected ||
    a.rowHeight !== b.rowHeight ||
    a.stickyFirst !== b.stickyFirst ||
    a.columns !== b.columns ||
    a.onRowClick !== b.onRowClick
  )
    return false
  if (a.row === b.row) return true
  const keys = Object.keys(a.row) as Array<keyof TRow>
  return (
    keys.length === Object.keys(b.row).length &&
    keys.every((key) => Object.is(a.row[key], b.row[key]))
  )
}

const LiveRow = memo(DataRow, sameRow) as typeof DataRow

type TableRowsProps<TRow extends object> = Pick<
  KDataTableProps<TRow>,
  "columns" | "getRowId" | "density" | "selectedId" | "onRowClick" | "detail"
> & {
  rows: ReadonlyArray<TRow>
  state: KDataState
  stickyFirst: boolean
}

function TableRows<TRow extends object>({
  columns,
  rows,
  getRowId,
  density = "compact",
  selectedId,
  onRowClick,
  detail,
  state,
  stickyFirst,
}: TableRowsProps<TRow>) {
  // The rows keep one click handler that calls the newest `onRowClick`, so a
  // page's fresh handler on each render doesn't re-render every row.
  const latestClick = useRef(onRowClick)
  useLayoutEffect(() => {
    latestClick.current = onRowClick
  })
  const click = useCallback((row: TRow) => latestClick.current?.(row), [])
  const body = Effect.runSync(bodyState(state, rows.length))
  if (body) {
    return (
      <TableRow className="border-0 hover:bg-transparent">
        <TableCell colSpan={columns.length} className="p-0 whitespace-normal">
          <KStateBody
            state={body}
            skeleton={<KSkeleton kind="table" className="p-3" />}
          />
        </TableCell>
      </TableRow>
    )
  }
  const rowHeight = density === "compact" ? "h-9" : "h-11 text-sm"
  // A table's rows are often stored rows, as many as a read returns.
  // Decision: a page renders a list of stored rows through BoundedRows
  // (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
  return (
    <BoundedRows rows={rows}>
      {(row) => {
        const id = getRowId(row)
        const under = detail?.(row)
        return (
          <Fragment key={id}>
            <LiveRow
              row={row}
              columns={columns}
              selected={selectedId === id}
              rowHeight={rowHeight}
              stickyFirst={stickyFirst}
              onRowClick={onRowClick && click}
            />
            {under !== undefined && (
              <TableRow className="group/row border-0 hover:bg-transparent">
                <TableCell
                  colSpan={columns.length}
                  className="border-b border-border bg-background px-3 pt-1 pb-3 whitespace-normal group-last/row:border-b-0"
                >
                  {under}
                </TableCell>
              </TableRow>
            )}
          </Fragment>
        )
      }}
    </BoundedRows>
  )
}

export function KDataTable<TRow extends object>({
  columns,
  rows,
  label,
  caption,
  defaultSort,
  sort: controlledSort,
  onSort,
  stickyFirst = false,
  state = { status: "ready" },
  className,
  ...rowProps
}: KDataTableProps<TRow>) {
  const [ownSort, setOwnSort] = useState(defaultSort)
  const sort = controlledSort ?? ownSort

  const sorted = sort && !onSort ? Effect.runSync(sortRows(rows, sort)) : rows

  function toggleSort(key: KSort<TRow>["key"]) {
    const next: KSort<TRow> = {
      key,
      dir: sort?.key === key && sort.dir === "desc" ? "asc" : "desc",
    }
    if (!controlledSort) setOwnSort(next)
    onSort?.(next)
  }

  return (
    <div
      className={cn(
        "bg-surface max-w-full overflow-hidden rounded-md border border-border",
        className
      )}
    >
      <Table
        aria-label={label}
        className="border-separate border-spacing-0 text-[13px] leading-[18px]"
      >
        {caption && <caption className="sr-only">{caption}</caption>}
        <TableHeader>
          <TableRow className="border-0 hover:bg-transparent">
            {columns.map((c, ci) => (
              <HeaderCell
                key={c.key}
                column={c}
                sort={sort}
                sticky={ci === 0 && stickyFirst}
                onToggle={() => toggleSort(c.key)}
              />
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRows
            {...rowProps}
            columns={columns}
            rows={sorted}
            state={state}
            stickyFirst={stickyFirst}
          />
        </TableBody>
      </Table>
    </div>
  )
}
