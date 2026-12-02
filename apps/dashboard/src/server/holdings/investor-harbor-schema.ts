// What Investor Harbor's read returns (spec apinrdw/kumora#733, "Holder map
// read"), and the day and month it is drawn as of.
import {
  BrokerCode,
  STOCK_CODE_MAX_LENGTH,
  StockCode,
  WibDate,
} from "@workspace/relay"
import { Effect, Schema, Struct } from "effect"

import {
  CustodianId,
  HolderKey,
  type InvestorHarborQuery,
  KseiType,
  Month,
  NAME_LENGTH,
  SplitOrigin,
} from "@/domain/holdings"

import { decodeRows } from "../d1.ts"
import { MAX_HOLDING_ROWS } from "./above-1.ts"
import { MAX_ROWS } from "./above-5.ts"
import { holderKey } from "./holder-key.ts"
import { MAX_OWNER_ROWS } from "./register-report.ts"

type QueryFocus = NonNullable<InvestorHarborQuery["focus"]>

// A focus of the map's statements, in any stock. One within a stock is an
// `OwnerFocus`, which none of them reads.
//
// Decision: a one-word ultimate beneficial owner is matched within its stock
// (apps/dashboard/docs/adr/0161-a-one-word-ultimate-beneficial-owner-is-matched-within-its-stock.md)
export type Focus =
  | Exclude<QueryFocus, { readonly kind: "holder" }>
  | {
      readonly kind: "holder"
      readonly key: HolderKey
      readonly of?: undefined
    }

// A one-word key within the stock whose report names it: that stock's own
// statements (`OWNER_REPORTED`) and links read it, and no other's.
export interface OwnerFocus {
  readonly kind: "owner"
  readonly key: HolderKey
  readonly of: StockCode
}

// A holder's move against its band's period before: the trading day before
// for the 5% band, the month before for the 1% band, as Investor Tides'
// derivation stored it.
export const InvestorHarborMove = Schema.Struct({
  kind: Schema.Literals(["new", "up", "down", "transfer"]),
  // In shares: a New holder's whole holding.
  shareChange: Schema.UndefinedOr(Schema.Number),
  // % × 100; undefined on a New holder.
  percentageChange: Schema.UndefinedOr(Schema.Number),
})

// A holder that crossed 5% between the bands' periods: under 5% in the
// month and on the day's above-5% list, or off that list since a day after
// the month and still a ≥1% holder of it. It shows this, not its move.
const InvestorHarborCrossing = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("up into 5%"),
    // Its % × 100 in the month.
    monthHundredths: Schema.Number,
  }),
  Schema.Struct({
    kind: Schema.Literal("down out of 5%"),
    // The trading day it left the above-5% list.
    since: WibDate,
  }),
])

// One holding: a holder of a stock, in one band.
export const InvestorHarborLink = Schema.Struct({
  code: StockCode,
  // The 5%-and-above band (the day's above-5% holders) or the 1%-to-5% band
  // (the month's ≥1% holders that aren't).
  band: Schema.Literals(["5%", "1%"]),
  // Its holder key: one holder across stocks and reports.
  holder: HolderKey,
  // Its first block's or row's name as published.
  name: Schema.String,
  // % of listed shares × 100.
  percentageHundredths: Schema.Number,
  // Scripless on the 5% band; scrip included on the 1% band.
  shares: Schema.Number,
  // Mixed when its accounts' or rows' origins differ; undefined when none
  // publishes one (a scrip account).
  origin: Schema.UndefinedOr(
    Schema.Literals([...SplitOrigin.literals, "mixed"])
  ),
  // From its ≥1% rows; undefined when none publishes one, as on a 5%-band
  // holder missing from the month.
  investorType: Schema.UndefinedOr(KseiType),
  // Undefined when it holds as it did, or nothing is compared.
  move: Schema.UndefinedOr(InvestorHarborMove),
  // A gap holder: in the 1% band at 5% or more in the month, with no
  // above-5% holder of its key on the day.
  gap: Schema.Boolean,
  crossing: Schema.UndefinedOr(InvestorHarborCrossing),
})
export type InvestorHarborLink = typeof InvestorHarborLink.Type

