// Investor Harbor's read (spec apinrdw/kumora#733, "Holder map read"): as of
// one trading day, the focus's links in two bands, the day's above-5%
// holders and the ≥1% holders of the newest above-1% month on or before
// it, and the links a hop beyond: a focus stock's holders' other stocks, or
// a focus holder's stocks' other holders. With no focus, the stocks with
// the most ≥1% holders and the Day's holder moves.
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import {
  HolderKey,
  type InvestorHarborQuery,
  isOneWord,
  type SplitOrigin,
} from "@/domain/holdings"
import { placeOf } from "@/lib/investor-harbor-ids"

import type { BrokerTotalsDb } from "../broker-totals/db.ts"
import { decodeRows } from "../d1.ts"
import { HoldingsDb, type HoldingsDbError } from "./db.ts"
import { closesInView } from "./investor-harbor-closes.ts"
import {
  DAY_MOVES_SQL,
  dayMovesOf,
  valuedDayMoves,
} from "./investor-harbor-day-moves.ts"
import {
  custodianLinks,
  custodianNames,
  custodianOf,
  custodianSpellings,
  type HoldingAccounts,
} from "./investor-harbor-custodians.ts"
import {
  Above1MapRow,
  Above5AccountMapRow,
  Above5MapRow,
  listedHolders,
  monthHolders,
} from "./investor-harbor-holders.ts"
import {
  changesOf,
  CrossingRow,
  crossingsDown,
  MoveRow,
  storedMoves,
} from "./investor-harbor-moves.ts"
import {
  type Folded,
  holderInOf,
  largestFolded,
} from "./investor-harbor-drawn-as.ts"
import { OFF_LIST, offListOf, offListRead } from "./investor-harbor-off-list.ts"
import { OWNERS, ownersOf } from "./investor-harbor-owners.ts"
import {
  OWNER_REPORTED,
  ownerReported,
  REPORTED,
  REPORTED_IN_VIEW,
  reportedStocks,
} from "./investor-harbor-reported.ts"
import {
  type Budgeted,
  DAY_ROWS,
  DRAWABLE_HOLDING,
  DRAWABLE_LINE,
  DRAWABLE_STOCK,
  type Focus,
  type InvestorHarborCustodianLink,
  type InvestorHarborFocus,
  type InvestorHarborLink,
  type InvestorHarborOffList,
  InvestorHarborRead,
  type InvestorHarborReported,
  identityKey,
  MONTH_ROWS,
  type OwnerFocus,
  PERIODS,
  PERIODS_SQL,
  PeriodsRow,
  type StockLink,
  storedRows,
} from "./investor-harbor-schema.ts"
import { UNDRAWN, undrawnOf } from "./investor-harbor-undrawn.ts"

// The stocks the landing view lists.
const MOST_HELD = 20

// The stocks a focus's map reads, `in_view`, from ?2: a stock focus's code
// and every stock its holders hold in either band, or every stock a focus
// holder's key holds in either band, each with the stocks whose register report
// names them (investor-harbor-reported.ts), or every stock with a securities
// account of the day at a focus custodian, ?2 then its spellings as a JSON
// array (`custodianSpellings`). A holder holds a stock on the map by its
// key, whatever stock it was first listed in.
//
// Decision: Investor Harbor matches holders across stocks and reports by
// holder key (apps/dashboard/docs/adr/0143-investor-harbor-matches-holders-across-stocks-and-reports-by-holder-key.md)
const IN_VIEW: Record<Focus["kind"], string> = {
  stock: `${PERIODS}, ${REPORTED_IN_VIEW.stock},
  focus_keys AS (
    SELECT holder_key FROM above_5_holder
    WHERE stock_code = ?2 AND data_date = (SELECT day FROM asof)
      AND ${DRAWABLE_HOLDING}
    UNION
    SELECT holder_key FROM above_1_holding
    WHERE stock_code = ?2 AND data_date = (SELECT month FROM band_month)
      AND ${DRAWABLE_HOLDING}
  ),
  in_view AS (
    SELECT ?2 AS stock_code
    UNION
    SELECT stock_code FROM above_5_holder
    WHERE data_date = (SELECT day FROM asof)
      AND holder_key IN (SELECT holder_key FROM focus_keys)
      AND ${DRAWABLE_HOLDING}
    UNION
    SELECT stock_code FROM above_1_holding
    WHERE data_date = (SELECT month FROM band_month)
      AND holder_key IN (SELECT holder_key FROM focus_keys)
      AND ${DRAWABLE_HOLDING}
    UNION
    SELECT stock_code FROM reported_stock
  )`,
  holder: `${PERIODS}, ${REPORTED_IN_VIEW.holder},
  in_view AS (
    SELECT stock_code FROM above_5_holder
    WHERE holder_key = ?2 AND data_date = (SELECT day FROM asof)
      AND ${DRAWABLE_HOLDING}
    UNION
    SELECT stock_code FROM above_1_holding
    WHERE holder_key = ?2 AND data_date = (SELECT month FROM band_month)
      AND ${DRAWABLE_HOLDING}
    UNION
    SELECT stock_code FROM reported_stock
  )`,
  // Through above_5_account_by_custodian: the custodian's accounts of the
  // day, not the whole day's. An account emptied to 0 shares holds nothing
  // there (`custodianLinks`).
  custodian: `${PERIODS},
  in_view AS (
    SELECT DISTINCT stock_code FROM above_5_account
    WHERE custodian IN (SELECT value FROM json_each(?2))
      AND data_date = (SELECT day FROM asof) AND scripless > 0
      AND ${DRAWABLE_STOCK}
  )`,
}

