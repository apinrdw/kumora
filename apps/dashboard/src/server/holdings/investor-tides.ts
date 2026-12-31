// The Investor Tides page's read (spec apinrdw/kumora#673, "Reading";
// apinrdw/kumora#679, #680): for one period of one kind, its moves and the
// strip's counts and tides, as the kind's parse run derived them
// (derived-moves.ts): a trading day's by Daily holders' rules
// (above-5-moves.ts), an above-1% month's by Major holders'
// (above-1-moves.ts). Each period's moves are valued at its day's close, from
// the broker totals' candles of a built day, brought back to the shares the
// period's list counts around a split.
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import {
  MOVE_KINDS,
  type MoveKind,
  type MovesSelection,
  REPORT_THRESHOLD,
  STRIP_PERIODS,
} from "@/domain/holdings"
import {
  holdsNewShares,
  ListedPrice,
  listedPrices,
  type ShareSplit,
  uncountedSplits,
} from "@/domain/share-splits"

import type { ArchiveDb } from "../archive/archive-db.ts"
import { BrokerTotalsDb } from "../broker-totals/db.ts"
import { readSplits } from "../corporate-actions/store.ts"
import { decodeRows } from "../d1.ts"
import { HoldingsDb, type HoldingsDbError } from "./db.ts"
import { drawable, storedRows } from "./investor-harbor-schema.ts"

// A Transfer's custodians, from and to, and the shares that moved.
//
// Decision: a Transfer is shares crossing brokers with the total unchanged
// (apps/dashboard/docs/adr/0135-a-transfer-is-shares-crossing-brokers-with-the-total-unchanged.md)
const Transfer = Schema.Struct({
  from: Schema.Array(Schema.String),
  to: Schema.Array(Schema.String),
  shares: Schema.Number,
})

// A holder that moved in the selected period, as Investor Tides' derivation
// stored it (derived-moves.ts).
const DerivedMoveLine = Schema.Struct({
  code: StockCode,
  issuerName: Schema.String,
  holder: Schema.String,
  name: Schema.String,
  aliases: Schema.Array(Schema.String),
  renamedFrom: Schema.UndefinedOr(Schema.String),
  move: Schema.Literals(["new", "up", "down", "transfer", "off list"]),
  // The custodians of the securities accounts the move went through,
  // largest change first; the view model looks up their broker codes. None
  // on a month.
  custodians: Schema.Array(Schema.String),
  // In the period's own shares; undefined across a split of an unknown share
  // factor, but for a New holder's.
  shareChange: Schema.UndefinedOr(Schema.Number),
  stake: Schema.Struct({
    before: Schema.optional(Schema.Number),
    now: Schema.optional(Schema.Number),
  }),
  percentageChange: Schema.UndefinedOr(Schema.Number),
  trend: Schema.Array(
    Schema.Union([
      Schema.Number,
      Schema.Literals(["in", "out", "transfer"]),
      Schema.Null,
    ])
  ),
  // On a Transfer, the custodians its shares left and reached, most shares
  // first, and the shares that moved; the view model looks up their broker
  // codes.
  transfer: Schema.UndefinedOr(Transfer),
})
export type DerivedMoveLine = typeof DerivedMoveLine.Type

const MoveCounts = Schema.Struct({
  new: Schema.Number,
  up: Schema.Number,
  down: Schema.Number,
  transfer: Schema.Number,
  offList: Schema.Number,
})

// A period's tide across its stocks with a close: the value its holders
// gained and shed, the shed negative.
const StripTide = Schema.Struct({ in: Schema.Number, out: Schema.Number })

const InvestorTidesRead = Schema.Struct({
  kind: Schema.Literals(MOVE_KINDS),
  // Every derived period the kind shows, oldest first: a month's newest
  // report.
  periods: Schema.Array(WibDate),
  // The period asked for when derived, a month's being its newest report,
  // else the newest; undefined when there is none.
  period: Schema.UndefinedOr(WibDate),
  // The period the moves are against; undefined on the first parsed one.
  against: Schema.UndefinedOr(WibDate),
  lines: Schema.Array(DerivedMoveLine),
  // The selected period's closes of its lines' stocks, each for a share as
  // the period's list counts it, with the ex-date of the split that sets it
  // apart from the day's own (`uncountedSplits`); a stock without a close, or
  // whose split is held, has no tide. "not read" when the read of the closes
  // or of the splits failed.
  closes: Schema.Union([
    Schema.Array(
      Schema.Struct({
        code: StockCode,
        close: ListedPrice,
        uncounted: Schema.optional(WibDate),
      })
    ),
    Schema.Literal("not read"),
  ]),
  // The kind's last STRIP_PERIODS periods with one before, oldest first;
  // `tide` undefined when no stock of the period has a close and no
  // held split.
  strip: Schema.Array(
    Schema.Struct({
      period: WibDate,
      counts: MoveCounts,
      tide: Schema.UndefinedOr(StripTide),
    })
  ),
})
export type InvestorTidesRead = typeof InvestorTidesRead.Type

