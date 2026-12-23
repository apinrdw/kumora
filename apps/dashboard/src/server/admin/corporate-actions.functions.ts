import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { runServerEffect } from "@workspace/server"
import { Effect, Layer, Schema } from "effect"

import { archiveDbD1 } from "@/server/archive/archive-db"
import { Auth } from "@/server/auth/auth"
import { CorporateActionFilter } from "@/server/corporate-actions/action"
import { dayCloseDbD1 } from "@/server/day-close/db"

import {
  applyCloseFactor,
  applyTermsFactor,
  CorporateActionKey,
  corporateActionsPage,
  dismissCorporateAction,
  restoreCorporateAction,
} from "./corporate-actions.ts"

const services = Layer.mergeAll(Auth.layer, archiveDbD1, dayCloseDbD1)

export const corporateActionsFn = createServerFn({ method: "GET" })
  .validator(Schema.decodeUnknownSync(CorporateActionFilter))
  .handler(({ data }) =>
    runServerEffect(
      corporateActionsPage(getRequest().headers, data).pipe(
        Effect.provide(services)
      )
    )
  )

const decodeKey = Schema.decodeUnknownSync(CorporateActionKey)

export const applyTermsFactorFn = createServerFn({ method: "POST" })
  .validator(decodeKey)
  .handler(({ data }) =>
    runServerEffect(
      applyTermsFactor(getRequest().headers, data).pipe(
        Effect.provide(services)
      )
    )
  )

export const applyCloseFactorFn = createServerFn({ method: "POST" })
  .validator(decodeKey)
  .handler(({ data }) =>
    runServerEffect(
      applyCloseFactor(getRequest().headers, data).pipe(
        Effect.provide(services)
      )
    )
  )

export const dismissCorporateActionFn = createServerFn({ method: "POST" })
  .validator(decodeKey)
  .handler(({ data }) =>
    runServerEffect(
      dismissCorporateAction(getRequest().headers, data).pipe(
        Effect.provide(services)
      )
    )
  )

export const restoreCorporateActionFn = createServerFn({ method: "POST" })
  .validator(decodeKey)
  .handler(({ data }) =>
    runServerEffect(
      restoreCorporateAction(getRequest().headers, data).pipe(
        Effect.provide(services)
      )
    )
  )
