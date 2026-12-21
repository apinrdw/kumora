// Market Ocean Bubbles' figures (spec apinrdw/kumora#427, "Windows, figures and
// ranking"): every stock code's value, volume, frequency, Buy/Sell delta % and
// price change % over a window, from the bubbles backfill, the deltas'
// candles and the tape. The page keeps one MarketFlow and asks it for the
// bubbles each second.
import {
  BUBBLE_MINUTES,
  INDEX_CODES,
  MINUTE_MS,
  SHARES_PER_LOT,
  type Candle,
  type Footprint,
  type MarketPhase,
  type RecordedBubbles,
  type RunningTrade,
  type SectorName,
  type StockCode,
  type ViewerDown,
} from "@workspace/relay"
import { DateTime, Effect, Record as Records } from "effect"

export const BUBBLE_WINDOWS = [
  "30s",
  "1m",
  "5m",
  "15m",
  "30m",
  "1h",
  "D",
] as const
export type BubbleWindow = (typeof BUBBLE_WINDOWS)[number]

export const SIZE_METRICS = ["value", "volume", "freq"] as const
export type SizeMetric = (typeof SIZE_METRICS)[number]

// The colour metrics as the URL names them: "delta" is Buy/Sell delta %.
export const COLOUR_METRICS = ["delta", "change"] as const
export type ColourMetric = (typeof COLOUR_METRICS)[number]

export const TOP_NS = [100, 50, "all"] as const
export type TopN = (typeof TOP_NS)[number]

export interface BubbleView {
  readonly size: SizeMetric
  readonly colour: ColourMetric
  readonly window: BubbleWindow
  readonly top: TopN
  // One sector's codes, or every sector's when none.
  readonly sector?: SectorName | undefined
}

// One code's figures over a window. Change is against the price before the
// window; none when that price isn't known. Day change is against the
// previous close.
export interface BubbleFigures {
  readonly code: StockCode
  readonly value: number
  readonly volume: number
  readonly frequency: number
  readonly buyValue: number
  readonly sellValue: number
  readonly buySellDelta: number
  readonly change: number | undefined
  readonly dayChange: number | undefined
  // None for D while the day waits for a backfill to bring its last price.
  readonly last: number | undefined
  // The size metric's figure: value, volume or frequency.
  readonly size: number
}

// One minute's, one second's or the day's regular-board figures.
interface Sums {
  value: number
  volume: number
  frequency: number
  buyValue: number
  sellValue: number
}

// A minute's or a second's figures, and the last price in it.
interface Row extends Sums {
  close: number
}

// A second's figures; `order` is the trade number of the trade its close is.
interface SecondRow extends Row {
  order: number
}

interface CodeFlow {
  // Minute start in epoch ms → its candle's figures; the newest
  // MINUTES_KEPT minutes of the market's.
  readonly minutes: Map<number, Row>
  // Second start in epoch ms → its tape trades' figures, for 30s.
  readonly seconds: Map<number, SecondRow>
  // Every regular-board minute of the day; its last price is lastPrice's.
  day: Sums
  previousClose: number | undefined
  // Minute start in epoch ms → its copy, of minutes older than the kept
  // ones: the newest with trades the flow knows, and emptied ones after it.
  // Bounded by the day's minutes before the kept ones, about 400: letGo
  // drops every minute older than the newest with trades.
  readonly before: Map<number, LetGo>
  // The minutes a delta carried, emptied ones included: `minutes` holds the
  // candle book's latest copy of each.
  readonly carried: Map<number, Carried>
  // The backfills that came after it traded, without its previous close.
  closeMisses: number
}

// Whether this socket's delta carried a minute since its snapshot or an
// earlier socket's did (MarketFlow's `socketFrom`), and MarketFlow's `heard`
// when the latest one did.
interface Carried {
  by: "this socket" | "an earlier one"
  readonly heard: number
}

// A minute older than the kept ones: its close, none once its last trade
// left it, and MarketFlow's `heard` when the flow took this copy.
interface LetGo {
  readonly close: number | undefined
  readonly heard: number
}

export interface MarketFlow {
  readonly codes: Map<StockCode, CodeFlow>
  // The newest minute any code traded in. It only moves forward: it governs
  // which minutes are kept, not where the windows end (newestTrade).
  newestMinute: number
  // Instants on the Worker's clock, in epoch ms: a viewer message's `at`,
  // a backfill's `settledBefore`.
  // The newest the flow heard of.
  heard: number
  // The newest backfill's: an older copy, as the browser's can be, is left
  // out.
  settledBefore: number
  // The snapshot that started this socket, until a backfill settled past
  // it: an earlier socket may have missed deltas, so until then its minutes
  // stay as it left them.
  socketFrom: number | undefined
  // The newest `heard` of a delta that changed a minute the flow has since
  // let go: a body settled at or before it lacks that change in its day
  // totals, and no carried minute is left to lay over them (takeSettled).
  letGoChanged: number
  // When a candle older than the kept minutes changed, its earlier figures
  // gone, or a code lost its last price with no minute left to take one
  // from (waitForPrice), until a backfill settled past it recounts the day.
  recountFrom: number | undefined
  // The tape's trade numbers already counted → what each added, so a
  // snapshot's tape, which repeats trades a delta brought, counts each once,
  // and a later copy with another side or time replaces it.
  readonly seen: Map<number, Counted>
  // Every code's Volume baseline at the newest minute the viewer socket
  // sent one, in lots: what a Breadth row's Relative volume divides by.
  // Decision: every viewer gets every code's baseline volume once a minute
  // (packages/relay/docs/adr/0036-every-viewer-gets-every-code-s-baseline-volume-once-a-minute.md)
  baselines: Readonly<Partial<Record<StockCode, number>>>
}

