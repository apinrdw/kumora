import type { TablerIcon } from "@tabler/icons-react"

import type { RunId } from "@/server/archive/run"

import {
  RUN_IN_PROGRESS,
  RunArchiveButton,
  type RunConfirm,
} from "./run-archive-button"

// A quiet action has no fill (DESIGN.md, "Buttons"). ui-sdk's default styles
// give every button one that the ghost variant doesn't reset.
export const QUIET = "bg-transparent"

/**
 * A job's action, named for its job, which starts a run with `start`: quiet
 * in its row, `outlined` in its attention item. A run in progress, or `off`,
 * disables it and says so under it. With `confirm`, it asks first.
 */
export function RowRunAction({
  label,
  job,
  icon,
  inProgress,
  off,
  start,
  onStarted,
  outlined = false,
  confirm,
}: {
  label: string
  // The job's name, which tells its action from the other rows'. None for a
  // label that names its job.
  job?: string
  icon?: TablerIcon
  inProgress: boolean
  // Why no run may start, as the server's refusal says it.
  off?: string
  start: () => Promise<{ readonly id: RunId }>
  // Told the run's id before the page's data reloads.
  onStarted?: (id: RunId) => void
  outlined?: boolean
  confirm?: RunConfirm
}) {
  return (
    <div className="flex flex-col items-end gap-1 text-right">
      <RunArchiveButton
        inProgress={inProgress}
        off={off}
        start={start}
        onStarted={onStarted}
        icon={icon}
        variant={outlined ? "secondary" : "ghost"}
        className={outlined ? undefined : QUIET}
        note={false}
        confirm={confirm}
        keepsFocus
      >
        {job === undefined ? label : <RowActionLabel label={label} job={job} />}
      </RunArchiveButton>
      {inProgress ? (
        <InProgressNote />
      ) : (
        off !== undefined && <RowNote>{off}</RowNote>
      )}
    </div>
  )
}

export function RowActionLabel({ label, job }: { label: string; job: string }) {
  return (
    <span>
      {label}
      <span className="sr-only"> {job}</span>
    </span>
  )
}

export function InProgressNote() {
  return <RowNote>{RUN_IN_PROGRESS}</RowNote>
}

function RowNote({ children }: { children: string }) {
  return (
    <p className="text-xs leading-[18px] text-muted-foreground">{children}</p>
  )
}
