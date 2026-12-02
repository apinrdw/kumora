// Investor Harbor's start page, with no focus (spec apinrdw/kumora#893, "Start
// page"): its title, what the two bands are as of, a large search, then the
// Day's holder moves beside the stocks with the most ≥1% holders in the
// month, in columns on a wide screen.
import type { WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { type KColumn, KDataTable } from "@/components/k/data-table"
import { Delta } from "@/components/k/delta"
import { kCard } from "@/components/k/styles"
import { DayPicker } from "@/components/stocks/day-picker"
import {
  MoveChip,
  offListText,
  percentOf,
} from "@/components/stocks/holder-cells"
import { plain } from "@/lib/format"
import type { InvestorHarborView } from "@/lib/investor-harbor"
import { ORIGIN_LABEL, type Refocus } from "@/lib/investor-harbor-graph"
import type { FocusList } from "@/lib/investor-harbor-search"

import { dayDateLabel, monthLabel } from "@/lib/stock-page-display"

import { ValueChange } from "./holder-moves"
import { KIND_SHAPE, ORIGIN_COLOR } from "./map-scene"
import { RefocusLink } from "./refocus-link"
import { Swatch } from "./swatch"
import type { FocusListState } from "./use-focus-list"

// How many holders and stocks the search lists.
export const listedLine = Effect.fnUntraced(function* ({
  holders,
  stocks,
}: FocusList) {
  const held = yield* plain(holders.length)
  const of = yield* plain(stocks.length)
  return `${held} ${holders.length === 1 ? "holder" : "holders"} · ${of} ${stocks.length === 1 ? "stock" : "stocks"}`
})

// What the two bands are as of, in one line.
const bandsLine = Effect.fnUntraced(function* (
  day: WibDate | undefined,
  month: WibDate | undefined
) {
  if (day === undefined) return "No above-5% report is parsed yet."
  const of = `The 5% band is ${yield* dayDateLabel(day)}'s above-5% report`
  return month === undefined
    ? `${of}; no above-1% report is parsed on or before it for the 1% band.`
    : `${of}; the 1% band is ${yield* monthLabel(month)}'s above-1% report.`
})

export function StartPage({
  map,
  list,
  onDay,
  onRefocus,
  children,
}: {
  map: InvestorHarborView
  list: FocusListState
  onDay: (day: WibDate) => void
  onRefocus: (refocus: Refocus) => void
  // The search.
  children: ReactNode
}) {
  return (
    <div className="flex w-full flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h1 className="text-[24px] leading-8 font-bold tracking-tight">
              Investor Harbor
            </h1>
            {list._tag === "Ready" && (
              <p className="num text-[13px] text-muted-foreground">
                {Effect.runSync(listedLine(list.list))}
              </p>
            )}
          </div>
          <p className="max-w-[68ch] text-[14px] text-muted-foreground">
            {Effect.runSync(bandsLine(map.day, map.month))}
          </p>
        </div>
        {map.day !== undefined && (
          <DayPicker days={map.days} day={map.day} onDay={onDay} />
        )}
      </header>
      <search className="w-full max-w-[40rem]">{children}</search>
      {/* The table's columns need about 62rem: the stocks most held go
          under it until there is room beside it, and on a wide screen (the
          150rem and 225rem steps of wide.ts) the table stops growing and the
          ranking takes columns instead. */}
      <div className="mt-2 grid grid-cols-1 items-start gap-4 min-[120rem]:grid-cols-[minmax(0,1fr)_20rem] min-[150rem]:grid-cols-[minmax(0,90rem)_minmax(0,1fr)]">
        <DayHolderMoves map={map} onRefocus={onRefocus} />
        <MostHeld map={map} />
      </div>
    </div>
  )
}

type InvestorHarborDayHolderMove = InvestorHarborView["dayHolderMoves"][number]

// A line of the Day's holder moves as its table shows it: the stock's issuer
// as its `name`, under its code (`ticker`), and the holder's as
// `holderName`.
type MoveRow = Omit<InvestorHarborDayHolderMove, "name"> & {
  readonly id: string
  readonly name: string
  readonly holderName: string
}

function HolderCell({
  name,
  origin,
}: Pick<MoveRow, "origin"> & { name: string }) {
  return (
    <span className="flex max-w-[24rem] min-w-0 items-center gap-2">
      <Swatch
        dot={{
          shape: KIND_SHAPE.holder,
          look: "filled",
          color: ORIGIN_COLOR[origin ?? "unknown"],
          mark: undefined,
        }}
        className="size-3"
      />
      <span className="truncate font-semibold" title={name}>
        {name}
      </span>
      {origin !== undefined && (
        <span className="sr-only">, {ORIGIN_LABEL[origin]}</span>
      )}
    </span>
  )
}

// The move's chip, and a crossing of 5% flagged beside it.
function MoveCell({ move, crossing }: Pick<MoveRow, "move" | "crossing">) {
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap">
      <MoveChip
        move={move}
        since={undefined}
        offListTip={Effect.runSync(offListText("daily"))}
      />
      {crossing !== undefined && (
        <span
          data-crossing={crossing}
          className="rounded-xs border border-border px-1 text-[11px] leading-4 text-muted-foreground"
        >
          {crossing === "up into 5%" ? "Into 5%" : "Out of 5%"}
        </span>
      )}
    </span>
  )
}

