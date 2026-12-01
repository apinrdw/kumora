// The Sectors row: the last sector run's outcome, what stock_sector holds,
// and Run now, which runs the sector run inline
// (../../../server/admin/sectors.ts).
import { IconPlayerPlay } from "@tabler/icons-react"
import { useHydrated } from "@tanstack/react-router"
import { clientRuntime } from "@workspace/client"
import { loadServerFn } from "@workspace/server/loader"
import { Effect, Exit } from "effect"
import { useId } from "react"

import {
  OutcomeLine,
  useAccountAction,
  type Outcome,
} from "@/components/account/account-section"
import { StatusMark } from "@/components/admin/archive/archive-card"
import {
  archiveRowGroup,
  ArchiveTableCell,
  ArchiveTableNotes,
  ArchiveTableRow,
  Nothing,
} from "@/components/admin/archive/archive-table"
import {
  InProgressNote,
  QUIET,
  RowActionLabel,
} from "@/components/admin/archive/row-action"
import { RunFailed } from "@/components/admin/archive/last-run-card"
import { Callout, Note } from "@/components/admin/archive/notes"
import { KButton } from "@/components/k"
import { count, dateTime } from "@/lib/format"
import type { LastSectorRun } from "@/server/admin/sectors"
import { runSectorSyncNowFn } from "@/server/admin/sectors.functions"
import type { RecordedSectorRun } from "@/server/sectors/sync"

import { JobName } from "./job-name"

// Up to the 90 % gate's ~94 profiles can be skipped; ten name the cause.
const SKIPPED_SHOWN = 10

const skippedList = (skipped: ReadonlyArray<string>) =>
  skipped.length <= SKIPPED_SHOWN
    ? skipped.join(", ")
    : `${skipped.slice(0, SKIPPED_SHOWN).join(", ")} and ${skipped.length - SKIPPED_SHOWN} more`

const outcomeOf = (run: RecordedSectorRun): Outcome => {
  switch (run._tag) {
    case "Replaced":
      return {
        _tag: "Done",
        message:
          run.skipped.length === 0
            ? `Replaced ${run.rows} rows.`
            : `Replaced ${run.rows} rows, skipping ${skippedList(run.skipped)}.`,
      }
    case "Kept":
      return { _tag: "Failed", message: `Kept the table: ${run.reason}` }
    case "Failed":
      return { _tag: "Failed", message: run.message }
  }
}

const runNow: Effect.Effect<Outcome> = Effect.map(
  Effect.exit(loadServerFn(runSectorSyncNowFn)),
  Exit.match({
    onSuccess: outcomeOf,
    onFailure: () => ({
      _tag: "Failed",
      message: "Couldn't run the sector run. Try again.",
    }),
  })
)

const STATUS = {
  Replaced: { label: "Replaced", className: "text-up" },
  Kept: { label: "Kept the old table", className: "text-warning" },
  Failed: { label: "Failed", className: "text-down" },
} as const satisfies Record<
  RecordedSectorRun["_tag"],
  { label: string; className: string }
>

// Why the last run left the table as it was, under the row.
function Notes({ run, columns }: { run: RecordedSectorRun; columns: number }) {
  if (run._tag === "Replaced") return null
  return (
    <ArchiveTableNotes columns={columns}>
      {run._tag === "Failed" ? (
        <RunFailed error={run.message} />
      ) : (
        <Callout>
          <Note lead="Kept the table:">{run.reason}</Note>
        </Callout>
      )}
    </ArchiveTableNotes>
  )
}

function RunSectorsButton() {
  const hydrated = useHydrated()
  const { pending, outcome, run } = useAccountAction()
  return (
    <div className="flex flex-col items-end gap-1 text-right">
      <KButton
        icon={IconPlayerPlay}
        variant="ghost"
        className={QUIET}
        disabled={!hydrated}
        loading={pending}
        onClick={() => clientRuntime.runFork(run(runNow))}
      >
        <RowActionLabel label="Run now" job="Sectors" />
      </KButton>
      {pending && <InProgressNote />}
      <OutcomeLine outcome={outcome} />
    </div>
  )
}

/** The last sector run, the sector table's rows and last fill, and Run now:
 * a row of Other jobs. */
export function SectorsRow({
  rows,
  fetchedAt,
  lastRun,
  columns,
}: {
  rows: number
  // An ISO instant, or null while the table is empty.
  fetchedAt: string | null
  lastRun: LastSectorRun | null
  columns: number
}) {
  const id = useId()
  return (
    <tbody aria-labelledby={id} className={archiveRowGroup}>
      <ArchiveTableRow
        name={
          <JobName
            id={id}
            description="Fills stock_sector from IDX's company profiles"
          >
            Sectors
          </JobName>
        }
        action={<RunSectorsButton />}
      >
        <ArchiveTableCell label="Last run">
          {lastRun === null ? (
            <Nothing>Never</Nothing>
          ) : (
            <>
              <StatusMark {...STATUS[lastRun.run._tag]} />
              <p className="num text-xs leading-[18px] text-muted-foreground">
                {Effect.runSync(dateTime(lastRun.ranAt))}
              </p>
            </>
          )}
        </ArchiveTableCell>
        <ArchiveTableCell label="Result">
          {rows === 0 ? (
            <Nothing />
          ) : (
            <span className="num">
              {Effect.runSync(count(rows, "row", "rows"))}
              {fetchedAt !== null &&
                `, filled ${Effect.runSync(dateTime(fetchedAt))}`}
            </span>
          )}
          {lastRun?.run._tag === "Replaced" &&
            lastRun.run.skipped.length > 0 && (
              <p className="text-secondary-text">
                Skipped {skippedList(lastRun.run.skipped)}
              </p>
            )}
        </ArchiveTableCell>
      </ArchiveTableRow>
      {lastRun !== null && <Notes run={lastRun.run} columns={columns} />}
    </tbody>
  )
}
