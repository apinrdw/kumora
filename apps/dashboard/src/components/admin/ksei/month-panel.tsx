// The months wall's panel: both KSEI report kinds of the selected month.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { type ReactNode, useId } from "react"

import { Detail, DetailList } from "@/components/admin/archive/detail-list"
import {
  ParseLagDetails,
  shortSha,
} from "@/components/admin/archive/parse-coverage-card"
import { byteSize, datedTime } from "@/lib/format"
import type { ParseCoverageMonth } from "@/server/holdings/parse-coverage"
import type {
  AbsentMonth,
  CoverageMonth,
  HeldMonth,
  KseiMonth,
} from "@/server/ksei/coverage"
import { KIND_LABEL, KseiReportKind } from "@/server/ksei/kind"

import { MONTH_STATE, monthName } from "./wall-marks"

/** The latest Deep backfill that ended with its finds. */
export type DeepBackfill = { readonly finishedAt: string | null } | undefined

function Data({ children }: { children: ReactNode }) {
  return (
    <span className="font-data text-xs [overflow-wrap:anywhere]">
      {children}
    </span>
  )
}

// The period ends a month's held reports bear, each once, and whose each is
// should they differ.
const periodEnds = Effect.fnUntraced(function* ({ kinds }: CoverageMonth) {
  const held = KseiReportKind.literals.flatMap((kind) => {
    const month = kinds[kind]
    return "versions" in month ? [{ kind, date: month.versions[0].date }] : []
  })
  const [first, second] = held
  if (first === undefined) return null
  return second === undefined || first.date === second.date
    ? `Period end ${first.date}`
    : `Period ends ${held.map(({ kind, date }) => `${date} (${KIND_LABEL[kind]})`).join(", ")}`
})

function ParseDetails(month: ParseCoverageMonth) {
  const { parsed } = month
  return (
    <>
      {parsed === null ? (
        <Detail label="Parsed">Not yet</Detail>
      ) : (
        <>
          <Detail label="Parsed from">
            <Data>{Effect.runSync(shortSha(parsed.sha256))}</Data>
          </Detail>
          <Detail label="Parser version">
            <span className="num">{parsed.parserVersion}</span>
          </Detail>
          <Detail label="Parsed at">
            <span className="num">
              {Effect.runSync(datedTime(parsed.parsedAt))}
            </span>
          </Detail>
          <Detail label="Stocks">
            <span className="num">{parsed.stockCount}</span>
          </Detail>
        </>
      )}
      <ParseLagDetails {...month} />
    </>
  )
}

function Versions({
  label,
  versions,
}: {
  label: string
  versions: HeldMonth["versions"]
}) {
  const [{ date: newest }] = versions
  return (
    <ul aria-label={`${label} versions`} className="flex flex-col gap-1">
      {versions.map(({ date, sha256, archivedAt, bytes }) => (
        <li
          key={`${date} ${sha256}`}
          className="flex flex-wrap items-baseline gap-x-2"
        >
          <span className="num">{Effect.runSync(datedTime(archivedAt))}</span>
          <Data>{Effect.runSync(shortSha(sha256))}</Data>
          <span className="num text-secondary-text">
            {Effect.runSync(byteSize(bytes))}
          </span>
          {date !== newest && (
            <span className="num text-secondary-text">period end {date}</span>
          )}
        </li>
      ))}
    </ul>
  )
}

function HeldDetails({
  label,
  month: { versions, parse },
}: {
  label: string
  month: HeldMonth
}) {
  return (
    <DetailList>
      <Detail label={versions.length === 1 ? "Archived" : "Versions"}>
        <Versions label={label} versions={versions} />
      </Detail>
      <Detail label="Archive key">
        <Data>{versions[0].key}</Data>
      </Detail>
      {parse !== null && <ParseDetails {...parse} />}
    </DetailList>
  )
}

