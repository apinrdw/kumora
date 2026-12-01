// An archive's recent runs. The archive passes in its own columns: its run
// counts.
import { Effect } from "effect"

import { KDataTable, type KColumn } from "@/components/k"
import { dateTime } from "@/lib/format"
import { RETENTION_DAYS } from "@/server/archive/retention"
import type { RunSummaryBase } from "@/server/archive/run"

import { ArchiveCard, RunStatus } from "./archive-card"

// A table running to the panel's edges, under the panel's header rule, so
// it is not a box inside the panel's box. Last in the panel, it runs to the
// panel's foot too.
export const FLUSH =
  "-mx-5 -mt-5 max-w-none rounded-none border-x-0 border-t-0 last:-mb-6 last:border-b-0"

const RUN_COLUMNS: ReadonlyArray<KColumn<RunSummaryBase>> = [
  {
    key: "startedAt",
    label: "Started (WIB)",
    cell: (run) => Effect.runSync(dateTime(run.startedAt)),
  },
  {
    key: "id",
    label: "Run",
    cell: (run) => <span className="font-data text-xs">{run.id}</span>,
  },
  {
    key: "outcome",
    label: "Outcome",
    cell: (run) => <RunStatus outcome={run.outcome} />,
  },
]

/**
 * The runs of the past 30 days, newest first: each run's start, id and
 * outcome, then the archive's `counts` columns.
 */
export function ArchiveRecentRunsCard<Run extends RunSummaryBase>({
  runs,
  counts,
}: {
  runs: ReadonlyArray<Run>
  counts: ReadonlyArray<KColumn<Run>>
}) {
  return (
    <ArchiveCard title="Recent runs" aside={null}>
      <KDataTable<Run>
        label="Recent runs"
        columns={[...RUN_COLUMNS, ...counts]}
        rows={runs}
        getRowId={(run) => run.id}
        className={FLUSH}
        state={
          runs.length === 0
            ? {
                status: "empty",
                title: `No archive run in the past ${RETENTION_DAYS} days.`,
                description: `Runs show here for ${RETENTION_DAYS} days after they start.`,
              }
            : { status: "ready" }
        }
      />
      <p className="text-secondary-text text-[13px]">
        Kept {RETENTION_DAYS} days.
      </p>
    </ArchiveCard>
  )
}