// A link before its changes are read.
export type StockLink = Omit<InvestorHarborLink, "move" | "gap" | "crossing">

// A holding the focus left: a stock focus's holder, or a holder focus's
// stock, off the day's above-5% list or the month's ≥1% list.
const InvestorHarborOffList = Schema.Struct({
  code: StockCode,
  // The report it left: the 5% band's or the 1% band's.
  band: InvestorHarborLink.fields.band,
  holder: HolderKey,
  // Its last listing's name.
  name: Schema.String,
  // The period it left, the first it was missing from: a trading day or an
  // above-1% report.
  since: WibDate,
  // Its last listing's %, × 100.
  percentageHundredths: Schema.Number,
})
export type InvestorHarborOffList = typeof InvestorHarborOffList.Type

// An above-5% holding's shares at one custodian: its securities accounts
// there, summed.
const InvestorHarborCustodianLink = Schema.Struct({
  // The holding's stock and holder key.
  code: StockCode,
  holder: HolderKey,
  custodian: CustodianId,
  // Undefined for a bank or other custodian no exchange member is.
  broker: Schema.UndefinedOr(BrokerCode),
  // The member's name as IDX lists it, else its first spelling in view.
  name: Schema.String,
  // Scripless.
  shares: Schema.Number,
})
export type InvestorHarborCustodianLink =
  typeof InvestorHarborCustodianLink.Type

// A row of a stock's register report that names one person, its ultimate
// beneficial owner: no holding, so no shares, value or move.
//
// Decision: an ultimate beneficial owner's link carries no stake
// (apps/dashboard/docs/adr/0155-an-ultimate-beneficial-owners-link-carries-no-stake.md)
const InvestorHarborOwner = Schema.Struct({
  // The stock whose report it is of.
  code: StockCode,
  // The holder key the map knows the person by: a holder's, when the stock
  // has one of the name.
  holder: HolderKey,
  // The stock it is matched in alone; undefined when it is one across stocks
  // (investor-harbor-person.ts).
  //
  // Decision: a one-word ultimate beneficial owner is matched within its stock
  // (apps/dashboard/docs/adr/0161-a-one-word-ultimate-beneficial-owner-is-matched-within-its-stock.md)
  of: Schema.optional(StockCode),
  // As the report prints it.
  name: Schema.String,
  direct: Schema.Boolean,
  // The stock's holder an indirect one holds through; undefined when not
  // exactly one fits the route.
  through: Schema.UndefinedOr(HolderKey),
  // The route's name as printed, which may be cut short; undefined when
  // none is.
  route: Schema.UndefinedOr(Schema.String),
  // The figure as printed, which an indirect one's is the route holder's;
  // undefined when it isn't a percentage.
  percentage: Schema.UndefinedOr(Schema.String),
  // It × 1000.
  thousandths: Schema.UndefinedOr(Schema.Number),
})
export type InvestorHarborOwner = typeof InvestorHarborOwner.Type

// A row of a stock's register report the map doesn't draw: it names no single
// person, or nothing a holder is matched by.
//
// Decision: an ultimate beneficial owner's link carries no stake
// (apps/dashboard/docs/adr/0155-an-ultimate-beneficial-owners-link-carries-no-stake.md)
const InvestorHarborUndrawnRow = Schema.Struct({
  ...Struct.omit(InvestorHarborOwner.fields, ["of"]),
  // The stock's holder of the name; undefined when it has none.
  holder: Schema.UndefinedOr(HolderKey),
})
export type InvestorHarborUndrawnRow = typeof InvestorHarborUndrawnRow.Type

// A stock's register report that couldn't be read.
const InvestorHarborUnreadReport = Schema.Struct({
  // The month it reports; undefined when that couldn't be read either.
  period: Schema.UndefinedOr(Month),
  // The WIB day it was published on.
  day: WibDate,
})
export type InvestorHarborUnreadReport = typeof InvestorHarborUnreadReport.Type

