import { DateTime, Effect, Option, Schema } from "effect"

// A calendar date in WIB (UTC+7, no DST), `YYYY-MM-DD`, one the calendar has:
// a day past the month's end would read as the next month's. A trading day
// is one of these.
export const WibDate = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/),
  Schema.makeFilter((date) =>
    Option.exists(
      DateTime.make(date),
      (instant) => DateTime.formatIsoDate(instant) === date
    )
  )
).pipe(Schema.brand("WibDate"))
export type WibDate = typeof WibDate.Type

export const MarketPhase = Schema.Literals([
  "pre-opening",
  "session-1",
  "break",
  "session-2",
  "pre-closing",
  "post-trading",
  "closed",
  "holiday",
])
export type MarketPhase = typeof MarketPhase.Type

export class ScheduleYearMissing extends Schema.TaggedError<ScheduleYearMissing>()(
  "ScheduleYearMissing",
  { year: Schema.Int }
) {}

// Holidays are baked from IDX's yearly PDF announcement, not read
// from Ajaib's trading-day/detail at runtime: that needs the signed-in tab and
// covers only today. Add each year when IDX publishes it (around September),
// plus any mid-year announcement. A year with no entry fails with
// ScheduleYearMissing. See apinrdw/kumora#56.
const holidays: Readonly<Record<number, ReadonlySet<string>>> = {
  // Peng-00213/BEI.POP/10-2024, plus 18 August from Peng-00149/BEI.POP/08-2025:
  // 25 holidays, 236 trading days.
  2025: new Set([
    "01-01",
    "01-27",
    "01-28",
    "01-29",
    "03-28",
    "03-31",
    "04-01",
    "04-02",
    "04-03",
    "04-04",
    "04-07",
    "04-18",
    "05-01",
    "05-12",
    "05-13",
    "05-29",
    "05-30",
    "06-06",
    "06-09",
    "06-27",
    "08-18",
    "09-05",
    "12-25",
    "12-26",
    "12-31",
  ]),
  // Peng-00171/BEI.POP/09-2025: 22 holidays, 239 trading days.
  2026: new Set([
    "01-01",
    "01-16",
    "02-16",
    "02-17",
    "03-18",
    "03-19",
    "03-20",
    "03-23",
    "03-24",
    "04-03",
    "05-01",
    "05-14",
    "05-15",
    "05-27",
    "05-28",
    "06-01",
    "06-16",
    "08-17",
    "08-25",
    "12-24",
    "12-25",
    "12-31",
  ]),
  // IDX trading holiday calendar 2027: 20 holidays, 241 trading days.
  2027: new Set([
    "01-01",
    "01-05",
    "02-05",
    "03-08",
    "03-09",
    "03-10",
    "03-11",
    "03-12",
    "03-15",
    "03-25",
    "03-26",
    "05-06",
    "05-17",
    "05-18",
    "05-19",
    "05-20",
    "06-01",
    "08-17",
    "12-24",
    "12-31",
  ]),
}

// A WIB wall-clock time, `HH:MM:SS`. Zero-padded, so it orders as a string.
type Time = `${number}:${number}:${number}`

// From a first second to a last, inclusive, as IDX Rule II-A writes them.
type Span = { readonly first: Time; readonly last: Time }

// One market phase's stretch of a trading day.
type Stretch = Span & { readonly phase: MarketPhase }

const opening: ReadonlyArray<Stretch> = [
  { phase: "pre-opening", first: "08:45:00", last: "08:59:59" },
]
const closing: ReadonlyArray<Stretch> = [
  { phase: "pre-closing", first: "15:50:00", last: "16:01:59" },
  { phase: "post-trading", first: "16:02:00", last: "16:15:00" },
]

// Session times from IDX Rule II-A, Kep-00158/BEI/10-2026 (in force
// 20 Oct 2026), section IV.2, which Kep-00186/BEI/12-2026 (in force 1 Jan
// 2027) keeps. Only Friday differs, with a longer break; there are no Ramadan
// hours and no half days. Pre-closing runs through the closing match. See
// apinrdw/kumora#56. Kep-00003/BEI/04-2025 before it set the same hours, but
// shorter ones in Ramadan: 2025's Ramadan weeks read as regular days here.
const mondayToThursday: ReadonlyArray<Stretch> = [
  ...opening,
  { phase: "session-1", first: "09:00:00", last: "12:00:00" },
  { phase: "break", first: "12:00:01", last: "13:29:59" },
  { phase: "session-2", first: "13:30:00", last: "15:49:59" },
  ...closing,
]
const friday: ReadonlyArray<Stretch> = [
  ...opening,
  { phase: "session-1", first: "09:00:00", last: "11:30:00" },
  { phase: "break", first: "11:30:01", last: "13:59:59" },
  { phase: "session-2", first: "14:00:00", last: "15:49:59" },
  ...closing,
]

