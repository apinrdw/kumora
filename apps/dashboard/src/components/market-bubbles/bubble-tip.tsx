// A bubble's figures, as its tooltip shows them and as its link is named by
// them.
import { Tooltip, TooltipContent } from "@ui-sdk/react/tooltip"
import type { TooltipController } from "@ui-sdk/core/tooltip"
import type { StockCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import type { Ref } from "react"

import { Delta } from "@/components/k/delta"
import { sectorOf, type SectorLookup } from "@/lib/bubble-sectors"
import { sizeFigure, type BubbleFigures } from "@/lib/bubbles"
import type { BubbleView } from "@/lib/bubble-view"
import {
  changeText,
  compact,
  directionTone,
  lots,
  pct,
  price,
} from "@/lib/format"

const percent = (n: number | undefined) =>
  n === undefined ? Effect.succeed("—") : pct(n)

// A change as the tooltip shows it, ▲ 1.23%; a screen reader's name keeps
// the sign, which it reads aloud.
const shownChange = (n: number | undefined) =>
  n === undefined ? Effect.succeed("—") : changeText(n)

// Its price, then the window's value, volume, frequency, Buy/Sell delta and
// change, each with the figure that tones it.
const figureRows = Effect.fnUntraced(function* (
  figures: BubbleFigures,
  { window }: BubbleView,
  changeFormat: typeof percent
) {
  const { last, buySellDelta, change } = figures
  const rows: ReadonlyArray<readonly [string, string, number?]> = [
    ["Price", last === undefined ? "—" : yield* price(last)],
    [`Value (${window})`, yield* sizeFigure("value", figures.value)],
    ["Volume", `${yield* lots(Math.round(figures.volume))} lots`],
    ["Frequency", yield* compact(figures.frequency)],
    ["Buy/Sell delta", yield* percent(buySellDelta), buySellDelta],
    [`Change (${window})`, yield* changeFormat(change), change],
  ]
  return rows
})

// A bubble's name for a screen reader: its code and figures.
export const bubbleName = Effect.fnUntraced(function* (
  figures: BubbleFigures,
  view: BubbleView
) {
  const rows = yield* figureRows(figures, view, percent)
  return [
    `${figures.code} ${yield* percent(figures.dayChange)}`,
    ...rows.map(([term, value]) => `${term} ${value}`),
  ].join(", ")
})

// The one tooltip, of the bubble `controller` opens it on. `dismisses` says
// whether it may close itself, given why and where. Its corner is at the anchor
// it is opened on (tip-place.ts).
// Decision: the bubble map places its tooltip itself
// (apps/dashboard/docs/adr/0147-the-bubble-map-places-its-tooltip-itself.md)
export function BubbleTooltip({
  ref,
  controller,
  dismisses,
  view,
  names,
  sectors,
}: {
  ref: Ref<HTMLDivElement>
  controller: TooltipController<BubbleFigures>
  dismisses: (reason: string, target: EventTarget | null | undefined) => boolean
  view: BubbleView
  names: ReadonlyMap<StockCode, string>
  sectors: SectorLookup
}) {
  return (
    <Tooltip
      controller={controller}
      onOpenChange={(open, details) => {
        if (!open && !dismisses(details.reason, details.event?.target))
          details.cancel()
      }}
    >
      <TooltipContent<BubbleFigures>
        ref={ref}
        side="bottom"
        align="start"
        sideOffset={0}
        collisionPadding={0}
        className="border-strong pointer-events-none w-[200px] rounded-md border bg-popover px-2.5 py-2 text-xs text-foreground shadow-popover"
        render={(props, { payload }) => (
          <div {...props} aria-label={payload && `${payload.code} figures`} />
        )}
      >
        {({ payload }) =>
          payload && (
            <TipFigures
              figures={payload}
              view={view}
              name={names.get(payload.code)}
              sectors={sectors}
            />
          )
        }
      </TooltipContent>
    </Tooltip>
  )
}

// Its code and day change, its company and sector, then its figures.
function TipFigures({
  figures,
  view,
  name,
  sectors,
}: {
  figures: BubbleFigures
  view: BubbleView
  name: string | undefined
  sectors: SectorLookup
}) {
  const sector = Effect.runSync(sectorOf(sectors, figures.code))
  return (
    <>
      <div className="flex items-baseline justify-between gap-2 text-[13px] font-extrabold">
        <span>{figures.code}</span>
        <Delta value={figures.dayChange} />
      </div>
      <div className="mb-1 truncate text-muted-foreground">
        {name === undefined || name === "" ? sector : `${name} · ${sector}`}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3">
        {Effect.runSync(figureRows(figures, view, shownChange)).map(
          ([term, value, toned]) => (
            <div key={term} className="contents">
              <dt className="text-muted-foreground">{term}</dt>
              <dd
                className={cn(
                  "num text-right",
                  toned === undefined
                    ? undefined
                    : Effect.runSync(directionTone(toned))
                )}
              >
                {value}
              </dd>
            </div>
          )
        )}
      </dl>
    </>
  )
}