// A stock's register report as of the day drawn.
const InvestorHarborRegisterReport = Schema.Struct({
  // The month it reports.
  period: Month,
  // The WIB day it was published on.
  day: WibDate,
  // The PDF on IDX's site.
  url: Schema.String,
})
export type InvestorHarborRegisterReport =
  typeof InvestorHarborRegisterReport.Type

// A stock whose report as of the day names the focus holder, or a stock
// focus's owners, and those rows, none through a holder drawn.
const InvestorHarborReported = Schema.Struct({
  code: StockCode,
  report: InvestorHarborRegisterReport,
  // In the report's order.
  owners: Schema.Array(InvestorHarborOwner),
})
export type InvestorHarborReported = typeof InvestorHarborReported.Type

const InvestorHarborFocus = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("stock"),
    code: StockCode,
    // As the day's or the month's report prints it; undefined when
    // neither lists the stock.
    issuerName: Schema.UndefinedOr(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("holder"),
    key: HolderKey,
    // Its largest holding's name as published, else its latest Off list
    // name, else as a register report prints it; undefined when none lists
    // the key.
    name: Schema.UndefinedOr(Schema.String),
    // As the query's.
    of: Schema.optional(StockCode),
  }),
  Schema.Struct({
    kind: Schema.Literal("custodian"),
    id: CustodianId,
    broker: InvestorHarborCustodianLink.fields.broker,
    // As its links name it; undefined when no account of the day is
    // there.
    name: Schema.UndefinedOr(Schema.String),
  }),
])
export type InvestorHarborFocus = typeof InvestorHarborFocus.Type

// An above-5% holder's move on the as-of trading day, in any stock, against
// the stock's trading day before, as its stock's map moves it: a line of the
// Day's holder moves (investor-harbor-day-holder-moves.ts).
const InvestorHarborDayHolderMove = Schema.Struct({
  code: StockCode,
  issuerName: Schema.String,
  // Its holder key.
  holder: Schema.String,
  // Its first block's name that day, or its last listing's when Off list.
  name: Schema.String,
  // Its blocks' accounts', mixed when they differ; undefined when none is
  // found.
  origin: InvestorHarborLink.fields.origin,
  move: Schema.Literals(["new", "up", "down", "transfer", "off list"]),
  // In shares: a New holder's whole holding, an Off-list holder's last,
  // negative.
  shareChange: Schema.UndefinedOr(Schema.Number),
  // % × 100: the change, and the stake the day before and that day, each
  // undefined where it isn't listed.
  percentageChange: Schema.UndefinedOr(Schema.Number),
  stakeBefore: Schema.UndefinedOr(Schema.Number),
  stakeNow: Schema.UndefinedOr(Schema.Number),
  // The change in value: the change in shares at the stock's close that
  // day, in rupiah; undefined with no close.
  valueChange: Schema.UndefinedOr(Schema.Number),
  // A New holder crossed 5% up, an Off-list holder down.
  crossing: Schema.UndefinedOr(
    Schema.Literals(["up into 5%", "down out of 5%"])
  ),
})
export type InvestorHarborDayHolderMove =
  typeof InvestorHarborDayHolderMove.Type

