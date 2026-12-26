import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { KEmptyState } from "@/components/k/empty-state"
import { kCard } from "@/components/k/styles"
import { dayLabel } from "@/lib/format"
import { dayInWords, type MarketSummary } from "@/lib/market-summary"

import { BreadthSection } from "./breadth-section"
import { LinkedCodes } from "./code-link"
import { ForeignFlowSection } from "./foreign-flow-section"
import { GainersAndLosersSections } from "./gainers-and-losers-sections"
import { IhsgSection } from "./ihsg-section"
import { MostActiveSection } from "./most-active-section"
import { PartialDayBanner } from "./partial-day-banner"
import { SectorsSection } from "./sectors-section"
import { TopBrokersSection } from "./top-brokers-section"
import { useRecordedSummary } from "./use-recorded-summary"

type Day = Extract<MarketSummary, { _tag: "Day" }>

// From 160rem the page is as tall as the screen under the header, and its
// lists scroll inside their panels; a short screen scrolls to a least height.
const SCREEN =
  "min-[160rem]:h-[max(74rem,calc(100dvh-var(--header-h)-var(--banner-h,0px)-3rem))] min-[200rem]:h-[max(58rem,calc(100dvh-var(--header-h)-var(--banner-h,0px)-3rem))]"

// Two rows of panels at 160rem; at 200rem one row of six columns under the
// sentence, the first column holding the move over its sectors.
const GRID =
  "grid min-w-0 gap-4 min-[48rem]:grid-cols-2 min-[88rem]:grid-cols-12 min-[160rem]:min-h-0 min-[160rem]:flex-1 min-[160rem]:grid-rows-[minmax(0,1.12fr)_minmax(0,1fr)] min-[200rem]:grid-cols-[minmax(0,1.3fr)_minmax(0,1.1fr)_minmax(0,.85fr)_minmax(0,.85fr)_minmax(0,.95fr)_minmax(0,1.15fr)] min-[200rem]:grid-rows-[auto_minmax(0,1fr)_auto]"

// A panel as tall as the six columns' row.
const COLUMN =
  "min-[200rem]:col-span-1 min-[200rem]:row-span-2 min-[200rem]:row-start-2"

// A card of its own at 200rem, where the lead panel around it dissolves.
const OWN_CARD =
  "min-[200rem]:rounded-md min-[200rem]:border min-[200rem]:border-border min-[200rem]:bg-surface min-[200rem]:p-4"

/**
 * The day in words, then the move (IHSG and Breadth) beside the money (Foreign
 * flow), in one panel that leads the page. At 200rem the panel dissolves into
 * the page's grid.
 */
function LeadPanel({
  day: { totalValue, parts },
  line,
}: {
  day: Day
  line: ReturnType<typeof useRecordedSummary>["ihsg"]
}) {
  return (
    <div
      className={cn(
        kCard,
        "col-span-full flex min-h-0 min-w-0 flex-col gap-4 min-[48rem]:p-5 min-[160rem]:col-span-6 min-[200rem]:contents"
      )}
    >
      <p className="max-w-[74ch] text-[18px] leading-7 font-medium text-pretty min-[200rem]:col-span-full min-[200rem]:max-w-none">
        {Effect.runSync(dayInWords(totalValue, parts))}
      </p>
      <div className="grid min-h-0 min-w-0 flex-1 gap-8 min-[64rem]:grid-cols-2 min-[160rem]:grid-rows-[minmax(0,1fr)] min-[200rem]:contents">
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-col gap-3 min-[200rem]:col-start-1 min-[200rem]:row-start-2",
            OWN_CARD
          )}
        >
          <IhsgSection part={parts.ihsg} line={line} />
          <BreadthSection part={parts.breadth} />
        </div>
        <div className={cn("min-h-0 min-w-0", COLUMN, OWN_CARD)}>
          <ForeignFlowSection part={parts.foreignFlow} />
        </div>
      </div>
    </div>
  )
}

/**
 * Market Summary: the latest sealed trading day, how the market moved and then
 * who moved it. A lead panel says both, over the lists of codes, sectors and
 * brokers behind them; pointing at a code lights it in every list.
 */
export function MarketSummaryPage({ summary }: { summary: MarketSummary }) {
  const recorded = useRecordedSummary(
    summary._tag === "Day" ? summary.day : undefined
  )
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-4",
        summary._tag === "Day" && SCREEN
      )}
    >
      <header className="flex min-w-0 flex-col gap-1.5">
        <h1 className="text-[24px] leading-8 font-bold tracking-tight">
          Market Summary
        </h1>
        {summary._tag === "Day" && (
          <p className="text-[13px] text-muted-foreground">
            <span className="font-medium text-foreground">
              {Effect.runSync(dayLabel(summary.day))}
            </span>
            {", the latest sealed trading day."}
            {summary.todayPending &&
              " Today's summary appears after the close."}
          </p>
        )}
      </header>
      {summary._tag === "NoDayClose" ? (
        <KEmptyState
          kind="no-data"
          title="The first summary comes after the next close."
          description="Market Summary sums up a trading day once it seals at 17:00 WIB."
        />
      ) : (
        <>
          <PartialDayBanner gaps={recorded.gaps} />
          <LinkedCodes className={GRID}>
            <LeadPanel day={summary} line={recorded.ihsg} />
            <GainersAndLosersSections
              part={summary.parts.gainersAndLosers}
              foreign={summary.parts.foreignFlow}
              className={cn(
                "min-[88rem]:col-span-4 min-[160rem]:col-span-3",
                COLUMN
              )}
            />
            <MostActiveSection
              part={summary.parts.mostActive}
              foreign={summary.parts.foreignFlow}
              className={cn("col-span-full min-[88rem]:col-span-4", COLUMN)}
            />
            <SectorsSection
              part={summary.parts.sectors}
              className="col-span-full min-[88rem]:col-span-6 min-[160rem]:col-span-4 min-[200rem]:col-span-1 min-[200rem]:col-start-1 min-[200rem]:row-start-3"
            />
            <TopBrokersSection
              part={summary.parts.topBrokers}
              className={cn(
                "col-span-full min-[88rem]:col-span-6 min-[160rem]:col-span-4",
                COLUMN
              )}
            />
          </LinkedCodes>
        </>
      )}
    </div>
  )
}