// Minutes a code keeps: the backfill's, the longest window and one before
// it, for its change.
const MINUTES_KEPT = BUBBLE_MINUTES
const SECOND_MS = 1000
// Seconds a code keeps: 30s and the seconds before it, for its change.
const SECONDS_KEPT_MS = 90_000

const WINDOW_MINUTES: Record<Exclude<BubbleWindow, "30s" | "D">, number> = {
  "1m": 1,
  "5m": 5,
  "15m": 15,
  "30m": 30,
  "1h": 60,
}

// The phases whose windows end now; any other ends at the day's last trade.
const SESSIONS: ReadonlySet<MarketPhase> = new Set(["session-1", "session-2"])

// What a trade or candle runs stays plain (isIndex to newestKey,
// newestLetGo and letGo included, newestHeld to waitForPrice, takeMinute,
// secondOf to countTrade), the applies' loops Effects: a delta can carry
// thousands. Dev machine, 900 codes, 100,000 each, plain then Effect each:
// trades 53, 71 ms (11-16); candles 94, 108 ms, late ones 60, 75 ms (11-17).
export const isIndex = (code: StockCode) => INDEX_CODES.includes(code)

const noSums = (): Sums => ({
  value: 0,
  volume: 0,
  frequency: 0,
  buyValue: 0,
  sellValue: 0,
})

const emptyRow = (): Row => ({ ...noSums(), close: 0 })

const codeFlowOf = (flow: MarketFlow, code: StockCode): CodeFlow => {
  const held = flow.codes.get(code)
  if (held !== undefined) return held
  const fresh: CodeFlow = {
    minutes: new Map(),
    seconds: new Map(),
    day: noSums(),
    previousClose: undefined,
    before: new Map(),
    carried: new Map(),
    closeMisses: 0,
  }
  flow.codes.set(code, fresh)
  return fresh
}

const noteMinute = (flow: MarketFlow, minute: number) => {
  if (minute > flow.newestMinute) flow.newestMinute = minute
}

// The newest tape trade counted, in epoch ms.
const newestCounted = (flow: MarketFlow) =>
  Effect.sync(() => {
    let newest: number | undefined
    for (const { time } of flow.seen.values())
      if (newest === undefined || time > newest) newest = time
    return newest
  })

// The day's last regular-board trade the flow still counts, in epoch ms: its
// time when the tape carried it, else the start of the newest minute with
// trades the flow holds, kept or let go (newestHeld, as lastPrice reads).
// Derived from what the flow holds each time it is asked, never
// kept as a field, which went stale whenever a correction or a backfill took
// its trade or minute away. Measured 2026-11-17 on the dev machine
// (bubbles.test.ts, "Recompute", 900 codes, run alone): median 1.2 ms without
// the scan, 1.4 ms with it. See apinrdw/kumora#436.
const newestTrade = (flow: MarketFlow) =>
  Effect.gen(function* () {
    let newest = yield* newestCounted(flow)
    for (const code of flow.codes.values()) {
      const held = newestHeld(code)
      if (held !== undefined && (newest === undefined || held.minute > newest))
        newest = held.minute
    }
    return newest
  })

const oldestKept = (flow: MarketFlow) =>
  flow.newestMinute - (MINUTES_KEPT - 1) * MINUTE_MS

// A minute with trades the flow holds of a code, and its close.
interface HeldMinute {
  readonly minute: number
  readonly close: number
}

// The newest minute `code` let go with trades.
const newestLetGo = (code: CodeFlow) => {
  let newest: HeldMinute | undefined
  for (const [minute, { close }] of code.before)
    if (close !== undefined && (newest === undefined || minute > newest.minute))
      newest = { minute, close }
  return newest
}

// `close` as the copy of `minute`, older than the kept ones; none when its
// last trade left it. Minutes before the newest with trades go: a late
// trade that empties that one waits for a backfill anyway (takeMinute).
const letGo = (
  flow: MarketFlow,
  code: CodeFlow,
  minute: number,
  close: number | undefined
) => {
  code.before.set(minute, { close, heard: flow.heard })
  const newest = newestLetGo(code)
  if (newest === undefined) return
  for (const at of code.before.keys())
    if (at < newest.minute) code.before.delete(at)
}

const pruneMinutes = (flow: MarketFlow, code: CodeFlow) => {
  const oldest = oldestKept(flow)
  for (const [minute, row] of code.minutes)
    if (minute < oldest) {
      letGo(flow, code, minute, row.close)
      code.minutes.delete(minute)
    }
  for (const [minute, { heard }] of code.carried)
    if (minute < oldest) {
      flow.letGoChanged = Math.max(flow.letGoChanged, heard)
      code.carried.delete(minute)
    }
}

// `row` into `day` in place of `old`, the same minute's earlier figures;
// none for a minute with no trades.
const NO_ROW: Readonly<Sums> = noSums()
const replaceInDay = (
  day: Sums,
  row: Sums | undefined,
  old: Sums | undefined
) => {
  const now = row ?? NO_ROW
  const was = old ?? NO_ROW
  day.value += now.value - was.value
  day.volume += now.volume - was.volume
  day.frequency += now.frequency - was.frequency
  day.buyValue += now.buyValue - was.buyValue
  day.sellValue += now.sellValue - was.sellValue
}

const newestKey = (rows: ReadonlyMap<number, Row>, atOrBefore: number) => {
  let newest: number | undefined
  for (const key of rows.keys())
    if (key <= atOrBefore && (newest === undefined || key > newest))
      newest = key
  return newest
}

