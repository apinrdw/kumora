// The stock page's Shareholders composition panel (spec apinrdw/kumora#363,
// stories 13–27; prototype variant D): the classification report's month at
// or before the Holdings month, in the Holdings tab's origin, as the totals
// and one row per KSEI investor type or investor classification.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useState } from "react"

import { KChip } from "@/components/k/chip"
import { Moved } from "@/components/k/delta"
import { kCard } from "@/components/k/styles"
import { NoMonth, NoSplit, PanelHead } from "@/components/stocks/panel-head"
import type { Month } from "@/domain/holdings"
import { compact } from "@/lib/format"
import { compositionOn } from "@/lib/holdings-month"
import {
  type Composition,
  composition,
  type Level,
  scrip,
} from "@/lib/stock-composition"
import type { Split } from "@/lib/split"
import { monthLabel, percent, TYPE_COLOR } from "@/lib/stock-page-display"
import type { OriginShown } from "@/lib/stock-search"
import type { CompositionMonth, StockPage } from "@/server/holdings/stock-page"

type Composed = NonNullable<Effect.Success<ReturnType<typeof compositionOn>>>

export type ShareholdersCompositionProps = {
  page: StockPage
  origin: OriginShown
  holdingsMonth: Month
}

const NOTES = (
  <>
    <p className="m-0">
      IDX's monthly classification report: each of the stock's 39 investor
      classifications, grouped into KSEI's 9 investor types.
    </p>
    <p className="m-0">
      Scrip is listed shares less scripless shares, both from KSEI's Securities
      holdings report of the same date. Retail is the Individual type;
      institution is every other type.
    </p>
    <p className="m-0">
      IDX splits local from foreign from Sep 2026; an earlier month shows all
      scripless.
    </p>
  </>
)

export function ShareholdersComposition({
  page,
  origin,
  holdingsMonth,
}: ShareholdersCompositionProps) {
  const composed = Effect.runSync(compositionOn(page, holdingsMonth))
  const first = page.months.find(({ held }) => held)?.dataDate
  return (
    <section
      aria-labelledby="shareholders-composition"
      className={cn(kCard, "flex flex-col gap-3")}
    >
      <PanelHead
        id="shareholders-composition"
        title="Shareholders composition"
        shown={composed?.month.dataDate}
        holdingsMonth={holdingsMonth}
        notes={NOTES}
      />
      {first === undefined ? (
        <p className="text-muted-foreground">
          {page.code} isn't in IDX's classification report, so its shareholders
          composition isn't shown.
        </p>
      ) : composed === undefined ? (
        <NoMonth
          report="IDX's classification report"
          holdingsMonth={holdingsMonth}
          first={first}
        />
      ) : (
        <CompositionBody page={page} composed={composed} origin={origin} />
      )}
    </section>
  )
}

