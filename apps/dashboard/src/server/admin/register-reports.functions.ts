import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { runServerEffect } from "@workspace/server"
import { Effect, Layer } from "effect"

import { archiveDbD1 } from "@/server/archive/archive-db"
import { Auth } from "@/server/auth/auth"
import { disclosureBucketR2 } from "@/server/disclosures/bindings"
import { holdingsDbD1 } from "@/server/holdings/db"
import { registerReportParseWorkflowBinding } from "@/server/register-reports/bindings"

import {
  parseRegisterReportsNow,
  registerReportsPage,
} from "./register-reports.ts"

const services = Layer.mergeAll(
  Auth.layer,
  archiveDbD1,
  holdingsDbD1,
  disclosureBucketR2,
  registerReportParseWorkflowBinding
)

export const registerReportsFn = createServerFn({ method: "GET" }).handler(() =>
  runServerEffect(
    registerReportsPage(getRequest().headers).pipe(Effect.provide(services))
  )
)

export const parseRegisterReportsNowFn = createServerFn({
  method: "POST",
}).handler(() =>
  runServerEffect(
    parseRegisterReportsNow(getRequest().headers).pipe(Effect.provide(services))
  )
)