export const makeMarketFlow = () =>
  Effect.sync((): MarketFlow => ({
    codes: new Map(),
    newestMinute: 0,
    heard: Number.NEGATIVE_INFINITY,
    settledBefore: Number.NEGATIVE_INFINITY,
    letGoChanged: Number.NEGATIVE_INFINITY,
    socketFrom: undefined,
    recountFrom: undefined,
    seen: new Map(),
    baselines: {},
  }))

// A body's minute and day tuples as rows.
const bodyRows = (flow: MarketFlow, entry: RecordedBubbles["codes"][number]) =>
  Effect.sync(() => {
    const [value, volume, frequency, buyValue, sellValue] = entry.day
    const day: Sums = { value, volume, frequency, buyValue, sellValue }
    const minutes = new Map<number, Row>()
    for (const [at, v, vol, freq, buy, sell, last] of entry.minutes) {
      minutes.set(at, {
        value: v,
        volume: vol,
        frequency: freq,
        buyValue: buy,
        sellValue: sell,
        close: last,
      })
      noteMinute(flow, at)
    }
    return { day, minutes }
  })

// The newest minute the flow holds of `code` with trades, kept or let go;
// none when it holds none. Kept minutes are all newer than let-go ones.
const newestHeld = (code: CodeFlow): HeldMinute | undefined => {
  const kept = newestKey(code.minutes, Number.POSITIVE_INFINITY)
  return kept === undefined
    ? newestLetGo(code)
    : { minute: kept, close: code.minutes.get(kept)!.close }
}

// A code's last price: the close of the newest minute the flow holds of it
// with trades, kept or let go (newestHeld); none when it holds none.
// The newest minute's close, its highest-numbered trade's price
// (candles.ts `fold`), read off the minutes' latest copies, never cached
// past them. A let-go copy stands until a backfill settled past its `heard`
// (applyBubbles). Recompute bench, 900 codes, 2026-11-17: median 1.3 to
// 1.5 ms, before and after. See apinrdw/kumora#436.
export const lastPrice = (code: CodeFlow) => newestHeld(code)?.close

// A day that still has trades and no last price waits for a backfill.
const waitForPrice = (flow: MarketFlow, code: CodeFlow) => {
  if (code.day.frequency > 0 && lastPrice(code) === undefined)
    flow.recountFrom = flow.heard
}

// The minutes deltas carried laid over a body's, the day totals moved by
// what each changes over the body's copy. A body that `takesBack` an
// earlier socket's minutes has every trade they held. A body that holds a
// code's full BUBBLE_MINUTES knows none older than its first: such a minute
// is older than every window, so the body's copy stands, and a change the
// body settled short of waits for a recount.
const keepCarried = (
  flow: MarketFlow,
  code: CodeFlow,
  body: { readonly day: Sums; readonly minutes: Map<number, Row> },
  oldest: number,
  takesBack: boolean
) =>
  Effect.sync(() => {
    for (const [at, { by, heard }] of code.carried) {
      const bodyRow = body.minutes.get(at)
      if (takesBack && by === "an earlier one") {
        code.carried.delete(at)
        continue
      }
      if (bodyRow === undefined && at < oldest) {
        if (heard >= flow.settledBefore) flow.recountFrom = flow.heard
        code.carried.delete(at)
        continue
      }
      const row = code.minutes.get(at)
      // An emptied minute has no settled trade: the body holds none of it.
      if (row !== undefined) body.minutes.set(at, row)
      replaceInDay(body.day, row, bodyRow)
    }
  })

// The minutes `code` let go, against a body settled before `settledBefore`:
// a copy taken since stands over the body's minute, and one taken before
// gives way to it. The body's minutes older than a copy that stands give
// way too: the flow let go newer copies of them (letGo) than the body has.
const keepLetGo = (
  code: CodeFlow,
  bodyMinutes: Map<number, Row>,
  settledBefore: number
) =>
  Effect.sync(() => {
    let standing = Number.NEGATIVE_INFINITY
    for (const [at, held] of code.before)
      if (held.heard < settledBefore) code.before.delete(at)
      else standing = Math.max(standing, at)
    for (const at of bodyMinutes.keys())
      if (at <= standing) bodyMinutes.delete(at)
  })

// A body settled before `settledBefore` taken: whether it takes back an
// earlier socket's minutes.
// Decision: a bubbles body holds every trade the Worker had before settledBefore
// (apps/dashboard/docs/adr/0029-a-bubbles-body-holds-every-trade-before-settledbefore.md)
const takeSettled = (flow: MarketFlow, settledBefore: number) =>
  Effect.sync(() => {
    flow.settledBefore = settledBefore
    flow.heard = Math.max(flow.heard, settledBefore)
    if (flow.recountFrom !== undefined && settledBefore > flow.recountFrom)
      flow.recountFrom = undefined
    // A minute changed since and let go has no carried copy to lay over it.
    if (settledBefore <= flow.letGoChanged) flow.recountFrom = flow.heard
    const takesBack =
      flow.socketFrom === undefined || settledBefore > flow.socketFrom
    if (takesBack) flow.socketFrom = undefined
    return takesBack
  })

