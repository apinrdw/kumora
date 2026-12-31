// The stock page's server side, /stocks/$CODE (spec apinrdw/kumora#363,
// "Stock page UI"): open to every signed-in member, through the access
// policy's `stocks` feature.
import { StockCode, type WibDate } from "@workspace/relay"
import { NotFound } from "@workspace/server"
import { Effect, Option, Schema } from "effect"

import type { InsiderFilter, PageKey } from "@/domain/ownership-changes"
import type { InventoryWindow } from "@/lib/inventory-view"
import { stockHref } from "@/lib/stock-search"
import { Auth } from "@/server/auth/auth"
import { decide } from "@/server/auth/policy"
import { refusal } from "@/server/auth/refusal"
import { accountOf } from "@/server/auth/session-account"
import type {
  InvestorHarborQuery,
  Month,
  MovesSelection,
} from "@/domain/holdings"
import { brokerInventory } from "@/server/broker-totals/inventory"
import { investorHarborRead } from "@/server/holdings/investor-harbor"
import { investorHarborSearchList } from "@/server/holdings/investor-harbor-search-list"
import { investorTidesRead } from "@/server/holdings/investor-tides"
import { issuerName, stockList, stockPage } from "@/server/holdings/stock-page"
import {
  brokerTrades,
  type FiledSideKey,
} from "@/server/inferred-brokers/trades"
import { marketToday } from "@/server/market-live/market-clock"
import { insiderTab } from "@/server/ownership-changes/insider-tab"

// The account, once the policy lets it view stocks.
const authorize = Effect.fnUntraced(function* (headers: Headers, href: string) {
  const session = yield* (yield* Auth).getSession(headers)
  const account = yield* accountOf(session)
  const decision = yield* decide(account, "stocks.view", { feature: "stocks" })
  if (decision._tag === "Deny") return yield* refusal(decision.reason, href)
  return account
})

// A code that isn't a stock code is not found, so a typo never reads as a
// stock with no data.
const stockCode = Effect.fnUntraced(function* (code: string) {
  const stock = Schema.decodeUnknownOption(StockCode)(code)
  if (Option.isNone(stock)) return yield* new NotFound({ message: "" })
  return stock.value
})

// `month` is what a tab left open since an earlier Release sends
// (`stockPage`).
export const stockPageView = Effect.fn("stockPageView")(function* (
  headers: Headers,
  code: string,
  month: Month | undefined
) {
  // Decision: the Stock page opens on Broker inventory, Holdings at ?tab=holdings
  // (apps/dashboard/docs/adr/0172-the-stock-page-opens-on-broker-inventory.md)
  yield* authorize(headers, yield* stockHref(code, "holdings"))
  return yield* stockPage(yield* stockCode(code), month)
})

// The Broker inventory tab's read, as of today on Market Live Waves' clock,
// and the stock's code and issuer name for the page's header, which the
// read doesn't carry.
export const brokerInventoryView = Effect.fn("brokerInventoryView")(function* (
  headers: Headers,
  code: string,
  window: InventoryWindow
) {
  // Decision: the Stock page opens on Broker inventory, Holdings at ?tab=holdings
  // (apps/dashboard/docs/adr/0172-the-stock-page-opens-on-broker-inventory.md)
  yield* authorize(headers, yield* stockHref(code, "brokers"))
  const stock = yield* stockCode(code)
  const [read, name] = yield* Effect.all(
    [brokerInventory(stock, window, yield* marketToday), issuerName(stock)],
    { concurrency: "unbounded" }
  )
  return { code: stock, read, issuerName: name }
})

// The Insider tab's page of the stock's ownership changes and KSEI moves, the
// rows `filter` keeps, its insider net buying as of today on Market Live
// Waves' clock, the stock's code and issuer name for the page's header, and
// whether the viewer may open the admin Disclosure list, which an ownership
// change's row then links.
export const ownershipChangesView = Effect.fn("ownershipChangesView")(
  function* (
    headers: Headers,
    code: string,
    page: PageKey | undefined,
    filter: InsiderFilter
  ) {
    // Decision: the Stock page opens on Broker inventory, Holdings at ?tab=holdings
    // (apps/dashboard/docs/adr/0172-the-stock-page-opens-on-broker-inventory.md)
    const account = yield* authorize(
      headers,
      yield* stockHref(code, "ownership-changes")
    )
    const stock = yield* stockCode(code)
    const [tab, name, admin] = yield* Effect.all(
      [
        insiderTab(stock, page, filter, yield* marketToday),
        issuerName(stock),
        decide(account, "admin.view-disclosure-archive", { feature: "admin" }),
      ],
      { concurrency: "unbounded" }
    )
    return {
      code: stock,
      ...tab,
      issuerName: name,
      admin: admin._tag === "Allow",
    }
  }
)

// The trades behind an inferred broker on the Insider tab, and undefined once
// its match is no longer current.
export const brokerTradesView = Effect.fn("brokerTradesView")(function* (
  headers: Headers,
  code: string,
  filed: FiledSideKey
) {
  // Decision: the Stock page opens on Broker inventory, Holdings at ?tab=holdings
  // (apps/dashboard/docs/adr/0172-the-stock-page-opens-on-broker-inventory.md)
  yield* authorize(headers, yield* stockHref(code, "ownership-changes"))
  return yield* brokerTrades(yield* stockCode(code), filed)
})

export const stockListView = Effect.fn("stockListView")(function* (
  headers: Headers,
  href: string
) {
  yield* authorize(headers, href)
  return yield* stockList
})

// /investor-tides' read, open to every signed-in member as the stock page is.
export const investorHarborPageView = Effect.fn("investorHarborPageView")(
  function* (headers: Headers, query: InvestorHarborQuery) {
    yield* authorize(headers, "/investor-harbor")
    return yield* investorHarborRead(query)
  }
)

// The Investor Harbor search's stocks and holders as of `day`;
// `href` is the page the visitor returns to after signing in again.
export const investorHarborSearchListView = Effect.fn(
  "investorHarborSearchListView"
)(function* (headers: Headers, href: string, day: WibDate | undefined) {
  yield* authorize(headers, href)
  return yield* investorHarborSearchList(day)
})

export const investorTidesPageView = Effect.fn("investorTidesPageView")(
  function* (headers: Headers, selection: MovesSelection) {
    yield* authorize(headers, "/investor-tides")
    return yield* investorTidesRead(selection)
  }
)