const STOCKS_IN_VIEW = "stock_code IN (SELECT stock_code FROM in_view)"

// The trading day before the day drawn as of: the 5% band's moves are
// against it.
const DAY_BEFORE = `(SELECT MAX(data_date) FROM above_5_day
  WHERE data_date < (SELECT day FROM asof))`

// One day's blocks and accounts of the stocks `and` picks, the day `day`
// selects: the day's and the day before's go through this one statement
// pair, so both are folded alike (`stockLinks`).
const dayBlocks = (and: string, day: string): ReadonlyArray<Budgeted> => [
  {
    sql: `SELECT stock_code, data_date, no, issuer_name, holder_name,
      holder_key, scripless, percentage_hundredths
    FROM above_5_holder
    WHERE ${and} ${DRAWABLE_HOLDING} AND data_date = ${day}
    ORDER BY stock_code, no`,
    rows: DAY_ROWS,
  },
  {
    sql: `SELECT stock_code, data_date, no, custodian, account_name,
      origin, domicile, scripless
    FROM above_5_account
    WHERE ${and} ${DRAWABLE_STOCK} AND data_date = ${day}
    ORDER BY stock_code, no, ordinal`,
    rows: DAY_ROWS,
  },
]

// The day's blocks and accounts and the month's ≥1% rows that `links`
// are made of, of the stocks `where` picks, or of every stock with none:
// at most one whole day and one whole month, each within its report's
// parse cap (ADR 0045).
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
export const linkRows = (where?: string): ReadonlyArray<Budgeted> => {
  const and = where === undefined ? "" : `${where} AND`
  return [
    ...dayBlocks(and, "(SELECT day FROM asof)"),
    {
      sql: `SELECT stock_code, data_date, holder_key, investor_name,
        classification, investor_type, origin, domicile, controller,
        scripless, scrip, total, percentage_hundredths, issuer_name
      FROM above_1_holding
      WHERE ${and} ${DRAWABLE_HOLDING}
        AND data_date = (SELECT month FROM band_month)
      ORDER BY stock_code, seq`,
      rows: MONTH_ROWS,
    },
  ]
}

