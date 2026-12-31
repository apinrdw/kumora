// A stock's KSEI moves and the ownership-change reports that account for them
// (spec apinrdw/kumora#1171): both from HoldingsDb, and whether a report is a
// correction from its title in ArchiveDb, matched on read by
// domain/ksei-moves.ts. Nothing of it is stored, so a report read later
// accounts for its moves at once. A move none accounts for is a row of its
// own, with the role its holder's newest report states.
import { BrokerCode, type StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import {
  type Accounted,
  accountedMoves,
  isKseiMove,
  type KseiDay,
  type KseiLine,
  KseiMoveKind,
  TransactionKind,
  unfiledMoves,
} from "@/domain/ksei-moves"
import { HolderKey } from "@/domain/holdings"
import { KseiMoveKey, kseiMoveKey, reportKey } from "@/domain/ownership-changes"
import { replacements } from "@/domain/replaced-reports"
import { newSharesFrom } from "@/domain/share-splits"
import { throughOf } from "@/lib/daily-holders"
import { groupBy } from "@/lib/group-by"

import { readSplitsOf } from "../corporate-actions/store.ts"
import { decodeRows } from "../d1.ts"
import { DisclosureKey } from "../disclosures/key.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { holderKey } from "../holdings/holder-key.ts"
import { correctionsOf } from "./corrections.ts"
import { roleOf, StatedRole } from "./insider-role.ts"
import { DATE_LENGTH } from "./net-buying.ts"

// The most lines read of a stock's KSEI record, Transfers left out, and the
// most rows of its holders' reports, a report's own and its transactions', the
// newest that fit. In the seven months to 26 Dec 2026 one stock had at most 242
// such lines (NSSS), and at most 2,500 filed transactions (CYBR). Older
// moves than these aren't listed, nor those an unread report could account
// for, or a trade on a day whose lines aren't all read.
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
export const KSEI_LINES = 5_000
export const FILED_ROWS = 10_000

// The most characters read of those lines' custodians, which a parse
// bounds only by a whole day's 8,000 accounts: with more, the newest lines
// that fit. No stock's held over 9,676 by
// 26 Dec 2026 (ENRG).
const CUSTODIAN_TEXT = 2_000_000

const Line = Schema.Struct({
  day: WibDate,
  // Its holder's identity within the stock, one line a day.
  identity: Schema.String,
  name: Schema.String,
  move: KseiMoveKind,
  change: Schema.Number,
  stakeBefore: Schema.NullOr(Schema.Number),
  stakeNow: Schema.NullOr(Schema.Number),
  held: Schema.NullOr(Schema.Number),
  heldAbout: Schema.NullOr(Schema.Number),
  // The custodians it moved through, largest change first.
  custodians: Schema.fromJsonString(Schema.Array(Schema.String)),
})

// A stock's KSEI move, with what its row shows.
export interface StockMove extends KseiLine {
  readonly identity: string
  readonly name: string
  // Its shares that day; null off the list, and where the record can't say
  // which of its name's holdings is its own.
  readonly held: number | null
  readonly custodians: ReadonlyArray<string>
}

const MoveRole = Schema.UndefinedOr(StatedRole)
type MoveRole = typeof MoveRole.Type

// A move no report accounts for, with the role its holder's newest report for
// the stock states: undefined with no report, or where that one states none.
export interface UnfiledMove extends StockMove {
  readonly role: MoveRole
  readonly ksei: KseiRecord
}

const Report = Schema.Struct({
  disclosure: DisclosureKey,
  number: Schema.Number,
  publishedAt: Schema.String,
  holderKey: HolderKey,
  sharesBefore: Schema.NullOr(Schema.Number),
  sharesAfter: Schema.NullOr(Schema.Number),
})

const Transaction = Schema.Struct({
  disclosure: DisclosureKey,
  holderNumber: Schema.Number,
  kind: TransactionKind,
  shares: Schema.NullOr(Schema.Number),
  date: Schema.NullOr(Schema.String),
})

// The brokers shares moved through in KSEI's record, "custodian" for those
// with no code.
export const ReportedBrokers = Schema.Array(
  Schema.Union([BrokerCode, Schema.Literal("custodian")])
)
export type ReportedBrokers = typeof ReportedBrokers.Type

// What KSEI's record says of a filed row it agrees with: the newest day of
// the moves the row accounts for, and the brokers of them all, the largest
// move's first and each move's in its own order.
export const KseiRecord = Schema.Struct({
  day: WibDate,
  brokers: ReportedBrokers,
})
type KseiRecord = typeof KseiRecord.Type

// The brokers a transaction day's trades went through some of, and whether
// that leaves it `isOpen` that they went through another: a custodian without a
// code trades through any broker, and an account the record doesn't name can be
// anyone's.
interface UndividedDay {
  readonly brokers: ReportedBrokers
  readonly isOpen: boolean
}

// The brokers KSEI's record names for a filed row it agrees with: all of
// them, and those of each transaction day it tells apart. An `undivided` day
// is one the record agrees with too, through several brokers it can't be told
// among.
export interface ReportedOfRow {
  // The newest day of the record's moves.
  readonly day: WibDate
  readonly all: ReportedBrokers
  readonly byDay: ReadonlyMap<string, ReportedBrokers>
  readonly undivided: ReadonlyMap<string, UndividedDay>
}

const Stated = Schema.UndefinedOr(Schema.Number)

// A KSEI move no report accounts for, as the Insider tab lists it. The side
// of New and Off list KSEI doesn't list is undefined, and so is their net
// change: the holder may have held shares below 5%.
export const KseiMoveRow = Schema.Struct({
  kind: Schema.Literal("ksei"),
  key: KseiMoveKey,
  day: WibDate,
  // Its name that day, or its last listing's when off the list.
  holder: Schema.String,
  // Undefined for a name of no word a holder key keeps.
  holderKey: Schema.UndefinedOr(HolderKey),
  // As its newest ownership change states it: KSEI states none.
  role: MoveRole,
  move: KseiMoveKind,
  percentBefore: Stated,
  percentAfter: Stated,
  // Shares as KSEI's list of that day counts them, never adjusted for a later
  // corporate action. On the first list with a split's new shares, those before
  // are in new shares too.
  sharesBefore: Stated,
  sharesAfter: Stated,
  netChange: Stated,
  ksei: KseiRecord,
})
export type KseiMoveRow = typeof KseiMoveRow.Type

const isHolderKey = Schema.is(HolderKey)

// The holdings `h` that can be a line `sized`'s, as FROM and WHERE: a line states
// no holding, only its holder's name and percentage that day, and two
// investors can share both (CPGT lists two under one name).
const HELD = `FROM above_5_holder h
  WHERE h.data_date = sized.data_date AND h.stock_code = sized.stock_code
  AND h.holder_name = sized.name AND h.percentage_hundredths = sized.stake_now`
// Those that the line's change leads to from a holding of the parsed day
// before it (above-5-moves.ts), in the shares the line counts: over the factor
// of a split whose new shares first show between the two (`sharesAcross`). Of
// several splits there it takes the newest, and then finds none.
const CHANGED = `${HELD} AND EXISTS (
    SELECT 1 FROM above_5_move_day d JOIN above_5_holder b
      ON b.data_date = d.against AND b.stock_code = sized.stock_code
    WHERE d.data_date = sized.data_date
    AND b.percentage_hundredths = sized.stake_before
    AND h.scripless - sized.share_change = ROUND(b.scripless / COALESCE((
      SELECT factor FROM split
      WHERE listed > d.against AND listed <= sized.data_date
      ORDER BY listed DESC LIMIT 1
    ), 1.0))
    AND (b.holder_key = h.holder_key OR b.holder_name = sized.renamed_from)
  )`
const ONLY =
  "CASE WHEN MIN(h.scripless) = MAX(h.scripless) THEN MIN(h.scripless) END"

const Cut = Schema.Struct({ day: Schema.NullOr(WibDate) })

// The splits a line's change counts, ?2 a JSON array of the first list with
// each one's new shares and its factor.
const SPLIT = `split AS (
    SELECT value->>0 AS listed, value->>1 AS factor FROM json_each(?2)
  )`

// The stock's splits of a known share factor, as SPLIT takes them. They are in
// another database than its moves: a failed read is logged, and a move of a
// split's day may then show no holding.
//
// Decision: corporate actions adjust on read, to today's basis
// (apps/dashboard/docs/adr/0191-corporate-actions-adjust-on-read-to-today-s-basis.md)
const splitParam = Effect.fnUntraced(
  function* (code: StockCode) {
    const splits: Array<readonly [listed: WibDate, factor: number]> = []
    for (const { exDate, shareFactor } of yield* readSplitsOf(code))
      if (shareFactor !== null)
        splits.push([yield* newSharesFrom(exDate), shareFactor])
    return JSON.stringify(splits)
  },
  (read, code) =>
    Effect.catchCause(read, (cause) =>
      Effect.logError("The Insider tab's splits not read", cause).pipe(
        Effect.annotateLogs({ code }),
        Effect.as("[]")
      )
    )
)

// The stock's KSEI moves, and with more lines than are read the newest day
// not read whole, `cutThrough`, whose lines are left out. A line's identity is
// keyed by the name it was first listed under, so its holder key is taken from
// the day's name, as a report's is. A line whose share change isn't known, across
// a held split, is left out: no report's shares can agree with it, and listed
// it would stand beside the report that made it.
//
// Decision: Holder moves are derived at parse time
// (apps/dashboard/docs/adr/0134-holder-moves-are-derived-at-parse-time.md)
const kseiMovesOf = Effect.fnUntraced(function* (code: StockCode) {
  const sized = `WITH ${SPLIT}, sized AS (
    SELECT *, SUM(length(through)) OVER newest AS text,
      ROW_NUMBER() OVER newest AS line
    FROM above_5_move INDEXED BY above_5_move_by_stock
    WHERE stock_code = ?1 AND move <> 'transfer' AND share_change IS NOT NULL
    WINDOW newest AS (ORDER BY data_date DESC, holder ROWS UNBOUNDED PRECEDING)
  )`
  const fits = `line <= ${KSEI_LINES} AND text <= ${CUSTODIAN_TEXT}`
  const params = [code, yield* splitParam(code)]
  const [rows = [], cut = []] = yield* (yield* HoldingsDb).batch([
    {
      sql: `${sized} SELECT data_date AS day, holder AS identity, name, move, share_change AS change,
        stake_before AS stakeBefore, stake_now AS stakeNow, through AS custodians,
        COALESCE((SELECT ${ONLY} ${HELD}), (SELECT ${ONLY} ${CHANGED})) AS held,
        (SELECT MIN(h.scripless) ${HELD}) AS heldAbout
        FROM sized WHERE ${fits}`,
      params,
    },
    {
      sql: `${sized} SELECT MAX(data_date) AS day FROM sized WHERE NOT (${fits})`,
      params,
    },
  ])
  const lines = yield* decodeRows(Line)(rows)
  const cutThrough = (yield* decodeRows(Cut)(cut))[0]?.day ?? undefined
  const moves: Array<StockMove> = []
  for (const line of lines) {
    if (line.day === cutThrough) continue
    const key = yield* holderKey(line.name)
    const move = { ...line, holderKey: isHolderKey(key) ? key : undefined }
    if (yield* isKseiMove(move)) moves.push(move)
  }
  return { moves, cutThrough }
})

const REPORTED = `WITH sized AS (
    SELECT c.day, c.published_at, h.disclosure_key, h.number, h.holder_key,
      h.shares_before, h.shares_after, SUM(1 + (
        SELECT COUNT(*) FROM ownership_change_transaction t
        WHERE t.disclosure_key = h.disclosure_key
          AND t.holder_number = h.number
      )) OVER (
        ORDER BY c.published_at DESC, h.disclosure_key DESC, h.number
      ) AS total, h.director_or_commissioner AS director, ROW_NUMBER() OVER (
        PARTITION BY h.holder_key
        ORDER BY c.published_at DESC, h.disclosure_key DESC, h.number
      ) AS newest
    FROM ownership_change c
    CROSS JOIN ownership_change_holder h USING (disclosure_key)
    WHERE c.stock_code = ?1
      AND h.holder_key IN (SELECT value FROM json_each(?2))
  ), reported AS (SELECT * FROM sized WHERE total <= ${FILED_ROWS})`

const Reporter = Schema.Struct({
  holderKey: HolderKey,
  director: Schema.NullOr(Schema.Number),
  unreadThrough: Schema.NullOr(WibDate),
})

// The stock's reports by the holders of `keys`; and by holder key the newest
// day one past FILED_ROWS was published on, and the role the newest states.
// The role is taken from every report, FILED_ROWS or not, one row a holder:
// from those read alone, a holder whose reports are all past it would have
// none.
const reportsOf = Effect.fnUntraced(function* (
  code: StockCode,
  keys: ReadonlyArray<HolderKey>
) {
  const params = [code, JSON.stringify(keys)]
  const [reports = [], transactions = [], reporters = []] =
    yield* (yield* HoldingsDb).batch([
      {
        sql: `${REPORTED} SELECT disclosure_key AS disclosure, number,
        published_at AS publishedAt,
        holder_key AS holderKey, shares_before AS sharesBefore,
        shares_after AS sharesAfter FROM reported`,
        params,
      },
      {
        sql: `${REPORTED} SELECT t.disclosure_key AS disclosure,
        t.holder_number AS holderNumber, t.kind, t.shares,
        substr(t.date, 1, ${DATE_LENGTH + 1}) AS date
        FROM reported r CROSS JOIN ownership_change_transaction t
        ON t.disclosure_key = r.disclosure_key AND t.holder_number = r.number`,
        params,
      },
      {
        sql: `${REPORTED} SELECT holder_key AS holderKey,
        MAX(CASE WHEN newest = 1 THEN director END) AS director,
        MAX(CASE WHEN total > ${FILED_ROWS} THEN day END) AS unreadThrough
        FROM sized GROUP BY holder_key`,
        params,
      },
    ])
  const own = yield* groupBy(
    yield* decodeRows(Transaction)(transactions),
    ({ disclosure, holderNumber }) =>
      Effect.runSync(reportKey(disclosure, holderNumber))
  )
  const read = yield* decodeRows(Report)(reports)
  const corrections = yield* correctionsOf(
    read.map(({ disclosure }) => disclosure)
  )
  const filed = yield* Effect.forEach(read, (report) =>
    Effect.map(reportKey(report.disclosure, report.number), (row) => ({
      ...report,
      row,
      correction: corrections.has(report.disclosure),
      transactions: own.get(row) ?? [],
    }))
  )
  const unreadThrough = new Map<HolderKey, WibDate>()
  const roles = new Map<HolderKey, MoveRole>()
  for (const each of yield* decodeRows(Reporter)(reporters)) {
    if (each.unreadThrough !== null)
      unreadThrough.set(each.holderKey, each.unreadThrough)
    const role = yield* roleOf(each.director)
    if (role !== "not-stated") roles.set(each.holderKey, role)
  }
  return {
    reports: filed,
    unreadThrough,
    roles,
  }
})

// A KSEI record whose brokers have the change of the largest move each was
// part of, buy or sell, that one first: a line doesn't say how much of its
// move went through which.
interface Part {
  readonly day: WibDate
  // Each of its moves names one: the report can leave the account out.
  readonly isWhole: boolean
  readonly through: ReadonlyArray<
    readonly [broker: KseiRecord["brokers"][number], size: number]
  >
}

const partOfMove = ({ day, change, custodians }: StockMove) =>
  Effect.map(throughOf(custodians), (brokers): Part => ({
    day,
    isWhole: brokers.length > 0,
    through: brokers.map((broker) => [broker, Math.abs(change)]),
  }))

const merged = (parts: ReadonlyArray<Part>) =>
  Effect.sync((): Part | undefined => {
    const [newest] = parts
      .map(({ day }) => day)
      .sort((a, b) => (a < b ? 1 : -1))
    if (newest === undefined) return undefined
    const through = new Map<KseiRecord["brokers"][number], number>()
    for (const [broker, size] of parts
      .flatMap((part) => part.through)
      .sort(([, a], [, b]) => b - a))
      if (!through.has(broker)) through.set(broker, size)
    return {
      day: newest,
      isWhole: parts.every(({ isWhole }) => isWhole),
      through: [...through],
    }
  })

// The reported brokers of each transaction day of a report that has them: its
// trade's own move's, or with no such move those of every move its trades sum
// to. One broker of them all is each buy's and sell's. Of several the record
// doesn't tell which the day's trades went through, and the day is `undivided`,
// unless its own move is that trade and no more: not the net of buys and sells,
// nor a New or Off list move's whole holding. A move another ownership change
// has names none, alone or in a sum.
const reportedByDay = Effect.fnUntraced(function* (
  { byDay, isSumItsOwn }: Accounted<StockMove>,
  summed: Part | undefined
) {
  const reported = new Map<string, ReportedBrokers>()
  const undivided = new Map<string, UndividedDay>()
  const ofSum = {
    brokers: isSumItsOwn
      ? (summed?.through.map(([broker]) => broker) ?? [])
      : [],
    isTold: summed?.through.length === 1 && summed.isWhole,
    isWhole: summed?.isWhole ?? false,
  }
  for (const [day, { net, isOneSided, own }] of byDay) {
    const { brokers, isTold, isWhole } =
      own === undefined
        ? ofSum
        : yield* Effect.map(throughOf(own.custodians), (through) => ({
            brokers: through,
            isTold: through.length === 1 || (isOneSided && own.change === net),
            isWhole: true,
          }))
    if (brokers.length === 0) continue
    if (isTold) reported.set(day, brokers)
    else
      undivided.set(day, {
        brokers,
        isOpen: !isWhole || brokers.includes("custodian"),
      })
  }
  return { byDay: reported, undivided }
})

// The record of what a report accounts for, and its reported brokers. One day's
// moves can be in the sum of every report, so they are merged once.
const makeRecordOf = Effect.sync(() => {
  const ofDay = new Map<KseiDay<StockMove>, Part | undefined>()
  const partOfDay = Effect.fnUntraced(function* (day: KseiDay<StockMove>) {
    const known = ofDay.get(day)
    if (known !== undefined) return known
    const part = yield* merged(yield* Effect.forEach(day.moves, partOfMove))
    ofDay.set(day, part)
    return part
  })
  return Effect.fnUntraced(function* (accounted: Accounted<StockMove>) {
    const { moves, days } = accounted
    const summed = yield* merged(
      (yield* Effect.forEach([...days], partOfDay)).flatMap(
        (part) => part ?? []
      )
    )
    const all = yield* merged([
      ...(yield* Effect.forEach([...moves], partOfMove)),
      ...(summed === undefined ? [] : [summed]),
    ])
    if (all === undefined) return undefined
    const brokers = all.through.map(([broker]) => broker)
    const reported = yield* reportedByDay(accounted, summed)
    return {
      ksei: { day: all.day, brokers } satisfies KseiRecord,
      reported: {
        day: all.day,
        all: brokers,
        ...reported,
      } satisfies ReportedOfRow,
    }
  })
})

const percentOf = (hundredths: number | null) =>
  Effect.succeed(hundredths === null ? undefined : hundredths / 100)

// `unfiled` as the tab lists it.
export const kseiMoveRow = Effect.fnUntraced(function* (unfiled: UnfiledMove) {
  const { day, identity, name, move, change, held } = unfiled
  const row = {
    kind: "ksei" as const,
    key: yield* kseiMoveKey(day, identity),
    day,
    holder: name,
    holderKey: unfiled.holderKey,
    role: unfiled.role,
    move,
    percentBefore: yield* percentOf(unfiled.stakeBefore),
    percentAfter: yield* percentOf(unfiled.stakeNow),
    ksei: unfiled.ksei,
  }
  if (move === "new" || move === "off list")
    return KseiMoveRow.make({
      ...row,
      // Its whole holding, listed on one side alone.
      sharesBefore: move === "new" ? undefined : -change,
      sharesAfter: move === "new" ? change : undefined,
      netChange: undefined,
    })
  return KseiMoveRow.make({
    ...row,
    sharesBefore: held === null ? undefined : held - change,
    sharesAfter: held ?? undefined,
    netChange: change,
  })
})

// The report keys of `code`'s filed rows KSEI's record agrees with; `recordOf`,
// what it says of one, and its reported brokers; and the KSEI moves no report
// accounts for: matched over the whole stock, so a page never lists a move that
// a report on another accounts for.
export const stockKseiRecords = Effect.fn("stockKseiRecords")(function* (
  code: StockCode
) {
  const { moves, cutThrough } = yield* kseiMovesOf(code)
  const accountedBy = new Map<string, Accounted<StockMove>>()
  let unfiled: ReadonlyArray<UnfiledMove> = []
  if (moves.length > 0) {
    const { reports, unreadThrough, roles } = yield* reportsOf(code, [
      ...new Set(moves.flatMap((move) => move.holderKey ?? [])),
    ])
    // Decision: insider net buying counts insider trades alone, each once, on read
    // (apps/dashboard/docs/adr/0199-insider-net-buying-counts-insider-trades-alone-each-once-on-read.md)
    const { byReport, filed } = yield* accountedMoves(
      moves,
      reports,
      yield* replacements(reports),
      cutThrough
    )
    for (const [{ row }, own] of byReport) accountedBy.set(row, own)
    unfiled = yield* Effect.forEach(
      yield* unfiledMoves(moves, filed, unreadThrough, cutThrough),
      (move) =>
        Effect.map(throughOf(move.custodians), (brokers) => ({
          ...move,
          role: move.holderKey && roles.get(move.holderKey),
          ksei: { day: move.day, brokers },
        }))
    )
  }
  const recordOf = yield* makeRecordOf
  return {
    filed: [...accountedBy.keys()],
    recordOf: Effect.fnUntraced(function* (report: string) {
      const own = accountedBy.get(report)
      return own && (yield* recordOf(own))
    }),
    unfiled,
  }
})
