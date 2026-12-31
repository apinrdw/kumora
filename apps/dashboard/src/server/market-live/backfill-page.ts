// Stockbit's REST running-trade pages into running trades (spec
// apinrdw/kumora#138, "Backfill"). The relay fetches a page to answer a
// Backfill request and sends its raw body up; only the rows numbered inside
// the page's range are kept, each marked backfill. A row that doesn't decode
// is skipped.
import {
  TradeNumber,
  stockbitRowFields,
  tradeNumberValue,
  type BackfillPage,
  type RunningTrade,
  type WibDate,
} from "@workspace/relay"
import { Effect, Option, Schema } from "effect"

// Stockbit's `GET /order-trade/running-trade`: its rows on the page's
// `data.date`. Captured 2026-11-06.
const StockbitPage = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.Struct({
      date: Schema.optionalKey(Schema.String),
      running_trade: Schema.Array(Schema.Unknown),
    }),
  })
)
const StockbitRow = Schema.Struct({
  trade_number: Schema.String.check(Schema.isPattern(/^\d+$/)),
})

const decodeStockbitPage = Schema.decodeUnknownOption(StockbitPage)
const decodeStockbitRow = Schema.decodeUnknownOption(StockbitRow)

const stockbitRows = Effect.fnUntraced(function* (date: WibDate, body: string) {
  const page = decodeStockbitPage(body)
  if (Option.isNone(page)) return []
  if ((page.value.data.date ?? date) !== date) return []
  const trades: Array<RunningTrade> = []
  for (const raw of page.value.data.running_trade) {
    const row = decodeStockbitRow(raw)
    const fields = yield* stockbitRowFields(date, raw)
    if (Option.isNone(row) || Option.isNone(fields)) continue
    trades.push({
      tradeNumber: TradeNumber.make(BigInt(row.value.trade_number).toString()),
      ...fields.value,
      feeds: ["backfill"],
    })
  }
  return trades
})

// The page's trades of `date` numbered from its `from` to its `to`. An Ajaib
// page, which a relay older than 0.0.82 still sends, names no board: none of
// its trades is taken.
// Decision: Ajaib's live trades enter only after 5 s without Stockbit's
// (apps/dashboard/docs/adr/0205-ajaib-s-live-trades-stand-by-for-stockbit-s.md)
export const backfillTrades = Effect.fnUntraced(function* (
  date: WibDate,
  page: BackfillPage
) {
  if (page.feed !== "Stockbit") return []
  const from = yield* tradeNumberValue(page.from)
  const to = yield* tradeNumberValue(page.to)
  const rows = yield* stockbitRows(date, page.body)
  return yield* Effect.filter(rows, (trade) =>
    Effect.map(
      tradeNumberValue(trade.tradeNumber),
      (number) => number >= from && number <= to
    )
  )
})
