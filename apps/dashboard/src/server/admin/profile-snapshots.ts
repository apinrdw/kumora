// The profile snapshot card's Run now on /admin/shareholding, whose page
// (shareholding.ts) reads the last run. Spec apinrdw/kumora#835, "Profile
// snapshots".
import { Effect } from "effect"

import type { FileRoutesByFullPath } from "@/routeTree.gen"
import { authorizeArchive } from "@/server/admin/archive-access"
import { startNow } from "@/server/admin/start-now"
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
    return yield* startNow(
      { runIdAt: dailyRunIdAt, start: startProfileSnapshotRun },
      "admin"
    )
  }
)
