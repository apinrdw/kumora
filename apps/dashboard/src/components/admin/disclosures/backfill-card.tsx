import {
  Progress,
  ProgressIndicator,
  ProgressTrack,
} from "@ui-sdk/react/progress"
import { Effect } from "effect"

import { ArchiveCard } from "@/components/admin/archive/archive-card"
import { count } from "@/lib/format"
import type { DisclosureCoverage } from "@/server/disclosures/coverage"
import { RECENT_DAYS } from "@/server/disclosures/disclosure-day"

/** How far the backfill is; nothing once it is done. */
export function DisclosureBackfillCard({
  coverage: { complete, backfillLeft },
}: {
  coverage: DisclosureCoverage
}) {
  if (backfillLeft === 0) return null
  const older = Effect.runSync(
    count(complete + backfillLeft, "older day", "older days")
  )
  return (
    <ArchiveCard
      title="Backfill"
      aside={
        <span className="num text-secondary-text text-[13px]">
          {complete} of {older} complete
        </span>
      }
    >
      <Progress
        aria-label="Older days complete"
        value={complete}
        max={complete + backfillLeft}
        className="w-full max-w-none"
      >
        <ProgressTrack className="bg-elevated h-1.5 w-full">
          <ProgressIndicator className="bg-neutral" />
        </ProgressTrack>
      </Progress>
      <p className="text-secondary-text text-[13px] leading-5 text-pretty">
        Each run takes up the newest incomplete days before the last{" "}
        {RECENT_DAYS}.
      </p>
    </ArchiveCard>
  )
}