export const InvestorHarborRead = Schema.Struct({
  // The 5% band's trading day: the one asked for, else the newest;
  // undefined when it is refused or no above-5% day is parsed.
  day: Schema.UndefinedOr(WibDate),
  // The day asked for when no above-5% report of it is parsed: the map is
  // then drawn as of no day, with no links and no stocks.
  refused: Schema.UndefinedOr(WibDate),
  // Every parsed above-5% day, oldest first: the as-of picker's days.
  days: Schema.Array(WibDate),
  // The 1% band's above-1% report: the newest on or before the day.
  month: Schema.UndefinedOr(WibDate),
  focus: Schema.UndefinedOr(InvestorHarborFocus),
  // The first hop: a stock focus's holders, or a holder focus's stocks.
  links: Schema.Array(InvestorHarborLink),
  // The second hop: each first-hop holder's other stocks, or each
  // first-hop stock's other holders, every one, uncapped.
  hops: Schema.Array(InvestorHarborLink),
  // Each 5%-band link of the two hops at each of its custodians, by stock,
  // holder and custodian.
  custodians: Schema.Array(InvestorHarborCustodianLink),
  // Each stock the links and the Off list reach, by code, with its issuer
  // name as its report prints it.
  issuers: Schema.Array(
    Schema.Struct({ code: StockCode, issuerName: Schema.String })
  ),
  // The as-of day's close of each stock of a stock or holder focus's two
  // hops; none for a stock with no candle of that day, and none at all for
  // a custodian focus, which shows no values.
  closes: Schema.Array(
    Schema.Struct({ code: StockCode, close: Schema.Number })
  ),
  // The focus's earlier holdings: off their list in their band's period and
  // in neither band now, each once, by its latest leaving. None without a
  // focus.
  offList: Schema.Array(InvestorHarborOffList),
  // Whether older leavings were left out of the Off list: it reads only
  // the newest, a day's accounts at the above-5% parse's cap (ADR 0133).
  offListCut: Schema.Boolean,
  // A stock focus's register report; undefined for another focus, and when
  // none was published by the day.
  registerReport: Schema.UndefinedOr(InvestorHarborRegisterReport),
  // Its rows that name one person, in its order.
  owners: Schema.Array(InvestorHarborOwner),
  // The other stocks reporting a stock focus's owners, or the stocks
  // reporting a focus holder, by code.
  reported: Schema.Array(InvestorHarborReported),
  // Whether some were left out: only so many rows are read (ADR 0133).
  reportedCut: Schema.Boolean,
  // Its other rows, in its order.
  undrawnRows: Schema.Array(InvestorHarborUndrawnRow),
  // A stock focus's newest register report by the day, when it couldn't be
  // read: `registerReport` is then an older one, or none.
  unreadReport: Schema.UndefinedOr(InvestorHarborUnreadReport),
  // With no focus, the stocks with the most ≥1% holders in the month; none
  // with a focus.
  mostHeld: Schema.Array(
    Schema.Struct({
      code: StockCode,
      issuerName: Schema.String,
      holders: Schema.Number,
    })
  ),
  // With no focus, the Day's holder moves, the largest change in value
  // first; none with a focus.
  dayHolderMoves: Schema.Array(InvestorHarborDayHolderMove),
})
export type InvestorHarborRead = typeof InvestorHarborRead.Type

// A statement of Investor Harbor's reads and the most rows it returns: a
// budget in the parse caps (ADR 0045), which no number of periods parsed
// raises. Rows the Worker decodes are at most the budgets' sum, however
// the statement's scans grow. tests/server/holdings/investor-harbor-heap.test.ts
// holds each statement to its budget.
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
export interface Budgeted {
  readonly sql: string
  readonly rows: number
}

// An above-5% day's rows at the parse's cap: its blocks, or its
// securities accounts.
export const DAY_ROWS = MAX_ROWS

// An above-1% month's rows at the parse's cap.
export const MONTH_ROWS = MAX_HOLDING_ROWS

// A register report's rows at the parse's cap.
export const OWNER_ROWS = MAX_OWNER_ROWS

// The day the map is drawn as of, `asof`, and the 1% band's month,
// `band_month`. ?1 is the day asked for, null for the newest; a day asked
// for that has no above-5% report leaves both null, so nothing is read.
// With no above-5% day parsed, the newest month is the 1% band's.
export const PERIODS = `WITH asof AS (
    SELECT CASE WHEN ?1 IS NULL
      THEN (SELECT MAX(data_date) FROM above_5_day)
      ELSE (SELECT data_date FROM above_5_day WHERE data_date = ?1)
    END AS day
  ),
  band_month AS (
    SELECT MAX(data_date) AS month FROM above_1_month
    WHERE data_date <= (SELECT day FROM asof)
      OR (?1 IS NULL AND (SELECT day FROM asof) IS NULL)
  )`

// The day and the month the map is drawn as of.
export const PERIODS_SQL = {
  sql: `${PERIODS}
  SELECT (SELECT day FROM asof) AS day, (SELECT month FROM band_month) AS month`,
  rows: 1,
} satisfies Budgeted

export const PeriodsRow = Schema.Struct({
  day: Schema.NullOr(WibDate),
  month: Schema.NullOr(WibDate),
})