// A minute is the candle book's latest copy (candles.ts): a
// delta's candle, or footprint with no cells, replaces it, smaller too. The
// body has only settled trades, which never leave a minute, so it fills the
// minutes no delta carried. See apinrdw/kumora#436 and spec #427,
// "Reconnects".
//
// A code the flow holds that the body doesn't has no settled trade: its
// minutes no delta carried are none.
export const applyBubbles = (flow: MarketFlow, body: RecordedBubbles) =>
  Effect.gen(function* () {
    if (body.settledBefore < flow.settledBefore) return
    const takesBack = yield* takeSettled(flow, body.settledBefore)
    const inBody = new Set(body.codes.map(({ code }) => code))
    const entries = [...body.codes]
    for (const code of flow.codes.keys())
      if (!inBody.has(code))
        entries.push({ code, day: [0, 0, 0, 0, 0], minutes: [] })
    for (const entry of entries) {
      const code = codeFlowOf(flow, entry.code)
      const rows = yield* bodyRows(flow, entry)
      yield* keepCarried(
        flow,
        code,
        rows,
        entry.minutes.length < BUBBLE_MINUTES
          ? Number.NEGATIVE_INFINITY
          : entry.minutes[0]![0],
        takesBack
      )
      yield* keepLetGo(code, rows.minutes, body.settledBefore)
      code.minutes.clear()
      for (const [at, row] of rows.minutes) code.minutes.set(at, row)
      code.day = rows.day
      waitForPrice(flow, code)
      code.previousClose = entry.previousClose ?? code.previousClose
      if (code.previousClose === undefined && code.day.frequency > 0)
        code.closeMisses++
      pruneMinutes(flow, code)
    }
  })

// Whether the flow waits for a backfill: one settled past this socket's
// snapshot or a recount's trigger (MarketFlow's `socketFrom` and
// `recountFrom`), or one that carries the previous close of a code that
// traded today and has none, as one first seen in a delta or the tape, or
// one the body carried before its `liveprice` frame came. Only the backfill
// does any of them.
export const missingFromBackfill = (flow: MarketFlow) =>
  Effect.sync(() => {
    if (flow.socketFrom !== undefined || flow.recountFrom !== undefined)
      return true
    for (const code of flow.codes.values())
      if (
        code.day.frequency > 0 &&
        code.previousClose === undefined &&
        code.closeMisses < CLOSE_MISSES
      )
        return true
    return false
  })

// A code's previous close is asked for in at most CLOSE_MISSES
// backfills after it traded, then given up on for the day: each ask GETs
// the whole backfill, up to about 3.5 MB, and a code whose `liveprice`
// frame never came would ask once a minute all day. Its day change and
// up / down place stay unknown. FRESH_ASKS (use-market-flow.ts) caps waits.
const CLOSE_MISSES = 3

// `row` as the book's copy of `code`'s minute `at`; none when its last
// trade left it. Plain, per candle (the comment at isIndex).
const takeMinute = (
  flow: MarketFlow,
  stock: StockCode,
  at: number,
  row: Row | undefined
) => {
  const code = codeFlowOf(flow, stock)
  // Older than any window: a late trade changed it, whose figures only a
  // backfill brings into the day's totals.
  if (at < oldestKept(flow)) {
    pruneMinutes(flow, code)
    letGo(flow, code, at, row?.close)
    flow.recountFrom = flow.heard
    return
  }
  replaceInDay(code.day, row, code.minutes.get(at))
  code.carried.set(at, { by: "this socket", heard: flow.heard })
  if (row === undefined) code.minutes.delete(at)
  else {
    code.minutes.set(at, row)
    noteMinute(flow, at)
  }
  waitForPrice(flow, code)
  pruneMinutes(flow, code)
}

// Each candle replaces its minute. An index's are left out: the map is of
// stock codes.
export const applyCandles = (
  flow: MarketFlow,
  candles: ReadonlyArray<Candle>
) =>
  Effect.sync(() => {
    for (const candle of candles)
      if (!isIndex(candle.code))
        takeMinute(flow, candle.code, DateTime.toEpochMillis(candle.minute), {
          value: candle.value,
          volume: candle.volume,
          frequency: candle.frequency,
          buyValue: candle.buyValue,
          sellValue: candle.sellValue,
          close: candle.close,
        })
  })

// A footprint with no cells drops its minute: its last regular-board trade
// left it, and the book sends it so for every code (candles.ts,
// `takeChanged`).
const applyEmptied = (flow: MarketFlow, footprints: ReadonlyArray<Footprint>) =>
  Effect.sync(() => {
    for (const footprint of footprints)
      if (footprint.cells.length === 0 && !isIndex(footprint.code))
        takeMinute(
          flow,
          footprint.code,
          DateTime.toEpochMillis(footprint.minute),
          undefined
        )
  })

// A snapshot sent at `sentAt` starts a socket, which may have missed
// deltas: the minutes the deltas before it carried go back to the first
// body settled past it. A snapshot that answers a Select on the same socket
// looks the same, and waits for that body too.
const startSocket = (flow: MarketFlow, sentAt: number) =>
  Effect.sync(() => {
    flow.socketFrom = sentAt
    for (const code of flow.codes.values())
      for (const carried of code.carried.values()) carried.by = "an earlier one"
  })

// A tape trade as its second's row counts it.
interface Counted {
  readonly code: StockCode
  // The trade's time in epoch ms, and its second's start.
  readonly time: number
  readonly second: number
  readonly price: number
  readonly lots: number
  readonly side: RunningTrade["side"]
}

// `code`'s row of `second`, made when it has none, letting older ones go.
// Plain, per trade (the comment at isIndex).
const secondOf = (code: CodeFlow, second: number) => {
  const held = code.seconds.get(second)
  if (held !== undefined) return held
  const row: SecondRow = { ...emptyRow(), order: -1 }
  code.seconds.set(second, row)
  for (const at of code.seconds.keys())
    if (at < second - SECONDS_KEPT_MS) code.seconds.delete(at)
  return row
}

const sameCount = (a: Counted, b: Counted) =>
  a.code === b.code &&
  a.time === b.time &&
  a.price === b.price &&
  a.lots === b.lots &&
  a.side === b.side

