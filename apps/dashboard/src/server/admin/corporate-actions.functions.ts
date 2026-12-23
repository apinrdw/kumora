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
  CorporateActionRow,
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

// Each resolve is sent the action as the page showed it.
// Decision: a corporate action's row has one write rule
// (apps/dashboard/docs/adr/0193-a-corporate-action-s-row-has-one-write-rule.md)
const decodeSeen = Schema.decodeUnknownSync(CorporateActionRow)

export const applyTermsFactorFn = createServerFn({ method: "POST" })
  .validator(decodeSeen)
  .handler(({ data }) =>
    runServerEffect(
      applyTermsFactor(getRequest().headers, data).pipe(
        Effect.provide(services)
      )
    )
  )

export const applyCloseFactorFn = createServerFn({ method: "POST" })
  .validator(decodeSeen)
  .handler(({ data }) =>
    runServerEffect(
      applyCloseFactor(getRequest().headers, data).pipe(
        Effect.provide(services)
      )
    )
  )

export const dismissCorporateActionFn = createServerFn({ method: "POST" })
  .validator(decodeSeen)
  .handler(({ data }) =>
    runServerEffect(
      dismissCorporateAction(getRequest().headers, data).pipe(
        Effect.provide(services)
      )
    )
  )

export const restoreCorporateActionFn = createServerFn({ method: "POST" })
  .validator(decodeSeen)
  .handler(({ data }) =>
    runServerEffect(
      restoreCorporateAction(getRequest().headers, data).pipe(
        Effect.provide(services)
      )
    )
  )
