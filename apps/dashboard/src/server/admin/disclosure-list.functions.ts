import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { runServerEffect } from "@workspace/server"
import { Effect, Layer, Schema } from "effect"

import { DisclosureListSearch } from "@/lib/disclosure-list-search"
import { archiveDbD1 } from "@/server/archive/archive-db"
import { Auth } from "@/server/auth/auth"

import { disclosureListPage } from "./disclosure-list.ts"

const services = Layer.mergeAll(Auth.layer, archiveDbD1)

export const disclosureListFn = createServerFn({ method: "GET" })
  .validator(Schema.decodeUnknownSync(DisclosureListSearch))
  .handler(({ data }) =>
    runServerEffect(
      disclosureListPage(getRequest().headers, data).pipe(
        Effect.provide(services)
      )
    )
  )
