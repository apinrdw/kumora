// The Corporate actions page's table (spec apinrdw/kumora#1113, "Admin
// page"): every corporate action, newest ex-date first, filtered by status,
// with what an admin may do to each.
import { useHydrated } from "@tanstack/react-router"
import { clientRuntime } from "@workspace/client"
import { loadServerFn } from "@workspace/server/loader"

import { OutcomeLine, useAccountAction } from "@/components/account-section"
import { callOutcome } from "@/components/admin/archive/call-outcome"
import { RunFilter } from "@/components/admin/archive/run-filter"
import { QUIET } from "@/components/admin/archive/row-action"
import { KBadge, type KBadgeTone } from "@/components/k/badge"
import { KButton } from "@/components/k/button"
import { KDataTable, type KColumn } from "@/components/k/data-table"
import { NONE } from "@/lib/format"
import type {
  CorporateActionFilter,
  CorporateActionStatus,
} from "@/server/corporate-actions/action"
import type { CorporateActionRow } from "@/server/admin/corporate-actions"
import {
  applyCloseFactorFn,
  applyTermsFactorFn,
  dismissCorporateActionFn,
  restoreCorporateActionFn,
} from "@/server/admin/corporate-actions.functions"

const FILTER_OPTIONS = [
  { value: "all", label: "All" },
  { value: "held", label: "Held" },
  { value: "waiting", label: "Waiting" },
  { value: "applied", label: "Applied" },
  { value: "dismissed", label: "Dismissed" },
] as const satisfies ReadonlyArray<{
  value: CorporateActionFilter
  label: string
}>

const KIND = {
  split: "Split",
  reverse_split: "Reverse split",
  rights_issue: "Rights issue",
  bonus: "Bonus issue",
} as const satisfies Record<CorporateActionRow["kind"], string>

const STATUS = {
  held: { label: "Held", tone: "warning" },
  waiting: { label: "Waiting", tone: "info" },
  applied: { label: "Applied", tone: "up" },
  dismissed: { label: "Dismissed", tone: "neutral" },
} as const satisfies Record<
  CorporateActionStatus,
  { label: string; tone: KBadgeTone }
>

const BASIS = {
  terms: "Stockbit's terms",
  close: "Close-derived",
} as const satisfies Record<
  NonNullable<CorporateActionRow["factorBasis"]>,
  string
>

// A factor to 4 places, enough to tell TERP from a tick-rounded close.
const factorText = new Intl.NumberFormat("en", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 4,
})
const priceText = new Intl.NumberFormat("en")

type Row = CorporateActionRow & { readonly id: string }

type Resolve = (call: { data: CorporateActionRow }) => Promise<unknown>

const DISMISS = {
  label: "Dismiss",
  resolve: dismissCorporateActionFn,
  done: "Dismissed",
}

// The resolves each status takes, each with what it says once done. A
// waiting action takes none.
const RESOLVES = {
  held: [
    {
      label: "Apply Stockbit's factor",
      resolve: applyTermsFactorFn,
      done: "Applied Stockbit's factor to",
    },
    {
      label: "Apply close-derived factor",
      resolve: applyCloseFactorFn,
      done: "Applied the close-derived factor to",
    },
    DISMISS,
  ],
  applied: [DISMISS],
  dismissed: [
    {
      label: "Restore",
      resolve: restoreCorporateActionFn,
      done: "Restored",
    },
  ],
  waiting: [],
} as const satisfies Record<
  CorporateActionStatus,
  ReadonlyArray<{ label: string; resolve: Resolve; done: string }>
>

