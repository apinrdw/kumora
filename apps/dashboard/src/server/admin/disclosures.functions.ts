import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { runServerEffect } from "@workspace/server"
import { Effect, Layer, Schema } from "effect"

import { archiveDbD1 } from "@/server/archive/archive-db"
import { attachmentMigrationWorkflowBinding } from "@/server/attachment-migration/bindings"
import { Auth } from "@/server/auth/auth"
import {
  disclosureBucketR2,
  disclosureWorkflowBinding,
} from "@/server/disclosures/bindings"
import { ParsedCategory } from "@/server/disclosures/parsed-categories"
import { ownershipChangeParseWorkflowBinding } from "@/server/ownership-changes/bindings"
import { registerReportParseWorkflowBinding } from "@/server/register-reports/bindings"

import {
  disclosureArchivePage,
  runDisclosuresNow,
  setCategoryParsing,
} from "./disclosures.ts"

const services = Layer.mergeAll(
  Auth.layer,
  archiveDbD1,
  disclosureBucketR2,
  disclosureWorkflowBinding,
  registerReportParseWorkflowBinding,
  ownershipChangeParseWorkflowBinding,
  attachmentMigrationWorkflowBinding
)

export const disclosureArchiveFn = createServerFn({ method: "GET" }).handler(
  () =>
    runServerEffect(
      disclosureArchivePage(getRequest().headers).pipe(Effect.provide(services))
    )
)

export const runDisclosuresNowFn = createServerFn({ method: "POST" }).handler(
  () =>
    runServerEffect(
      runDisclosuresNow(getRequest().headers).pipe(Effect.provide(services))
    )
)

// Turns parsing on or off for a parsed category.
export const setCategoryParsingFn = createServerFn({ method: "POST" })
  .validator(
    Schema.decodeUnknownSync(
      Schema.Struct({ category: ParsedCategory, parsing: Schema.Boolean })
    )
  )
  .handler(({ data }) =>
    runServerEffect(
      setCategoryParsing(getRequest().headers, data).pipe(
        Effect.provide(services)
      )
    )
  )