// Takes `counted`, trade `number`'s earlier copy, out of its second. A second
// it closed closes at its newest other trade still counted.
const removeTrade = (flow: MarketFlow, number: number, counted: Counted) => {
  flow.seen.delete(number)
  const code = flow.codes.get(counted.code)
  const row = code?.seconds.get(counted.second)
  if (code === undefined || row === undefined) return
  const value = counted.price * counted.lots * SHARES_PER_LOT
  row.value -= value
  row.volume -= counted.lots
  row.frequency -= 1
  if (counted.side === "buy") row.buyValue -= value
  if (counted.side === "sell") row.sellValue -= value
  if (row.frequency === 0) {
    code.seconds.delete(counted.second)
    return
  }
  if (row.order !== number) return
  row.order = -1
  for (const [other, held] of flow.seen)
    if (
      other > row.order &&
      held.code === counted.code &&
      held.second === counted.second
    ) {
      row.order = other
      row.close = held.price
    }
}

const addTrade = (flow: MarketFlow, number: number, counted: Counted) => {
  flow.seen.set(number, counted)
  const row = secondOf(codeFlowOf(flow, counted.code), counted.second)
  const value = counted.price * counted.lots * SHARES_PER_LOT
  row.value += value
  row.volume += counted.lots
  row.frequency += 1
  if (counted.side === "buy") row.buyValue += value
  if (counted.side === "sell") row.sellValue += value
  if (number > row.order) {
    row.order = number
    row.close = counted.price
  }
}

// A copy of a trade: one off the regular board takes out what an earlier
// copy of its number counted, and counts nothing.
const countTrade = (flow: MarketFlow, trade: RunningTrade) => {
  const number = Number(trade.tradeNumber)
  const time = DateTime.toEpochMillis(trade.time)
  const counted: Counted = {
    code: trade.code,
    time,
    second: Math.floor(time / SECOND_MS) * SECOND_MS,
    price: trade.price,
    lots: trade.lots,
    side: trade.side,
  }
  const regular = trade.board === "RG"
  const held = flow.seen.get(number)
  if (held !== undefined) {
    if (regular && sameCount(held, counted)) return
    removeTrade(flow, number, held)
  }
  if (regular) addTrade(flow, number, counted)
}

// The tape's regular-board trades into their seconds, each trade once: a
// repeated trade number whose copy differs, as when Stockbit's copy settles
// the side, time or board of Ajaib's, replaces the first, before the board
// is filtered.
export const applyTrades = (
  flow: MarketFlow,
  trades: ReadonlyArray<RunningTrade>
) =>
  Effect.gen(function* () {
    for (const trade of trades)
      if (!isIndex(trade.code)) countTrade(flow, trade)
    // Insertion order is about time order: drop from the front.
    const newest = (yield* newestCounted(flow)) ?? 0
    for (const [number, { second }] of flow.seen) {
      if (second >= newest - SECONDS_KEPT_MS) break
      flow.seen.delete(number)
    }
  })

// A viewer message into the flow: its tape and baseline volumes, a snapshot's
// replacing every code's and a delta's only when it carries them, and a
// delta's candles and emptied minutes.
export const applyMessage = (flow: MarketFlow, message: ViewerDown) =>
  Effect.gen(function* () {
    const at = DateTime.toEpochMillis(message.at)
    flow.heard = Math.max(flow.heard, at)
    if (message._tag === "Snapshot" || message.baselineVolumes !== undefined)
      flow.baselines = message.baselineVolumes ?? {}
    if (message._tag === "Snapshot") yield* startSocket(flow, at)
    yield* applyTrades(flow, message.tape)
    if (message._tag === "Snapshot") return
    yield* applyCandles(flow, message.candles)
    yield* applyEmptied(flow, message.footprints ?? [])
  })

// Where the windows end, and whether the session is closed: now during a
// session, else the day's last trade. None before the day's first trade.
export const windowEnd = (flow: MarketFlow, phase: MarketPhase, now: number) =>
  Effect.gen(function* () {
    const last = yield* newestTrade(flow)
    if (last === undefined) return undefined
    return SESSIONS.has(phase)
      ? { end: now, closed: false }
      : { end: last, closed: true }
  })

const sum = (into: Sums, row: Sums) => {
  into.value += row.value
  into.volume += row.volume
  into.frequency += row.frequency
  into.buyValue += row.buyValue
  into.sellValue += row.sellValue
}

const percent = (from: number | undefined, to: number | undefined) =>
  from === undefined || from === 0 || to === undefined
    ? undefined
    : ((to - from) / from) * 100

// The rows keyed `first` to `last` summed, `close` the newest one's, and
// the newest row before `first`.
const gather = (
  rows: ReadonlyMap<number, Row>,
  first: number,
  last: number
): { row: Row; before: Row | undefined } => {
  const row = emptyRow()
  let newest = -1
  let before = -1
  for (const [at, held] of rows) {
    if (at > last) continue
    if (at < first) {
      before = Math.max(before, at)
      continue
    }
    sum(row, held)
    if (at > newest) {
      newest = at
      row.close = held.close
    }
  }
  return { row, before: before < 0 ? undefined : rows.get(before) }
}

// The price before the minutes `code` keeps: the previous close when it let
// none go, else the newest let go with trades; none when that one emptied.
const closeBeforeKept = (code: CodeFlow) =>
  code.before.size === 0 ? code.previousClose : newestLetGo(code)?.close

// The price before a 30s window from `first`: its code's last second before
// it, else the last minute whole before it, else the previous close.
const priceBefore30s = (
  code: CodeFlow,
  before: Row | undefined,
  first: number
) => {
  if (before !== undefined) return before.close
  const minute = newestKey(code.minutes, first - MINUTE_MS)
  return minute === undefined
    ? closeBeforeKept(code)
    : code.minutes.get(minute)!.close
}