// The stretches that expect trades: continuous trading, post-trading, and the
// minute each auction matches in. Every other stretch is expected-quiet, so a
// quiet feed there stays live.
const tradingPhases: ReadonlySet<MarketPhase> = new Set([
  "session-1",
  "session-2",
  "post-trading",
])
const auctionMatchMinutes: ReadonlyArray<Span> = [
  { first: "08:58:00", last: "08:58:59" },
  { first: "16:00:00", last: "16:00:59" },
]

// Decision: the relay streams 08:40 to 16:35 WIB; a missing year streams nothing
// (packages/relay/docs/adr/0004-the-relay-streams-08-40-to-16-35-wib.md)
const streaming: Span = { first: "08:40:00", last: "16:34:59" }

// The first instant the relay streams on `date`: where Ajaib's broker codes
// window ends.
export const streamingStartOf = Effect.fnUntraced(function* (date: WibDate) {
  return DateTime.makeUnsafe(`${date}T${streaming.first}+07:00`)
})

// The last instant the relay streams on `date`, the last a trade can be
// recorded at: a recorded day's tape at the close reads there.
export const streamingEndOf = Effect.fnUntraced(function* (date: WibDate) {
  return DateTime.makeUnsafe(`${date}T${streaming.last}.999+07:00`)
})

export const isTradingDay = Effect.fnUntraced(function* (date: WibDate) {
  const year = Number(date.slice(0, 4))
  const yearHolidays = yield* Effect.fromNullishOr(holidays[year]).pipe(
    Effect.mapError(() => new ScheduleYearMissing({ year }))
  )
  const { weekDay } = DateTime.toPartsUtc(DateTime.makeUnsafe(date))
  return weekDay >= 1 && weekDay <= 5 && !yearHolidays.has(date.slice(5))
})

// Where the exchange is at one instant: the WIB date, its market phase,
// whether trades are expected, and whether the relay streams.
export type MarketMoment = {
  readonly date: WibDate
  readonly phase: MarketPhase
  readonly expectsTrades: boolean
  readonly streaming: boolean
}

// WIB's offset from UTC, in hours: UTC+7 all year, with no daylight saving.
export const WIB_UTC_OFFSET_HOURS = 7

// The WIB date of an instant. Unlike marketMomentAt it needs no baked year, so
// it names a trading-day Durable Object on any date.
export const wibDateAt = Effect.fnUntraced(function* (
  instant: DateTime.DateTime
) {
  return WibDate.make(
    DateTime.formatIso(
      DateTime.add(instant, { hours: WIB_UTC_OFFSET_HOURS })
    ).slice(0, 10)
  )
})

// Midnight WIB at the start of `date`.
export const wibDayStart = Effect.fnUntraced(function* (date: WibDate) {
  return DateTime.makeUnsafe(`${date}T00:00:00+07:00`)
})

// Midnight WIB after `date`: the next date's start.
export const wibDayEnd = Effect.fnUntraced(function* (date: WibDate) {
  return DateTime.add(yield* wibDayStart(date), { days: 1 })
})

export const marketMomentAt = Effect.fnUntraced(function* (
  instant: DateTime.DateTime
): Effect.fn.Return<MarketMoment, ScheduleYearMissing> {
  // `YYYY-MM-DDTHH:MM:SS.sssZ` of the WIB wall clock.
  const wib = DateTime.formatIso(
    DateTime.add(instant, { hours: WIB_UTC_OFFSET_HOURS })
  )
  const date = yield* wibDateAt(instant)
  const at = wib.slice(11, 19)
  const { weekDay } = DateTime.toPartsUtc(DateTime.makeUnsafe(date))
  const covers = (span: Span) => span.first <= at && at <= span.last
  if (!(yield* isTradingDay(date))) {
    const weekend = weekDay === 0 || weekDay === 6
    const phase: MarketPhase = weekend ? "closed" : "holiday"
    return { date, phase, expectsTrades: false, streaming: false }
  }
  const day = weekDay === 5 ? friday : mondayToThursday
  const phase = day.find(covers)?.phase ?? "closed"
  return {
    date,
    phase,
    expectsTrades: tradingPhases.has(phase) || auctionMatchMinutes.some(covers),
    streaming: covers(streaming),
  }
})

// The call auctions, pre-opening and pre-closing, which publish an
// indicative price.
export type Auction = "pre-opening" | "pre-closing"
const auctions: ReadonlySet<MarketPhase> = new Set<Auction>([
  "pre-opening",
  "pre-closing",
])
const isAuction = (phase: MarketPhase): phase is Auction => auctions.has(phase)

// The auction `instant` falls in, on its WIB date: none outside the
// auctions, on a weekend or holiday, or past the baked schedule. An
// indicative price is shown only while the auction of its time still runs,
// so pre-closing never shows the morning's.
export const auctionAt = Effect.fnUntraced(function* (
  instant: DateTime.Utc
): Effect.fn.Return<
  { readonly date: WibDate; readonly phase: Auction } | undefined
> {
  const moment = yield* marketMomentAt(instant).pipe(
    Effect.catchTag("ScheduleYearMissing", () => Effect.succeed(undefined))
  )
  if (moment === undefined || !isAuction(moment.phase)) return undefined
  return { date: moment.date, phase: moment.phase }
})