// The stocks in view's day and month. A focus has no cap, so a nominee hub
// reads every stock (`linkRows`), and their stored lines.
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
const IN_VIEW_ROWS: ReadonlyArray<Budgeted> = [
  ...linkRows(STOCKS_IN_VIEW),
  // Their stored moves of the identities listed now: the day's against
  // the trading day before, the month's against the month before. A
  // period's lines of a stock listed now are at most its holders.
  //
  // Decision: Holder moves are derived at parse time
  // (apps/dashboard/docs/adr/0134-holder-moves-are-derived-at-parse-time.md)
  {
    sql: `SELECT stock_code, '5%' AS band, name, move, share_change,
      percentage_change
    FROM above_5_move
    WHERE ${STOCKS_IN_VIEW} AND data_date = (SELECT day FROM asof)
      AND move <> 'off list' AND ${DRAWABLE_LINE}
    UNION ALL
    SELECT stock_code, '1%' AS band, name, move, share_change,
      percentage_change
    FROM above_1_move
    WHERE ${STOCKS_IN_VIEW} AND data_date = (SELECT month FROM band_month)
      AND move <> 'off list' AND ${DRAWABLE_LINE}`,
    rows: DAY_ROWS + MONTH_ROWS,
  },
  // The month's ≥1% holders that left the above-5% list after the month:
  // each key's newest leaving between the month and the day of an identity
  // that hasn't come back since. An identity starts with the key it was
  // first listed under (lib/holder-identity.ts), so matching it to the
  // month's keys and grouping by that key returns a row per month holder,
  // at most the month's rows, however many identities left under one key
  // (ADR 0133). One renamed since is missed, and shows its move, not Down
  // out of 5%.
  //
  // Decision: Investor Harbor matches holders across stocks and reports by
  // holder key (apps/dashboard/docs/adr/0143-investor-harbor-matches-holders-across-stocks-and-reports-by-holder-key.md)
  {
    sql: `SELECT stock_code, holder_key, MAX(data_date) AS data_date FROM (
      SELECT stock_code, ${identityKey("holder")} AS holder_key,
        move, data_date,
        ROW_NUMBER() OVER (
          PARTITION BY stock_code, holder ORDER BY data_date DESC
        ) AS nth
      FROM above_5_move AS line
      WHERE ${STOCKS_IN_VIEW} AND move IN ('new', 'off list')
        AND data_date > (SELECT month FROM band_month)
        AND data_date <= (SELECT day FROM asof)
        AND ${DRAWABLE_LINE}
        AND ${identityKey("holder")} IN (
          SELECT holder_key FROM above_1_holding
          WHERE stock_code = line.stock_code
            AND data_date = (SELECT month FROM band_month)
            AND ${DRAWABLE_HOLDING}
        )
    )
    WHERE nth = 1 AND move = 'off list'
    GROUP BY stock_code, holder_key`,
    rows: MONTH_ROWS,
  },
  // The day before's blocks and accounts of the stocks in view, read and
  // folded as the day's are: a key of several blocks on either day moves
  // by its blocks summed on both days (`dayMove`), and a repeat folds into
  // the block it repeats whatever its key, so the day before's are read
  // whole, not by key (apinrdw/kumora#741's tenth review). One day's, at
  // most its rows.
  //
  // Decision: Investor Harbor matches holders across stocks and reports by
  // holder key (apps/dashboard/docs/adr/0143-investor-harbor-matches-holders-across-stocks-and-reports-by-holder-key.md)
  ...dayBlocks(`${STOCKS_IN_VIEW} AND`, DAY_BEFORE),
  // The stocks in view first listed on the day, whose holders Investor Tides
  // compares with no day: at most the day's blocks.
  {
    sql: `SELECT DISTINCT stock_code FROM above_5_holder AS h
    WHERE ${STOCKS_IN_VIEW} AND data_date = (SELECT day FROM asof)
      AND ${DRAWABLE_HOLDING}
      AND NOT EXISTS (
        SELECT 1 FROM above_5_holder AS earlier
        WHERE earlier.stock_code = h.stock_code
          AND earlier.data_date < h.data_date
      )`,
    rows: DAY_ROWS,
  },
]

const DayRow = Schema.Struct({ data_date: WibDate })

const FirstListedRow = Schema.Struct({ stock_code: StockCode })

const MostHeldRow = Schema.Struct({
  stock_code: StockCode,
  issuer_name: Schema.String,
  holders: Schema.Number,
})

// The landing view's stocks most held.
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
const MOST_HELD_SQL = {
  sql: `${PERIODS}
  SELECT stock_code, MAX(issuer_name) AS issuer_name,
    COUNT(DISTINCT holder_key) AS holders
  FROM above_1_holding
  WHERE data_date = (SELECT month FROM band_month) AND ${DRAWABLE_HOLDING}
  GROUP BY stock_code
  ORDER BY holders DESC, stock_code
  LIMIT ${MOST_HELD}`,
  rows: MOST_HELD,
} satisfies Budgeted

// The as-of picker's days: the newest that fit a day's rows at the cap,
// over 30 years of trading days, oldest first.
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
const DAYS_SQL = {
  sql: `SELECT data_date FROM (
    SELECT data_date FROM above_5_day ORDER BY data_date DESC LIMIT ${DAY_ROWS}
  )
  ORDER BY data_date`,
  rows: DAY_ROWS,
} satisfies Budgeted

