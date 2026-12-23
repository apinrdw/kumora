// The Corporate actions page's table (spec apinrdw/kumora#1113, "Admin
// page"): every corporate action, newest ex-date first, filtered by status,
// with what an admin may do to each.
import { useHydrated } from "@tanstack/react-router"
import { clientRuntime } from "@workspace/client"
import { loadServerFn } from "@workspace/server/loader"

import {
  OutcomeLine,
  useAccountAction,
} from "@/components/account/account-section"
import { callOutcome } from "@/components/admin/archive/call-outcome"
import { RunFilter } from "@/components/admin/archive/run-filter"
import { QUIET } from "@/components/admin/archive/row-action"
import {
  KBadge,
  KButton,
  KDataTable,
  type KBadgeTone,
  type KColumn,
} from "@/components/k"
import { NONE } from "@/lib/format"
import type { CorporateActionFilter } from "@/server/corporate-actions/action"
import type {
  CorporateActionKey,
  CorporateActionRow,
} from "@/server/admin/corporate-actions"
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
} as const satisfies Record<CorporateActionRow["kind"], string>

const STATUS: Record<string, { label: string; tone: KBadgeTone }> = {
  held: { label: "Held", tone: "warning" },
  waiting: { label: "Waiting", tone: "info" },
  applied: { label: "Applied", tone: "up" },
  dismissed: { label: "Dismissed", tone: "neutral" },
}

// Any other status shows as its word.
const statusOf = (status: string) =>
  STATUS[status] ?? { label: status, tone: "info" as const }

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

const keyOf = ({
  code,
  kind,
  exDate,
}: CorporateActionRow): CorporateActionKey => ({
  code,
  kind,
  exDate,
})

type Resolve = (call: { data: CorporateActionKey }) => Promise<unknown>

// The resolves an action's status takes, each with what it says once done.
const resolvesOf = (
  status: string
): ReadonlyArray<{ label: string; resolve: Resolve; done: string }> => {
  const dismiss = {
    label: "Dismiss",
    resolve: dismissCorporateActionFn,
    done: "Dismissed",
  }
  switch (status) {
    case "held":
      return [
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
        dismiss,
      ]
    case "applied":
      return [dismiss]
    case "dismissed":
      return [
        {
          label: "Restore",
          resolve: restoreCorporateActionFn,
          done: "Restored",
        },
      ]
    default:
      return []
  }
}

function RowActions({ row }: { row: Row }) {
  const hydrated = useHydrated()
  const { pending, outcome, run } = useAccountAction()
  const resolves = resolvesOf(row.status)
  if (resolves.length === 0) return NONE
  const name = `${row.code} ${KIND[row.kind].toLowerCase()} ex ${row.exDate}`
  const resolved = (resolve: Resolve, done: string) =>
    callOutcome(
      loadServerFn(() => resolve({ data: keyOf(row) })),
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
      const { label, tone } = statusOf(row.status)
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
