// The stock page's Major holders panel (spec apinrdw/kumora#479, "Major
// holders panel"; apinrdw/kumora#474's layout A): the above-1% report's month
// at or before the Holdings month, as layout B's ownership bar and a table of the
// stock's ≥1% holders, each against the report month before, off-list holders
// greyed below them, then every earlier holder as Off list since the month it
// left, then every holder listed only later; each row carries its % in every
// month, in columns whose headers pick the Holdings month.
import type { StockCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import {
  Fragment,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react"

import { BoundedRows, ROWS_SHOWN } from "@/components/k/bounded-rows"
import { kCard, kFocus } from "@/components/k/styles"
import {
  CELLS_SHOWN,
  MonthCells,
  MonthHeads,
} from "@/components/stocks/every-month"
import {
  ChangeUnder,
  lotsChangeSize,
  MoveChip,
  OpenInvestorHarborLink,
  OwnershipBar,
  percentChangeSize,
  percentOf,
} from "@/components/stocks/holder-cells"
import { NoMonth, PanelHead } from "@/components/stocks/panel-head"
import { everyMonth } from "@/lib/every-month"
import type { HolderId } from "@/lib/holder-identity"
import { count, lotsOfShares } from "@/lib/format"
import { atOrBefore } from "@/lib/holdings-month"
import {
  type HolderLine,
  majorHolders,
  type MonthHolders,
  monthReports,
} from "@/lib/major-holders"
import { monthLabel, shortMonth } from "@/lib/stock-page-display"
import type { MajorHoldersMonth } from "@/server/holdings/stock-page"

export type MajorHoldersProps = {
  code: StockCode
  months: ReadonlyArray<MajorHoldersMonth>
  holdingsMonth: string
  // A month column's header picked, `YYYY-MM`.
  onMonth: (month: string) => void
}

const NOTES = (
  <>
    <p className="m-0">
      IDX's monthly above-1% report. Percent of listed shares, scrip included,
      as IDX publishes it. Holders under 1% are not listed.
    </p>
    <p className="m-0">
      The month columns: % of listed shares. A dot is a month the holder was not
      listed: sold out or fell below 1%. A small dot marks a holder back on the
      list. The shown month is outlined; pick a month's header to show it.
    </p>
  </>
)

export function MajorHolders({
  code,
  months,
  holdingsMonth,
  onMonth,
}: MajorHoldersProps) {
  const reports = Effect.runSync(monthReports(months)).filter(
    ({ held }) => held
  )
  const report = Effect.runSync(
    atOrBefore(reports, ({ dataDate }) => dataDate, holdingsMonth)
  )
  const holders =
    report === undefined
      ? undefined
      : Effect.runSync(majorHolders(months, report.dataDate.slice(0, 7)))
  return (
    <section
      aria-labelledby="major-holders"
      className={cn(kCard, "flex flex-col gap-3")}
    >
      <div className="flex flex-col gap-1">
        <PanelHead
          id="major-holders"
          title="Major holders"
          shown={holders?.dataDate}
          holdingsMonth={holdingsMonth}
          links={<OpenInvestorHarborLink search={{ stock: code }} />}
          notes={NOTES}
        />
        {holders && (
          <p
            data-summary="major-holders"
            className="text-[13px] text-muted-foreground"
          >
            {Effect.runSync(summary(code, holders))}
          </p>
        )}
      </div>
      {reports.length === 0 ? (
        <p className="text-muted-foreground">
          {code} isn't in any IDX above-1% report, so its ≥1% holders aren't
          shown.
        </p>
      ) : holders === undefined ? (
        <NoMonth
          report="IDX's above-1% report"
          holdingsMonth={holdingsMonth}
          first={reports[0]?.dataDate}
        />
      ) : (
        <>
          <MonthBar holders={holders} />
          <HoldersTable months={months} holders={holders} onMonth={onMonth} />
        </>
      )}
    </section>
  )
}

// The month's line: its holders and their %, then the changes against the
// month before, or why there are none.
const summary = Effect.fnUntraced(function* (
  code: StockCode,
  holders: MonthHolders
) {
  const held = `${yield* count(holders.listed.length, "holder holds", "holders hold")} ${yield* percentOf(holders.totalHundredths)} of listed shares`
  const { comparison, counts } = holders
  if (comparison.kind === "first")
    return `${held} · First month reported, nothing to compare`
  const label = yield* monthLabel(comparison.dataDate)
  if (comparison.kind === "gap" || counts === undefined)
    return `${held} · ${code} isn't in ${label}'s report, nothing to compare`
  return `${held} · vs ${label}: ${counts.new} new, ${counts.up} up, ${counts.down} down, ${counts.offList} off list`
})

// The month's holders as the bar's segments, in table order.
function MonthBar({ holders }: { holders: MonthHolders }) {
  return (
    <OwnershipBar
      segments={holders.listed.map((line) => ({
        key: line.holder,
        name: line.name,
        hundredths: line.percentageHundredths,
        shares: line.total,
        gold: line.controller !== undefined,
      }))}
      threshold="1%"
      controllers
    />
  )
}

function ChangeChip({ line }: { line: HolderLine }) {
  return (
    <MoveChip
      move={line.change}
      since={
        line.offListSince === undefined
          ? undefined
          : Effect.runSync(monthLabel(line.offListSince))
      }
      offListTip="Sold out or fell below 1%"
    />
  )
}

// A table row: a holder of the month, the month before or an earlier one,
// or one listed only in a later month.
type Row =
  | { readonly line: HolderLine }
  | { readonly later: { readonly holder: HolderId; readonly name: string } }

const STICKY =
  "sticky left-0 z-1 min-w-56 max-w-72 bg-surface [overflow-wrap:anywhere]"

function HoldersTable({
  months,
  holders,
  onMonth,
}: {
  months: ReadonlyArray<MajorHoldersMonth>
  holders: MonthHolders
  onMonth: (month: string) => void
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const toggle = (key: string) =>
    setOpen((keys) => {
      const next = new Set(keys)
      if (!next.delete(key)) next.add(key)
      return next
    })
  const { comparison, dataDate } = holders
  const grid = Effect.runSync(everyMonth(months, dataDate))
  const lines = [...holders.listed, ...holders.offList, ...holders.history]
  const inTable = new Set(lines.map(({ holder }) => holder))
  const rows: ReadonlyArray<Row> = [
    ...lines.map((line) => ({ line })),
    ...grid.rows
      .filter(({ holder }) => !inTable.has(holder))
      .map(({ holder, name }) => ({ later: { holder, name } })),
  ]
  // The shown month's column in view, as the newest sits past the right edge.
  const scroller = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const box = scroller.current
    const column = box?.querySelector<HTMLElement>(
      `thead th[data-month="${dataDate}"]`
    )
    if (!box || !column) return
    const sticky = box.querySelector<HTMLElement>("thead th")?.offsetWidth ?? 0
    const left = column.offsetLeft - sticky
    const right = column.offsetLeft + column.offsetWidth
    // Centred in the width beside the sticky Holder column.
    if (left < box.scrollLeft || right > box.scrollLeft + box.clientWidth)
      box.scrollLeft =
        left - (box.clientWidth - sticky - column.offsetWidth) / 2
  }, [dataDate])
  return (
    <div ref={scroller} className="overflow-x-auto">
      <table
        aria-label="Major holders"
        className="w-full text-[13px] [&_td]:px-2 [&_td]:py-1.5 [&_td]:align-top [&_th]:px-2 [&_th]:py-1.5 [&_th]:align-top [&_tr]:border-b [&_tr]:border-border"
      >
        <thead className="[&_th]:font-medium [&_th]:whitespace-nowrap [&_th]:text-muted-foreground">
          <tr>
            <th scope="col" className={cn(STICKY, "text-left")}>
              Holder
            </th>
            <th scope="col" className="text-left">
              vs{" "}
              {comparison.kind === "first"
                ? "—"
                : Effect.runSync(shortMonth(comparison.dataDate))}
            </th>
            <th scope="col" className="text-right">
              % of listed
            </th>
            <th scope="col" className="text-right">
              Lots
            </th>
            <th scope="col" className="border-r border-border text-right">
              In scrip
            </th>
            <MonthHeads months={months} selected={dataDate} onMonth={onMonth} />
          </tr>
        </thead>
        <tbody>
          {/* Decision: a page renders a list of stored rows through BoundedRows
              (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
          <BoundedRows
            rows={rows}
            bound={Math.max(
              1,
              Math.min(ROWS_SHOWN, Math.floor(CELLS_SHOWN / months.length))
            )}
          >
            {(row) => {
              const holder = "line" in row ? row.line.holder : row.later.holder
              const cells = Effect.runSync(grid.cellsOf(holder))
              const monthCells = (
                <MonthCells
                  cells={cells}
                  months={months}
                  selected={dataDate}
                  largest={grid.largest}
                />
              )
              return "line" in row ? (
                <HolderRow
                  key={holder}
                  line={row.line}
                  open={open.has(holder)}
                  onToggle={() => toggle(holder)}
                  months={monthCells}
                />
              ) : (
                <LaterRow
                  key={holder}
                  name={row.later.name}
                  first={months[cells.findIndex((cell) => cell !== undefined)]}
                  months={monthCells}
                />
              )
            }}
          </BoundedRows>
        </tbody>
      </table>
    </div>
  )
}

// A holder listed only after the shown month, greyed.
function LaterRow({
  name,
  first,
  months,
}: {
  name: string
  first: MajorHoldersMonth | undefined
  months: ReactNode
}) {
  return (
    <tr data-later className="text-muted-foreground">
      <th scope="row" className={cn(STICKY, "text-left font-normal")}>
        <div data-holder-name className="font-medium">
          {name}
        </div>
      </th>
      <td colSpan={4} className="border-r border-border text-[12px]">
        {first && `First listed ${Effect.runSync(monthLabel(first.dataDate))}`}
      </td>
      {months}
    </tr>
  )
}

function HolderRow({
  line,
  open,
  onToggle,
  months,
}: {
  line: HolderLine
  open: boolean
  onToggle: () => void
  months: ReactNode
}) {
  const off = line.change === "off list"
  return (
    <tr
      data-off-list={off || undefined}
      className={cn(off && "text-muted-foreground")}
    >
      <th scope="row" className={cn(STICKY, "text-left font-normal")}>
        <div data-holder-name className="font-medium">
          {line.name}
        </div>
        <HolderMeta line={line} />
        {line.rows.length > 1 && (
          <div>
            <button
              type="button"
              aria-expanded={open}
              onClick={onToggle}
              className={cn("text-info text-[12px]", kFocus)}
            >
              {line.rows.length} rows in the report
            </button>
            {open && (
              <ul className="mt-1 flex flex-col gap-0.5 text-[12px] text-muted-foreground">
                {line.rows.map((row, index) => (
                  <li key={index}>
                    {row.name} · {Effect.runSync(lotsOfShares(row.total))} lots
                    · {Effect.runSync(percentOf(row.percentageHundredths))}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </th>
      <td>
        <ChangeChip line={line} />
      </td>
      <td className="num text-right whitespace-nowrap">
        <div>
          {off ? "—" : Effect.runSync(percentOf(line.percentageHundredths))}
        </div>
        {off ? (
          <div>was {Effect.runSync(percentOf(line.percentageHundredths))}</div>
        ) : (
          <ChangeUnder value={line.percentageChange} size={percentChangeSize} />
        )}
      </td>
      <td className="num text-right whitespace-nowrap">
        <div>{off ? "—" : Effect.runSync(lotsOfShares(line.total))}</div>
        {!off && <ChangeUnder value={line.shareChange} size={lotsChangeSize} />}
      </td>
      <td className="num border-r border-border text-right whitespace-nowrap">
        {off || line.inScrip === undefined
          ? "—"
          : `${Math.round(line.inScrip * 100)}%`}
      </td>
      {months}
    </tr>
  )
}

const ORIGIN_LABEL = { local: "Local", foreign: "Foreign" } as const

// The holder's controller badge, classification or type, origin, and
// domicile when foreign.
function HolderMeta({ line }: { line: HolderLine }) {
  const parts = [
    line.controller && (
      <span
        key="controller"
        className="bg-warning/15 text-warning rounded-xs px-1.5 font-medium"
      >
        {line.controller === "controller"
          ? "Controller"
          : "Affiliate of controller"}
      </span>
    ),
    line.label && <span key="label">{line.label}</span>,
    <span key="origin">
      {line.origin === undefined
        ? "Scrip account, origin unknown"
        : ORIGIN_LABEL[line.origin]}
    </span>,
    line.origin === "foreign" && line.domicile && (
      <span key="domicile">{line.domicile}</span>
    ),
  ].filter(Boolean)
  return (
    <div
      data-holder-meta
      className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground"
    >
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 && <span aria-hidden>·</span>}
          {part}
        </Fragment>
      ))}
    </div>
  )
}
