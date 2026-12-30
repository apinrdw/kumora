import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { runServerEffect } from "@workspace/server"
import { WibDate } from "@workspace/relay"
import { Effect, Layer, Schema } from "effect"

import { InvestorHarborQuery, Month, MovesSelection } from "@/domain/holdings"
import { InsiderFilter, PageKey } from "@/domain/ownership-changes"
import { RANGE_PRESETS } from "@/lib/inventory-view"
import { safeRedirect } from "@/lib/redirect"
import { archiveDbD1 } from "@/server/archive/archive-db"
import { Auth } from "@/server/auth/auth"
import { brokerTotalsDbD1 } from "@/server/broker-totals/db"
import { holdingsDbD1 } from "@/server/holdings/db"
import { FiledSideKey } from "@/server/inferred-brokers/trades"

import {
  brokerInventoryView,
  brokerTradesView,
  investorHarborPageView,
  investorHarborSearchListView,
  investorTidesPageView,
  ownershipChangesView,
  stockListView,
  stockPageView,
} from "./stocks.ts"

const services = Layer.mergeAll(
  Auth.layer,
  holdingsDbD1,
  brokerTotalsDbD1,
  archiveDbD1
)

const decodeStockPage = Schema.decodeUnknownSync(
  Schema.Struct({
    code: Schema.String,
    // Sent only by a tab left open since an earlier Release (`stockPage`).
    month: Schema.optional(Month),
  })
)

// /stocks/$CODE's loader.
export const stockPageFn = createServerFn({ method: "GET" })
  .validator(decodeStockPage)
  .handler(({ data }) =>
    runServerEffect(
      stockPageView(getRequest().headers, data.code, data.month).pipe(
        Effect.provide(services)
      )
    )
  )

const decodeBrokerInventory = Schema.decodeUnknownSync(
  Schema.Struct({
    code: Schema.String,
    window: Schema.Union([
      Schema.Struct({ range: Schema.Literals(RANGE_PRESETS) }),
      Schema.Struct({ from: WibDate, to: WibDate }),
    ]),
  })
)

// The Broker inventory tab's read, in /stocks/$CODE's loader.
export const brokerInventoryFn = createServerFn({ method: "GET" })
  .validator(decodeBrokerInventory)
  .handler(({ data }) =>
    runServerEffect(
      brokerInventoryView(getRequest().headers, data.code, data.window).pipe(
        Effect.provide(services)
      )
    )
  )

const decodeOwnershipChanges = Schema.decodeUnknownSync(
  Schema.Struct({
    code: Schema.String,
    page: PageKey,
    filter: InsiderFilter,
  })
)

// The Insider tab's read, in /stocks/$CODE's loader: the newest page, or the
// one older or newer than a change or a KSEI move, of the rows its filters keep.
export const ownershipChangesFn = createServerFn({ method: "GET" })
  .validator(decodeOwnershipChanges)
  .handler(({ data }) =>
    runServerEffect(
      ownershipChangesView(
        getRequest().headers,
        data.code,
        data.page,
        data.filter
      ).pipe(Effect.provide(services))
    )
  )

const decodeBrokerTrades = Schema.decodeUnknownSync(
  Schema.Struct({ code: Schema.String, filed: FiledSideKey })
)

// The trades behind an inferred broker, read as a member opens them.
export const brokerTradesFn = createServerFn({ method: "GET" })
  .validator(decodeBrokerTrades)
  .handler(({ data }) =>
    runServerEffect(
      brokerTradesView(getRequest().headers, data.code, data.filed).pipe(
        Effect.provide(services)
      )
    )
  )

// The stock picker's list; `data` is the page the visitor returns to after
// signing in again.
export const stockListFn = createServerFn({ method: "GET" })
  .validator((href: unknown) => Effect.runSync(safeRedirect(href)))
  .handler(({ data }) =>
    runServerEffect(
      stockListView(getRequest().headers, data).pipe(Effect.provide(services))
    )
  )

const decodeInvestorHarbor = Schema.decodeUnknownSync(InvestorHarborQuery)

// /investor-harbor's loader.
export const investorHarborFn = createServerFn({ method: "GET" })
  .validator(decodeInvestorHarbor)
  .handler(({ data }) =>
    runServerEffect(
      investorHarborPageView(getRequest().headers, data).pipe(
        Effect.provide(services)
      )
    )
  )

const decodeSearchListDay = Schema.decodeUnknownSync(
  Schema.Struct({ day: Schema.UndefinedOr(WibDate) })
)

// The Investor Harbor search's stocks and holders as of the map's `day` (the
// newest when undefined); `href` is the page the visitor returns to after
// signing in again.
export const investorHarborSearchListFn = createServerFn({ method: "GET" })
  .validator((data: unknown) => ({
    href: Effect.runSync(
      safeRedirect(
        typeof data === "object" && data !== null && "href" in data
          ? data.href
          : undefined
      )
    ),
    day: decodeSearchListDay(data).day,
  }))
  .handler(({ data }) =>
    runServerEffect(
      investorHarborSearchListView(
        getRequest().headers,
        data.href,
        data.day
      ).pipe(Effect.provide(services))
    )
  )

const decodeInvestorTides = Schema.decodeUnknownSync(MovesSelection)

// /investor-tides' loader.
export const investorTidesFn = createServerFn({ method: "GET" })
  .validator(decodeInvestorTides)
  .handler(({ data }) =>
    runServerEffect(
      investorTidesPageView(getRequest().headers, data).pipe(
        Effect.provide(services)
      )
    )
  )
