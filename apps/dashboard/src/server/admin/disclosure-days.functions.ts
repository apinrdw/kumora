import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { WibDate } from "@workspace/relay"
import { runServerEffect } from "@workspace/server"
import { Effect, Layer, Schema } from "effect"

import { archiveDbD1 } from "@/server/archive/archive-db"
import { Auth } from "@/server/auth/auth"

import { disclosureDayPage } from "./disclosure-days.ts"

const services = Layer.mergeAll(Auth.layer, archiveDbD1)

export const disclosureDayFn = createServerFn({ method: "GET" })
  .validator(Schema.decodeUnknownSync(Schema.Struct({ day: WibDate })))
  .handler(({ data }) =>
    runServerEffect(
      disclosureDayPage(getRequest().headers, data.day).pipe(
        Effect.provide(services)
      )
    )
  )
