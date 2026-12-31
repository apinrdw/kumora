// Investor Harbor's read (spec apinrdw/kumora#733, "Holder map read"): as of
// the latest trading day, the focus's links in two bands, the day's above-5%
// holders and the ≥1% holders of the newest above-1% month on or before
// it, and the links a hop beyond: a focus stock's holders' other stocks, or
// a focus holder's stocks' other holders. With no focus, only its periods.
//
// Decision: Investor Harbor shows only the latest trading day
// (apps/dashboard/docs/adr/0189-investor-harbor-shows-only-the-latest-trading-day.md)
import { StockCode, type WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import {
  type HolderKey,
  type InvestorHarborQuery,
  isOneWord,
} from "@/domain/holdings"
import { shareFactors, type ShareSplit } from "@/domain/share-splits"
import { placeOf } from "@/lib/investor-harbor-ids"

import type { ArchiveDb } from "../archive/archive-db.ts"
import type { BrokerTotalsDb } from "../broker-totals/db.ts"
import { decodeRows } from "../d1.ts"
import { HoldingsDb, type HoldingsDbError } from "./db.ts"
import {
  newestCloses,
  newestSplits,
  pricedInView,
} from "./investor-harbor-closes.ts"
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
  storedRows,
} from "./investor-harbor-schema.ts"
import {
  byStock,
  DAY_BEFORE,
  dayBlocks,
  linkRows,
  STOCKS_IN_VIEW,
  stockLinks,
} from "./investor-harbor-stocks.ts"
import { UNDRAWN, undrawnOf } from "./investor-harbor-undrawn.ts"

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
//
// A read by holder or custodian names its index: SQLite, with no statistics,
// otherwise reads the whole day or month.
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
    SELECT stock_code FROM above_5_holder INDEXED BY above_5_holder_by_holder
    WHERE data_date = (SELECT day FROM asof)
      AND holder_key IN (SELECT holder_key FROM focus_keys)
      AND ${DRAWABLE_HOLDING}
    UNION
    SELECT stock_code FROM above_1_holding INDEXED BY above_1_holding_by_holder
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
    SELECT DISTINCT stock_code
    FROM above_5_account INDEXED BY above_5_account_by_custodian
    WHERE custodian IN (SELECT value FROM json_each(?2))
      AND data_date = (SELECT day FROM asof) AND scripless > 0
      AND ${DRAWABLE_STOCK}
  )`,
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

const FirstListedRow = Schema.Struct({ stock_code: StockCode })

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

// Every stock's splits, read beside the map; undefined when their read fails,
// and a change across one then goes by the raw shares.
type Splits = Effect.Effect<
  ReadonlyArray<ShareSplit> | undefined,
  never,
  ArchiveDb
>

// Each stock in view's links, with their changes.
const linksInView = Effect.fnUntraced(function* (
  periods: {
    readonly day: WibDate | undefined
    readonly month: WibDate | undefined
  },
  rest: ReadonlyArray<ReadonlyArray<Record<string, unknown>>>,
  splits: Splits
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
          day: {
            now,
            before,
            compared: !firstListed.has(code),
            shareFactor: shareFactorOn(
              code,
              rows.holdersBefore[0]?.data_date,
              periods.day,
              splits
            ),
          },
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

// The share factor of `code`'s splits between its day before and its day.
const shareFactorOn = Effect.fnUntraced(function* (
  code: StockCode,
  before: string | undefined,
  day: WibDate | undefined,
  splits: Splits
) {
  if (before === undefined || day === undefined) return undefined
  const own = ((yield* splits) ?? []).filter((split) => split.code === code)
  return (yield* shareFactors([before, day], own)).get(day)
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

// The day the map is read as of, null for the latest, and a custodian focus's
// spellings: a custodian focus reads its spellings first
// (`custodianSpellings`), then the map as of the day they are of.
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

// The statements a focus reads after the periods: the stocks
// in view, the focus's Off list, a stock focus's register report, and the
// stocks reporting the focus holder or its owners; none without a focus.
const focusStatements = Effect.fnUntraced(function* (
  focus: Focus | undefined,
  asked: WibDate | null,
  spellings: ReadonlyArray<string>
) {
  if (focus === undefined) return []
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

type HoldingsRead = Omit<InvestorHarborRead, "closes" | "splits">

// A map of its periods' rows with nothing on it.
const emptyRead = Effect.fnUntraced(function* (
  periodRows: ReadonlyArray<Record<string, unknown>>
) {
  const [periods] = yield* decodeRows(PeriodsRow)(periodRows)
  return {
    day: periods?.day ?? undefined,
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
  day: WibDate | undefined,
  splits: Splits
) {
  const asked = day ?? null
  const ofStock = linkRows("stock_code = ?2")
  const [periodRows = [], ...rest] = yield* (yield* HoldingsDb).batch([
    { ...PERIODS_SQL, params: [asked] },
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
  const read = yield* emptyRead(periodRows)
  const { issuers, holderIn } = yield* linksInView(
    read,
    rest.slice(0, ofStock.length),
    splits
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

// The map of a focus, or its dates alone with none, without its closes, in one batch, so
// a parse run replacing a period mid-read can't mix two versions of it.
const focusRead = Effect.fnUntraced(function* (
  focus: Focus | undefined,
  day: WibDate | undefined,
  splits: Splits
): Effect.fn.Return<HoldingsRead, HoldingsDbError, HoldingsDb | ArchiveDb> {
  const { asked, spellings } = yield* askOf(focus, day)
  const [periodRows = [], ...rest] = yield* (yield* HoldingsDb).batch([
    { ...PERIODS_SQL, params: [asked] },
    ...(yield* focusStatements(focus, asked, spellings)),
  ])
  const read = yield* emptyRead(periodRows)
  if (focus === undefined) return read
  const { links, issuers, custodians, folded, holderIn } = yield* linksInView(
    read,
    rest.slice(0, IN_VIEW_ROWS.length),
    splits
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
    return yield* focusRead({ kind: "holder", key: into }, day, splits)
  for (const [code, issuer] of [...reportedIssuers, ...offRead.issuers])
    if (!issuers.has(code)) issuers.set(code, issuer)
  // Around a stock, the custodians of its own above-5% holders' accounts in
  // it alone, never of their other stocks; around a holder, of both hops'.
  const inView = yield* placesOf(
    focus.kind === "stock" ? first : [...first, ...second]
  )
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

// The map of `query` as of `day`, without its closes.
const holdingsRead = Effect.fnUntraced(function* (
  { focus: query }: InvestorHarborQuery,
  day: WibDate | undefined,
  splits: Splits
) {
  const focus = yield* readAs(query)
  if (focus?.kind !== "owner") return yield* focusRead(focus, day, splits)
  const owned = yield* ownerRead(focus, day, splits)
  return typeof owned === "string"
    ? yield* focusRead({ kind: "holder", key: owned }, day, splits)
    : owned
})

// The map of `query` as of the latest trading day, with the closes of its
// stocks on that day and their splits, read beside it. `day` draws it as of an earlier one
// instead: the page never asks for one (ADR 0189), but the read is the same,
// as a custodian focus pins the day its spellings are of, and the tests'
// worlds pin theirs.
export const investorHarborRead = Effect.fnUntraced(function* (
  query: InvestorHarborQuery,
  day?: WibDate
): Effect.fn.Return<
  InvestorHarborRead,
  HoldingsDbError,
  HoldingsDb | BrokerTotalsDb | ArchiveDb
> {
  // Read once, for the changes in shares and for the values.
  const readSplits = yield* Effect.cached(newestSplits)
  const [read, newest, splits] = yield* Effect.all(
    [
      holdingsRead(query, day, readSplits),
      query.focus === undefined ? Effect.undefined : newestCloses,
      query.focus === undefined ? Effect.undefined : readSplits,
    ],
    { concurrency: "unbounded" }
  )
  return InvestorHarborRead.make({
    ...read,
    ...(yield* pricedInView(read, newest, splits)),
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
