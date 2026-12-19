// The attachment migration run on /admin/disclosures, whose page
// (disclosures.ts) reads its last and recent runs: a run the run log opens,
// and Migrate now (issue apinrdw/kumora#1088).
import { Effect } from "effect"

import { authorizeArchive } from "@/server/admin/archive-access"
import { DISCLOSURES_PATH } from "@/server/admin/disclosures"
import { type OpenedRun, openedRun } from "@/server/admin/opened-run"
import { startNow } from "@/server/admin/start-now"
import { readPage } from "@/server/archive/page-read"
import { dailyRunIdAt, type RunId } from "@/server/archive/run"
import type { AttachmentMigrationResult } from "@/server/attachment-migration/run-result"
import {
  attachmentMigrationRunById,
  startAttachmentMigrationRun,
} from "@/server/attachment-migration/runs"

// A run the run log opened.
export type OpenedAttachmentMigrationRun = OpenedRun<AttachmentMigrationResult>

export const openedAttachmentMigrationRun = Effect.fn(
  "openedAttachmentMigrationRun"
)((headers: Headers, id: RunId) =>
  openedRun(headers, "attachment migration run", (timedRun) =>
    readPage({ run: attachmentMigrationRunById(id) }, timedRun)
  )
)

// Starts a run now, refused while one is in progress.
export const migrateAttachmentsNow = Effect.fn("migrateAttachmentsNow")(
  function* (headers: Headers) {
    yield* authorizeArchive(
      headers,
      "admin.run-disclosure-archive",
      DISCLOSURES_PATH
    )
    return yield* startNow(
      { runIdAt: dailyRunIdAt, start: startAttachmentMigrationRun },
      "admin"
    )
  }
)
