import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { runServerEffect } from "@workspace/server"
import { Effect, Layer, Schema } from "effect"

import { archiveDbD1 } from "@/server/archive/archive-db"
import { RunId } from "@/server/archive/run"
import { Auth } from "@/server/auth/auth"
import { disclosureBucketR2 } from "@/server/disclosures/bindings"
import { holdingsDbD1 } from "@/server/holdings/db"
import { ownershipChangeParseWorkflowBinding } from "@/server/ownership-changes/bindings"

import {
  openedOwnershipChangeRun,
  ownershipChangesPage,
  parseOwnershipChangesNow,
} from "./ownership-changes.ts"

const services = Layer.mergeAll(
  Auth.layer,
  archiveDbD1,
  holdingsDbD1,
  disclosureBucketR2,
  ownershipChangeParseWorkflowBinding
)

export const ownershipChangesFn = createServerFn({ method: "GET" }).handler(
  () =>
    runServerEffect(
      ownershipChangesPage(getRequest().headers).pipe(Effect.provide(services))
    )
)

// A run of the run log, when an admin opens it.
export const ownershipChangeRunFn = createServerFn({ method: "GET" })
  .validator(Schema.decodeUnknownSync(Schema.Struct({ id: RunId })))
  .handler(({ data }) =>
    runServerEffect(
      openedOwnershipChangeRun(getRequest().headers, data.id).pipe(
        Effect.provide(services)
      )
    )
  )

export const parseOwnershipChangesNowFn = createServerFn({
  method: "POST",
}).handler(() =>
  runServerEffect(
    parseOwnershipChangesNow(getRequest().headers).pipe(
      Effect.provide(services)
    )
  )
)
