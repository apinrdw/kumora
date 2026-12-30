// The months wall's panel: both KSEI report kinds of the selected month. Its
// 3200px breakpoint is the wall's (months-wall.tsx) and the page's (COLUMNS,
// routes/_app/admin/ksei.tsx) too: change them together.
import { loadServerFn } from "@workspace/server/loader"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { type ReactNode, useId } from "react"

import { Detail, DetailList } from "@/components/admin/archive/detail-list"
import {
  ParseLagDetails,
  shortSha,
} from "@/components/admin/archive/parse-coverage-card"
import {
  type CountStocks,
  StocksParsed,
} from "@/components/admin/archive/stocks-parsed"
import { BoundedRows } from "@/components/k/bounded-rows"
import { byteSize, datedTime } from "@/lib/format"
import { kseiStocksParsedFn } from "@/server/admin/ksei.functions"
import type { ParseCoverageMonth } from "@/server/holdings/parse-coverage"
import type {
  AbsentMonth,
  CoverageMonth,
  HeldMonth,
  KseiMonth,
} from "@/server/ksei/coverage"
import { heldOrAbsent } from "@/server/ksei/coverage-months"
import { KIND_LABEL, KseiReportKind } from "@/server/ksei/kind"
import type { KseiRunResult } from "@/server/ksei/run-result"

import { MONTH_STATE, monthName } from "./wall-marks"

const countStocks: CountStocks = (date) =>
  loadServerFn(() => kseiStocksParsedFn({ data: { date } }))

/** The latest Deep backfill that ended with its finds. */
export type DeepBackfill = Pick<KseiRunResult, "finishedAt"> | undefined

function DataFace({ children }: { children: ReactNode }) {
  return (
    <span className="font-data text-xs [overflow-wrap:anywhere]">
      {children}
    </span>
  )
}

