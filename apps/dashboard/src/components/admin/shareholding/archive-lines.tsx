// The Shareholding archive page's one-line notes: when Production next runs
// each job, and what the archive holds in all.
import { Effect } from "effect"

import { byteSize, count, dateTime } from "@/lib/format"
import type { ArchiveTotals } from "@/server/shareholding/totals"

/** When Production's schedule next starts each job. */
export function NextRuns({
  nextRun,
  nextParseRun,
  nextSectorRun,
}: {
  // ISO instants.
  nextRun: string
  nextParseRun: string
  nextSectorRun: string
}) {
  return (
    <p className="num text-[13px] text-muted-foreground">
      Production runs next: archive run {Effect.runSync(dateTime(nextRun))},
      parse runs {Effect.runSync(dateTime(nextParseRun))}, sectors{" "}
      {Effect.runSync(dateTime(nextSectorRun))}.
    </p>
  )
}

/** The archive's reports and size, and its reports of an unknown kind. */
export function ArchiveHolds({ totals }: { totals: ArchiveTotals }) {
  const { reports, bytes, other } = totals
  return (
    <p className="num text-[13px] text-muted-foreground">
      {reports === 0
        ? "No shareholding report is archived yet."
        : `The archive holds ${Effect.runSync(count(reports, "report", "reports"))}, ${Effect.runSync(byteSize(bytes))}.`}
      {other > 0 &&
        ` ${Effect.runSync(count(other, "report is", "reports are"))} under Other.`}
    </p>
  )
}