const originOf = (origins: ReadonlyArray<SplitOrigin | undefined>) =>
  Effect.sync((): InvestorHarborLink["origin"] => {
    const set = new Set(origins.filter((origin) => origin !== undefined))
    if (set.size > 1) return "mixed"
    return [...set][0]
  })

// One stock's rows of the day and the month, and of the day before.
export interface StockRows {
  readonly holders: Array<typeof Above5MapRow.Type>
  readonly accounts: Array<typeof Above5AccountMapRow.Type>
  readonly month: Array<typeof Above1MapRow.Type>
  readonly holdersBefore: Array<typeof Above5MapRow.Type>
  readonly accountsBefore: Array<typeof Above5AccountMapRow.Type>
}

// The rows of each stock in view, by code, in the order read.
export const byStock = (read: {
  readonly [K in keyof StockRows]: ReadonlyArray<StockRows[K][number]>
}) =>
  Effect.sync(() => {
    const stocks = new Map<StockCode, StockRows>()
    const of = (code: StockCode) => {
      const known = stocks.get(code)
      if (known !== undefined) return known
      const rows: StockRows = {
        holders: [],
        accounts: [],
        month: [],
        holdersBefore: [],
        accountsBefore: [],
      }
      stocks.set(code, rows)
      return rows
    }
    for (const row of read.holders) of(row.stock_code).holders.push(row)
    for (const row of read.accounts) of(row.stock_code).accounts.push(row)
    for (const row of read.month) of(row.stock_code).month.push(row)
    for (const row of read.holdersBefore)
      of(row.stock_code).holdersBefore.push(row)
    for (const row of read.accountsBefore)
      of(row.stock_code).accountsBefore.push(row)
    return stocks
  })

// A stock's links: its above-5% holders of the day, repeats folded, then
// the month's ≥1% holders whose key none of the day's blocks carries, each
// summed by key (`investor-harbor-holders.ts`). The search lists holders by
// these links too, so it offers no key the map folds away.
//
// Decision: Investor Harbor matches holders across stocks and reports by
// holder key (apps/dashboard/docs/adr/0143-investor-harbor-matches-holders-across-stocks-and-reports-by-holder-key.md)
export const stockLinks = Effect.fnUntraced(function* (
  code: StockCode,
  day: WibDate | undefined,
  month: WibDate | undefined,
  rows: StockRows
) {
  const above5 =
    day === undefined
      ? []
      : yield* listedHolders(code, day, rows.holders, rows.accounts)
  const dayBefore = rows.holdersBefore[0]?.data_date
  const before =
    dayBefore === undefined
      ? []
      : yield* listedHolders(
          code,
          WibDate.make(dayBefore),
          rows.holdersBefore,
          rows.accountsBefore
        )
  const above1 =
    month === undefined ? [] : yield* monthHolders(code, month, rows.month)
  const typeOf = new Map(above1.map(({ key, sum }) => [key, sum.type]))
  const inAbove5 = new Set(
    rows.holders.map(({ holder_key }) => HolderKey.make(holder_key))
  )
  const links: Array<StockLink> = []
  for (const { key, sum } of above5)
    links.push({
      code,
      band: "5%",
      holder: key,
      name: sum.name,
      percentageHundredths: sum.hundredths,
      shares: sum.shares,
      origin: yield* originOf(sum.origins),
      investorType: typeOf.get(key),
    })
  for (const { key, sum } of above1) {
    if (inAbove5.has(key)) continue
    links.push({
      code,
      band: "1%",
      holder: key,
      name: sum.name,
      percentageHundredths: sum.hundredths,
      shares: sum.shares,
      origin: yield* originOf(sum.origins),
      investorType: sum.type,
    })
  }
  return {
    links,
    // Each 5%-band holder of the day and of the day before, repeats
    // collapsed alike, by key.
    now: new Map(above5.map((holder) => [holder.key, holder])),
    before: new Map(before.map((holder) => [holder.key, holder])),
    inMonth: new Map(above1.map(({ key, sum }) => [key, sum.hundredths])),
  }
})

// ?2 of a focus's statements: a stock code, a holder key, or a custodian's
// spellings of the day as a JSON array.
const focusParam = (focus: Focus, spellings: ReadonlyArray<string>) =>
  Effect.sync((): string =>
    focus.kind === "stock"
      ? focus.code
      : focus.kind === "holder"
        ? focus.key
        : JSON.stringify(spellings)
  )