// A code's window figures are plain functions, not Effects: the
// page asks for every code's each second, and the spec holds that under 2 ms
// for 900 codes. Measured 2026-11-16 on the dev machine (bubbles.test.ts,
// "Recompute"): median 1.0 ms plain, 1.23 ms with an Effect per code. The
// Effect around the loop stays (bubblesOf), and so do the applies'.
const windowFigures = (
  code: CodeFlow,
  window: BubbleWindow,
  end: number,
  dayLast: number | undefined
): { row: Sums; close: number | undefined; before: number | undefined } => {
  if (window === "D")
    return { row: code.day, close: dayLast, before: code.previousClose }
  if (window === "30s") {
    const last = Math.floor(end / SECOND_MS) * SECOND_MS
    const first = last - 29 * SECOND_MS
    const { row, before } = gather(code.seconds, first, last)
    return {
      row,
      close: row.close,
      before: priceBefore30s(code, before, first),
    }
  }
  const last = Math.floor(end / MINUTE_MS) * MINUTE_MS
  const first = last - (WINDOW_MINUTES[window] - 1) * MINUTE_MS
  const { row, before } = gather(code.minutes, first, last)
  return {
    row,
    close: row.close,
    before: before?.close ?? closeBeforeKept(code),
  }
}

const SIZE_OF: Record<SizeMetric, (row: Sums) => number> = {
  value: (row) => row.value,
  volume: (row) => row.volume,
  freq: (row) => row.frequency,
}

// The codes with a regular-board trade in the window ending at `end`,
// largest first by the size metric, the top N of them.
export const bubblesOf = (flow: MarketFlow, view: BubbleView, end: number) =>
  Effect.sync(() => {
    const size = SIZE_OF[view.size]
    const shown: Array<BubbleFigures> = []
    for (const [code, held] of flow.codes) {
      const dayLast = lastPrice(held)
      const { row, close, before } = windowFigures(
        held,
        view.window,
        end,
        dayLast
      )
      if (row.frequency === 0) continue
      const sides = row.buyValue + row.sellValue
      shown.push({
        code,
        value: row.value,
        volume: row.volume,
        frequency: row.frequency,
        buyValue: row.buyValue,
        sellValue: row.sellValue,
        buySellDelta:
          sides === 0 ? 0 : ((row.buyValue - row.sellValue) / sides) * 100,
        change: percent(before, close),
        dayChange: percent(held.previousClose, dayLast),
        last: close,
        size: size(row),
      })
    }
    shown.sort((a, b) => b.size - a.size)
    return view.top === "all" ? shown : shown.slice(0, view.top)
  })

// How far a price change % reaches full colour, per window.
const CHANGE_RANGE: Record<BubbleWindow, number> = {
  "30s": 0.6,
  "1m": 1,
  "5m": 2,
  "15m": 3,
  "30m": 4,
  "1h": 5,
  D: 8,
}

// A bubble's colour, -1 (all sell, or falling) to 1 (all buy, or rising);
// none for a change with no price to compare, which colours grey.
export const bubbleTone = (bubble: BubbleFigures, view: BubbleView) =>
  Effect.sync(() => {
    if (view.colour === "delta") return bubble.buySellDelta / 100
    if (bubble.change === undefined) return undefined
    return Math.max(-1, Math.min(1, bubble.change / CHANGE_RANGE[view.window]))
  })

// Share of the canvas the bubbles' area fills.
const FILL = 0.34

// The largest radius a bubble is drawn at, as a share of the canvas's mean
// side √(width·height): about INET's on a phone's Top 100 map, so one or two
// codes far larger than the rest don't take the map from the others.
const MAX_SHARE = 1 / 15
// The smallest the cap gets, as on a desktop's small map pane: room for a
// logo above a code, its metric and its size figure.
const MIN_CAP = 60
// The share of the bubbles the cap may clip. When more would reach it, the
// whole map scales down instead, so a map of a few codes keeps their sizes
// apart.
const CLIPPED_SHARE = 0.1

// How a bubble's size becomes its radius: k·√size, held between the floor
// and the cap.
type BubbleScale = {
  readonly k: number
  readonly minRadius: number
  readonly maxRadius: number
}

// A bubble's radius (px) at `scale`.
export const bubbleRadius = (
  { k, minRadius, maxRadius }: BubbleScale,
  size: number
) =>
  Effect.sync(() =>
    Math.min(maxRadius, Math.max(minRadius, k * Math.sqrt(size)))
  )