// The instant a trading day is sealed into a recorded day: 17:00 WIB.
export const sealInstant = Effect.fnUntraced(function* (date: WibDate) {
  return DateTime.makeUnsafe(`${date}T17:00:00+07:00`)
})

// The market opens with pre-opening, 08:45 WIB.
const OPENS_AT = "08:45:00"

// The next trading day's opening after `instant`. Undefined past the baked
// schedule, where the search ends.
export const nextOpenAfter = Effect.fnUntraced(
  function* (instant: DateTime.Utc) {
    for (let days = 0; ; days++) {
      const date = WibDate.make(
        DateTime.formatIsoDate(
          DateTime.add(instant, { hours: WIB_UTC_OFFSET_HOURS, days })
        )
      )
      const open = DateTime.makeUnsafe(`${date}T${OPENS_AT}+07:00`)
      if (DateTime.Order(open, instant) <= 0) continue
      if (yield* isTradingDay(date)) return open
    }
  },
  Effect.catchTag("ScheduleYearMissing", () => Effect.succeed(undefined))
)

// The trading day Market Live Waves opens at its close while the market is shut
// (spec apinrdw/kumora#138, "Closed market and recorded days"): on a weekend
// or holiday, and before the relay streams (08:40) on a trading day, the
// latest trading day before; from a trading day's 17:00 seal, that day. None
// from 08:40 until the seal: the live page shows the day, its close included.
// The look-back ends at the baked schedule's start, with ScheduleYearMissing.
export const closedTradingDay = Effect.fnUntraced(function* (
  instant: DateTime.Utc
) {
  const date = yield* wibDateAt(instant)
  const at = DateTime.formatIso(
    DateTime.add(instant, { hours: WIB_UTC_OFFSET_HOURS })
  ).slice(11, 19)
  if ((yield* isTradingDay(date)) && at >= streaming.first)
    return DateTime.isLessThan(instant, yield* sealInstant(date))
      ? Option.none<WibDate>()
      : Option.some(date)
  for (let days = 1; ; days++) {
    const before = WibDate.make(
      DateTime.formatIsoDate(
        DateTime.add(instant, { hours: WIB_UTC_OFFSET_HOURS, days: -days })
      )
    )
    if (yield* isTradingDay(before)) return Option.some(before)
  }
})

// One stretch of a trading day as instants, from its first second to just
// after its last.
export type Interval = {
  readonly from: DateTime.Utc
  readonly to: DateTime.Utc
}

// One market phase of a trading day as instants, from its first second to
// just after its last.
export type PhaseInterval = Interval & { readonly phase: MarketPhase }

// The market phases of `date` in order, pre-opening to post-trading: the
// replay's session bands and the break it skips. None on a weekend or holiday.
export const marketPhases = Effect.fnUntraced(function* (date: WibDate) {
  if (!(yield* isTradingDay(date))) return []
  const { weekDay } = DateTime.toPartsUtc(DateTime.makeUnsafe(date))
  const phases: Array<PhaseInterval> = []
  for (const stretch of weekDay === 5 ? friday : mondayToThursday)
    phases.push({ phase: stretch.phase, ...(yield* intervalOf(date, stretch)) })
  return phases
})

// The instants of one span on `date`.
const intervalOf = Effect.fnUntraced(function* (date: WibDate, span: Span) {
  const interval: Interval = {
    from: DateTime.makeUnsafe(`${date}T${span.first}+07:00`),
    to: DateTime.add(DateTime.makeUnsafe(`${date}T${span.last}+07:00`), {
      seconds: 1,
    }),
  }
  return interval
})

// The stretches of `date` that expect trades, in order: the 08:58 match
// minute, session 1, session 2, the 16:00 match minute and post-trading. None
// on a weekend or holiday. Freshness counts silence and relay gaps only inside
// these. No two touch in Rule II-A's timetable, so none are joined; the schedule
// oracle (tests/schedule.oracle.ts) fails if a timetable change makes two touch.
export const expectedStretches = Effect.fnUntraced(function* (date: WibDate) {
  if (!(yield* isTradingDay(date))) return []
  const { weekDay } = DateTime.toPartsUtc(DateTime.makeUnsafe(date))
  const day = weekDay === 5 ? friday : mondayToThursday
  const spans: Array<Interval> = []
  for (const span of [
    ...auctionMatchMinutes,
    ...day.filter((stretch) => tradingPhases.has(stretch.phase)),
  ])
    spans.push(yield* intervalOf(date, span))
  return spans.sort((a, b) => DateTime.Order(a.from, b.from))
})
