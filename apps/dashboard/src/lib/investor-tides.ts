// The Investor Tides page's view model (spec apinrdw/kumora#673, "Holder
// moves"; apinrdw/kumora#679, #680): from the Investor Tides read, every
// holder that moved in the selected period across the market, grouped by
// stock with each stock's tide, and the strip's periods, each by the Daily
// holders view model's rules for a day or Major holders' for a month, as the
// period's parse run derived them (server/holdings/derived-moves.ts), so the
// page and a stock's panel never disagree.
import type { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { type MoveKind, tideShares } from "@/domain/holdings"
import type { ListedPrice } from "@/domain/share-splits"
import { throughOf, type Transfer, transferThrough } from "@/lib/daily-holders"
import type { HolderId, Move, TrendCell } from "@/lib/holder-identity"
import type {
  DerivedMoveLine,
  InvestorTidesRead,
} from "@/server/holdings/investor-tides"

// Which stocks the direction filter keeps: every one, or those whose tide
// ran in or out.
export const DIRECTIONS = ["all", "in", "out"] as const
export type Direction = (typeof DIRECTIONS)[number]

// What a filter button shows: every move, or one kind of move.
const MOVE_FILTERS = [
  "all",
  "new",
  "up",
  "down",
  "transfer",
  "off list",
] as const
export type MoveFilter = (typeof MOVE_FILTERS)[number]

export interface MoveLine {
  readonly code: StockCode
  readonly issuerName: string
  readonly holder: HolderId
  readonly name: string
  readonly aliases: ReadonlyArray<string>
  readonly renamedFrom: string | undefined
  readonly move: Exclude<Move, "unchanged">
  readonly through: ReadonlyArray<BrokerCode | "custodian">
  // Against the period before: a New holder's whole holding, an Off-list
  // holder's whole last holding out, as the report gives no shares under
  // its threshold. In the period's shares; undefined across a split whose ratio
  // isn't known.
  readonly shareChange: number | undefined
  // % × 100; absent on the side where it isn't listed.
  readonly stake: { readonly before?: number; readonly now?: number }
  readonly percentageChange: number | undefined
  // On a Transfer, the brokers its shares left and reached; else none.
  readonly transfer: Transfer<BrokerCode | "custodian"> | undefined
  readonly trend: ReadonlyArray<TrendCell>
  // Its tide shares at the stock's close; undefined without a close or a share
  // change, while its split is held, or on a Transfer. A crossing's is its least.
  readonly value: number | undefined
}

// Why a stock that moved has no tide: "split held" gives its old shares no
// value at the new close, and "split ratio unknown" a line no share change.
export type Untided =
  | "no close"
  | "split held"
  | "split ratio unknown"
  | "transfer only"

// What a page says of a stock with no tide: its reason, or that the closes
// couldn't be read, when it may well have had one.
export type NoTide = Untided | "not read"

// A stock that moved in the period, its holders' moves largest value first.
export interface StockTide {
  readonly code: StockCode
  readonly issuerName: string
  readonly lines: ReadonlyArray<MoveLine>
  // The sum of its lines' values; undefined when `untided` says why.
  readonly tide: number | undefined
  readonly untided: NoTide | undefined
  // The ex-date of the split whose new shares the period's list doesn't count
  // yet, so the lots times the day's close don't give the values.
  readonly uncounted: WibDate | undefined
  readonly crossings: { readonly in: number; readonly out: number }
}

export interface MoveCounts {
  readonly new: number
  readonly up: number
  readonly down: number
  readonly transfer: number
  readonly offList: number
}

export interface InvestorTides {
  readonly kind: MoveKind
  // A data date: Daily's trading day, or Monthly's report month's.
  readonly period: WibDate
  // The period the moves are against; undefined on the first parsed one.
  readonly against: WibDate | undefined
  // By stock code, then most % first.
  readonly lines: ReadonlyArray<MoveLine>
  // By stock code.
  readonly stocks: ReadonlyArray<StockTide>
  readonly counts: MoveCounts
  // The stocks with a line.
  readonly stockCount: number
  // The tides of the stocks with one: what flowed in, and out (negative).
  // Undefined when none has.
  readonly tide: { readonly in: number; readonly out: number } | undefined
  // The last STRIP_PERIODS periods with one before, oldest first.
  readonly strip: InvestorTidesRead["strip"]
}

// A derived line, its Through's custodians as broker codes.
const derivedLine = Effect.fnUntraced(function* (line: DerivedMoveLine) {
  const { custodians, transfer, ...rest } = line
  return {
    ...rest,
    holder: line.holder as HolderId,
    through: yield* throughOf(custodians),
    transfer: transfer && (yield* transferThrough(transfer)),
  } satisfies UnvaluedLine
})

// A line before it is valued.
export type UnvaluedLine = Omit<MoveLine, "value">

// The period's closes, each for a share as its list counts it; "not read"
// when they couldn't be.
type Closes = ReadonlyMap<StockCode, ListedPrice> | "not read"

const closeOf = (closes: Closes, code: StockCode) =>
  closes === "not read" ? closes : (closes.get(code) ?? "no close")

// `line` valued at its stock's close.
const valued = Effect.fnUntraced(function* (
  kind: MoveKind,
  closes: Closes,
  line: UnvaluedLine
) {
  const close = closeOf(closes, line.code)
  return {
    ...line,
    value:
      typeof close !== "number" ||
      line.move === "transfer" ||
      line.shareChange === undefined
        ? undefined
        : (yield* tideShares(kind, line.move, line.shareChange, line.stake)) *
          close,
  } satisfies MoveLine
})

const valueOf = ({ value, shareChange }: MoveLine) =>
  Math.abs(value ?? shareChange ?? 0)

// The stocks of `lines`, by stock code, each with its tide at `closes` and
// its split in `uncounted`.
const stocksOf = (
  lines: ReadonlyArray<MoveLine>,
  closes: Closes,
  uncounted: ReadonlyMap<StockCode, WibDate>
) =>
  Effect.sync(() => {
    const byCode = new Map<StockCode, Array<MoveLine>>()
    for (const line of lines) {
      const of = byCode.get(line.code)
      if (of) of.push(line)
      else byCode.set(line.code, [line])
    }
    return [...byCode.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, of]): StockTide => {
        const counted = of.filter(({ move }) => move !== "transfer")
        const close = closeOf(closes, code)
        const untided: NoTide | undefined =
          counted.length === 0
            ? "transfer only"
            : typeof close !== "number"
              ? close
              : counted.some(({ shareChange }) => shareChange === undefined)
                ? "split ratio unknown"
                : undefined
        return {
          code,
          issuerName: of[0]?.issuerName ?? code,
          lines: [...of].sort((a, b) => valueOf(b) - valueOf(a)),
          tide:
            untided === undefined
              ? counted.reduce((sum, { value }) => sum + (value ?? 0), 0)
              : undefined,
          untided,
          uncounted: uncounted.get(code),
          crossings: {
            in: of.filter(({ move }) => move === "new").length,
            out: of.filter(({ move }) => move === "off list").length,
          },
        }
      })
  })