// The radius scale: a bubble's radius is k·√size, so the bubbles of `sizes`
// fill FILL of a `width` × `height` canvas (px), but no smaller than the
// floor, or 4 px when more than 300 are shown. The floor is the Size
// metric's three-line radius, where its widest labels write all three lines,
// unless the bubbles floored there would take more than half of that fill.
// Then it is the largest at which they take at most half, so the larger
// bubbles keep room to differ in size, but never under CODE_RADIUS, so each
// still writes its code: on a real Map pane, a phone's or a desktop's, a Top
// 100 floors at CODE_RADIUS, and its floored bubbles then take more than
// half, all of them the same size on a phone.
// The floored bubbles' area comes out of the larger ones', so the larger
// shrink to make room for the small ones' lines. No bubble is larger than the
// cap, never under MIN_CAP but at most half the height: the largest tenth may
// be clipped to it, and when more would reach it, every bubble shrinks until
// only they do. A canvas with no room, as a hidden tab's, scales every bubble
// to nothing.
export const bubbleScale = (
  sizes: ReadonlyArray<number>,
  width: number,
  height: number,
  metric: SizeMetric
) =>
  Effect.gen(function* () {
    const total = sizes.reduce((held, size) => held + size, 0)
    const room = FILL * width * height
    const cap = Math.min(
      Math.max(MIN_CAP, MAX_SHARE * Math.sqrt(Math.max(0, width * height))),
      height / 2
    )
    // The largest bubble the cap may not clip.
    const ranked = [...sizes].sort((a, b) => b - a)
    const unclipped = ranked[Math.floor(sizes.length * CLIPPED_SHARE)] ?? 0
    const scaleAt = (minRadius: number): BubbleScale => {
      const maxRadius = Math.max(minRadius, cap)
      if (total <= 0 || width <= 0 || height <= 0)
        return { k: 0, minRadius, maxRadius }
      let k = Math.sqrt(room / (Math.PI * total))
      // Each pass floors more bubbles and shrinks k, so it ends by the count.
      for (const _ of sizes) {
        const next = flooredK(sizes, k, minRadius, room)
        if (next >= k) break
        k = next
      }
      if (unclipped > 0) k = Math.min(k, maxRadius / Math.sqrt(unclipped))
      return { k, minRadius, maxRadius }
    }
    if (sizes.length > 300) return scaleAt(4)
    // Whether the bubbles floored at `minRadius` take at most half of `room`.
    const fits = (minRadius: number) => {
      const { k } = scaleAt(minRadius)
      return (
        sizes.filter((size) => k * Math.sqrt(size) < minRadius).length *
          Math.PI *
          minRadius ** 2 <=
        room / 2
      )
    }
    const threeLines = THREE_LINE_RADIUS[metric]
    if (fits(threeLines)) return scaleAt(threeLines)
    // The code radius holds, however much its floored bubbles take.
    if (!fits(CODE_RADIUS)) return scaleAt(CODE_RADIUS)
    // A lower floor floors fewer bubbles, each smaller.
    return scaleAt(yield* edgeBetween(CODE_RADIUS, threeLines, fits, 0.01))
  })

// The edge between `holds` and not, to within `within`: halved from `from`,
// where `holds` is true, towards `to`, where it is false. The last value
// found on `from`'s side.
const edgeBetween = (
  from: number,
  to: number,
  holds: (at: number) => boolean,
  within: number
) =>
  Effect.sync(() => {
    let held = from
    let failed = to
    while (Math.abs(failed - held) > within) {
      const mid = (held + failed) / 2
      if (holds(mid)) held = mid
      else failed = mid
    }
    return held
  })

// The scale at which the bubbles above the floor at `k` fill what the
// floored ones leave of `room` (px²); 0 when they leave none.
const flooredK = (
  sizes: ReadonlyArray<number>,
  k: number,
  minRadius: number,
  room: number
) => {
  let floored = 0
  let rest = 0
  for (const size of sizes)
    if (k * Math.sqrt(size) < minRadius) floored += 1
    else rest += size
  const free = room - floored * Math.PI * minRadius ** 2
  return free > 0 && rest > 0 ? Math.sqrt(free / (Math.PI * rest)) : 0
}

// The lines a bubble writes, the first given up last: its code, its metric %,
// then its size figure.
export const LABEL_LINES = ["code", "metric", "figure"] as const
export type LabelLine = (typeof LABEL_LINES)[number]

// A written line: its font size (px) and the offset of its middle from the
// bubble's centre.
type WrittenLine = {
  readonly line: LabelLine
  readonly size: number
  readonly y: number
}

// What a bubble writes: its lines, and its logo, if drawn, with its side and
// the offset of its top.
type BubbleLabel = {
  readonly lines: ReadonlyArray<WrittenLine>
  readonly logo: { readonly size: number; readonly y: number } | undefined
}

// The `micro` size, the design system's smallest text style: the font size
// of the `micro` utility in styles.css (DESIGN.md); no line is written smaller.
const TEXT_FLOOR = 11
// The share of the circle's width at its height a line may take.
const WIDTH_SHARE = 0.86
// How far (px) a width may pass its room and still fit: a code shrunk to
// exactly its bubble's width passes it by rounding alone, about 1e-13 px.
const FIT_SLACK = 1e-9
// A line's font size against the code's, and its height against its font.
const LINE_SHARES = { code: 1, metric: 0.58, figure: 0.5 } as const
const LINE_HEIGHT = 1.1

// The widest four-capital code's width at a 1 px font in the map's 800
// Manrope, measured in Chromium and fixed rather than measured while the page
// runs: past the widest listed codes found, WOWS 3.34 and WMUU 3.31 (BBCA
// 2.69). Wider runs of M and W, as MMMM 3.44 and WWWW 3.96, aren't listed
// codes. Copied as an expected value in
// apps/dashboard/tests/lib/bubbles.test.ts.
const WIDEST_CODE = 3.5
// The smallest radius a bubble is drawn at, up to 300 shown: where that code
// fits alone at TEXT_FLOOR, its width across WIDTH_SHARE of the circle's at
// the edge of its line box, about 23.2 px. Under it, as at the 18 px of
// old, a wide code writes nothing.
const CODE_RADIUS = Math.hypot(
  (WIDEST_CODE * TEXT_FLOOR) / (2 * WIDTH_SHARE),
  (TEXT_FLOOR * LINE_HEIGHT) / 2
)
// A logo's side, as a share of its bubble's radius up to a cap, and the gap
// below it, as a share of its side.
const LOGO_SHARE = 0.55
const LOGO_MAX = 64
const LOGO_GAP = 0.12

const UNWRITTEN: BubbleLabel = { lines: [], logo: undefined }

type LabelRow = {
  readonly line: LabelLine
  readonly size: number
  readonly width: number
}

