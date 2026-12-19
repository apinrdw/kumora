import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { runServerEffect } from "@workspace/server"
import { Effect, Layer, Schema } from "effect"

import { archiveDbD1 } from "@/server/archive/archive-db"
import { RunId } from "@/server/archive/run"
import { attachmentMigrationWorkflowBinding } from "@/server/attachment-migration/bindings"
import { Auth } from "@/server/auth/auth"
import { disclosureBucketR2 } from "@/server/disclosures/bindings"

import {
  migrateAttachmentsNow,
  openedAttachmentMigrationRun,
} from "./attachment-migration.ts"

const services = Layer.mergeAll(
  Auth.layer,
  archiveDbD1,
  disclosureBucketR2,
  attachmentMigrationWorkflowBinding
)

// A run of the run log, when an admin opens it.
export const attachmentMigrationRunFn = createServerFn({ method: "GET" })
  .validator(Schema.decodeUnknownSync(Schema.Struct({ id: RunId })))
  .handler(({ data }) =>
    runServerEffect(
      openedAttachmentMigrationRun(getRequest().headers, data.id).pipe(
        Effect.provide(services)
      )
    )
  )

export const migrateAttachmentsNowFn = createServerFn({
  method: "POST",
}).handler(() =>
  runServerEffect(
    migrateAttachmentsNow(getRequest().headers).pipe(Effect.provide(services))
  )
)