const stakeOf = ({ stake }: MoveLine) => stake.now ?? stake.before ?? 0

// The selected period's moves and the strip; undefined when nothing is
// parsed.
export const investorTidesView = Effect.fnUntraced(function* (
  read: InvestorTidesRead
): Effect.fn.Return<InvestorTides | undefined> {
  const { period, strip, against, kind } = read
  if (period === undefined) return undefined
  const closes = read.closes === "not read" ? [] : read.closes
  return yield* investorTidesOf(
    { kind, period, against, strip },
    yield* Effect.forEach(read.lines, derivedLine),
    read.closes === "not read"
      ? read.closes
      : new Map(closes.map(({ code, close }) => [code, close])),
    new Map(
      closes.flatMap(({ code, uncounted }) =>
        uncounted === undefined ? [] : [[code, uncounted]]
      )
    )
  )
})

// A period's lines, valued at `closes`, as the page shows them, `uncounted`
// the splits its list doesn't count yet.
export const investorTidesOf = Effect.fnUntraced(function* (
  {
    kind,
    period,
    against,
    strip,
  }: Pick<InvestorTides, "kind" | "period" | "against" | "strip">,
  unvalued: ReadonlyArray<UnvaluedLine>,
  closes: Closes,
  uncounted: ReadonlyMap<StockCode, WibDate>
) {
  const lines = yield* Effect.forEach(unvalued, (line) =>
    valued(kind, closes, line)
  )
  lines.sort((a, b) => a.code.localeCompare(b.code) || stakeOf(b) - stakeOf(a))
  const stocks = yield* stocksOf(lines, closes, uncounted)
  const tided = stocks.filter(({ tide }) => tide !== undefined)
  // What the tided stocks' lines flowed in (sign 1) or out (-1).
  const flowed = (sign: 1 | -1) =>
    tided
      .flatMap((stock) => stock.lines)
      .reduce((sum, { value = 0 }) => (value * sign > 0 ? sum + value : sum), 0)
  const counted = (move: MoveLine["move"]) =>
    lines.filter((line) => line.move === move).length
  return {
    kind,
    period,
    against,
    lines,
    counts: {
      new: counted("new"),
      up: counted("up"),
      down: counted("down"),
      transfer: counted("transfer"),
      offList: counted("off list"),
    },
    stocks,
    stockCount: stocks.length,
    tide: tided.length === 0 ? undefined : { in: flowed(1), out: flowed(-1) },
    strip,
  } satisfies InvestorTides
})

