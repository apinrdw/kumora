// The stock page's server side, /stocks/$CODE (spec apinrdw/kumora#363,
// "Stock page UI"): open to every signed-in member, through the access
// policy's `stocks` feature.
import { StockCode, type WibDate } from "@workspace/relay"
import { NotFound } from "@workspace/server"
import { Effect, Option, Schema } from "effect"

import type { InventoryWindow } from "@/lib/broker-inventory"
import { Auth } from "@/server/auth/auth"
import { decide } from "@/server/auth/policy"
import { refusal } from "@/server/auth/refusal"
import { accountOf } from "@/server/auth/session-account"
import type { InvestorHarborQuery, MovesSelection } from "@/domain/holdings"
import { brokerInventory } from "@/server/broker-totals/inventory"
import { investorHarborRead } from "@/server/holdings/investor-harbor"
import { investorHarborSearchList } from "@/server/holdings/investor-harbor-search-list"
import { investorTidesRead } from "@/server/holdings/investor-tides"
import { stockList, stockPage } from "@/server/holdings/stock-page"
import { marketToday } from "@/server/market-live/market-clock"

const authorize = Effect.fnUntraced(function* (headers: Headers, href: string) {
  const session = yield* (yield* Auth).getSession(headers)
  const decision = yield* decide(yield* accountOf(session), "stocks.view", {
    feature: "stocks",
  })
  if (decision._tag === "Deny") return yield* refusal(decision.reason, href)
})

// A code that isn't a stock code is not found, so a typo never reads as a
// stock with no data.
const stockCode = Effect.fnUntraced(function* (code: string) {
  const stock = Schema.decodeUnknownOption(StockCode)(code)
  if (Option.isNone(stock)) return yield* new NotFound({ message: "" })
  return stock.value
})

// `month` is the URL's, `YYYY-MM`.
export const stockPageView = Effect.fn("stockPageView")(function* (
  headers: Headers,
  code: string,
  month: string | undefined
) {
  yield* authorize(headers, `/stocks/${encodeURIComponent(code)}?tab=holdings`)
  return yield* stockPage(yield* stockCode(code), month)
})

// The Broker inventory tab's read, as of today on Market Live Waves' clock.
export const brokerInventoryView = Effect.fn("brokerInventoryView")(function* (
  headers: Headers,
  code: string,
  window: InventoryWindow
) {
  yield* authorize(headers, `/stocks/${encodeURIComponent(code)}`)
  return yield* brokerInventory(
    yield* stockCode(code),
    window,
    yield* marketToday
  )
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
