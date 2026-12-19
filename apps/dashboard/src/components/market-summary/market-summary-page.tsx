import { Effect } from "effect"

import { KEmptyState } from "@/components/k/empty-state"
import { dayLabel } from "@/lib/format"
import type { MarketSummary } from "@/lib/market-summary"

import { BreadthSection } from "./breadth-section"
import { ForeignFlowSection } from "./foreign-flow-section"
import { GainersAndLosersSections } from "./gainers-and-losers-sections"
import { IhsgSection } from "./ihsg-section"
import { MostActiveSection } from "./most-active-section"
import { PartialDayBanner } from "./partial-day-banner"
import { SectorsSection } from "./sectors-section"
import { TopBrokersSection } from "./top-brokers-section"
import { useRecordedSummary } from "./use-recorded-summary"

/**
 * Market Summary: the latest sealed trading day, its parts in columns that
 * use a wide screen's width and stacked on a phone. Each part is a section
 * of its own in the grid; a part that needs room passes `wide`.
 */
export function MarketSummaryPage({ summary }: { summary: MarketSummary }) {
  const recorded = useRecordedSummary(
    summary._tag === "Day" ? summary.day : undefined
  )
  return (
    <div className="flex min-w-0 flex-col gap-4">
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
        <div className="grid min-w-0 gap-4 min-[48rem]:grid-cols-2 min-[100rem]:grid-cols-3 min-[160rem]:grid-cols-4">
          <PartialDayBanner gaps={recorded.gaps} />
          <IhsgSection part={summary.parts.ihsg} line={recorded.ihsg} />
          <BreadthSection part={summary.parts.breadth} />
          <GainersAndLosersSections part={summary.parts.gainersAndLosers} />
          <MostActiveSection part={summary.parts.mostActive} />
          <SectorsSection part={summary.parts.sectors} />
          <ForeignFlowSection part={summary.parts.foreignFlow} />
          <TopBrokersSection part={summary.parts.topBrokers} />
        </div>
      )}
    </div>
  )
}
