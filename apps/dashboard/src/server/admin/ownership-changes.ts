// The ownership changes on /admin/disclosures, whose page (disclosures.ts)
// reads their parse runs: the coverage, a parse run the run log opens, and
// Parse now. Spec apinrdw/kumora#1099, ticket #1105.
import { Conflict } from "@workspace/server"
import { Effect } from "effect"

import { OWNERSHIP_CHANGES_OFF } from "@/lib/disclosure-run-log"
import { authorizeArchive } from "@/server/admin/archive-access"
import { DISCLOSURES_PATH } from "@/server/admin/disclosures"
import { type OpenedRun, openedRun } from "@/server/admin/opened-run"
import { timePart } from "@/server/admin/part-timing"
import { parseNow } from "@/server/admin/start-now"
import { readPage } from "@/server/archive/page-read"
import type { RunId } from "@/server/archive/run"
import { isParsing } from "@/server/disclosures/parsed-categories"
import { ownershipChangeCoverage } from "@/server/ownership-changes/coverage"
import type { OwnershipChangeResult } from "@/server/ownership-changes/run-result"
import {
  ownershipChangeRunById,
  startOwnershipChangeRun,
} from "@/server/ownership-changes/runs"

const timed = (part: string) => timePart("ownership-changes", part)

export const ownershipChangesPage = Effect.fn("ownershipChangesPage")(
  function* (headers: Headers) {
    yield* authorizeArchive(
      headers,
      "admin.view-disclosure-archive",
      DISCLOSURES_PATH
    ).pipe(timed("authorize"))
    return {
      coverage: yield* ownershipChangeCoverage.pipe(timed("coverage")),
    }
  }
)

// A run the run log opened.
export type OpenedOwnershipChangeRun = OpenedRun<OwnershipChangeResult>

export const openedOwnershipChangeRun = Effect.fn("openedOwnershipChangeRun")(
  (headers: Headers, id: RunId) =>
    openedRun(headers, "ownership-change run", (timedRun) =>
      readPage({ run: ownershipChangeRunById(id) }, timedRun)
    )
)

// Starts a run now, refused while one is in progress or while parsing
// ownership changes is off.
//
// Decision: each parsed category has a parse run of its own
// (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)
export const parseOwnershipChangesNow = Effect.fn("parseOwnershipChangesNow")(
  function* (headers: Headers) {
    yield* authorizeArchive(
      headers,
      "admin.run-ownership-change-parse",
      DISCLOSURES_PATH
    )
    if (!(yield* isParsing("ownership-change")))
      return yield* new Conflict({ message: OWNERSHIP_CHANGES_OFF })
    return yield* parseNow({ start: startOwnershipChangeRun })
  }
)
