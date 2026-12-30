import type { MarketPhase, WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { Fragment, type ReactNode } from "react"

import { Delta } from "@/components/k/delta"
import { PhaseLabel } from "@/components/market-live/market-conditions"
import { useRecordedDays } from "@/components/market-live/day-strip"
import { sizeFigure, type MarketFlow } from "@/lib/bubbles"
import { compact, price, tapeTime } from "@/lib/format"
import { useStripNow } from "@/components/market-bubbles/use-strip-now"
import {
  BREADTH_GROUPS,
  ihsgChange,
  type MarketStrip,
} from "@/lib/market-strip"
import { BreadthGroup } from "@/lib/breadth-group"

function Figure({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <span aria-label={label} className="whitespace-nowrap">
      <span className="text-muted-foreground">{label} </span>
      {children}
    </span>
  )
}

/**
 * The day's value and frequency, and the up / down / unchanged counts. Given
 * `breadthCount`, each count shows what it returns for the count's group and
 * its label and figure, as the plain count shows them.
 */
export function FlowFigures({
  figures,
  breadthCount,
}: {
  figures: MarketStrip
  breadthCount?: (group: BreadthGroup, count: ReactNode) => ReactNode
}) {
  return (
    <>
      <Figure label="Value">
        <b className="num">
          {Effect.runSync(sizeFigure("value", figures.value))}
        </b>
      </Figure>
      <Figure label="Freq">
        <b className="num">{Effect.runSync(compact(figures.frequency))}</b>
      </Figure>
      {BreadthGroup.literals.map((group) => {
        const { name: label, tone } = BREADTH_GROUPS[group]
        const count = (
          <>
            <span className="text-muted-foreground">{label} </span>
            <b className={cn("num", tone)}>{figures.breadth[group].length}</b>
          </>
        )
        return (
          <Fragment key={group}>
            {breadthCount === undefined ? (
              <span aria-label={label} className="whitespace-nowrap">
                {count}
              </span>
            ) : (
              breadthCount(group, count)
            )}
          </Fragment>
        )
      })}
    </>
  )
}

// The header strip (spec apinrdw/kumora#427, "The header strip"): IHSG and
// its change against the last sealed day's close, the day's value and
// frequency, the up / down / unchanged counts, then the Market phase and the
// clock.
export function MarketStripBar({
  flow,
  ihsg,
  today,
  phase,
  clockOffset,
}: {
  flow: MarketFlow
  ihsg: number | undefined
  today: WibDate
  phase: MarketPhase | undefined
  clockOffset: number
}) {
  const days = useRecordedDays(today)
  const held = useStripNow(flow, clockOffset)
  if (held === undefined) return null
  const { figures, now } = held
  const change =
    ihsg === undefined
      ? undefined
      : Effect.runSync(ihsgChange(ihsg, days, today))
  return (
    <div
      role="group"
      aria-label="Market figures"
      className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs"
    >
      <Figure label="IHSG">
        <b className="num">
          {ihsg === undefined ? "—" : Effect.runSync(price(ihsg))}
        </b>{" "}
        <Delta value={change} empty={null} />
      </Figure>
      <FlowFigures figures={figures} />
      <span className="ml-auto flex gap-2 whitespace-nowrap">
        {phase !== undefined && <PhaseLabel phase={phase} />}
        <time aria-label="Market clock" className="num">
          {Effect.runSync(tapeTime(now))} WIB
        </time>
      </span>
    </div>
  )
}
