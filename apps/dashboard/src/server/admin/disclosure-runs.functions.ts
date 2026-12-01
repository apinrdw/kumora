import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { runServerEffect } from "@workspace/server"
import { Effect, Layer, Schema } from "effect"

import { archiveDbD1 } from "@/server/archive/archive-db"
import { RunId } from "@/server/archive/run"
import { Auth } from "@/server/auth/auth"
import {
  disclosureBucketR2,
  disclosureWorkflowBinding,
} from "@/server/disclosures/bindings"

import {
  openedDisclosureRun,
  olderDisclosureRunsPage,
} from "./disclosure-runs.ts"

const services = Layer.mergeAll(
  Auth.layer,
  archiveDbD1,
  disclosureBucketR2,
  disclosureWorkflowBinding
)

export const olderDisclosureRunsFn = createServerFn({ method: "GET" }).handler(
  () =>
    runServerEffect(
      olderDisclosureRunsPage(getRequest().headers).pipe(
        Effect.provide(services)
      )
    )
)

// A run of the log, when an admin opens it.
export const disclosureRunFn = createServerFn({ method: "GET" })
  .validator(Schema.decodeUnknownSync(Schema.Struct({ id: RunId })))
  .handler(({ data }) =>
    runServerEffect(
      openedDisclosureRun(getRequest().headers, data.id).pipe(
        Effect.provide(services)
      )
    )
  )
