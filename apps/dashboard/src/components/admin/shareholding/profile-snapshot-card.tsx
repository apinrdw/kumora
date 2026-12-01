// The last profile snapshot run's card, with Run now
// (../../../server/admin/profile-snapshots.ts).
import { Effect } from "effect"

import { CodeRows } from "@/components/admin/archive/code-rows"
import {
  ArchiveLastRunCard,
  RunArchiveButton,
} from "@/components/admin/archive/last-run-card"
import { Callout, Note } from "@/components/admin/archive/notes"
import { count } from "@/lib/format"
import { runProfileSnapshotNowFn } from "@/server/admin/profile-snapshots.functions"
import type { RunView } from "@/server/archive/run-view"
import type {
  ProfileList,
  ProfileSnapshotResult,
} from "@/server/profile-snapshots/run-result"
import { PROFILE_SNAPSHOT_EVERY } from "@/server/profile-snapshots/schedule"

const LIST_LABEL = {
  listing: "Listing",
  directors: "Directors",
  commissioners: "Commissioners",
  shareholders: "Shareholders",
  subsidiaries: "Subsidiaries",
} as const satisfies Record<ProfileList, string>

// The companies that failed, and the lists kept for coming back empty.
function Detail({
  result: { failures, kept },
}: {
  result: ProfileSnapshotResult
}) {
  if (failures.length === 0 && kept.length === 0) return null
  return (
    <Callout>
      {failures.length > 0 && (
        <Note
          lead={Effect.runSync(
            count(
              failures.length,
              "company could not be read.",
              "companies could not be read."
            )
          )}
        >
          {failures.length === 1
            ? "It keeps its last copy; the next run reads it again."
            : "They keep their last copies; the next run reads them again."}
          <CodeRows
            label="Companies not read"
            entries={failures.map(({ code, message }) => [message, code])}
          />
        </Note>
      )}
      {kept.length > 0 && (
        <Note
          lead={Effect.runSync(
            count(
              kept.length,
              "company had a list come back empty.",
              "companies had a list come back empty."
            )
          )}
        >
          The last copy, which had rows, is kept.
          <CodeRows
            label="Lists kept"
            entries={kept.flatMap(({ code, lists }) =>
              lists.map((list) => [LIST_LABEL[list], code] as const)
            )}
          />
        </Note>
      )}
    </Callout>
  )
}

/**
 * The last profile snapshot run, or the empty state before any, with Run
 * now: a row of the page's ledger.
 */
export function ProfileSnapshotCard({
  lastRun,
  nextRun,
  now,
}: {
  lastRun: RunView<ProfileSnapshotResult> | undefined
  nextRun: string
  // When the page read the run, for a running run's time so far.
  now: string
}) {
  const result = lastRun?.result
  return (
    <ArchiveLastRunCard
      title="Last profile snapshot run"
      emptyMessage="No profile snapshot run has happened yet."
      lastRun={lastRun}
      now={now}
      stats={
        result === undefined
          ? []
          : [
              {
                value: result.changed + result.unchanged,
                label: "Companies read",
              },
              { value: result.changed, label: "Changed" },
              { value: result.unchanged, label: "Unchanged" },
              { value: result.failures.length, label: "Failed", tone: "down" },
            ]
      }
      details={result === undefined ? null : <Detail result={result} />}
      actions={
        <RunArchiveButton
          inProgress={lastRun?.inProgress ?? false}
          start={runProfileSnapshotNowFn}
          variant="secondary"
        >
          Run now
        </RunArchiveButton>
      }
      schedule={{ every: PROFILE_SNAPSHOT_EVERY, nextRun }}
      frame="row"
    />
  )
}
