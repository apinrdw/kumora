// A register report the panel's rows are from: its month and publish day, and
// its PDF on IDX's site.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { kFocus } from "@/components/k/styles"
import type { OwnerSection } from "@/lib/investor-harbor-owners"
import { dayDateLabel, monthLabel } from "@/lib/stock-page-display"

type Report = Pick<OwnerSection, "period" | "published" | "url">

// "<Month>'s register report, published <day>": what any line of the panel
// names a report by.
export const reportSource = Effect.fnUntraced(function* ({
  period,
  published,
}: Report) {
  return `${yield* monthLabel(period)}'s register report, published ${yield* dayDateLabel(published)}`
})

export function ReportLine({
  report,
  label,
}: {
  report: Report
  // The link's accessible name, where several are listed.
  label?: string
}) {
  return (
    <>
      {Effect.runSync(reportSource(report))}
      {" · "}
      <a
        href={report.url}
        target="_blank"
        rel="noreferrer"
        aria-label={label}
        className={cn("text-info", kFocus)}
      >
        PDF on IDX's site
      </a>
    </>
  )
}
