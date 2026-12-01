// The last profile snapshot run's card, with Run now
// (../../../server/admin/profile-snapshots.ts).
import type { StockCode } from "@workspace/relay"
import { Effect } from "effect"

import {
  ArchiveLastRunCard,
  RunArchiveButton,
} from "@/components/admin/archive/last-run-card"
import {
  Callout,
  Note,
  NoteItem,
  NoteList,
} from "@/components/admin/archive/notes"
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

// Codes a row shows before the rest, which a bad run can bring to thousands,
// fold away.
const CODES_SHOWN = 50

const codeList = (codes: ReadonlyArray<StockCode>) =>
  Effect.succeed({
    shown: codes.slice(0, CODES_SHOWN).join(", "),
    rest: codes.slice(CODES_SHOWN),
  })

// The codes under each label, labels in the order first met: one row per
// label, so a run's thousands of failures make a few rows.
const codesByLabel = (
  entries: ReadonlyArray<readonly [label: string, code: StockCode]>
) =>
  Effect.sync(() => {
    const byLabel = new Map<string, Array<StockCode>>()
    for (const [label, code] of entries) {
      const codes = byLabel.get(label)
      if (codes === undefined) byLabel.set(label, [code])
      else codes.push(code)
    }
    return [...byLabel]
  })

function CodeRows({
  label,
  entries,
}: {
  // What the rows are, for a screen reader.
  label: string
  entries: ReadonlyArray<readonly [label: string, code: StockCode]>
}) {
  return (
    <NoteList label={label}>
      {Effect.runSync(codesByLabel(entries)).map(([reason, codes]) => {
        const { shown, rest } = Effect.runSync(codeList(codes))
        return (
          <NoteItem key={reason}>
            <b className="font-semibold">{reason}:</b>{" "}
            <span className="font-data text-xs">{shown}</span>
            {rest.length > 0 && (
              <details>
                <summary className="text-secondary-text w-fit cursor-pointer">
                  and {rest.length.toLocaleString("en-US")} more
                </summary>
                <span className="font-data text-xs">{rest.join(", ")}</span>
              </details>
            )}
          </NoteItem>
        )
      })}
    </NoteList>
  )
}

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