// Each stock in view's links, with their changes.
const linksInView = Effect.fnUntraced(function* (
  periods: {
    readonly day: WibDate | undefined
    readonly month: WibDate | undefined
  },
  rest: ReadonlyArray<ReadonlyArray<Record<string, unknown>>>
) {
  const [
    holderRows = [],
    accountRows = [],
    monthRows = [],
    moveRows = [],
    crossingRows = [],
    holderBeforeRows = [],
    accountBeforeRows = [],
    firstListedRows = [],
  ] = rest
  const stocks = yield* byStock({
    holders: yield* storedRows(Above5MapRow)(holderRows),
    accounts: yield* storedRows(Above5AccountMapRow)(accountRows),
    month: yield* storedRows(Above1MapRow)(monthRows),
    holdersBefore: yield* storedRows(Above5MapRow)(holderBeforeRows),
    accountsBefore: yield* storedRows(Above5AccountMapRow)(accountBeforeRows),
  })
  const firstListed = new Set(
    (yield* storedRows(FirstListedRow)(firstListedRows)).map(
      ({ stock_code }) => stock_code
    )
  )
  const moves = yield* storedMoves(yield* storedRows(MoveRow)(moveRows))
  const down = yield* crossingsDown(
    yield* storedRows(CrossingRow)(crossingRows)
  )
  const links: Array<InvestorHarborLink> = []
  const accounts: Array<HoldingAccounts> = []
  const issuers = new Map<StockCode, string>()
  const folded: Array<Folded> = []
  for (const [code, rows] of stocks) {
    const issuer = rows.holders[0]?.issuer_name ?? rows.month[0]?.issuer_name
    if (issuer !== undefined) issuers.set(code, issuer)
    const {
      links: stockOf,
      now,
      before,
      inMonth,
    } = yield* stockLinks(code, periods.day, periods.month, rows)
    for (const [holder, { sum }] of now) {
      accounts.push({ code, holder, accounts: sum.accounts })
      for (const alias of sum.aliases)
        folded.push({ code, alias, key: holder, hundredths: sum.hundredths })
    }
    links.push(
      ...(yield* changesOf(
        periods,
        {
          links: stockOf,
          day: { now, before, compared: !firstListed.has(code) },
          inMonth,
        },
        moves,
        down
      ))
    )
  }
  return {
    links,
    issuers,
    custodians: yield* custodianLinks(accounts),
    // Each key whose repeat blocks folded into another key's block of the
    // day: that key, the largest of them where several.
    folded: yield* largestFolded(folded),
    holderIn: yield* holderInOf(links, folded),
  }
})

// The places of `links`.
const placesOf = Effect.fnUntraced(function* (
  links: Iterable<{ readonly code: StockCode; readonly holder: HolderKey }>
) {
  const places = new Set<string>()
  for (const { code, holder } of links) places.add(yield* placeOf(code, holder))
  return places
})

// The first hop and the second: a stock focus's holders and each one's
// other stocks, a holder focus's stocks and each one's other holders, or a
// custodian focus's holdings, the 5%-band links with an account there, and
// none beyond.
const hopsOf = Effect.fnUntraced(function* (
  focus: Focus,
  links: ReadonlyArray<InvestorHarborLink>,
  custodians: ReadonlyArray<InvestorHarborCustodianLink>
) {
  if (focus.kind === "stock") {
    const first = links.filter(({ code }) => code === focus.code)
    const holders = new Set(first.map(({ holder }) => holder))
    return {
      first,
      second: links.filter(
        ({ code, holder }) => code !== focus.code && holders.has(holder)
      ),
    }
  }
  if (focus.kind === "custodian") {
    const through = yield* placesOf(
      custodians.filter(({ custodian }) => custodian === focus.id)
    )
    const first: Array<InvestorHarborLink> = []
    for (const link of links)
      if (
        link.band === "5%" &&
        through.has(yield* placeOf(link.code, link.holder))
      )
        first.push(link)
    return { first, second: [] }
  }
  const first = links.filter(({ holder }) => holder === focus.key)
  const stocks = new Set(first.map(({ code }) => code))
  return {
    first,
    second: links.filter(
      ({ code, holder }) => holder !== focus.key && stocks.has(code)
    ),
  }
})