// The rows stacked under a logo of side `logo` (none at 0), centred in a
// bubble of `radius`; undefined when any of them leaves the circle's width
// at its height. Plain, not an Effect: the painter lays out every bubble's
// lines each frame (the map canvas's exemption in CODING_STANDARDS.md).
const stack = (radius: number, rows: ReadonlyArray<LabelRow>, logo: number) => {
  const room = (from: number, to: number) => {
    const y = Math.max(Math.abs(from), Math.abs(to))
    return (
      2 * WIDTH_SHARE * Math.sqrt(Math.max(0, radius ** 2 - y ** 2)) + FIT_SLACK
    )
  }
  const above = logo * (1 + LOGO_GAP)
  const height = rows.reduce(
    (total, { size }) => total + size * LINE_HEIGHT,
    above
  )
  const top = -height / 2
  if (logo > 0 && logo > room(top, top + logo)) return undefined
  const lines: Array<WrittenLine> = []
  let at = top + above
  for (const { line, size, width } of rows) {
    const next = at + size * LINE_HEIGHT
    if (width * size > room(at, next)) return undefined
    lines.push({ line, size, y: (at + next) / 2 })
    at = next
  }
  return { lines, logo: logo > 0 ? { size: logo, y: top } : undefined }
}

// What a bubble of `radius` writes, given each line's width at a 1 px font
// and whether its code has a logo. The code is a third of the radius up to
// 30 px, shrunk to fit the bubble on its own; the metric and size figure keep
// their shares of it; none is under the text floor. Lines are added in turn
// while all fit; the logo only when all three fit with it. Plain, not an
// Effect: the painter lays out every bubble's lines each frame through
// bubbleLabel.
const labelOf = (
  radius: number,
  widths: Readonly<Record<LabelLine, number>>,
  hasLogo: boolean
): BubbleLabel => {
  // The largest code that fits alone: w·s = 2·share·√(r² − (s·height/2)²).
  const codeAloneMax =
    (2 * WIDTH_SHARE * radius) /
    Math.hypot(widths.code, WIDTH_SHARE * LINE_HEIGHT)
  const code = Math.min(30, radius * 0.36, codeAloneMax)
  const rows = LABEL_LINES.map((line) => ({
    line,
    width: widths[line],
    size: Math.max(TEXT_FLOOR, code * LINE_SHARES[line]),
  }))
  let label = UNWRITTEN
  for (let n = 1; n <= rows.length; n += 1) {
    const fitted = stack(radius, rows.slice(0, n), 0)
    if (fitted === undefined) break
    label = fitted
  }
  if (!hasLogo) return label
  return stack(radius, rows, Math.min(radius * LOGO_SHARE, LOGO_MAX)) ?? label
}

export const bubbleLabel = (
  radius: number,
  widths: Readonly<Record<LabelLine, number>>,
  { hasLogo }: { readonly hasLogo: boolean }
) => Effect.sync(() => labelOf(radius, widths, hasLogo))

// The widest labels each Size metric writes, at a 1 px font in the map's
// Manrope, fixed rather than measured while the page runs. Measured in
// Chromium with a 0, Manrope's widest digit (0.64 em against 9's 0.62 at
// 600), in every digit's place: the widest four-capital code, a metric of
// "▲ 00.00%" (5.03, past "+100.00%" at 4.85: a change can't reach 100 %
// between auto-rejections, nor a Buy/Sell delta % pass it), and the figure
// "Rp000.00 M"
// (5.80, past B and T and "Rp999.90 M" at 5.69), "000.00 M lots" (6.57: a
// busy code's day passes 100 M lots) or "000.00 K trades" (7.64: no code's
// day reaches a million trades). Copied as expected values in WORST in
// apps/dashboard/tests/lib/bubbles.test.ts.
const WORST_LABELS: Record<SizeMetric, Readonly<Record<LabelLine, number>>> = {
  value: { code: WIDEST_CODE, metric: 5.03, figure: 5.8 },
  volume: { code: WIDEST_CODE, metric: 5.03, figure: 6.57 },
  freq: { code: WIDEST_CODE, metric: 5.03, figure: 7.64 },
}

// The smallest radius at which a Size metric's worst-case labels write all
// three lines, to a hundredth of a pixel above it: found by halving between
// the 60 px of MIN_CAP, where all three fit, and the code radius, where only
// the code does: 42.4 px for Value, 47.2 for Volume and 54.0 for Frequency.
const threeLineRadius = (widths: Readonly<Record<LabelLine, number>>) =>
  edgeBetween(
    MIN_CAP,
    CODE_RADIUS,
    (radius) => labelOf(radius, widths, false).lines.length === 3,
    0.005
  )
export const THREE_LINE_RADIUS = Effect.runSync(
  Effect.all(Records.map(WORST_LABELS, threeLineRadius))
)

const twoDigits = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 })

const scaled = (n: number, steps: ReadonlyArray<readonly [number, string]>) =>
  Effect.sync(() => {
    for (const [at, suffix] of steps)
      if (n >= at) return `${twoDigits.format(n / at)} ${suffix}`
    return whole.format(n)
  })

const RUPIAH_STEPS = [
  [1e12, "T"],
  [1e9, "B"],
  [1e6, "M"],
] as const
const COUNT_STEPS = [
  [1e6, "M"],
  [1e3, "K"],
] as const

// A bubble's size figure: Rp2.35 B, 12.50 K lots, 2.10 M trades.
export const sizeFigure = (metric: SizeMetric, n: number) =>
  Effect.gen(function* () {
    if (metric === "value") return `Rp${yield* scaled(n, RUPIAH_STEPS)}`
    return `${yield* scaled(n, COUNT_STEPS)} ${metric === "volume" ? "lots" : "trades"}`
  })