const MoveRow = Schema.Struct({
  stock_code: StockCode,
  holder: Schema.String,
  issuer_name: Schema.String,
  name: Schema.String,
  aliases: Schema.fromJsonString(Schema.Array(Schema.String)),
  renamed_from: Schema.NullOr(Schema.String),
  move: DerivedMoveLine.fields.move,
  through: Schema.fromJsonString(Schema.Array(Schema.String)),
  share_change: Schema.NullOr(Schema.Number),
  stake_before: Schema.NullOr(Schema.Number),
  stake_now: Schema.NullOr(Schema.Number),
  percentage_change: Schema.NullOr(Schema.Number),
  trend: Schema.fromJsonString(DerivedMoveLine.fields.trend),
  transfer: Schema.NullOr(Schema.fromJsonString(Transfer)),
})

const DerivedRow = Schema.Struct({
  data_date: WibDate,
  against: Schema.NullOr(WibDate),
  selected: Schema.BooleanFromBit,
})

const CountRow = Schema.Struct({
  data_date: WibDate,
  move: DerivedMoveLine.fields.move,
  lines: Schema.Number,
})

// A strip period's stock: the shares its holders gained and shed, toward
// its tide.
const SharesRow = Schema.Struct({
  data_date: WibDate,
  stock_code: StockCode,
  in_shares: Schema.Number,
  out_shares: Schema.Number,
})

const CloseRow = Schema.Struct({ stock_code: StockCode, close: Schema.Number })

// Each kind's derived lines (derived-moves.ts); the derived periods it
// shows, the CTE `periods`; and how an asked-for period, ?1, matches a
// shown one's date: a trading day by itself, a month (`YYYY-MM`) by the
// date's month.
const KINDS = {
  daily: {
    lines: "above_5_move",
    periods: "SELECT data_date, against FROM above_5_move_day",
    match: "data_date = ?1",
  },
  monthly: {
    lines: "above_1_move",
    // Decision: a calendar month with two reports shows its newest
    // (apps/dashboard/docs/adr/0134-holder-moves-are-derived-at-parse-time.md)
    periods: `SELECT data_date, against FROM above_1_move_month
      WHERE data_date IN (
        SELECT MAX(data_date) FROM above_1_move_month
        GROUP BY substr(data_date, 1, 7)
      )`,
    match: "substr(data_date, 1, 7) = ?1",
  },
} satisfies Record<
  MoveKind,
  {
    readonly lines: string
    readonly periods: string
    readonly match: string
  }
>

// The CTE `selected`: the one period the read shows, the one that
// matches ?1, else the newest. The period's lines and its date both come
// from it.
const SELECTED = (match: string) => `
  selected AS (
    SELECT COALESCE(
      (SELECT MAX(data_date) FROM periods WHERE ${match}),
      (SELECT MAX(data_date) FROM periods)
    ) AS data_date
  )`

// The CTE `strip`: the last STRIP_PERIODS of the kind's shown periods with
// one before.
const STRIP = (kind: MoveKind) => `
  strip AS (
    SELECT data_date FROM periods WHERE against IS NOT NULL
    ORDER BY data_date DESC LIMIT ${STRIP_PERIODS[kind]}
  )`

// Each strip period's stocks, one row each, with the shares their holders
// gained and shed toward the tide: an Up's or a Down's change, a crossing's
// stake above the threshold, ?1 (% × 100), only. A row per stock keeps a
// Monthly strip in budget where its lines (about 1,200 a month) would not. None
// for a stock with a line of an unknown share change: it has no tide.
//
// Decision: a crossing counts toward the tide only above the report's
// threshold (apps/dashboard/docs/adr/0167-a-crossing-counts-toward-the-tide-only-above-the-reports-threshold.md)
const SHARES_SQL = (lines: string) => `
  SELECT data_date, stock_code,
    SUM(CASE WHEN shares > 0 THEN shares ELSE 0 END) AS in_shares,
    SUM(CASE WHEN shares < 0 THEN shares ELSE 0 END) AS out_shares
  FROM (
    SELECT data_date, stock_code, share_change,
      CASE move
        WHEN 'up' THEN share_change
        WHEN 'down' THEN share_change
        WHEN 'new' THEN share_change * MAX(0, 1 - ?1 * 1.0 / stake_now)
        WHEN 'off list' THEN share_change * MAX(0, 1 - ?1 * 1.0 / stake_before)
      END AS shares
    FROM ${lines}
    WHERE data_date IN (SELECT data_date FROM strip)
  )
  GROUP BY data_date, stock_code
  HAVING COUNT(*) = COUNT(share_change)`