function RowActions({ row }: { row: Row }) {
  const hydrated = useHydrated()
  const { pending, outcome, run } = useAccountAction()
  const resolves: ReadonlyArray<(typeof RESOLVES)["held"][number]> =
    RESOLVES[row.status]
  if (resolves.length === 0) return NONE
  const name = `${row.code} ${KIND[row.kind].toLowerCase()} ex ${row.exDate}`
  // Decision: a corporate action's row has one write rule
  // (apps/dashboard/docs/adr/0193-a-corporate-action-s-row-has-one-write-rule.md)
  //
  // Each click sends the action as this row shows it, so the server
  // resolves that one or answers a Conflict.
  const { id: _, ...seen } = row
  const resolved = (resolve: Resolve, done: string) =>
    callOutcome(
      loadServerFn(() => resolve({ data: seen })),
      () => `${done} ${name}.`,
      `Couldn't resolve ${name}. Try again.`
    )
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-2">
        {resolves.map(({ label, resolve, done }) => (
          <KButton
            key={label}
            size="sm"
            variant="ghost"
            className={QUIET}
            disabled={!hydrated || pending}
            onClick={() => clientRuntime.runFork(run(resolved(resolve, done)))}
          >
            {label}
            <span className="sr-only"> for {name}</span>
          </KButton>
        ))}
      </div>
      <OutcomeLine outcome={outcome} />
    </div>
  )
}

const COLUMNS: ReadonlyArray<KColumn<Row>> = [
  {
    key: "code",
    label: "Code",
    cell: (row) => <span className="num font-[650]">{row.code}</span>,
  },
  { key: "kind", label: "Kind", cell: (row) => KIND[row.kind] },
  {
    key: "exDate",
    label: "Ex-date",
    cell: (row) => <span className="num">{row.exDate}</span>,
  },
  {
    key: "oldShares",
    label: "Ratio",
    align: "right",
    cell: (row) => (
      <span className="num">
        {row.oldShares}:{row.newShares}
      </span>
    ),
  },
  {
    key: "paidOn",
    label: "Paid out",
    description: "The day a bonus issue's new shares reach their holders.",
    cell: (row) => <span className="num">{row.paidOn ?? NONE}</span>,
  },
  {
    key: "exercisePrice",
    label: "Exercise price",
    align: "right",
    cell: (row) => (
      <span className="num">
        {row.exercisePrice === null
          ? NONE
          : priceText.format(row.exercisePrice)}
      </span>
    ),
  },
  {
    key: "factor",
    label: "Factor",
    align: "right",
    description:
      "What a price before the ex-date is multiplied by, and where it comes from.",
    cell: (row) => (
      <span className="flex flex-col items-end">
        <span className="num">
          {row.factor === null ? NONE : factorText.format(row.factor)}
        </span>
        {row.factorBasis !== null && (
          <span className="text-secondary-text text-xs">
            {BASIS[row.factorBasis]}
          </span>
        )}
      </span>
    ),
  },
  {
    key: "status",
    label: "Status",
    cell: (row) => {
      const { label, tone } = STATUS[row.status]
      return (
        <KBadge tone={tone} icon={false}>
          {label}
        </KBadge>
      )
    },
  },
  {
    key: "resolvedBy",
    label: "Resolved by",
    cell: (row) => row.resolvedBy ?? NONE,
  },
  {
    key: "id",
    label: "Actions",
    align: "right",
    cell: (row) => <RowActions row={row} />,
  },
]

const countText = new Intl.NumberFormat("en")

export function CorporateActionsTable({
  actions,
  total,
  filter,
  onFilter,
}: {
  // The filter's actions, the newest ex-dates of them when it has more than
  // the page lists.
  actions: ReadonlyArray<CorporateActionRow>
  // How many the filter has.
  total: number
  filter: CorporateActionFilter
  onFilter: (filter: CorporateActionFilter) => void
}) {
  const rows = actions.map((action) => ({
    ...action,
    id: `${action.code} ${action.kind} ${action.exDate}`,
  }))
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {/* A div of its own, so the column doesn't stretch the filter. */}
      <div>
        <RunFilter
          label="Filter corporate actions"
          options={FILTER_OPTIONS}
          filter={filter}
          onFilter={onFilter}
        />
      </div>
      {total > rows.length && (
        <p className="text-secondary-text text-[13px] leading-[18px]">
          Showing the {countText.format(rows.length)} newest ex-dates of{" "}
          {countText.format(total)}.
        </p>
      )}
      <KDataTable
        label="Corporate actions"
        columns={COLUMNS}
        rows={rows}
        getRowId={(row) => row.id}
        stickyFirst
      />
    </div>
  )
}
