// Investor Harbor's Day's holder moves (spec apinrdw/kumora#893, "Start
// page"): every above-5% holder move on the as-of trading day across all
// stocks, each against its stock's trading day before, valued at the day's
// closes, the largest change in value first. A New holder crossed 5% up and
// an Off-list holder down.
//
// Each is its stock's map's move of the holder (`changesOf`), so a holder
// of several blocks moves as one, its blocks and accounts summed on both
// days, as on the map, not as its blocks' stored lines; and a leaving is
// its key's, summed (`leavings`), unless the key is still listed.
//
// Decision: Holder moves are derived at parse time
// (apps/dashboard/docs/adr/0134-holder-moves-are-derived-at-parse-time.md)
import type { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { placeOf } from "@/lib/investor-harbor-ids"

import type { BrokerTotalsDb } from "../broker-totals/db.ts"
import { closesOn } from "./investor-harbor-closes.ts"
import {
  Above5AccountMapRow,
  Above5MapRow,
  type Listed,
} from "./investor-harbor-holders.ts"
import {
  changesOf,
  LeavingRow,
  leavings,
  MoveRow,
  storedMoves,
} from "./investor-harbor-moves.ts"
import {
  type Budgeted,
  DAY_ROWS,
  DRAWABLE_LINE,
  type InvestorHarborDayHolderMove,
  type InvestorHarborMove,
  type InvestorHarborOffList,
  PERIODS,
  storedRows,
} from "./investor-harbor-schema.ts"
import {
  byStock,
  DAY_BEFORE,
  dayBlocks,
  originOf,
  STOCKS_IN_VIEW,
  stockLinks,
  type StockRows,
} from "./investor-harbor-stocks.ts"

// The stocks with a stored line of the as-of day: every stock a holder
// moved in, its holders' moves summed by key from its blocks.
const IN_VIEW = `${PERIODS},
  in_view AS (
    SELECT DISTINCT stock_code FROM above_5_move
    WHERE data_date = (SELECT day FROM asof) AND ${DRAWABLE_LINE}
  )`

// The day's and the day before's blocks and accounts of the stocks that
// moved, as a stock focus's map reads them, and the day's stored lines:
// those of the identities listed that day, at most its blocks, and those
// that left, at most the day before's (ADR 0134). Nothing is cut, so no
// larger move is left out for another; they are sorted once valued
// (`valuedDayHolderMoves`).
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
export const DAY_HOLDER_MOVES_ROWS: ReadonlyArray<Budgeted> = [
  ...dayBlocks(`${STOCKS_IN_VIEW} AND`, "(SELECT day FROM asof)"),
  ...dayBlocks(`${STOCKS_IN_VIEW} AND`, DAY_BEFORE),
  {
    sql: `SELECT stock_code, '5%' AS band, name, move, share_change,
      percentage_change
    FROM above_5_move
    WHERE data_date = (SELECT day FROM asof) AND move <> 'off list'
      AND ${DRAWABLE_LINE}`,
    rows: DAY_ROWS,
  },
  {
    sql: `SELECT stock_code, '5%' AS band, name, data_date, stake_before
    FROM above_5_move
    WHERE data_date = (SELECT day FROM asof) AND move = 'off list'
      AND stake_before IS NOT NULL AND ${DRAWABLE_LINE}`,
    rows: DAY_ROWS,
  },
].map(({ sql, rows }) => ({ sql: `${IN_VIEW} ${sql}`, rows }))

// A stock's holders that moved on `day`, as its map moves them (`changesOf`),
// unvalued, and its keys of the day and the day before. A stock with a
// stored line on the day was compared with a day before, as only such a
// stock has one.
//
// Decision: Investor Harbor matches holders across stocks and reports by
// holder key (apps/dashboard/docs/adr/0143-investor-harbor-matches-holders-across-stocks-and-reports-by-holder-key.md)
const stockMoves = Effect.fnUntraced(function* (
  code: StockCode,
  day: WibDate,
  rows: StockRows,
  stored: ReadonlyMap<string, typeof InvestorHarborMove.Type>
) {
  const issuerName =
    (rows.holders[0] ?? rows.holdersBefore[0])?.issuer_name ?? code
  const { links, now, before } = yield* stockLinks(code, day, undefined, rows)
  const moved = yield* changesOf(
    { day, month: undefined },
    { links, day: { now, before, compared: true }, inMonth: new Map() },
    stored,
    new Map()
  )
  const lines = moved.flatMap(
    ({ holder, name, origin, move, percentageHundredths }) =>
      move === undefined
        ? []
        : [
            {
              code,
              issuerName,
              holder,
              name,
              origin,
              move: move.kind,
              shareChange: move.shareChange,
              percentageChange: move.percentageChange,
              stakeBefore: before.get(holder)?.sum.hundredths,
              stakeNow: percentageHundredths,
              valueChange: undefined,
              crossing: move.kind === "new" ? "up into 5%" : undefined,
            } satisfies InvestorHarborDayHolderMove,
          ]
  )
  return { issuerName, lines, now, before }
})

// A key's leaving of the day, at its last listing on the day before.
const leftLine = Effect.fnUntraced(function* (
  leaving: InvestorHarborOffList,
  issuerName: string,
  last: Listed | undefined
) {
  return {
    code: leaving.code,
    issuerName,
    holder: leaving.holder,
    name: leaving.name,
    origin: last === undefined ? undefined : yield* originOf(last.origins),
    move: "off list",
    shareChange: last === undefined ? undefined : -last.shares,
    percentageChange: undefined,
    stakeBefore: leaving.percentageHundredths,
    stakeNow: undefined,
    valueChange: undefined,
    crossing: "down out of 5%",
  } satisfies InvestorHarborDayHolderMove as InvestorHarborDayHolderMove
})

// Each holder that moved on `day`, by its stock's map's rule (`stockMoves`),
// and each key that left, summed (`leavings`) unless it is still listed,
// unvalued: valued once the closes are read (`valuedDayHolderMoves`).
export const dayHolderMovesOf = Effect.fnUntraced(function* (
  day: WibDate | undefined,
  [
    holderRows = [],
    accountRows = [],
    holderBeforeRows = [],
    accountBeforeRows = [],
    moveRows = [],
    leavingRows = [],
  ]: ReadonlyArray<ReadonlyArray<Record<string, unknown>>>
) {
  if (day === undefined) return []
  const stocks = yield* byStock({
    holders: yield* storedRows(Above5MapRow)(holderRows),
    accounts: yield* storedRows(Above5AccountMapRow)(accountRows),
    month: [],
    holdersBefore: yield* storedRows(Above5MapRow)(holderBeforeRows),
    accountsBefore: yield* storedRows(Above5AccountMapRow)(accountBeforeRows),
  })
  const stored = yield* storedMoves(yield* storedRows(MoveRow)(moveRows))
  const out: Array<InvestorHarborDayHolderMove> = []
  // Each key listed on the day, and each of the day before, by place.
  const listed = new Set<string>()
  const before = new Map<string, Listed>()
  const issuers = new Map<StockCode, string>()
  for (const [code, rows] of stocks) {
    const moved = yield* stockMoves(code, day, rows, stored)
    issuers.set(code, moved.issuerName)
    out.push(...moved.lines)
    for (const key of moved.now.keys()) listed.add(yield* placeOf(code, key))
    for (const [key, { sum }] of moved.before)
      before.set(yield* placeOf(code, key), sum)
  }
  const left = yield* leavings(yield* storedRows(LeavingRow)(leavingRows))
  for (const [place, leaving] of left)
    if (!listed.has(place))
      out.push(
        yield* leftLine(
          leaving,
          issuers.get(leaving.code) ?? leaving.code,
          before.get(place)
        )
      )
  return out
})

// The largest change in value first, whichever way; those without a value
// after, by their change in %, then by stock and name.
const byValue = (
  a: InvestorHarborDayHolderMove,
  b: InvestorHarborDayHolderMove
) =>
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
export const valuedDayHolderMoves = Effect.fnUntraced(function* (
  day: WibDate | undefined,
  lines: ReadonlyArray<InvestorHarborDayHolderMove>
): Effect.fn.Return<
  ReadonlyArray<InvestorHarborDayHolderMove>,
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
