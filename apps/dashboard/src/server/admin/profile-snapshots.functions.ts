import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { runServerEffect } from "@workspace/server"
import { Effect, Layer } from "effect"

import { archiveDbD1 } from "@/server/archive/archive-db"
import { Auth } from "@/server/auth/auth"
import { profileSnapshotWorkflowBinding } from "@/server/profile-snapshots/bindings"
import { archiveBucketR2 } from "@/server/shareholding/bindings"

import { runProfileSnapshotNow } from "./profile-snapshots.ts"

const services = Layer.mergeAll(
  Auth.layer,
  archiveDbD1,
  archiveBucketR2,
  profileSnapshotWorkflowBinding
)

export const runProfileSnapshotNowFn = createServerFn({
  method: "POST",
}).handler(() =>
  runServerEffect(
    runProfileSnapshotNow(getRequest().headers).pipe(Effect.provide(services))
  )
)
