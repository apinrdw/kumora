// The profile snapshot card's Run now on /admin/shareholding, whose page
// (shareholding.ts) reads the last run. Spec apinrdw/kumora#835, "Profile
// snapshots".
import { Conflict } from "@workspace/server"
import { DateTime, Effect } from "effect"

import type { FileRoutesByFullPath } from "@/routeTree.gen"
import {
  authorizeArchive,
  importingAsConflict,
} from "@/server/admin/archive-access"
import { dailyRunIdAt } from "@/server/archive/run"
import { startProfileSnapshotRun } from "@/server/profile-snapshots/runs"

const SHAREHOLDING_PATH =
  "/admin/shareholding" satisfies keyof FileRoutesByFullPath

export const runProfileSnapshotNow = Effect.fn("runProfileSnapshotNow")(
  function* (headers: Headers) {
    yield* authorizeArchive(
      headers,
      "admin.run-profile-snapshot",
      SHAREHOLDING_PATH
    )
    const id = yield* dailyRunIdAt(
      "admin",
      DateTime.toEpochMillis(yield* DateTime.now)
    )
    // The same words as shareholding.ts's Run now refusal and the badge in
    // components/admin/archive/last-run-card.tsx.
    const refused = () =>
      Effect.fail(new Conflict({ message: "A run is in progress." }))
    // DuplicateRunId: another Run now in the same millisecond took the id.
    yield* startProfileSnapshotRun(id, "admin").pipe(
      Effect.catchTags({ RunInProgress: refused, DuplicateRunId: refused }),
      importingAsConflict
    )
    return { id }
  }
)