// The day asked for and a custodian focus's spellings: a custodian focus
// reads its spellings first (`custodianSpellings`), then the map as of the
// day they are of.
const askOf = Effect.fnUntraced(function* (
  focus: Focus | undefined,
  day: WibDate | undefined
) {
  if (focus?.kind !== "custodian")
    return { asked: day ?? null, spellings: [] as ReadonlyArray<string> }
  const { day: asked, spellings } = yield* custodianSpellings(
    focus.id,
    day ?? null
  )
  return { asked, spellings }
})

// The statements a focus reads after the periods and the days: the stocks
// most held and the Day's holder moves with none, else the stocks in view, the focus's Off list, a
// stock focus's register report, and the stocks reporting the focus holder or
// its owners.
const focusStatements = Effect.fnUntraced(function* (
  focus: Focus | undefined,
  asked: WibDate | null,
  spellings: ReadonlyArray<string>
) {
  if (focus === undefined)
    return [
      { ...MOST_HELD_SQL, params: [asked] },
      { ...DAY_MOVES_SQL, params: [asked] },
    ]
  const params = [asked, yield* focusParam(focus, spellings)]
  return [
    ...IN_VIEW_ROWS.map(({ sql, rows }) => ({
      sql: `${IN_VIEW[focus.kind]} ${sql}`,
      params,
      rows,
    })),
    ...OFF_LIST[focus.kind].map((statement) => ({ ...statement, params })),
    ...OWNERS[focus.kind].map((statement) => ({ ...statement, params })),
    ...UNDRAWN[focus.kind].map((statement) => ({ ...statement, params })),
    ...REPORTED[focus.kind].map((statement) => ({ ...statement, params })),
  ]
})

// The landing view's stocks most held.
const mostHeldOf = Effect.fnUntraced(function* (
  rows: ReadonlyArray<Record<string, unknown>>
) {
  return (yield* storedRows(MostHeldRow)(rows)).map(
    ({ stock_code, issuer_name, holders }) => ({
      code: stock_code,
      issuerName: issuer_name,
      holders,
    })
  )
})

// A focus as it is read: a key of several words is one holder in every stock,
// so takes no `of`, and one of one word with an `of` is its stock's alone.
//
// Decision: a one-word ultimate beneficial owner is matched within its stock
// (apps/dashboard/docs/adr/0161-a-one-word-ultimate-beneficial-owner-is-matched-within-its-stock.md)
const readAs = Effect.fnUntraced(function* (
  focus: InvestorHarborQuery["focus"]
): Effect.fn.Return<Focus | OwnerFocus | undefined> {
  if (focus?.kind !== "holder") return focus
  const { key, of } = focus
  return of === undefined || !(yield* isOneWord(key))
    ? { kind: "holder", key }
    : { kind: "owner", key, of }
})

// The key a holder focus is read under, if another read is due: a key with no
// holding and no report of its own is the one it folds into.
const resolvedKey = (
  focus: Focus,
  {
    first,
    reported,
    folded,
  }: {
    readonly first: ReadonlyArray<InvestorHarborLink>
    readonly reported: ReadonlyArray<InvestorHarborReported>
    readonly folded: ReadonlyMap<HolderKey, HolderKey>
  }
) =>
  Effect.sync(() =>
    focus.kind === "holder" && first.length === 0 && reported.length === 0
      ? folded.get(focus.key)
      : undefined
  )

type HoldingsRead = Omit<InvestorHarborRead, "closes">

// Every read's first two statements.
const datesOf = (asked: WibDate | null) => [
  { ...PERIODS_SQL, params: [asked] },
  { ...DAYS_SQL, params: [] },
]

// A map of their rows with nothing on it.
const emptyRead = Effect.fnUntraced(function* (
  day: WibDate | undefined,
  periodRows: ReadonlyArray<Record<string, unknown>>,
  dayRows: ReadonlyArray<Record<string, unknown>>
) {
  const [periods] = yield* decodeRows(PeriodsRow)(periodRows)
  const shownDay = periods?.day ?? undefined
  return {
    day: shownDay,
    refused: shownDay === undefined ? day : undefined,
    days: (yield* decodeRows(DayRow)(dayRows)).map(
      ({ data_date }) => data_date
    ),
    month: periods?.month ?? undefined,
    focus: undefined,
    links: [],
    hops: [],
    custodians: [],
    issuers: [],
    offList: [],
    offListCut: false,
    registerReport: undefined,
    owners: [],
    reported: [],
    reportedCut: false,
    undrawnRows: [],
    unreadReport: undefined,
    mostHeld: [],
    dayMoves: [],
  } satisfies HoldingsRead as HoldingsRead
})