function NotArchivedYet({ deadline }: { deadline: string }) {
  return (
    <p>
      Due by the archive run at{" "}
      <span className="num">{Effect.runSync(datedTime(deadline))}</span>.
    </p>
  )
}

function Late({ deadline }: { deadline: string }) {
  return (
    <p>
      It was due by the archive run at{" "}
      <span className="num">{Effect.runSync(datedTime(deadline))}</span>. A run
      since read KSEI&apos;s list, and the archive still lacks it.
    </p>
  )
}

function NotFound({ deep }: { deep: DeepBackfill }) {
  const ended = deep?.finishedAt
  return (
    <p>
      The Deep backfill
      {ended && (
        <>
          {" "}
          that ended{" "}
          <span className="num">{Effect.runSync(datedTime(ended))}</span>
        </>
      )}{" "}
      looked for it, and KSEI had no file.
    </p>
  )
}

function NeverLookedFor({
  probeFailure,
  deep,
}: {
  probeFailure: string | null
  deep: DeepBackfill
}) {
  if (probeFailure === null)
    return (
      <p>
        KSEI no longer lists it, and{" "}
        {deep === undefined
          ? "no Deep backfill has looked for it."
          : "the last Deep backfill didn't look for it."}
      </p>
    )
  return (
    <>
      <p>The last Deep backfill&apos;s probe of its year failed:</p>
      <p className="mt-1">
        <Data>{probeFailure}</Data>
      </p>
    </>
  )
}

// Why the archive lacks the month.
function AbsentDetails({
  month,
  deep,
}: {
  month: AbsentMonth
  deep: DeepBackfill
}) {
  switch (month.state) {
    case "not-archived-yet":
      return <NotArchivedYet deadline={month.deadline} />
    case "late":
      return <Late deadline={month.deadline} />
    case "not-found":
      return <NotFound deep={deep} />
    case "never-looked-for":
      return <NeverLookedFor probeFailure={month.probeFailure} deep={deep} />
  }
}

function KindMonth({
  kind,
  month,
  deep,
}: {
  kind: KseiReportKind
  month: KseiMonth
  deep: DeepBackfill
}) {
  const id = useId()
  const { label, className, Icon } = MONTH_STATE[month.state]
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col gap-2 border-t border-border pt-3 text-[13px] leading-5"
    >
      <h4
        id={id}
        className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm leading-[22px] font-semibold"
      >
        {KIND_LABEL[kind]}
        <span className="text-secondary-text inline-flex items-center gap-1.5 text-[13px] leading-5 font-normal">
          <span
            aria-hidden
            className={cn(
              "flex size-[18px] items-center justify-center rounded-[3px] border",
              className
            )}
          >
            {Icon && <Icon className="size-3" stroke={2.5} />}
          </span>
          {label}
        </span>
      </h4>
      {"versions" in month ? (
        <HeldDetails label={KIND_LABEL[kind]} month={month} />
      ) : (
        <div className="text-secondary-text text-pretty">
          <AbsentDetails month={month} deep={deep} />
        </div>
      )}
    </section>
  )
}

export function MonthPanel({
  month,
  deep,
}: {
  month: CoverageMonth
  deep: DeepBackfill
}) {
  const id = useId()
  const ends = Effect.runSync(periodEnds(month))
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3 p-4">
      <header>
        <h3 id={id} className="text-[15px] leading-[22px] font-semibold">
          {Effect.runSync(monthName(month.month))}
        </h3>
        {ends !== null && (
          <p className="num text-secondary-text text-[13px] leading-5">
            {ends}
          </p>
        )}
      </header>
      <div className="grid gap-x-8 gap-y-4 min-[3200px]:grid-cols-2">
        {KseiReportKind.literals.map((kind) => (
          <KindMonth
            key={kind}
            kind={kind}
            month={month.kinds[kind]}
            deep={deep}
          />
        ))}
      </div>
    </section>
  )
}