const COLUMNS: ReadonlyArray<KColumn<MoveRow>> = [
  { key: "code", label: "Stock", cell: "ticker" },
  {
    key: "holderName",
    label: "Holder",
    cell: ({ holderName, origin }) => (
      <HolderCell name={holderName} origin={origin} />
    ),
  },
  { key: "move", label: "Move", cell: (row) => <MoveCell {...row} /> },
  {
    key: "percentageChange",
    label: "Change",
    align: "right",
    cell: ({ percentageChange }) => (
      <Delta
        value={
          percentageChange === undefined ? undefined : percentageChange / 100
        }
      />
    ),
  },
  {
    key: "valueChange",
    label: "Value of change",
    align: "right",
    cell: ({ valueChange, percentageChange }) => (
      <ValueChange
        value={valueChange}
        beside={percentageChange !== undefined}
      />
    ),
  },
  {
    key: "stakeNow",
    label: "Stake now",
    align: "right",
    cell: ({ stakeNow }) =>
      stakeNow === undefined ? "—" : Effect.runSync(percentOf(stakeNow)),
  },
]

function DayHolderMoves({
  map,
  onRefocus,
}: {
  map: InvestorHarborView
  onRefocus: (refocus: Refocus) => void
}) {
  const { day, dayHolderMoves } = map
  return (
    <section
      aria-labelledby="day-holder-moves"
      className={cn(kCard, "flex min-w-0 flex-col gap-3")}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 id="day-holder-moves" className="text-[15px] font-semibold">
          Day's holder moves
        </h2>
        {day !== undefined && (
          <p className="text-[12px] text-muted-foreground">
            Above-5% holders on {Effect.runSync(dayDateLabel(day))}, against
            each stock's day before · largest change in value first
          </p>
        )}
      </div>
      {dayHolderMoves.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3.5 py-3 text-[13px] text-muted-foreground">
          {day === undefined
            ? "No above-5% report is parsed yet."
            : `No above-5% holder moved on ${Effect.runSync(dayDateLabel(day))}.`}
        </p>
      ) : (
        // Scrolls sideways on its own where it is wider than the card.
        <KDataTable
          label="Day's holder moves"
          columns={COLUMNS}
          rows={dayHolderMoves.map((move) => ({
            ...move,
            id: `${move.code} ${move.holder}`,
            name: move.issuerName,
            holderName: move.name,
          }))}
          getRowId={({ id }) => id}
          onRowClick={({ code }) => onRefocus({ stock: code })}
        />
      )}
    </section>
  )
}

// The stocks with the most ≥1% holders in the month, ranked, each with a
// bar of its count against the first's.
function MostHeld({ map }: { map: InvestorHarborView }) {
  const { month, mostHeld } = map
  const most = mostHeld[0]?.holders ?? 1
  return (
    <section
      aria-labelledby="most-held"
      className={cn(kCard, "flex min-w-0 flex-col gap-3")}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 id="most-held" className="text-[15px] font-semibold">
          Most ≥1% holders
        </h2>
        {month !== undefined && (
          <p className="text-[12px] text-muted-foreground">
            {Effect.runSync(monthLabel(month))}
          </p>
        )}
      </div>
      {mostHeld.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          {map.day === undefined
            ? "No above-1% report is parsed yet."
            : `No above-1% report is parsed on or before ${Effect.runSync(dayDateLabel(map.day))}.`}{" "}
          Search a stock to start.
        </p>
      ) : (
        <ol
          aria-label="Most held stocks"
          className="gap-x-8 sm:columns-2 min-[64rem]:columns-3 min-[120rem]:columns-1 min-[150rem]:columns-2 min-[225rem]:columns-4"
        >
          {mostHeld.map(({ code, issuerName, holders }) => (
            <li
              key={code}
              className="break-inside-avoid border-b border-border last:border-0"
            >
              <RefocusLink
                to={{ stock: code }}
                className="grid grid-cols-[3.5rem_minmax(0,1fr)_2.5rem] items-center gap-3 rounded-xs py-1.5 text-[13px] hover:bg-muted/50"
              >
                <span className="font-semibold">{code}</span>
                <span className="flex min-w-0 flex-col gap-1">
                  <span
                    aria-hidden
                    className="bg-elevated h-1.5 overflow-hidden rounded-full"
                  >
                    <span
                      className="bg-volume block h-full rounded-full"
                      style={{ width: `${(holders / most) * 100}%` }}
                    />
                  </span>
                  <span className="truncate text-[11px] leading-[14px] text-muted-foreground">
                    {issuerName}
                  </span>
                </span>
                <span className="num text-right">
                  {holders}
                  <span className="sr-only"> holders</span>
                </span>
              </RefocusLink>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
