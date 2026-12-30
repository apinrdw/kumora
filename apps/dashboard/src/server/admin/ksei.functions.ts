import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { runServerEffect } from "@workspace/server"
import { Effect, Layer, Schema } from "effect"

import { archiveDbD1 } from "@/server/archive/archive-db"
import { Auth } from "@/server/auth/auth"
import { holdingsDbD1 } from "@/server/holdings/db"
import {
  kseiBucketR2,
  kseiParseWorkflowBinding,
  kseiWorkflowBinding,
} from "@/server/ksei/bindings"
import { ParsedKseiReportKey } from "@/server/ksei/kind"
import { KseiLoggedRunKey } from "@/server/ksei/logged-runs"

import {
  deepBackfillKsei,
  kseiArchivePage,
  kseiRun,
  kseiStocksParsed,
  parseKseiNow,
  runKseiNow,
} from "./ksei.ts"

const services = Layer.mergeAll(
  Auth.layer,
  archiveDbD1,
  holdingsDbD1,
  kseiBucketR2,
  kseiWorkflowBinding,
  kseiParseWorkflowBinding
)

export const kseiArchiveFn = createServerFn({ method: "GET" }).handler(() =>
  runServerEffect(
    kseiArchivePage(getRequest().headers).pipe(Effect.provide(services))
  )
)

// A run of the day log, when an admin opens it.
export const kseiRunFn = createServerFn({ method: "GET" })
  .validator(Schema.decodeUnknownSync(KseiLoggedRunKey))
  .handler(({ data }) =>
    runServerEffect(
      kseiRun(getRequest().headers, data).pipe(Effect.provide(services))
    )
  )

// The stocks of a parsed Securities holdings report, when an admin opens its
// month.
export const kseiStocksParsedFn = createServerFn({ method: "GET" })
  .validator(Schema.decodeUnknownSync(ParsedKseiReportKey))
  .handler(({ data }) =>
    runServerEffect(
      kseiStocksParsed(getRequest().headers, data).pipe(
        Effect.provide(services)
      )
    )
  )

export const runKseiNowFn = createServerFn({ method: "POST" }).handler(() =>
  runServerEffect(
    runKseiNow(getRequest().headers).pipe(Effect.provide(services))
  )
)

export const deepBackfillKseiFn = createServerFn({ method: "POST" }).handler(
  () =>
    runServerEffect(
      deepBackfillKsei(getRequest().headers).pipe(Effect.provide(services))
    )
)

export const parseKseiNowFn = createServerFn({ method: "POST" }).handler(() =>
  runServerEffect(
    parseKseiNow(getRequest().headers).pipe(Effect.provide(services))
  )
)