// `read`, or undefined, logged, when it fails.
const orNone = <A, E, R>(
  what: "closes" | "splits",
  read: Effect.Effect<A, E, R>
) =>
  Effect.catchCause(read, (cause) =>
    Effect.logError(`Investor Tides' ${what} not read`, cause).pipe(
      Effect.as(undefined)
    )
  )

// One day's closes of `codes`, through candles_by_day, and only of a built
// day. A day's codes are a period's movers: a few hundred at most.
//
// Decision: a stake is valued at the as-of day's close, and no other
// (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
const closesSql = (day: WibDate, codes: ReadonlyArray<StockCode>) => ({
  sql: `SELECT code AS stock_code, close FROM candles
  WHERE day = (SELECT day FROM built_days WHERE day = ?1)
    AND code IN (SELECT value FROM json_each(?2))
    AND ${drawable({ code: "code" })}
  LIMIT ${codes.length}`,
  rows: codes.length,
  params: [day, JSON.stringify(codes)],
})

// Each day's closes of some codes, for a share as that day's list counts it,
// and the splits they were brought back over.
interface ListedCloses {
  readonly prices: ReadonlyMap<WibDate, ReadonlyMap<StockCode, ListedPrice>>
  readonly splits: ReadonlyArray<ShareSplit>
}

// Each day's closes of its codes: one of a split's ex-date or later goes back
// to the old shares until the lists count the new. The closes and the splits
// are each in another database than the holdings: a failed read of either
// leaves every tide undefined.
//
// Decision: corporate actions adjust on read, to today's basis
// (apps/dashboard/docs/adr/0191-corporate-actions-adjust-on-read-to-today-s-basis.md)
const closesOn = Effect.fnUntraced(function* (
  codesByDay: ReadonlyMap<WibDate, ReadonlyArray<StockCode>>
): Effect.fn.Return<
  ListedCloses | "not read",
  never,
  BrokerTotalsDb | ArchiveDb
> {
  const days = [...codesByDay].filter(([, codes]) => codes.length > 0)
  if (days.length === 0) return { prices: new Map(), splits: [] }
  const readCloses = Effect.gen(function* () {
    const { rows } = yield* (yield* BrokerTotalsDb).batch(
      days.map(([day, codes]) => closesSql(day, codes))
    )
    const closes = new Map<WibDate, Map<StockCode, number>>()
    for (const [index, [day]] of days.entries())
      closes.set(
        day,
        new Map(
          (yield* storedRows(CloseRow)(rows[index] ?? [])).map(
            ({ stock_code, close }) => [stock_code, close]
          )
        )
      )
    return closes
  })
  const [closes, splits] = yield* Effect.all(
    [orNone("closes", readCloses), orNone("splits", readSplits)],
    { concurrency: "unbounded" }
  )
  if (closes === undefined || splits === undefined) return "not read"
  // A split whose new shares the oldest list counts changes no close here.
  // Left out once, or every day would go through all of them.
  const oldest = [...closes.keys()].sort()[0]
  if (oldest === undefined) return { prices: new Map(), splits: [] }
  const recent = yield* Effect.filter(splits, ({ exDate }) =>
    Effect.map(holdsNewShares(oldest, exDate), (held) => !held)
  )
  const prices = new Map<WibDate, ReadonlyMap<StockCode, ListedPrice>>()
  for (const [day, on] of closes)
    prices.set(day, yield* listedPrices(on, day, day, recent))
  return { prices, splits: recent }
})

// `day`'s closes as the page reads them, each with the split its list doesn't
// count yet.
const closesRead = Effect.fnUntraced(function* (
  closes: ListedCloses | "not read",
  day: WibDate | undefined
): Effect.fn.Return<(typeof InvestorTidesRead.Type)["closes"]> {
  if (closes === "not read") return closes
  const on = day && closes.prices.get(day)
  if (!on) return []
  const uncounted = yield* uncountedSplits(on, day, day, closes.splits)
  return [...on].map(([code, close]) => {
    const exDate = uncounted.get(code)
    return exDate === undefined
      ? { code, close }
      : { code, close, uncounted: exDate }
  })
})

