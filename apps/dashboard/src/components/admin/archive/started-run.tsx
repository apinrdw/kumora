// What an archive admin page says once an attention item started a run.
import type { RunId, RunOutcome } from "@/server/archive/run"

/** A run started from a missed run's item, which says it did. Its item goes
 * once the run is listed, and the page then says it until the run ends. */
export interface StartedRun<Job extends string> {
  readonly job: Job
  readonly id: RunId
}

export function StartedRunLine<Job extends string, Missed extends string>({
  started,
  names,
  attention,
  runs,
}: {
  started: StartedRun<Job> | undefined
  names: Readonly<Record<Job, string>>
  // The page's items, some of whose missed runs it may not start there.
  attention: ReadonlyArray<{
    readonly _tag: string
    readonly job?: Job | Missed
  }>
  // The day log's, which say when the run has ended, as RunEnds announces.
  runs: ReadonlyArray<StartedRun<Job> & { readonly outcome: RunOutcome }>
}) {
  const says =
    started !== undefined &&
    !attention.some(
      ({ _tag, job }) => _tag === "MissedRun" && job === started.job
    ) &&
    !runs.some(
      ({ job, id, outcome }) =>
        job === started.job && id === started.id && outcome !== "running"
    )
  return (
    // Mounted before it has words, so they are announced.
    <p role="status" className={says ? "text-up text-[13px]" : "sr-only"}>
      {says && `${names[started.job]}: started ${started.id}.`}
    </p>
  )
}
