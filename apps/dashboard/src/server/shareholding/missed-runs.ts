// Missed runs (GLOSSARY.md): the runs a cron should have started and didn't.
// Spec apinrdw/kumora#824, "Missed runs".
import { Effect } from "effect"

import { nextRunOf, previousRunOf } from "../archive/schedule.ts"

// How long after its time a cron's run may still start. Cloudflare can fire a
// cron late, and a sector run is recorded only at its end.
const GRACE_MS = 15 * 60 * 1000

/** A job's last run. */
export interface LastRun {
  // An ISO instant.
  readonly startedAt: string
  // An ISO instant, null while it runs, and of a run that died unrecorded.
  readonly finishedAt: string | null
  readonly inProgress: boolean
}

export interface MissedRunTimes {
  // The cron time that started no run, and the next one: ISO instants.
  readonly at: string
  readonly next: string
}

/**
 * The run `cron` missed, judged at `now` by its job's last run: none when the
 * last run started at or after the cron's time, or was in progress then, when
 * scheduledRun (../archive/runs.ts) skips the start. A job runs once at a
 * time, so a run in progress then, with none since, is the last one. A run
 * that died unrecorded may have been in progress at the first cron time after
 * its start, so no run is missed there; at a later one it is.
 */
export const missedRun = Effect.fnUntraced(function* (
  cron: string,
  last: LastRun | null,
  now: Date
): Effect.fn.Return<MissedRunTimes | null> {
  const at = yield* previousRunOf(cron, new Date(now.getTime() - GRACE_MS))
  const accounted =
    last !== null &&
    (last.inProgress ||
      new Date(last.startedAt) >= at ||
      (last.finishedAt === null
        ? (yield* nextRunOf(cron, new Date(last.startedAt))) >= at
        : new Date(last.finishedAt) > at))
  return accounted
    ? null
    : {
        at: at.toISOString(),
        next: (yield* nextRunOf(cron, now)).toISOString(),
      }
})
