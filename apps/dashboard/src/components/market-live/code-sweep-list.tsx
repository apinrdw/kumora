import type { StockCode } from "@workspace/client"
import {
  standoutKey,
  type AlertSide,
  type SidedSweep,
  type StandoutLevel,
} from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { DateTime, Effect } from "effect"
import { memo, type ReactNode } from "react"

import { compact, lots, plain, tapeTime } from "@/lib/format"
import { isBigSweep } from "@/lib/sweeps"

import { LotsAtPrice } from "./lots-at-price"

// A sweep of any code, as All codes and Watchlist sweeps list it, never an
// auction match, which has no side: with its standout level when it has one,
// and its side when it set off a sweep alert. Its key is `standoutKey`.
export interface CodeSweep {
  readonly code: StockCode
  readonly sweep: SidedSweep
  readonly level?: StandoutLevel | undefined
  readonly alert?: AlertSide | undefined
}

const SIDE = {
  buy: { label: "Buy", tone: "text-up" },
  sell: { label: "Sell", tone: "text-down" },
} as const

const COLUMNS = "grid-cols-[58px_40px_34px_minmax(0,1fr)_64px_10px]"
// With a column for each row's standout level.
const LEVEL_COLUMNS = "grid-cols-[58px_40px_34px_minmax(0,1fr)_64px_10px_26px]"

// A sweep alert's mark: its side's arrow in its side's colour.
const ALERT_MARK: Record<
  AlertSide,
  { readonly glyph: string; readonly text: string }
> = {
  buy: { glyph: "▲", text: "text-up" },
  sell: { glyph: "▼", text: "text-down" },
}

// How many of `rows` are Big trades, and how many there are, for a
// header's counts.
export function RowCounts({ rows }: { rows: ReadonlyArray<CodeSweep> }) {
  const big = rows.filter((row) => Effect.runSync(isBigSweep(row.sweep)))
  return (
    <>
      <span aria-label="Big sweeps shown">
        Big {Effect.runSync(plain(big.length))}
      </span>{" "}
      ·{" "}
      <span aria-label="Rows shown">
        showing {Effect.runSync(plain(rows.length))}
      </span>
    </>
  )
}

const CodeSweepRow = memo(function CodeSweepRow({
  row,
  levels,
  onSelect,
}: {
  row: CodeSweep
  levels: boolean
  onSelect: (code: StockCode) => void
}) {
  const { code, sweep, level, alert } = row
  const side = SIDE[sweep.side]
  const big = Effect.runSync(isBigSweep(sweep))
  const mark = alert && ALERT_MARK[alert]
  return (
    <li>
      <button
        type="button"
        data-code={code}
        data-side={sweep.side}
        data-level={level}
        data-big={big || undefined}
        data-sweep-alert={alert}
        title={[
          code,
          ...(level === undefined ? [] : [`top ${level}%`]),
          `${sweep.trades} trades`,
        ].join(" · ")}
        onClick={() => onSelect(code)}
        className={cn(
          "hover:bg-elevated grid h-6 w-full items-center gap-1.5 px-2.5 text-left font-mono text-[12px] whitespace-nowrap",
          levels ? LEVEL_COLUMNS : COLUMNS,
          big && "bg-warning/10"
        )}
      >
        {/* The alert's mark sits in the row's left padding, so the time
            keeps its place. */}
        <span className="relative">
          {mark && (
            <>
              <span
                aria-hidden
                className={cn(
                  mark.text,
                  "absolute -left-2 text-[8px] leading-6"
                )}
              >
                {mark.glyph}
              </span>
              <span className="sr-only">{alert} sweep alert, </span>
            </>
          )}
          {Effect.runSync(tapeTime(DateTime.toEpochMillis(sweep.time)))}
        </span>
        <span className="truncate font-semibold">{code}</span>
        <span className={side.tone}>{side.label}</span>
        <LotsAtPrice lots={Effect.runSync(lots(sweep.lots))} sweep={sweep} />
        <span className="text-right">
          Rp{Effect.runSync(compact(sweep.value))}
        </span>
        <span className="text-warning">
          {big && (
            <>
              <span aria-hidden>◆</span>
              <span className="sr-only">Big trade</span>
            </>
          )}
        </span>
        {levels && (
          <span className="text-right text-[10px] text-muted-foreground">
            {level !== undefined && (
              <span aria-label={`Top ${level}%`}>{level}%</span>
            )}
          </span>
        )}
      </button>
    </li>
  )
})

/**
 * A pane listing sweeps of many codes, newest first (All codes, Watchlist
 * sweeps): `header` over the columns, then `rows`, or `empty` while there
 * are none. With `levels`, a column shows each row's standout level.
 * Clicking a row selects its code.
 */
export function CodeSweepList({
  label,
  listLabel,
  header,
  rows,
  empty,
  levels = false,
  onSelect,
}: {
  label: string
  listLabel: string
  header: ReactNode
  rows: ReadonlyArray<CodeSweep>
  empty: ReactNode
  levels?: boolean
  onSelect: (code: StockCode) => void
}) {
  // `contain: size`, as the sweep log: the list scrolls inside its
  // column rather than stretching the charts beside it.
  return (
    <section
      aria-label={label}
      className="flex min-h-[420px] min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card contain-size"
    >
      <header className="border-b border-border px-2.5 pt-2 pb-1.5">
        {header}
      </header>
      {/* The columns scroll sideways below 22rem, which Market Ocean's flow
          column is narrower than at 2560 px: the fixed ones take 256 px,
          which leaves the lots and price about 96 px, enough for its
          `(N ticks)` and the start of its path. The level column's 32 px
          move the edge to 24rem. */}
      <div className="flex min-h-0 flex-1 overflow-x-auto">
        <div
          className={cn(
            "flex flex-1 flex-col",
            levels ? "min-w-[24rem]" : "min-w-[22rem]"
          )}
        >
          <div
            aria-hidden
            className={cn(
              "grid gap-1.5 border-b border-border px-2.5 py-1 text-[10px] tracking-[0.06em] text-muted-foreground uppercase",
              levels ? LEVEL_COLUMNS : COLUMNS
            )}
          >
            <span>Time</span>
            <span>Code</span>
            <span>Side</span>
            <span>Lots @ price</span>
            <span className="text-right">Value</span>
            <span />
            {levels && <span className="text-right">Top</span>}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {rows.length === 0 ? (
              <p className="px-2.5 py-2 text-[12px] text-muted-foreground">
                {empty}
              </p>
            ) : (
              <ol aria-label={listLabel}>
                {rows.map((row) => (
                  <CodeSweepRow
                    key={Effect.runSync(standoutKey(row))}
                    row={row}
                    levels={levels}
                    onSelect={onSelect}
                  />
                ))}
              </ol>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
