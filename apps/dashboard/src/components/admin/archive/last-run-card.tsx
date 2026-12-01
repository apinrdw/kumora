// An archive's last run card and its run button. The archive passes in what
// is its own: the card's title, its counts, its partial-run details and its
// actions.
import {
  IconAlertOctagon,
  IconClock,
  IconPlayerPlay,
  type TablerIcon,
} from "@tabler/icons-react"
import { useHydrated } from "@tanstack/react-router"
import { clientRuntime } from "@workspace/client"
import { loadServerFn } from "@workspace/server/loader"
import { cn } from "@workspace/ui/lib/utils"
import { Effect, Exit } from "effect"
import { type ReactNode, useState } from "react"

import {
  OutcomeLine,
  useAccountAction,
  type Outcome,
} from "@/components/account/account-section"
import { KButton, type KButtonVariant, KDialog } from "@/components/k"
import { orSignInAgain } from "@/components/market-live/sign-in-again"
import { dateTime, duration } from "@/lib/format"
import type { RunBase, RunId } from "@/server/archive/run"
import type { RunView } from "@/server/archive/run-view"

import {
  ArchiveCard,
  ArchiveRow,
  archiveRowNotes,
  archiveRowStats,
  RunStatus,
} from "./archive-card"

// The badge's words, and why the Disclosures page's Try again is disabled
// (components/admin/disclosures/attachment.tsx). Run now's refusal says the
// same in server/admin/ksei.ts, server/admin/shareholding.ts and
// server/admin/disclosures.ts (`runInProgress`, which refuses a Try again
// too).
export const RUN_IN_PROGRESS = "A run is in progress"

/** What a button asks before it starts a run. */
interface RunConfirm {
  readonly title: string
  readonly description: string
  readonly confirmLabel: string
}

/**
 * A button that starts a run with `start`, a server function, disabled while
 * a run is in progress. A Conflict from the server reads as the server
 * words it: a run is in progress, or the archive's runs are still being
 * copied into ArchiveDb. A start after the session ended signs in again.
 * With `confirm`, it asks first. `note` says beside it that a run is in
 * progress; a second button beside the first leaves it to the first. With
 * `keepsFocus`, the run that starts doesn't take the focus.
 */
export function RunArchiveButton({
  inProgress,
  start,
  onStarted,
  icon = IconPlayerPlay,
  variant = "primary",
  confirm,
  note = true,
  keepsFocus = false,
  className,
  children,
}: {
  inProgress: boolean
  start: () => Promise<{ readonly id: RunId }>
  // Told the run's id before the page's data reloads.
  onStarted?: (id: RunId) => void
  icon?: TablerIcon
  variant?: KButtonVariant
  confirm?: RunConfirm
  note?: boolean
  keepsFocus?: boolean
  className?: string
  children: ReactNode
}) {
  const hydrated = useHydrated()
  const [asking, setAsking] = useState(false)
  const { pending, outcome, run } = useAccountAction()
  const started: Effect.Effect<Outcome> = Effect.map(
    Effect.exit(
      Effect.tap(orSignInAgain(loadServerFn(start)), ({ id }) =>
        Effect.sync(() => onStarted?.(id))
      )
    ),
    (exit) =>
      Exit.match(exit, {
        onSuccess: ({ id }) => ({ _tag: "Done", message: `Started ${id}.` }),
        onFailure: (cause) => ({
          _tag: "Failed",
          message:
            cause.reasons.flatMap((reason) =>
              reason._tag === "Fail" && reason.error._tag === "Conflict"
                ? [reason.error.message]
                : []
            )[0] ?? "Couldn't start a run. Try again.",
        }),
      })
  )
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-3">
        {note && inProgress && (
          <span className="text-[13px] text-muted-foreground">
            {RUN_IN_PROGRESS}
          </span>
        )}
        <KButton
          icon={icon}
          variant={variant}
          className={className}
          disabled={!hydrated || inProgress}
          focusableWhenDisabled={keepsFocus && hydrated}
          loading={pending}
          title={inProgress ? RUN_IN_PROGRESS : undefined}
          onClick={() =>
            confirm === undefined
              ? clientRuntime.runFork(run(started))
              : setAsking(true)
          }
        >
          {children}
        </KButton>
      </div>
      <OutcomeLine outcome={outcome} />
      {confirm !== undefined && (
        <KDialog
          open={asking}
          onOpenChange={setAsking}
          kind="warning"
          title={confirm.title}
          description={confirm.description}
          confirmLabel={confirm.confirmLabel}
          cancelLabel="Cancel"
          onConfirm={() => {
            setAsking(false)
            clientRuntime.runFork(run(started))
          }}
        />
      )}
    </div>
  )
}

function Schedule({ schedule }: { schedule: ArchiveSchedule }) {
  return (
    <p className="text-secondary-text flex items-center gap-2 text-[13px] leading-5">
      <IconClock aria-hidden className="size-4 shrink-0" stroke={1.75} />
      <span>
        Production runs at {schedule.times}. Next:{" "}
        {Effect.runSync(dateTime(schedule.nextRun))}.
      </span>
    </p>
  )
}

const STAT_TONE = {
  warning: "text-warning",
  down: "text-down",
} as const satisfies Record<NonNullable<RunStat["tone"]>, string>

function Stat({ value, label, tone }: RunStat) {
  return (
    <div className="flex flex-col-reverse justify-end gap-0.5">
      <dt className="text-secondary-text text-[13px]">{label}</dt>
      <dd
        className={cn(
          "font-data text-xl leading-7 font-semibold tabular-nums",
          value === 0 && "text-muted-foreground",
          value > 0 && tone !== undefined && STAT_TONE[tone]
        )}
      >
        {value}
      </dd>
    </div>
  )
}

