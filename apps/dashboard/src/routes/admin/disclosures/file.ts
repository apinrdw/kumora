import { createFileRoute } from "@tanstack/react-router"
import { runServerEffect } from "@workspace/server"
import { Effect, Layer } from "effect"

import { attachmentFileResponse } from "@/server/admin/attachment-file"
import { Auth } from "@/server/auth/auth"
import { disclosureBucketR2 } from "@/server/disclosures/bindings"

const services = Layer.mergeAll(Auth.layer, disclosureBucketR2)

// A stored attachment's file, for an admin (src/server/admin/attachment-file.ts).
export const Route = createFileRoute("/admin/disclosures/file")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runServerEffect(
          attachmentFileResponse(request.headers, new URL(request.url)).pipe(
            Effect.provide(services)
          )
        ),
    },
  },
})
