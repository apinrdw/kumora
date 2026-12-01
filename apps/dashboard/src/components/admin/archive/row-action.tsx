import type { TablerIcon } from "@tabler/icons-react"

import { RUN_IN_PROGRESS, RunArchiveButton } from "./last-run-card"

// A quiet action has no fill (DESIGN.md, "Buttons"). ui-sdk's default styles
// give every button one that the ghost variant doesn't reset.
export const QUIET = "bg-transparent"

/**
 * A job row's quiet action, named for its job, which starts a run with
 * `start`. A run in progress disables it and says so under it.
 */
export function RowRunAction({
  label,
  job,
  icon,
  inProgress,
  start,
}: {
  label: string
  // The job's name, which tells its action from the other rows'.
  job: string
  icon?: TablerIcon
  inProgress: boolean
  start: () => Promise<{ readonly id: string }>
}) {
  return (
    <div className="flex flex-col items-end gap-1 text-right">
      <RunArchiveButton
        inProgress={inProgress}
        start={start}
        icon={icon}
        variant="ghost"
        className={QUIET}
        note={false}
      >
        <RowActionLabel label={label} job={job} />
      </RunArchiveButton>
      {inProgress && <InProgressNote />}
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
  return (
    <p className="text-xs leading-[18px] text-muted-foreground">
      {RUN_IN_PROGRESS}
    </p>
  )
}