function RunFailed({ error }: { error: string | null }) {
  return (
    <div
      role="alert"
      className="border-down/40 bg-down/10 flex gap-3 rounded-sm border px-4 py-3 text-sm leading-5 [overflow-wrap:anywhere]"
    >
      <IconAlertOctagon
        aria-hidden
        className="text-down mt-0.5 size-4 shrink-0"
        stroke={1.75}
      />
      <div className="flex flex-col gap-1">
        <p>
          <b className="font-semibold">Run failed:</b>{" "}
          {error ?? "no error was recorded"}
        </p>
        <p className="text-secondary-text">The next run will try again.</p>
      </div>
    </div>
  )
}

// The counts every archive's run shows first.
export const archiveRunStats = (result: {
  readonly reportsAdded: number
  readonly newVersions: number
  readonly reportsChecked: number
  readonly notStored: ReadonlyArray<string>
}): Effect.Effect<Array<RunStat>> =>
  Effect.succeed([
    { value: result.reportsAdded, label: "Reports added" },
    { value: result.newVersions, label: "New versions" },
    { value: result.reportsChecked, label: "Reports checked" },
    { value: result.notStored.length, label: "Not stored", tone: "warning" },
  ])

export interface RunStat {
  readonly label: string
  readonly value: number
  // How the count reads when above 0: a count of what went wrong.
  readonly tone?: "warning" | "down"
}

// When Production's cron runs, as "13:00 and 20:00 WIB". `nextRun` is an ISO
// instant.
export interface ArchiveSchedule {
  readonly times: string
  readonly nextRun: string
}

/** How an archive's last run is framed: its own card, or a ledger row. */
export type RunFrame = "card" | "row"

// When the run started, how long it took or has run, its id, and a running
// run's Workflow status.
function RunMeta({
  run: { result, workflowStatus },
  now,
}: {
  run: RunView<RunBase>
  now: string
}) {
  const running = result.outcome === "running"
  const since = Date.parse(result.startedAt)
  return (
    <p className="text-secondary-text flex flex-wrap gap-x-2 text-[13px]">
      <span>Started {Effect.runSync(dateTime(result.startedAt))}</span>
      {result.finishedAt !== null && (
        <span>
          · took{" "}
          {Effect.runSync(duration(Date.parse(result.finishedAt) - since))}
        </span>
      )}
      {running && (
        <span>
          · running for {Effect.runSync(duration(Date.parse(now) - since))}
        </span>
      )}
      <span>
        · <span className="font-data text-xs">{result.id}</span>
      </span>
      {running && workflowStatus !== null && (
        <span>· Workflow {workflowStatus}</span>
      )}
    </p>
  )
}

/**
 * An archive's last run, or the empty state before any, with its actions.
 * `stats` and `details` describe the last run: `details` shows below the
 * counts, after the error of a run that failed. `frame` sets whether it is
 * its own card or a row of an ArchiveLedger.
 */
export function ArchiveLastRunCard({
  title,
  emptyMessage,
  lastRun,
  now,
  stats,
  details,
  actions,
  schedule,
  frame = "card",
}: {
  title: ReactNode
  emptyMessage: string
  lastRun: RunView<RunBase> | undefined
  // When the page read the run, for a running run's time so far.
  now: string
  stats: ReadonlyArray<RunStat>
  details: ReactNode
  actions: ReactNode
  schedule: ArchiveSchedule
  frame?: RunFrame
}) {
  const result = lastRun?.result
  const heading =
    result === undefined ? (
      title
    ) : (
      <>
        {title}
        <RunStatus outcome={result.outcome} />
      </>
    )
  const empty = (
    <p className="text-secondary-text text-[13px]">{emptyMessage}</p>
  )
  const statList = (className: string) => (
    <dl className={className}>
      {stats.map((stat) => (
        <Stat key={stat.label} {...stat} />
      ))}
    </dl>
  )
  const notes =
    result === undefined ? null : (
      <>
        {result.outcome === "failed" && <RunFailed error={result.error} />}
        {details}
      </>
    )
  if (frame === "row")
    return (
      <ArchiveRow
        title={heading}
        meta={
          <>
            {lastRun === undefined ? (
              empty
            ) : (
              <RunMeta run={lastRun} now={now} />
            )}
            <Schedule schedule={schedule} />
          </>
        }
        stats={lastRun === undefined ? null : statList(archiveRowStats)}
        aside={actions}
      >
        {notes !== null && <div className={archiveRowNotes}>{notes}</div>}
      </ArchiveRow>
    )
  if (lastRun === undefined)
    return (
      <ArchiveCard title={title} aside={actions}>
        <p className="text-secondary-text border-strong rounded-sm border border-dashed px-4 py-6 text-center text-sm leading-5 text-pretty">
          {emptyMessage}
        </p>
        <Schedule schedule={schedule} />
      </ArchiveCard>
    )
  return (
    <ArchiveCard title={heading} aside={actions}>
      <RunMeta run={lastRun} now={now} />
      {/* Ruled above and below, one column per count from sm, divided by
          hairlines; two columns on a phone. Not a box, so a count is never
          three boxes deep. */}
      {statList(
        "grid grid-cols-2 gap-4 border-y border-border py-4 sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none sm:gap-x-0 sm:divide-x sm:divide-border sm:[&>div]:px-4 sm:[&>div:first-child]:pl-0"
      )}
      {notes}
      <Schedule schedule={schedule} />
    </ArchiveCard>
  )
}