function CompositionBody({
  page,
  composed,
  origin,
}: {
  page: StockPage
  composed: Composed
  origin: OriginShown
}) {
  const [level, setLevel] = useState<Level>("types")
  const { month, previous } = composed
  // An unsplit month shows all scripless; the tab keeps its origin for a
  // split month picked next.
  const shown = month.split ? origin : "all"
  const rows = Effect.runSync(composition(month, previous, shown, level))
  return (
    <>
      {shown !== origin && (
        <NoSplit
          month={Effect.runSync(monthLabel(month.dataDate))}
          shown="all scripless shares"
        />
      )}
      <Totals month={month} shown={rows} origin={shown} />
      <ul aria-label="Holders" className="flex flex-col">
        {rows.rows.map((row) => (
          <HolderRow key={row.key} row={row} />
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12px] text-muted-foreground">
          <ComparisonNote page={page} composed={composed} origin={shown} />
        </p>
        <KChip
          selected={level === "classifications"}
          onSelectedChange={(on) => setLevel(on ? "classifications" : "types")}
        >
          Show all 39 classes
        </KChip>
      </div>
    </>
  )
}

function SplitBar({
  left,
  right,
  split,
}: {
  left: { label: string; color: string }
  right: { label: string; color: string }
  split: Split
}) {
  return (
    <div
      role="group"
      aria-label={`${left.label} vs ${right.label}`}
      className="flex flex-col gap-1"
    >
      <div className="flex justify-between text-[12px] text-muted-foreground">
        <span>{left.label}</span>
        <span>{right.label}</span>
      </div>
      <div
        aria-hidden
        className="bg-elevated flex h-1.5 overflow-hidden rounded-xs"
      >
        <i
          className="block h-full"
          style={{ width: `${split.left * 100}%`, background: left.color }}
        />
        <i
          className="block h-full"
          style={{ width: `${split.right * 100}%`, background: right.color }}
        />
      </div>
      <div className="num flex justify-between text-[13px] font-semibold">
        <span style={{ color: left.color }}>
          {Effect.runSync(percent(split.left))}
        </span>
        <span style={{ color: right.color }}>
          {Effect.runSync(percent(split.right))}
        </span>
      </div>
    </div>
  )
}

const SCRIP = { label: "Scrip", color: "var(--semantic-warning)" }
const SCRIPLESS = { label: "Scripless", color: "var(--semantic-info)" }

// Of the stock's listed shares, whatever the origin shown: listed shares
// aren't split by origin.
function ScripBar({ month }: { month: CompositionMonth }) {
  const shown = Effect.runSync(scrip(month))
  if (shown._tag === "Share")
    return <SplitBar left={SCRIP} right={SCRIPLESS} split={shown.split} />
  return (
    <UnavailableSplit
      left={SCRIP}
      right={SCRIPLESS}
      why={
        shown._tag === "NoListedShares"
          ? `KSEI has no listed shares for ${Effect.runSync(monthLabel(month.dataDate))}.`
          : `KSEI lists ${Effect.runSync(compact(shown.listedShares))} shares for ${Effect.runSync(monthLabel(month.dataDate))}, fewer than the ${Effect.runSync(compact(month.totalScripless))} scripless.`
      }
    />
  )
}

// A SplitBar with no share to show, and why.
function UnavailableSplit({
  left,
  right,
  why,
}: {
  left: { label: string }
  right: { label: string }
  why: string
}) {
  return (
    <div
      role="group"
      aria-label={`${left.label} vs ${right.label}`}
      className="flex flex-col gap-1 text-[12px] text-muted-foreground"
    >
      <div className="flex justify-between">
        <span>{left.label}</span>
        <span>{right.label}</span>
      </div>
      <p>Unavailable: {why}</p>
    </div>
  )
}

const RETAIL = { label: "Retail", color: "var(--investor-id)" }
const INSTITUTION = { label: "Institution", color: "var(--semantic-info)" }

function Totals({
  month,
  shown,
  origin,
}: {
  month: CompositionMonth
  shown: Composition
  origin: OriginShown
}) {
  return (
    <div className="flex flex-col gap-3 rounded-sm border border-border p-3">
      <div className="flex justify-between gap-3 font-semibold">
        <span>
          Total scripless shares{origin === "all" ? "" : ` (${origin})`}
        </span>
        <span className="num" aria-label="Total scripless shares">
          {Effect.runSync(compact(shown.total))}
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <ScripBar month={month} />
        {shown.retail === undefined ? (
          <UnavailableSplit
            left={RETAIL}
            right={INSTITUTION}
            why={`no ${origin === "all" ? "scripless" : origin} shares in ${Effect.runSync(monthLabel(month.dataDate))}.`}
          />
        ) : (
          <SplitBar left={RETAIL} right={INSTITUTION} split={shown.retail} />
        )}
      </div>
    </div>
  )
}

function HolderRow({ row }: { row: Composition["rows"][number] }) {
  const was =
    row.previousShare === undefined ||
    Effect.runSync(percent(row.previousShare)) ===
      Effect.runSync(percent(row.share))
      ? undefined
      : row.previousShare
  return (
    <li className="flex flex-col gap-1.5 py-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 truncate">
          <span
            aria-hidden
            className="mr-1.5 inline-block size-2.5 rounded-[2px]"
            style={{ background: TYPE_COLOR[row.type] }}
          />
          {row.label}{" "}
          <span className="num text-[12px] text-muted-foreground">
            {Effect.runSync(compact(row.shares))}
          </span>
        </span>
        <span className="num shrink-0 text-[13px]">
          {was !== undefined && (
            <span className="text-muted-foreground">
              {Effect.runSync(percent(was))} →{" "}
            </span>
          )}
          <b>
            <Moved
              towards={
                was === undefined ? undefined : row.share > was ? "up" : "down"
              }
            >
              {Effect.runSync(percent(row.share))}
            </Moved>
          </b>
        </span>
      </div>
      <div aria-hidden className="bg-elevated h-1 overflow-hidden rounded-xs">
        <i
          className="block h-full"
          style={{
            width: `${row.share * 100}%`,
            background: TYPE_COLOR[row.type],
          }}
        />
      </div>
    </li>
  )
}

// What the `last month → this month` figures compare with, or why there are
// none.
function ComparisonNote({
  page,
  composed,
  origin,
}: {
  page: StockPage
  composed: Composed
  origin: OriginShown
}) {
  const { month, previous } = composed
  const index = page.months.findIndex(
    ({ dataDate }) => dataDate === month.dataDate
  )
  const before = page.months[index - 1]
  if (
    before === undefined ||
    !page.months.slice(0, index).some(({ held }) => held)
  )
    return "First month in the report."
  if (previous === undefined)
    return `${page.code} isn't in ${Effect.runSync(monthLabel(before.dataDate))}'s report, so no change is shown.`
  if (origin !== "all" && !previous.split)
    return `${Effect.runSync(monthLabel(previous.dataDate))} has no local/foreign split, so no change is shown.`
  return `Changes are from ${Effect.runSync(monthLabel(previous.dataDate))}.`
}
