import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { runServerEffect } from "@workspace/server"
import { Effect, Layer, Schema } from "effect"

import { archiveDbD1 } from "@/server/archive/archive-db"
import { Auth } from "@/server/auth/auth"
import { holdingsDbD1 } from "@/server/holdings/db"
import { profileSnapshotWorkflowBinding } from "@/server/profile-snapshots/bindings"
import {
  above1ParseWorkflowBinding,
  above5ParseWorkflowBinding,
  archiveBucketR2,
  archiveWorkflowBinding,
  classificationParseWorkflowBinding,
  investorTypeParseWorkflowBinding,
} from "@/server/shareholding/bindings"
import { ParsedReportKey } from "@/server/shareholding/kind"
import { LoggedRunKey } from "@/server/shareholding/logged-runs"

import {
  parseAbove1Now,
  parseAbove5Now,
  parseClassificationNow,
  parseInvestorTypeNow,
  runArchiveNow,
  shareholdingArchivePage,
  shareholdingRun,
  shareholdingStocksParsed,
} from "./shareholding.ts"

const services = Layer.mergeAll(
  Auth.layer,
  archiveDbD1,
  holdingsDbD1,
  archiveBucketR2,
  archiveWorkflowBinding,
  classificationParseWorkflowBinding,
  investorTypeParseWorkflowBinding,
  above1ParseWorkflowBinding,
  above5ParseWorkflowBinding,
  profileSnapshotWorkflowBinding
)

export const shareholdingArchiveFn = createServerFn({ method: "GET" }).handler(
  () =>
    runServerEffect(
      shareholdingArchivePage(getRequest().headers).pipe(
        Effect.provide(services)
      )
    )
)

// A run of the day log, when an admin opens it.
export const shareholdingRunFn = createServerFn({ method: "GET" })
  .validator(Schema.decodeUnknownSync(LoggedRunKey))
  .handler(({ data }) =>
    runServerEffect(
      shareholdingRun(getRequest().headers, data).pipe(Effect.provide(services))
    )
  )

// The stocks of a parsed report, when an admin opens its cell.
export const shareholdingStocksParsedFn = createServerFn({ method: "GET" })
  .validator(Schema.decodeUnknownSync(ParsedReportKey))
  .handler(({ data }) =>
    runServerEffect(
      shareholdingStocksParsed(getRequest().headers, data).pipe(
        Effect.provide(services)
      )
    )
  )

export const runArchiveNowFn = createServerFn({ method: "POST" }).handler(() =>
  runServerEffect(
    runArchiveNow(getRequest().headers).pipe(Effect.provide(services))
  )
)

export const parseClassificationNowFn = createServerFn({
  method: "POST",
}).handler(() =>
  runServerEffect(
    parseClassificationNow(getRequest().headers).pipe(Effect.provide(services))
  )
)

export const parseInvestorTypeNowFn = createServerFn({
  method: "POST",
}).handler(() =>
  runServerEffect(
    parseInvestorTypeNow(getRequest().headers).pipe(Effect.provide(services))
  )
)

export const parseAbove1NowFn = createServerFn({
  method: "POST",
}).handler(() =>
  runServerEffect(
    parseAbove1Now(getRequest().headers).pipe(Effect.provide(services))
  )
)

export const parseAbove5NowFn = createServerFn({
  method: "POST",
}).handler(() =>
  runServerEffect(
    parseAbove5Now(getRequest().headers).pipe(Effect.provide(services))
  )
)
