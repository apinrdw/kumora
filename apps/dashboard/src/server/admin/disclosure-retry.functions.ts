import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { runServerEffect } from "@workspace/server"
import { Effect, Layer, Schema } from "effect"

import { archiveDbD1 } from "@/server/archive/archive-db"
import { Auth } from "@/server/auth/auth"
import {
  disclosureBucketR2,
  disclosureWorkflowBinding,
} from "@/server/disclosures/bindings"
import { disclosureHttp } from "@/server/disclosures/http"

import {
  retryUnavailableAttachment,
  UnavailableAttachmentRef,
} from "./disclosure-retry.ts"

const services = Layer.mergeAll(
  Auth.layer,
  archiveDbD1,
  disclosureBucketR2,
  disclosureWorkflowBinding,
  disclosureHttp
)

export const retryUnavailableAttachmentFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(UnavailableAttachmentRef))
  .handler(({ data }) =>
    runServerEffect(
      retryUnavailableAttachment(getRequest().headers, data).pipe(
        Effect.provide(services)
      )
    )
  )
