// The ownership-change coverage
// (../../../server/ownership-changes/coverage.ts): how many the current
// parser version parsed, failed or hasn't read, and which don't add up or
// failed.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { type ReactNode, useId } from "react"

import { ArchiveCard } from "@/components/admin/archive/archive-card"
import { plain } from "@/lib/format"
import type { OwnershipChangeCoverage } from "@/server/ownership-changes/coverage"

function Count({
  value,
  label,
  tone,
}: {
  value: number
  label: string
  tone?: string
}) {
  return (
    <span className="whitespace-nowrap">
      <b
        className={cn(
          "font-data font-semibold tabular-nums",
          value === 0 ? "text-muted-foreground" : tone
        )}
      >
        {Effect.runSync(plain(value))}
      </b>{" "}
      <span className="text-secondary-text">{label}</span>
    </span>
  )
}

function List({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5">
      <h3 id={id} className="text-[13px] leading-5 font-semibold">
        {title}
      </h3>
      {children}
    </section>
  )
}

const NONE = <p className="text-secondary-text text-[13px]">None.</p>

/** The ownership changes read by rules and Workers AI: counts, and the ones to look at. */
export function OwnershipChangeCoverageCard({
  coverage: {
    parserVersion,
    parsed,
    notAddingUp,
    notAddingUpCount,
    failed,
    failedCount,
    waiting,
  },
}: {
  coverage: OwnershipChangeCoverage
}) {
  return (
    <ArchiveCard title="Ownership changes" aside={null}>
      <p className="text-secondary-text max-w-[75ch] text-[13px] leading-5 text-pretty">
        Read by rules and Workers AI under parser {parserVersion}. One that
        doesn't add up keeps its rows, since a disclosure can itself be wrong.
        Waiting ones are read by the next runs, newest first.
      </p>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] leading-5">
        <Count value={parsed} label="parsed" />
        <Count
          value={notAddingUpCount}
          label="not adding up"
          tone="text-warning"
        />
        <Count value={failedCount} label="failed" tone="text-down" />
        <Count value={waiting} label="waiting" />
      </p>
      <div className="@container">
        <div className="grid items-start gap-x-8 gap-y-5 @4xl:grid-cols-2">
          <List
            title={`Not adding up (${Effect.runSync(plain(notAddingUpCount))})`}
          >
            {notAddingUp.length === 0 ? (
              NONE
            ) : (
              <p className="font-data text-xs leading-5 [overflow-wrap:anywhere]">
                {notAddingUp
                  .map(({ disclosure, stockCode }) => stockCode ?? disclosure)
                  .join(", ")}
              </p>
            )}
          </List>
          <List title={`Failed (${Effect.runSync(plain(failedCount))})`}>
            {failed.length === 0 ? (
              NONE
            ) : (
              <ul className="flex flex-col gap-1 text-[13px] leading-5">
                {failed.map(({ disclosure, stockCode, message }) => (
                  <li key={disclosure}>
                    <span className="font-data">{stockCode ?? disclosure}</span>
                    : {message}
                  </li>
                ))}
              </ul>
            )}
          </List>
        </div>
      </div>
    </ArchiveCard>
  )
}