const issuersOf = (issuers: ReadonlyMap<StockCode, string>) =>
  Effect.sync(() =>
    [...issuers]
      .map(([code, issuerName]) => ({ code, issuerName }))
      .sort((a, b) => a.code.localeCompare(b.code))
  )

// The map of an owner within its stock: no holding, leaving or custodian, and
// its stock's report. Every statement is of the stock ?2 alone, and the holdings
// read, for the holder the key is drawn as there, take no key, so no other
// stock's row of the key can be on it. One that is the stock's holder, now or on
// its Off list, is that holder, across stocks: its key.
//
// Decision: a one-word ultimate beneficial owner is matched within its stock
// (apps/dashboard/docs/adr/0161-a-one-word-ultimate-beneficial-owner-is-matched-within-its-stock.md)
const ownerRead = Effect.fnUntraced(function* (
  focus: OwnerFocus,
  day: WibDate | undefined
) {
  const asked = day ?? null
  const ofStock = linkRows("stock_code = ?2")
  const [periodRows = [], dayRows = [], ...rest] =
    yield* (yield* HoldingsDb).batch([
      ...datesOf(asked),
      ...ofStock.map(({ sql, rows }) => ({
        sql: `${PERIODS} ${sql}`,
        params: [asked, focus.of],
        rows,
      })),
      ...OWNER_REPORTED.map((statement) => ({
        ...statement,
        params: [asked, focus.of, focus.key],
      })),
    ])
  const read = yield* emptyRead(day, periodRows, dayRows)
  const { issuers, holderIn } = yield* linksInView(
    read,
    rest.slice(0, ofStock.length)
  )
  const { into, reported } = yield* ownerReported(
    focus,
    rest.slice(ofStock.length),
    holderIn
  )
  if (into !== undefined) return into
  return {
    ...read,
    focus: {
      kind: "holder",
      key: focus.key,
      name: reported[0]?.owners[0]?.name,
      of: focus.of,
    },
    issuers: yield* issuersOf(issuers),
    reported,
  } satisfies HoldingsRead as HoldingsRead
})

// The map of a focus, or the landing view, without its closes, in one batch, so
// a parse run replacing a period mid-read can't mix two versions of it.
const focusRead = Effect.fnUntraced(function* (
  focus: Focus | undefined,
  day: WibDate | undefined
): Effect.fn.Return<HoldingsRead, HoldingsDbError, HoldingsDb> {
  const { asked, spellings } = yield* askOf(focus, day)
  const [periodRows = [], dayRows = [], ...rest] =
    yield* (yield* HoldingsDb).batch([
      ...datesOf(asked),
      ...(yield* focusStatements(focus, asked, spellings)),
    ])
  const read = yield* emptyRead(day, periodRows, dayRows)
  if (focus === undefined)
    return {
      ...read,
      mostHeld: yield* mostHeldOf(rest[0] ?? []),
      dayMoves: yield* dayMovesOf(rest[1] ?? []),
    }
  const { links, issuers, custodians, folded, holderIn } = yield* linksInView(
    read,
    rest.slice(0, IN_VIEW_ROWS.length)
  )
  const { first, second } = yield* hopsOf(focus, links, custodians)
  const ownersFrom = IN_VIEW_ROWS.length + OFF_LIST[focus.kind].length
  const undrawnFrom = ownersFrom + OWNERS[focus.kind].length
  const reportedFrom = undrawnFrom + UNDRAWN[focus.kind].length
  const offRead = yield* offListRead(
    focus,
    rest.slice(IN_VIEW_ROWS.length, ownersFrom)
  )
  const offListCut = offRead.cut
  const offList = yield* offListOf(focus, first, offRead.leavings)
  const owned = yield* ownersOf(
    rest.slice(ownersFrom, undrawnFrom),
    first,
    holderIn
  )
  const { reported, reportedCut, reportedIssuers } = yield* reportedStocks(
    focus,
    rest.slice(reportedFrom),
    owned.owners,
    holderIn
  )
  // A holder focus on a key the day lists only as repeats of another key's
  // blocks, so holding nothing as itself, is that key's: the map reads it,
  // and the page puts its key in the URL. One that other stocks report is
  // itself there.
  const into = yield* resolvedKey(focus, {
    first,
    reported,
    folded,
  })
  if (into !== undefined)
    return yield* focusRead({ kind: "holder", key: into }, day)
  for (const [code, issuer] of [...reportedIssuers, ...offRead.issuers])
    if (!issuers.has(code)) issuers.set(code, issuer)
  const inView = yield* placesOf([...first, ...second])
  const custodiansInView: Array<InvestorHarborCustodianLink> = []
  for (const link of custodians)
    if (inView.has(yield* placeOf(link.code, link.holder)))
      custodiansInView.push(link)
  return {
    ...read,
    focus: yield* focusOf(
      focus,
      first,
      offList,
      reported,
      issuers,
      custodians,
      spellings
    ),
    links: first,
    hops: second,
    custodians: custodiansInView,
    issuers: yield* issuersOf(issuers),
    offList,
    offListCut,
    ...owned,
    ...(yield* undrawnOf(
      rest.slice(undrawnFrom, reportedFrom),
      first,
      holderIn
    )),
    reported,
    reportedCut,
  }
})

