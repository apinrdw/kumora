import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { runServerEffect } from "@workspace/server"
import { Effect, Layer } from "effect"

import { Auth } from "@/server/auth/auth"
import { brokerTotalsDbD1 } from "@/server/broker-totals/db"
import { dayCloseDbD1 } from "@/server/day-close/db"
import { holdingsDbD1 } from "@/server/holdings/db"

import { marketSummaryView } from "./market-summary.ts"

// A part that reads another database adds its layer here.
const services = Layer.mergeAll(
  Auth.layer,
  dayCloseDbD1,
  holdingsDbD1,
  brokerTotalsDbD1
)

// /market-summary's loader.
export const marketSummaryFn = createServerFn({ method: "GET" }).handler(() =>
  runServerEffect(
    marketSummaryView(getRequest().headers).pipe(Effect.provide(services))
  )
)
