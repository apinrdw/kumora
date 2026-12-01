// The Shareholding archive page's footer line: what the archive holds in all.
import { Effect } from "effect"

import { byteSize, count } from "@/lib/format"
import type { ArchiveTotals } from "@/server/shareholding/totals"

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