// The shown periods, and for `asked` (undefined for the newest) its
// stored lines, and the strip's counts and shares, in one batch, so a parse
// run deriving a period mid-read can't mix two versions of it; then the
// closes of the selected period's stocks and the strip's.
//
// Decision: Holder moves are derived at parse time
// (apps/dashboard/docs/adr/0134-holder-moves-are-derived-at-parse-time.md)
const derivedMovesRead = Effect.fnUntraced(function* (
  kind: MoveKind,
  asked: string | undefined
) {
  const { lines, periods: shownPeriods, match } = KINDS[kind]
  const withPeriods = `WITH periods AS (${shownPeriods})`
  const withSelected = `${withPeriods}, ${SELECTED(match)}`
  const withStrip = `${withPeriods}, ${STRIP(kind)}`
  const [periodRows = [], lineRows = [], countRows = [], sharesRows = []] =
    yield* (yield* HoldingsDb).batch([
      {
        sql: `${withSelected}
        SELECT data_date, against,
          data_date = (SELECT data_date FROM selected) AS selected
        FROM periods ORDER BY data_date`,
        params: [asked ?? null],
      },
      {
        sql: `${withSelected}
        SELECT stock_code, holder, issuer_name, name, aliases, renamed_from,
          move, through, share_change, stake_before, stake_now,
          percentage_change, trend, transfer
        FROM ${lines} WHERE data_date = (SELECT data_date FROM selected)
        ORDER BY stock_code, holder`,
        params: [asked ?? null],
      },
      {
        sql: `${withStrip}
        SELECT data_date, move, COUNT(*) AS lines FROM ${lines}
        WHERE data_date IN (SELECT data_date FROM strip)
        GROUP BY data_date, move`,
        params: [],
      },
      {
        sql: `${withStrip} ${SHARES_SQL(lines)}`,
        params: [REPORT_THRESHOLD[kind] * 100],
      },
    ])
  const rows = yield* decodeRows(DerivedRow)(periodRows)
  const periods = rows.map(({ data_date }) => data_date)
  const shown = rows.find(({ selected }) => selected)
  const counts = yield* decodeRows(CountRow)(countRows)
  const countOf = (date: WibDate, move: DerivedMoveLine["move"]) =>
    counts.find((each) => each.data_date === date && each.move === move)
      ?.lines ?? 0
  const shares = yield* decodeRows(SharesRow)(sharesRows)
  const moveLines = (yield* decodeRows(MoveRow)(lineRows)).map(
    (row): DerivedMoveLine => ({
      code: row.stock_code,
      issuerName: row.issuer_name,
      holder: row.holder,
      name: row.name,
      aliases: row.aliases,
      renamedFrom: row.renamed_from ?? undefined,
      move: row.move,
      custodians: row.through,
      shareChange: row.share_change ?? undefined,
      stake: {
        ...(row.stake_before !== null && { before: row.stake_before }),
        ...(row.stake_now !== null && { now: row.stake_now }),
      },
      percentageChange: row.percentage_change ?? undefined,
      trend: row.trend,
      transfer: row.transfer ?? undefined,
    })
  )
  const stripPeriods = rows
    .filter(({ against }) => against !== null)
    .slice(-STRIP_PERIODS[kind])
    .map(({ data_date }) => data_date)
  const codesByDay = new Map<WibDate, Array<StockCode>>(
    stripPeriods.map((period) => [period, []])
  )
  for (const { data_date, stock_code } of shares)
    codesByDay.get(data_date)?.push(stock_code)
  if (shown !== undefined) {
    const selectedCodes = [...new Set(moveLines.map(({ code }) => code))]
    codesByDay.set(shown.data_date, [
      ...new Set([
        ...(codesByDay.get(shown.data_date) ?? []),
        ...selectedCodes,
      ]),
    ])
  }
  const closes = yield* closesOn(codesByDay)
  const tideOf = (period: WibDate) => {
    const closesThen =
      closes === "not read" ? undefined : closes.prices.get(period)
    const tide = { in: 0, out: 0 }
    let priced = false
    for (const { data_date, stock_code, in_shares, out_shares } of shares) {
      const close = closesThen?.get(stock_code)
      if (data_date !== period || typeof close !== "number") continue
      priced = true
      tide.in += in_shares * close
      tide.out += out_shares * close
    }
    return priced ? tide : undefined
  }
  return InvestorTidesRead.make({
    kind,
    periods,
    period: shown?.data_date,
    against: shown?.against ?? undefined,
    lines: moveLines,
    closes: yield* closesRead(closes, shown?.data_date),
    strip: stripPeriods.map((period) => ({
      period,
      counts: {
        new: countOf(period, "new"),
        up: countOf(period, "up"),
        down: countOf(period, "down"),
        transfer: countOf(period, "transfer"),
        offList: countOf(period, "off list"),
      },
      tide: tideOf(period),
    })),
  })
})

// The periods the selection's kind shows, for its period (the newest when
// absent) its moves and their closes, and the strip's counts and tides.
export const investorTidesRead = (
  selection: MovesSelection
): Effect.Effect<
  InvestorTidesRead,
  HoldingsDbError,
  HoldingsDb | BrokerTotalsDb | ArchiveDb
> =>
  derivedMovesRead(
    selection.kind,
    selection.kind === "daily" ? selection.day : selection.month
  )