// The period ends a month's held reports bear, each once, and whose each is
// should they differ.
const periodEnds = Effect.fnUntraced(function* ({ kinds }: CoverageMonth) {
  const held = (yield* Effect.forEach(
    KseiReportKind.literals,
    Effect.fnUntraced(function* (kind) {
      const month = yield* heldOrAbsent(kinds[kind])
      // A Securities holdings month's report is its latest non-empty one.
      return month.held === null
        ? []
        : [
            {
              kind,
              date: month.held.parse?.date ?? month.held.versions[0].date,
            },
          ]
    })
  )).flat()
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
      {month.state === "empty" ? (
        <Detail label="Parsed">Nothing: it holds no equity</Detail>
      ) : parsed === null ? (
        <Detail label="Parsed">Not yet</Detail>
      ) : (
        <>
          <Detail label="Parsed from">
            <DataFace>{Effect.runSync(shortSha(parsed.sha256))}</DataFace>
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
            <StocksParsed
              date={month.date}
              parsedAt={parsed.parsedAt}
              count={countStocks}
            />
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
      {/* Decision: a page renders a list of stored rows through BoundedRows
          (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
      <BoundedRows rows={versions}>
        {({ date, sha256, archivedAt, bytes }) => (
          <li
            key={`${date} ${sha256}`}
            className="flex flex-wrap items-baseline gap-x-2"
          >
            <span className="num">{Effect.runSync(datedTime(archivedAt))}</span>
            <DataFace>{Effect.runSync(shortSha(sha256))}</DataFace>
            <span className="num text-secondary-text">
              {Effect.runSync(byteSize(bytes))}
            </span>
            {date !== newest && (
              <span className="num text-secondary-text">period end {date}</span>
            )}
          </li>
        )}
      </BoundedRows>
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
        <DataFace>{versions[0].key}</DataFace>
      </Detail>
      {parse !== null && <ParseDetails {...parse} />}
    </DetailList>
  )
}

// Why a month whose every report is empty has no report.
function EmptyMonth({
  lookedForAgain,
  deep,
}: {
  lookedForAgain: boolean
  deep: DeepBackfill
}) {
  return (
    <p>
      Each report the archive holds of it has no equity in it.{" "}
      {lookedForAgain ? (
        <>
          The <DeepNamed deep={deep} /> looked for another on earlier days, and
          KSEI had none.
        </>
      ) : (
        "The next Deep backfill looks for its report on earlier days."
      )}
    </p>
  )
}

function NotArchivedYet({
  deadline,
  runsSchedule,
}: {
  deadline: string
  runsSchedule: boolean
}) {
  if (!runsSchedule)
    return (
      <p>This stage runs no schedule. Run now stores it if KSEI lists it.</p>
    )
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

// Names `deep` by its end: a later one can have failed before its finds.
function DeepNamed({ deep }: { deep: DeepBackfill }) {
  const ended = deep?.finishedAt
  return (
    <>
      Deep backfill
      {ended && (
        <>
          {" "}
          that ended{" "}
          <span className="num">{Effect.runSync(datedTime(ended))}</span>
        </>
      )}
    </>
  )
}

function NotFound({ deep }: { deep: DeepBackfill }) {
  return (
    <p>
      The <DeepNamed deep={deep} /> looked for it, and KSEI had no file.
    </p>
  )
}

function NeverLookedFor({
  probe,
  deep,
}: {
  probe: Extract<AbsentMonth, { state: "never-looked-for" }>["probe"]
  deep: DeepBackfill
}) {
  // One that failed before its finds can have looked, and recorded nothing.
  if (deep === undefined)
    return (
      <p>
        KSEI no longer lists it, and no Deep backfill has recorded looking for
        it.
      </p>
    )
  const named = <DeepNamed deep={deep} />
  if (probe === null)
    return (
      <p>KSEI no longer lists it, and the {named} didn&apos;t probe for it.</p>
    )
  switch (probe.outcome) {
    case "failed":
      return (
        <>
          <p>The {named} couldn&apos;t probe its year:</p>
          <p className="mt-1">
            <DataFace>{probe.message}</DataFace>
          </p>
        </>
      )
    case "not-stored":
      return (
        <>
          <p>The {named} couldn&apos;t store its file:</p>
          <p className="mt-1">
            <DataFace>{probe.filename}</DataFace>
          </p>
        </>
      )
    case "nothing-stored":
      return <p>The {named} looked for it and stored no file.</p>
  }
}

// Why the archive lacks the month.
function AbsentDetails({
  month,
  deep,
  runsSchedule,
}: {
  month: AbsentMonth
  deep: DeepBackfill
  runsSchedule: boolean
}) {
  switch (month.state) {
    case "not-archived-yet":
      return (
        <NotArchivedYet deadline={month.deadline} runsSchedule={runsSchedule} />
      )
    case "late":
      return <Late deadline={month.deadline} />
    case "not-found":
      return <NotFound deep={deep} />
    case "never-looked-for":
      return <NeverLookedFor probe={month.probe} deep={deep} />
  }
}

function KindMonth({
  kind,
  month,
  deep,
  runsSchedule,
}: {
  kind: KseiReportKind
  month: KseiMonth
  deep: DeepBackfill
  runsSchedule: boolean
}) {
  const id = useId()
  const { label, className, Icon } = MONTH_STATE[month.state]
  const { held, absent } = Effect.runSync(heldOrAbsent(month))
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
      {held?.state === "empty" && (
        <EmptyMonth lookedForAgain={held.lookedForAgain} deep={deep} />
      )}
      {held !== null && <HeldDetails label={KIND_LABEL[kind]} month={held} />}
      {absent !== null && (
        <div className="text-secondary-text text-pretty">
          <AbsentDetails
            month={absent}
            deep={deep}
            runsSchedule={runsSchedule}
          />
        </div>
      )}
    </section>
  )
}

export function MonthPanel({
  month,
  deep,
  runsSchedule,
}: {
  month: CoverageMonth
  deep: DeepBackfill
  // Whether this stage runs the schedule.
  runsSchedule: boolean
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
            runsSchedule={runsSchedule}
          />
        ))}
      </div>
    </section>
  )
}
