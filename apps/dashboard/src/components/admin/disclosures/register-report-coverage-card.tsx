// The register-report coverage (../../../server/register-reports/coverage.ts):
// a fold per period, its counts on its line and its companies inside. Closed
// folds sit in columns on a wide screen; an open one takes the whole width.
import { IconChevronRight } from "@tabler/icons-react"
import { cn } from "@workspace/ui/lib/utils"
import { DateTime, Effect } from "effect"
import { type ReactNode, useId } from "react"

import { ArchiveCard } from "@/components/admin/archive/archive-card"
import { plain } from "@/lib/format"
import type { Month } from "@/domain/holdings"
import type { Company, CoveredPeriod } from "@/server/register-reports/coverage"

const MONTH = DateTime.formatIntl(
  new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
)

// October 2026
const monthName = (period: Month) =>
  Effect.sync(() => MONTH(DateTime.makeUnsafe(`${period}-01T00:00:00Z`)))

function Count({
  value,
  label,
  tone,
}: {
  // Null when it isn't known.
  value: number | null
  label: string
  tone?: string
}) {
  return (
    <span className="whitespace-nowrap">
      <b
        className={cn(
          "font-data font-semibold tabular-nums",
          value === 0 && "text-muted-foreground",
          value !== null && value > 0 && tone
        )}
      >
        {value === null ? "?" : Effect.runSync(plain(value))}
      </b>{" "}
      <span className="text-secondary-text">{label}</span>
    </span>
  )
}

// Up to a thousand codes, in columns where there is room.
function Companies({ codes }: { codes: ReadonlyArray<Company> }) {
  return (
    <p className="font-data columns-[26rem] gap-8 text-xs leading-5 [overflow-wrap:anywhere]">
      {codes.join(", ")}
    </p>
  )
}

// One of an open period's lists, named by its heading.
function List({
  title,
  wide = false,
  children,
}: {
  title: string
  // Whether it takes a row of its own until three lists fit in one.
  wide?: boolean
  children: ReactNode
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className={cn(
        "flex min-w-0 flex-col gap-1.5",
        wide && "@4xl:col-span-2 @7xl:col-span-1"
      )}
    >
      <h3 id={id} className="text-[13px] leading-5 font-semibold">
        {title}
      </h3>
      {children}
    </section>
  )
}

function Period({ covered }: { covered: CoveredPeriod }) {
  const { period, listed, parsed, failed, missing } = covered
  const failedCount = failed.reduce(
    (sum, { companies }) => sum + companies.length,
    0
  )
  return (
    <details className="group border-strong min-w-0 rounded-sm border open:col-span-full">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1 rounded-sm px-4 py-3 text-[13px] leading-5 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <span className="flex w-full grow items-center gap-2 text-sm font-semibold sm:w-auto sm:min-w-36">
          <IconChevronRight
            aria-hidden
            className="text-secondary-text size-4 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
            stroke={1.75}
          />
          {Effect.runSync(monthName(period))}
        </span>
        <Count value={parsed.length} label="parsed" />
        <Count value={failedCount} label="failed" tone="text-down" />
        <Count
          value={missing?.length ?? null}
          label="missing"
          tone="text-warning"
        />
      </summary>
      <div className="grid items-start gap-x-8 gap-y-5 border-t border-border px-4 py-4 @4xl:grid-cols-2 @7xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)]">
        <List title={`Failed (${Effect.runSync(plain(failedCount))})`}>
          {failed.length === 0 ? (
            <p className="text-secondary-text text-[13px]">None.</p>
          ) : (
            <ul className="flex flex-col gap-2 text-[13px] leading-5">
              {failed.map(({ message, periodUnread, companies }) => (
                <li key={`${message}${periodUnread}`}>
                  {message}
                  {periodUnread &&
                    " (the month wasn't read, so it counts in the one before its publish day's)"}
                  : <Companies codes={companies} />
                </li>
              ))}
            </ul>
          )}
        </List>
        {missing === null || listed === null ? (
          <List title="Missing (not known)">
            <p className="text-secondary-text text-[13px] leading-5 text-pretty">
              The stocks listed in {Effect.runSync(monthName(period))} aren't
              known until its investor-classification report is parsed.
            </p>
          </List>
        ) : (
          <List
            title={`Missing (${Effect.runSync(plain(missing.length))} of ${Effect.runSync(plain(listed))} listed)`}
          >
            {missing.length === 0 ? (
              <p className="text-secondary-text text-[13px]">None.</p>
            ) : (
              <Companies codes={missing} />
            )}
          </List>
        )}
        <List wide title={`Parsed (${Effect.runSync(plain(parsed.length))})`}>
          {parsed.length === 0 ? (
            <p className="text-secondary-text text-[13px]">None.</p>
          ) : (
            <Companies codes={parsed} />
          )}
        </List>
      </div>
    </details>
  )
}

/**
 * Each period's register reports, newest first: how many companies' are
 * parsed, failed and missing, and which.
 */
export function RegisterReportCoverageCard({
  coverage,
}: {
  coverage: ReadonlyArray<CoveredPeriod>
}) {
  return (
    <ArchiveCard title="Register reports by month" aside={null}>
      <p className="text-secondary-text max-w-[75ch] text-[13px] leading-5 text-pretty">
        Each month's register reports, by the month they report. A company is
        missing when the month's investor-classification report lists its stock
        and no run has read its report. Companies have until about the 10th of
        the next month to file.
      </p>
      <div className="@container">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,28rem),1fr))] items-start gap-3">
          {coverage.map((covered) => (
            <Period key={covered.period} covered={covered} />
          ))}
        </div>
      </div>
    </ArchiveCard>
  )
}