// Whether the SQL `code` is a `StockCode`: one of capitals, digits and
// dashes, after two capitals and a dot or not, at most its length. SQLite
// has no regex: a GLOB of the class negated finds a character outside it.
const isStockCodeSql = (code: string) =>
  `(length(${code}) BETWEEN 1 AND ${STOCK_CODE_MAX_LENGTH} AND (
    ${code} NOT GLOB '*[^A-Z0-9-]*'
    OR (${code} GLOB '[A-Z][A-Z].?*'
      AND substr(${code}, 4) NOT GLOB '*[^A-Z0-9-]*')
  ))`

// JavaScript's whitespace, `\s`, by code point: what `HolderKey`'s `\S`
// finds none of in a blank key.
const WHITESPACE = [
  9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198,
  8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279,
]

// Whether the SQL `key` is a `HolderKey`: not blank, at most a name long.
const isHolderKeySql = (key: string) =>
  `(trim(${key}, char(${WHITESPACE.join(", ")})) <> ''
    AND length(${key}) <= ${NAME_LENGTH})`

// The one rule of which stored rows Investor Harbor draws, in SQL: a row
// whose `code` is a stock code and whose `key`, where it has one, a holder
// key. The parsers only trim a code and cap its length, and key a name of
// legal-form words blank, so every statement takes it in its WHERE, before
// any grouping, count, window or LIMIT: a bad row takes no place in a
// ranking, a budget or a cut (codex review of apinrdw/kumora#741, round
// 12), and one report's bad row fails no read of every other.
//
// Decision: Investor Harbor matches holders across stocks and reports by
// holder key (apps/dashboard/docs/adr/0143-investor-harbor-matches-holders-across-stocks-and-reports-by-holder-key.md)
export const drawable = ({
  code,
  key,
}: {
  readonly code: string
  readonly key?: string
}) =>
  key === undefined
    ? isStockCodeSql(code)
    : `${isStockCodeSql(code)} AND ${isHolderKeySql(key)}`

// Whether a row of a holder's, a block or a month's ≥1% holding, is one the
// map draws.
export const DRAWABLE_HOLDING = drawable({
  code: "stock_code",
  key: "holder_key",
})

// Whether a row of a stock's, such as a securities account, is of a stock
// the map draws.
export const DRAWABLE_STOCK = drawable({ code: "stock_code" })

// The key of the SQL `identity`, an Investor Tides line's: an identity is
// `<key>#<n>` (lib/holder-identity.ts), and a key can hold a `#` itself,
// so its key is all before the final `#` and digits.
export const identityKey = (identity: string) =>
  `substr(${identity}, 1, length(rtrim(${identity}, '0123456789')) - 1)`

// Whether an Investor Tides line is of a row the map draws: its stock code and
// its identity's key (`drawable`).
export const DRAWABLE_LINE = drawable({
  code: "stock_code",
  key: identityKey("holder"),
})

const isStockCode = Schema.is(StockCode)
const isHolderKey = Schema.is(HolderKey)

// A statement's rows as `row`s, each whose stored `stock_code` or
// `holder_key` isn't of its shape left out: the decode's guard behind
// `drawable`, which every statement already applies in SQL. Every Investor
// Harbor statement that returns a stored code or key is read through this.
//
// Decision: Investor Harbor matches holders across stocks and reports by
// holder key (apps/dashboard/docs/adr/0143-investor-harbor-matches-holders-across-stocks-and-reports-by-holder-key.md)
export const storedRows = <A, I>(row: Schema.Codec<A, I>) => {
  const decode = decodeRows(row)
  return (rows: ReadonlyArray<Record<string, unknown>>) =>
    decode(
      rows.filter(
        ({ stock_code: code, holder_key: key }) =>
          (code === undefined || isStockCode(code)) &&
          (key === undefined || isHolderKey(key))
      )
    )
}

// A name's holder key, or none for a name that keys blank (legal-form
// words only): no holder is matched by it.
export const nameKey = (name: string) =>
  Effect.map(holderKey(name), (key) => (isHolderKey(key) ? key : undefined))
