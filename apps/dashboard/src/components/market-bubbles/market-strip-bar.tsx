import type { MarketPhase, WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { Fragment, useEffect, useState, type ReactNode } from "react"

import { Delta } from "@/components/k/delta"
import { PhaseLabel } from "@/components/market-live/market-conditions"
import { useRecordedDays } from "@/components/market-live/day-strip"
import { sizeFigure, type MarketFlow } from "@/lib/bubbles"
import { compact, price, tapeTime } from "@/lib/format"
import {
  ihsgChange,
  marketStrip,
  type BreadthGroup,
  type MarketStrip,
} from "@/lib/market-strip"

// The strip's figures refresh as often as the map's.
const REFRESH_MS = 1000

// The market's figures each second, and the market's clock: `clockOffset`
// ms ahead of the browser's. None while there is no `flow` to read.
export function useStripNow(flow: MarketFlow | undefined, clockOffset: number) {
  const [held, setHeld] = useState<{ figures: MarketStrip; now: number }>()
  useEffect(() => {
    if (flow === undefined) return
    const read = () =>
      setHeld({
        figures: Effect.runSync(marketStrip(flow)),
        now: Date.now() + clockOffset,
      })
    read()
    const timer = setInterval(read, REFRESH_MS)
    return () => clearInterval(timer)
  }, [flow, clockOffset])
  return flow === undefined ? undefined : held
}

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

const COUNTS: ReadonlyArray<{
  group: BreadthGroup
  label: string
  tone: string
}> = [
  { group: "up", label: "Up", tone: "text-up" },
  { group: "down", label: "Down", tone: "text-down" },
  { group: "unchanged", label: "Unchanged", tone: "" },
]

/**
 * What a Breadth count shows in place of its plain text: `count` is its
 * label and figure, as the plain text shows them.
 */
export type BreadthCount = (group: BreadthGroup, count: ReactNode) => ReactNode

// The day's value and frequency, and the up / down / unchanged counts, each
// through `breadthCount` when there is one.
function FlowFigures({
  figures,
  breadthCount,
}: {
  figures: MarketStrip
  breadthCount?: BreadthCount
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
      {COUNTS.map(({ group, label, tone }) => {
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

/**
 * The market's `figures` as the header strip shows them, for a page whose
 * strip has the rest and reads them each second (useStripNow): Market
 * Ocean's, whose Breadth pane reads the same figures, and whose
 * `breadthCount` makes each count open its list.
 */
export function MarketFlowFigures({
  figures,
  breadthCount,
}: {
  figures: MarketStrip
  breadthCount?: BreadthCount
}) {
  return (
    <div
      role="group"
      aria-label="Market figures"
      className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1 text-xs min-[160rem]:text-base"
    >
      <FlowFigures figures={figures} breadthCount={breadthCount} />
    </div>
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