// The map of `query` without its closes.
const holdingsRead = Effect.fnUntraced(function* ({
  focus: query,
  day,
}: InvestorHarborQuery) {
  const focus = yield* readAs(query)
  if (focus?.kind !== "owner") return yield* focusRead(focus, day)
  const owned = yield* ownerRead(focus, day)
  return typeof owned === "string"
    ? yield* focusRead({ kind: "holder", key: owned }, day)
    : owned
})

// The map of `query`, with the closes of its stocks on the day it is drawn
// as of.
export const investorHarborRead = Effect.fnUntraced(function* (
  query: InvestorHarborQuery
): Effect.fn.Return<
  InvestorHarborRead,
  HoldingsDbError,
  HoldingsDb | BrokerTotalsDb
> {
  const read = yield* holdingsRead(query)
  return InvestorHarborRead.make({
    ...read,
    closes: yield* closesInView(read),
    dayMoves: yield* valuedDayMoves(read.day, read.dayMoves),
  })
})

// A holder focus, by its largest holding's name, else its latest Off list
// name, else as a report prints it.
const holderFocusOf = (
  focus: Extract<Focus, { kind: "holder" }>,
  links: ReadonlyArray<InvestorHarborLink>,
  offList: ReadonlyArray<InvestorHarborOffList>,
  reported: ReadonlyArray<InvestorHarborReported>
) =>
  Effect.sync((): InvestorHarborFocus => {
    const largest = links.reduce<InvestorHarborLink | undefined>(
      (most, link) =>
        most === undefined ||
        link.percentageHundredths > most.percentageHundredths
          ? link
          : most,
      undefined
    )
    const latest = offList.reduce<InvestorHarborOffList | undefined>(
      (newest, left) =>
        newest === undefined || left.since > newest.since ? left : newest,
      undefined
    )
    return {
      kind: "holder",
      key: focus.key satisfies HolderKey,
      name: largest?.name ?? latest?.name ?? reported[0]?.owners[0]?.name,
    }
  })

const focusOf = Effect.fnUntraced(function* (
  focus: Focus,
  links: ReadonlyArray<InvestorHarborLink>,
  offList: ReadonlyArray<InvestorHarborOffList>,
  reported: ReadonlyArray<InvestorHarborReported>,
  issuers: ReadonlyMap<StockCode, string>,
  custodians: ReadonlyArray<InvestorHarborCustodianLink>,
  spellings: ReadonlyArray<string>
): Effect.fn.Return<InvestorHarborFocus> {
  if (focus.kind === "stock")
    return {
      kind: "stock",
      code: focus.code,
      issuerName: issuers.get(focus.code),
    }
  if (focus.kind === "custodian") {
    const named = custodians.find(({ custodian }) => custodian === focus.id)
    const [spelling] = spellings
    const known =
      named ??
      (spelling === undefined
        ? undefined
        : {
            broker: (yield* custodianOf(spelling)).broker,
            name: (yield* custodianNames([spelling])).get(focus.id),
          })
    return {
      kind: "custodian",
      id: focus.id,
      broker: known?.broker,
      name: known?.name,
    }
  }
  return yield* holderFocusOf(focus, links, offList, reported)
})
