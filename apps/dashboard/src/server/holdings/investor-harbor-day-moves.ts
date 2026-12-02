// Investor Harbor's Day's holder moves (spec apinrdw/kumora#893, "Start
// page"): every above-5% holder move on the as-of trading day across all
// stocks, each against its stock's trading day before, as the above-5% parse
// run stored it, valued at the day's closes, the largest change in value
// first. A New holder crossed 5% up and an Off-list holder down.
//
// Decision: Holder moves are derived at parse time
// (apps/dashboard/docs/adr/0134-holder-moves-are-derived-at-parse-time.md)
import { StockCode, type WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import type { BrokerTotalsDb } from "../broker-totals/db.ts"
import { closesOn } from "./investor-harbor-closes.ts"
import {
  type Budgeted,
  DAY_ROWS,
  DRAWABLE_LINE,
  identityKey,
  type InvestorHarborDayMove,
  PERIODS,
  storedRows,
} from "./investor-harbor-schema.ts"

// A day's lines: each holder listed that day that moved, and each listed
// the day before and not now, at most both days' blocks.
const LINES = DAY_ROWS * 2

// The as-of day's stored lines, each with its holder's origin from its
// blocks' securities accounts: the day's, or an Off-list holder's of the
// day it is against. A block is its by the line's identity's key or its
// name that day; mixed when its accounts' origins differ.
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
export const DAY_MOVES_SQL = {
  sql: `${PERIODS}
  SELECT stock_code, holder, issuer_name, name, move, share_change,
    stake_before, stake_now, percentage_change,
    (
      SELECT CASE WHEN COUNT(DISTINCT account.origin) > 1 THEN 'mixed'
        ELSE MAX(account.origin) END
      FROM above_5_holder AS block
      JOIN above_5_account AS account USING (data_date, stock_code, no)
      WHERE block.stock_code = line.stock_code
        AND block.data_date = CASE WHEN line.move = 'off list'
          THEN (SELECT against FROM above_5_move_day
            WHERE data_date = line.data_date)
          ELSE line.data_date END
        AND (block.holder_key = ${identityKey("line.holder")}
          OR block.holder_name = line.name)
    ) AS origin
  FROM above_5_move AS line
  WHERE data_date = (SELECT day FROM asof) AND ${DRAWABLE_LINE}
  ORDER BY stock_code, holder
  LIMIT ${LINES}`,
  rows: LINES,
} satisfies Budgeted

const DayMoveRow = Schema.Struct({
  stock_code: StockCode,
  holder: Schema.String,
  issuer_name: Schema.String,
  name: Schema.String,
  move: Schema.Literals(["new", "up", "down", "transfer", "off list"]),
  share_change: Schema.NullOr(Schema.Number),
  stake_before: Schema.NullOr(Schema.Number),
  stake_now: Schema.NullOr(Schema.Number),
  percentage_change: Schema.NullOr(Schema.Number),
  origin: Schema.NullOr(Schema.Literals(["local", "foreign", "mixed"])),
})

// The lines read, unvalued: valued once the closes are read
// (`valuedDayMoves`).
export const dayMovesOf = Effect.fnUntraced(function* (
  rows: ReadonlyArray<Record<string, unknown>>
) {
  return (yield* storedRows(DayMoveRow)(rows)).map(
    (row): InvestorHarborDayMove => ({
      code: row.stock_code,
      issuerName: row.issuer_name,
      holder: row.holder,
      name: row.name,
      origin: row.origin ?? undefined,
      move: row.move,
      shareChange: row.share_change ?? undefined,
      percentageChange: row.percentage_change ?? undefined,
      stakeBefore: row.stake_before ?? undefined,
      stakeNow: row.stake_now ?? undefined,
      valueChange: undefined,
      crossing:
        row.move === "new"
          ? "up into 5%"
          : row.move === "off list"
            ? "down out of 5%"
            : undefined,
    })
  )
})

// The largest change in value first, whichever way; those without a value
// after, by their change in %, then by stock and name.
const byValue = (a: InvestorHarborDayMove, b: InvestorHarborDayMove) =>
  (a.valueChange === undefined ? 1 : 0) -
    (b.valueChange === undefined ? 1 : 0) ||
  Math.abs(b.valueChange ?? 0) - Math.abs(a.valueChange ?? 0) ||
  Math.abs(b.percentageChange ?? 0) - Math.abs(a.percentageChange ?? 0) ||
  a.code.localeCompare(b.code) ||
  a.name.localeCompare(b.name)

// Each line's change in shares at its stock's close on the day, and the
// lines in order; none valued when the closes aren't read (`closesOn`).
//
// Decision: a stake is valued at the as-of day's close, and no other
// (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
export const valuedDayMoves = Effect.fnUntraced(function* (
  day: WibDate | undefined,
  lines: ReadonlyArray<InvestorHarborDayMove>
): Effect.fn.Return<
  ReadonlyArray<InvestorHarborDayMove>,
  never,
  BrokerTotalsDb
> {
  if (day === undefined || lines.length === 0) return lines
  const closes = new Map(
    (yield* closesOn(day)).map(({ code, close }) => [code, close])
  )
  return lines
    .map((line) => {
      const close = closes.get(line.code)
      return {
        ...line,
        valueChange:
          close === undefined || line.shareChange === undefined
            ? undefined
            : line.shareChange * close,
      }
    })
    .sort(byValue)
})