// The lines `filter` keeps whose stock code, issuer name or holder name
// holds `search`, or whose Through has it as a broker code, any case.
export const visibleLines = (
  lines: ReadonlyArray<MoveLine>,
  filter: MoveFilter,
  search: string
) =>
  Effect.sync(() => {
    const term = search.trim().toUpperCase()
    return lines.filter(
      (line) =>
        (filter === "all" || line.move === filter) &&
        (term === "" ||
          line.code.includes(term) ||
          line.issuerName.toUpperCase().includes(term) ||
          line.name.toUpperCase().includes(term) ||
          line.through.some((broker) => broker === term))
    )
  })

// The stocks `direction` keeps, each with the lines `filter` and `search`
// keep, a stock with none left out. In and Out keep a tide that ran that
// way, never a stock without one.
export const visibleStocks = Effect.fnUntraced(function* (
  stocks: ReadonlyArray<StockTide>,
  direction: Direction,
  filter: MoveFilter,
  search: string
) {
  const shown: Array<StockTide> = []
  for (const stock of stocks) {
    if (
      direction !== "all" &&
      (stock.tide === undefined ||
        (direction === "in" ? stock.tide <= 0 : stock.tide >= 0))
    )
      continue
    const lines = yield* visibleLines(stock.lines, filter, search)
    if (lines.length > 0) shown.push({ ...stock, lines })
  }
  return shown
})

/**
 * The value a strip's bars reach full length at: two and a half times the
 * 80th percentile of `values` (made positive), at most their largest. A
 * block-deal period's bar runs past it, clipped, instead of flattening the
 * rest.
 */
export const stripScale = (values: ReadonlyArray<number>) =>
  Effect.sync(() => {
    const sorted = values
      .map(Math.abs)
      .filter((value) => value > 0)
      .sort((a, b) => a - b)
    const largest = sorted.at(-1)
    if (largest === undefined) return 1
    const typical = sorted[Math.floor(sorted.length * 0.8)] ?? largest
    return Math.min(largest, typical * 2.5)
  })

const linesOf = (stocks: ReadonlyArray<StockTide>) =>
  stocks.flatMap(({ lines }) => lines)

const bySize =
  <A>(size: (item: A) => number | undefined) =>
  (a: A, b: A) =>
    Math.abs(size(b) ?? 0) - Math.abs(size(a) ?? 0)

// The `limit` lines of `stocks` with a value, the largest either way first.
export const largestMoves = (stocks: ReadonlyArray<StockTide>, limit: number) =>
  Effect.sync(() =>
    linesOf(stocks)
      .filter(({ value }) => value !== undefined)
      .sort(bySize(({ value }) => value))
      .slice(0, limit)
  )

// A broker's share of the shown tides: the values of the moves it led, and
// how many.
interface BrokerTide {
  readonly broker: BrokerCode | "custodian"
  readonly value: number
  readonly moves: number
}

// The `limit` brokers of `stocks`' valued moves, the largest net value
// either way first. A move's whole value counts toward its first broker,
// the account of its largest change: the view keeps no split of a value
// across a holder's accounts, so one through several brokers isn't divided.
export const brokerTides = (stocks: ReadonlyArray<StockTide>, limit: number) =>
  Effect.sync(() => {
    const brokers = new Map<BrokerCode | "custodian", BrokerTide>()
    for (const { through, value } of linesOf(stocks)) {
      const broker = through[0]
      if (broker === undefined || value === undefined) continue
      const was = brokers.get(broker)
      brokers.set(broker, {
        broker,
        value: (was?.value ?? 0) + value,
        moves: (was?.moves ?? 0) + 1,
      })
    }
    return [...brokers.values()]
      .sort(bySize(({ value }) => value))
      .slice(0, limit)
  })

// The `limit` lines of `stocks` whose stake changed, the largest change in
// percent either way first.
export const stakeChanges = (stocks: ReadonlyArray<StockTide>, limit: number) =>
  Effect.sync(() =>
    linesOf(stocks)
      .filter(
        ({ percentageChange }) =>
          percentageChange !== undefined && percentageChange !== 0
      )
      .sort(bySize(({ percentageChange }) => percentageChange))
      .slice(0, limit)
  )

// The `limit` lines of `stocks` that crossed the threshold, New or Off list,
// the largest value first and those without one last.
export const crossingLines = (
  stocks: ReadonlyArray<StockTide>,
  limit: number
) =>
  Effect.sync(() =>
    linesOf(stocks)
      .filter(({ move }) => move === "new" || move === "off list")
      .sort(bySize(({ value }) => value))
      .slice(0, limit)
  )
