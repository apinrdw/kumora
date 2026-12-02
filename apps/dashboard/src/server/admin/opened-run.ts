// A run that /admin/disclosures' run log opened, of either kind it lists.
import { NotFound } from "@workspace/server"
import { DateTime, Effect } from "effect"

import {
  authorizeArchive,
  importingAsConflict,
} from "@/server/admin/archive-access"
import { DISCLOSURES_PATH } from "@/server/admin/disclosures"
import { timePart } from "@/server/admin/part-timing"
import type { Timed } from "@/server/archive/page-read"
import type { RunBase } from "@/server/archive/run"
import type { RunView } from "@/server/archive/run-view"

// With its whole record.
export interface OpenedRun<RunRecord extends RunBase> {
  readonly run: RunView<RunRecord>
  // When it was read, for a running run's time so far: an ISO instant.
  readonly now: string
}

// The run that `read` reads, timed as `part`'s: read when it opens, as the log itself
// reads only summaries.
export const openedRun = Effect.fnUntraced(function* <
  RunRecord extends RunBase,
  E,
  R,
>(
  headers: Headers,
  part: string,
  read: (
    timed: Timed
  ) => Effect.Effect<{ readonly run: RunView<RunRecord> | undefined }, E, R>
) {
  const timed = (name: string) => timePart(part, name)
  yield* authorizeArchive(
    headers,
    "admin.view-disclosure-archive",
    DISCLOSURES_PATH
  ).pipe(timed("authorize"))
  const now = DateTime.formatIso(yield* DateTime.now)
  const { run } = yield* read(timed).pipe(importingAsConflict)
  return run === undefined
    ? yield* new NotFound({ message: "This run is no longer recorded." })
    : ({ run, now } satisfies OpenedRun<RunRecord>)
})
