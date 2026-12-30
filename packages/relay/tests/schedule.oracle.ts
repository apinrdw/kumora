/*
This oracle owns the market schedule's promise that every public answer in
`src/schedule.ts` reads off one IDX timetable: the phase at an instant, the
day's phases and expected-trade stretches as intervals, the running auction,
the day the closed-market page opens, the next open, and the WIB day's
edges. It owns those functions and the holiday table they read.

```ts
marketMomentAt(Thu 2026-11-12 12:00:00.999 WIB) // → session-1, trades expected, streaming
marketMomentAt(Fri 2026-11-13 13:45 WIB) // → break: Friday's runs to 13:59:59
expectedStretches(2026-11-09) // → 08:58–08:59, 09:00–12:00:01, 13:30–15:50, 16:00–16:01, 16:02–16:15:01
closedTradingDay(Mon 2026-11-09 08:39:59 WIB) // → 2026-11-06; at 08:40 → none; at 17:00 → 2026-11-09
nextOpenAfter(Mon 2026-11-09 08:45:00 WIB) // → 2026-11-10 08:45 WIB, strictly after
```

Rule II-A writes each stretch as a first and a last second, inclusive, so
session 1 ends "12:00:00" and 12:00:00.999 is still session 1. Which
millisecond is the first of the break, and is 16:15:00.999 still
post-trading? A schedule written as half-open minutes gets both wrong.

Three parts make every answer. The calendar says whether a date's year is
baked (has its IDX holiday list), and whether the date trades: Monday to
Friday and not listed. The timetable gives a trading day's stretches, Monday
to Thursday or Friday's longer break, each from its first second to just
after its last. Three fixed lines sit beside it: the relay's streaming
window (08:40 to 16:35), the auction match minutes (08:58, 16:00), and the
17:00 seal. Together they are the day plan.

Trading days: for every date in a baked year, `isTradingDay` is true exactly
on Monday to Friday dates off the year's IDX list; a date in any other year
fails with ScheduleYearMissing.
The moment: for every instant in a baked year, `marketMomentAt` gives the
WIB date and the phase of the stretch covering the WIB time; "closed"
outside them and on a weekend, "holiday" on a weekday holiday. Trades are
expected in session 1, session 2, post-trading and the match minutes;
streaming runs 08:40:00.000 to 16:34:59.999 on trading days.
The day as intervals: for every date, `marketPhases` is the day's maximal
runs of one phase and `expectedStretches` the maximal runs of expected
trades, both empty on a closed day, so both agree with the moment at every
instant.
Auctions: for every instant, `auctionAt` names the date and phase exactly in
pre-opening and pre-closing, and nothing otherwise, an unbaked year included.
The closed-market day: for every instant in a baked year, on a trading day
`closedTradingDay` is none from 08:40 until the 17:00 seal and the day
itself from it; otherwise the latest trading day before.
The next open: for every instant, `nextOpenAfter` is 08:45 WIB of the first
trading day whose 08:45 is strictly after it, or none when a date of an
unbaked year comes first.
Day edges: for every date of any year, the day starts at 00:00 WIB and ends
at the next day's start; `wibDateAt` maps both, and every instant between,
to its WIB date; the seal is 17:00 and streaming runs 08:40:00.000 to
16:34:59.999.
No failure on valid input: for every instant in a baked year, each of these
calls returns.

A wrong phase shows the dashboard's phase label wrong; a wrong stretch
counts an expected-quiet minute as a stale feed; a wrong closed day opens
the live page on a shut market, or the wrong recorded day.

The model is the day plan, written from Rule II-A, ADR 0004 and the IDX
holiday announcements, with no import of the schedule. It expands a date
into its seconds, so the interval laws are its maximal runs, not a copy of
production's merge. Histories are instants: a random time of a day between
November 2024 and February 2028, or a time within 1.5 s of an edge of the
day plan. Constructed histories enter Fridays, a weekday holiday, a
weekend, an unbaked year, each edge's millisecond and the match minutes.
The driver records each answer as data, epoch milliseconds for instants,
and a failure as its tag; the check compares it with the model exactly.

Limits: `closedTradingDay`'s look-back past the first baked year
(2025-01-01, and 2025-01-02 before 08:40) is outside its law's domain, since
the schedule does not say whether it fails or gives none there. The holiday
lists are checked against the model's copy of the IDX announcements, not
the announcements themselves; the existing tests' 236, 239 and 241 counts
check that copy. The timetable is the regular one on every date: 2025's
Ramadan weeks, which ran shorter hours, read as regular days.
*/
import { oracleProperty, differs, pass } from "@tanstack/oracles"
import type { ConstructedHistory, Observation } from "@tanstack/oracles"
import { DateTime, Effect, Option, Result, Scheduler } from "effect"
import fc from "fast-check"

import {
  WibDate,
  auctionAt,
  closedTradingDay,
  expectedStretches,
  isTradingDay,
  marketMomentAt,
  marketPhases,
  nextOpenAfter,
  sealInstant,
  streamingEndOf,
  streamingStartOf,
  wibDateAt,
  wibDayEnd,
  wibDayStart,
} from "@workspace/relay"

// ---- The day plan: the model. Every rule cites its authority.

const S = 1_000
const M = 60 * S
const H = 60 * M
const DAY = 24 * H
// WIB is UTC+7 all year (schedule.ts, WIB_UTC_OFFSET_HOURS).
const WIB = 7 * H

const clock = (time: string) => {
  const [h = 0, m = 0, s = 0] = time.split(":").map(Number)
  return h * H + m * M + s * S
}

// Peng-00213/BEI.POP/10-2024 with Peng-00149/BEI.POP/08-2025's 18 August
// (2025), Peng-00171/BEI.POP/09-2025 (2026) and IDX's 2027 trading holiday
// calendar.
const HOLIDAYS: Readonly<Record<number, ReadonlySet<string>>> = {
  2025: new Set(
    "01-01 01-27 01-28 01-29 03-28 03-31 04-01 04-02 04-03 04-04 04-07 04-18 05-01 05-12 05-13 05-29 05-30 06-06 06-09 06-27 08-18 09-05 12-25 12-26 12-31".split(
      " "
    )
  ),
  2026: new Set(
    "01-01 01-16 02-16 02-17 03-18 03-19 03-20 03-23 03-24 04-03 05-01 05-14 05-15 05-27 05-28 06-01 06-16 08-17 08-25 12-24 12-25 12-31".split(
      " "
    )
  ),
  2027: new Set(
    "01-01 01-05 02-05 03-08 03-09 03-10 03-11 03-12 03-15 03-25 03-26 05-06 05-17 05-18 05-19 05-20 06-01 08-17 12-24 12-31".split(
      " "
    )
  ),
}

type Phase =
  | "pre-opening"
  | "session-1"
  | "break"
  | "session-2"
  | "pre-closing"
  | "post-trading"
  | "closed"
  | "holiday"

// Rule II-A, Kep-00158/BEI/10-2026 IV.2, the same hours as Kep-00003/BEI/04-2025
// before it outside Ramadan: [phase, first second, just after the last
// second]. Only Friday differs, with a longer break.
type Stretch = readonly [Phase, number, number]
const timetable = (friday: boolean): ReadonlyArray<Stretch> => [
  ["pre-opening", clock("08:45:00"), clock("09:00:00")],
  ["session-1", clock("09:00:00"), clock(friday ? "11:30:01" : "12:00:01")],
  [
    "break",
    clock(friday ? "11:30:01" : "12:00:01"),
    clock(friday ? "14:00:00" : "13:30:00"),
  ],
  ["session-2", clock(friday ? "14:00:00" : "13:30:00"), clock("15:50:00")],
  ["pre-closing", clock("15:50:00"), clock("16:02:00")],
  ["post-trading", clock("16:02:00"), clock("16:15:01")],
]
// schedule.ts: continuous trading, post-trading, and each auction's match minute.
const TRADING: ReadonlySet<Phase> = new Set([
  "session-1",
  "session-2",
  "post-trading",
])
const MATCH_MINUTES = [
  [clock("08:58:00"), clock("08:59:00")],
  [clock("16:00:00"), clock("16:01:00")],
] as const
// ADR 0004: the relay streams 08:40 to 16:35 WIB on a trading day.
const STREAMING = [clock("08:40:00"), clock("16:35:00")] as const
// schedule.ts sealInstant: 17:00 WIB. nextOpenAfter: pre-opening, 08:45.
const SEAL = clock("17:00:00")
const OPEN = clock("08:45:00")

// A date as its day number since 1970-01-01.
const dayOf = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY
const dateOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10)
const startOf = (day: number) => day * DAY - WIB
const wibDayAtInstant = (instant: number) => Math.floor((instant + WIB) / DAY)

interface DayPlan {
  readonly date: string
  readonly baked: boolean
  readonly trading: boolean
  readonly weekend: boolean
  readonly stretches: ReadonlyArray<Stretch>
}
const dayPlan = (day: number): DayPlan => {
  const date = dateOf(day)
  const holidays = HOLIDAYS[Number(date.slice(0, 4))]
  // 1970-01-01 was a Thursday.
  const weekDay = (((day + 4) % 7) + 7) % 7
  const weekend = weekDay === 0 || weekDay === 6
  const trading =
    holidays !== undefined && !weekend && !holidays.has(date.slice(5))
  return {
    date,
    baked: holidays !== undefined,
    trading,
    weekend,
    stretches: trading ? timetable(weekDay === 5) : [],
  }
}

const YEAR_MISSING = { error: "ScheduleYearMissing" } as const

interface Moment {
  readonly date: string
  readonly phase: Phase
  readonly expectsTrades: boolean
  readonly streaming: boolean
}
// The moment at `at` ms into a baked day.
const momentIn = (plan: DayPlan, at: number): Moment => {
  const phase: Phase = !plan.trading
    ? plan.weekend
      ? "closed"
      : "holiday"
    : (plan.stretches.find(([, from, to]) => from <= at && at < to)?.[0] ??
      "closed")
  const inMatch = MATCH_MINUTES.some(([from, to]) => from <= at && at < to)
  return {
    date: plan.date,
    phase,
    expectsTrades: plan.trading && (TRADING.has(phase) || inMatch),
    streaming: plan.trading && STREAMING[0] <= at && at < STREAMING[1],
  }
}
const momentOf = (instant: number): Moment | typeof YEAR_MISSING => {
  const day = wibDayAtInstant(instant)
  const plan = dayPlan(day)
  return plan.baked ? momentIn(plan, instant - startOf(day)) : YEAR_MISSING
}

// The maximal runs of one value over a date's seconds, as [value, from, to)
// instants: every edge of the day plan is a whole second, so second steps
// see every change. Seconds with no value belong to no run.
const runsOf = <A>(day: number, value: (at: number) => A | undefined) => {
  const runs: Array<[A, number, number]> = []
  const start = startOf(day)
  for (let at = 0; at < DAY; at += S) {
    const current = value(at)
    const last = runs.at(-1)
    if (current === undefined) continue
    if (last !== undefined && last[0] === current && last[2] === start + at)
      last[2] = start + at + S
    else runs.push([current, start + at, start + at + S])
  }
  return runs
}

// Both searches end where the baked years end, before 2025 or after 2027.
const latestTradingDayBefore = (day: number) => {
  for (let before = day - 1; dayPlan(before).baked; before--)
    if (dayPlan(before).trading) return dateOf(before)
  return null
}

const closedDayOf = (instant: number) => {
  const day = wibDayAtInstant(instant)
  const at = instant - startOf(day)
  if (dayPlan(day).trading && at >= STREAMING[0])
    return at >= SEAL ? dateOf(day) : null
  return latestTradingDayBefore(day)
}

const nextOpenOf = (instant: number) => {
  const first = wibDayAtInstant(instant)
  for (let day = first; ; day++) {
    const open = startOf(day) + OPEN
    if (open <= instant) continue
    const plan = dayPlan(day)
    if (!plan.baked) return null
    if (plan.trading) return open
  }
}

// ---- Histories: instants on days from November 2024 to February 2028.

interface History {
  readonly day: number
  readonly at: number
  readonly nearEdge: boolean
  readonly edge: number
  readonly offset: number
}

// Every edge of the day plan, WIB midnight included.
const EDGES = [
  "00:00:00",
  "08:40:00",
  "08:45:00",
  "08:58:00",
  "08:59:00",
  "09:00:00",
  "11:30:01",
  "12:00:01",
  "13:30:00",
  "14:00:00",
  "15:50:00",
  "16:00:00",
  "16:01:00",
  "16:02:00",
  "16:15:01",
  "16:35:00",
  "17:00:00",
].map(clock)
const EDGE = (time: string) => EDGES.indexOf(clock(time))
const EDGE_REACH = 1_500

const FIRST_DAY = dayOf("2024-11-01")
const LAST_DAY = dayOf("2028-02-29")

const histories = (first: number, last: number) =>
  fc.record({
    day: fc.integer({ min: first, max: last }),
    at: fc.integer({ min: 0, max: DAY - 1 }),
    nearEdge: fc.boolean(),
    edge: fc.integer({ min: 0, max: EDGES.length - 1 }),
    offset: fc.integer({ min: -EDGE_REACH, max: EDGE_REACH }),
  })

const instantOf = (history: History) =>
  startOf(history.day) +
  (history.nearEdge ? (EDGES[history.edge] ?? 0) + history.offset : history.at)

// A constructed history at one date and edge, keeping the base's offset.
const onDay =
  (date: string, time: string, offset?: (base: History) => number) =>
  (base: History): History => ({
    ...base,
    day: dayOf(date),
    nearEdge: true,
    edge: EDGE(time),
    offset: offset === undefined ? base.offset : offset(base),
  })
// The edge's own millisecond, or the one before it.
const onEdge = (base: History) => (base.offset & 1 ? -1 : 0)
// Inside the minute that starts at the edge.
const inside = (base: History) => Math.abs(base.offset)

const instantStates = (instant: number) => {
  const plan = dayPlan(wibDayAtInstant(instant))
  const at = instant - startOf(wibDayAtInstant(instant))
  const states: Array<string> = []
  if (!plan.baked) states.push("unbaked year")
  else if (plan.weekend) states.push("weekend")
  else if (!plan.trading) states.push("weekday holiday")
  else if (plan.stretches[2]?.[1] === clock("11:30:01"))
    states.push("trading Friday")
  if (EDGES.some((edge) => at === edge || at === edge - 1))
    states.push("edge millisecond")
  return states
}

const baseConstructed: ReadonlyArray<ConstructedHistory<History>> = [
  {
    name: "Friday break starts",
    enters: ["trading Friday", "edge millisecond"],
    build: onDay("2026-11-13", "11:30:01", onEdge),
  },
  {
    name: "weekday holiday",
    enters: ["weekday holiday"],
    build: onDay("2026-08-17", "12:00:01"),
  },
  {
    name: "a weekday holiday IDX added",
    enters: ["weekday holiday"],
    build: onDay("2025-08-18", "12:00:01"),
  },
  {
    name: "weekend",
    enters: ["weekend"],
    build: onDay("2026-11-14", "09:00:00"),
  },
  {
    name: "unbaked year",
    enters: ["unbaked year"],
    build: onDay("2028-02-01", "09:00:00"),
  },
  {
    name: "unbaked year before",
    enters: ["unbaked year"],
    build: onDay("2024-12-31", "09:00:00"),
  },
  {
    name: "post-trading ends",
    enters: ["edge millisecond"],
    build: onDay("2026-11-12", "16:15:01", onEdge),
  },
]
const BASE_STATES = [
  "trading Friday",
  "weekday holiday",
  "weekend",
  "unbaked year",
  "edge millisecond",
]
// The same dates for a law of dates, where no edge is in play.
const dateConstructed = baseConstructed.slice(0, 6).map((each) => ({
  ...each,
  enters: each.enters.filter((state) => state !== "edge millisecond"),
}))
const DATE_STATES = [
  "trading Friday",
  "weekday holiday",
  "weekend",
  "unbaked year",
]

// ---- The driver: production's answer as data, or its failure's tag. Effect's
// scheduler yields after 2,048 operations, by a timer, so a search that never
// ends would read as one that waits on the clock. Without the yields the gap
// check counts its work and rejects it.

type Answer =
  | { readonly ok: unknown }
  | { readonly error: string }
  | { readonly defect: string }

const answer = <A, E extends { readonly _tag: string }>(
  effect: () => Effect.Effect<A, E>,
  view: (value: A) => unknown
): Answer => {
  try {
    const result = Effect.runSync(
      Effect.result(effect()).pipe(
        Effect.provideService(Scheduler.PreventSchedulerYield, true)
      )
    )
    return Result.isSuccess(result)
      ? { ok: view(result.success) }
      : { error: result.failure._tag }
  } catch (error) {
    return { defect: String(error) }
  }
}
const utc = (instant: number) => DateTime.makeUnsafe(instant) as DateTime.Utc
const millis = (instant: DateTime.DateTime) => DateTime.toEpochMillis(instant)
const ok = (value: unknown): Answer => ({ ok: value })
const answerOf = (value: unknown): Answer =>
  typeof value === "object" && value !== null && "error" in value
    ? (value as Answer)
    : ok(value)

// The trace's one answer at `checkpoint`, compared exactly with the model.
const checkOne =
  (checkpoint: string, law: string) =>
  (
    _plan: unknown,
    observations: ReadonlyArray<Observation>,
    expected: Answer
  ) =>
    differs(
      checkpoint,
      law,
      observations.find((each) => each.checkpoint === checkpoint)?.value,
      expected
    ) ?? pass

// A wrong answer at `checkpoint`: the value `swap` makes of the observed one.
const corrupting =
  (checkpoint: string, swap: (value: Record<string, unknown>) => unknown) =>
  (trace: ReadonlyArray<Observation>) =>
    trace.map((each) =>
      each.checkpoint === checkpoint &&
      typeof each.value === "object" &&
      each.value !== null &&
      "ok" in each.value
        ? {
            ...each,
            value: { ok: swap(each.value as Record<string, unknown>) },
          }
        : each
    )

const SEEDS = [20_261_211]

// ---- Trading days.

const TRADING_DAYS = "trading days"
oracleProperty({
  id: "schedule/trading-days",
  owns: ["src/schedule.ts#isTradingDay", "src/schedule.ts#holidays"],
  law: {
    statement:
      "For every date in a baked year, isTradingDay is true exactly when the date is Monday to Friday and off that year's IDX holiday list; a date in any other year fails with ScheduleYearMissing.",
    authority:
      "packages/relay/src/schedule.ts, the holidays comment (IDX's yearly announcement; a year with no entry fails with ScheduleYearMissing); Peng-00213/BEI.POP/10-2024 and Peng-00149/BEI.POP/08-2025, Peng-00171/BEI.POP/09-2025 and IDX's 2027 calendar.",
    limits:
      "The holiday lists are checked against the model's copy of the announcements.",
  },
  histories: {
    arbitrary: histories(FIRST_DAY, LAST_DAY),
    runs: 200,
    fixedSeeds: SEEDS,
    states: DATE_STATES,
    constructed: dateConstructed,
  },
  resolve: (history: History) => history.day,
  reached: (day) => instantStates(startOf(day) + clock("12:30:00")),
  model: (day): Answer => {
    const plan = dayPlan(day)
    return plan.baked ? ok(plan.trading) : YEAR_MISSING
  },
  driver: (day, observe) =>
    observe(
      "isTradingDay",
      answer(
        () => isTradingDay(WibDate.make(dateOf(day))),
        (value) => value
      )
    ),
  check: checkOne("isTradingDay", TRADING_DAYS),
  calibrations: [
    {
      name: "a holiday that trades",
      law: TRADING_DAYS,
      history: { constructed: "weekday holiday" },
      corrupt: corrupting("isTradingDay", () => true),
    },
  ],
})

// ---- The moment.

const THE_MOMENT = "the moment"
oracleProperty({
  id: "schedule/the-moment",
  owns: [
    "src/schedule.ts#marketMomentAt",
    "src/schedule.ts#covers",
    "src/schedule.ts#opening",
    "src/schedule.ts#closing",
    "src/schedule.ts#mondayToThursday",
    "src/schedule.ts#friday",
    "src/schedule.ts#auctionMatchMinutes",
    "src/schedule.ts#streaming",
  ],
  law: {
    statement:
      "For every instant in a baked year, marketMomentAt gives its WIB date and the phase of the Rule II-A stretch covering its WIB time, each last second through its final millisecond; closed outside them and on a weekend, holiday on a weekday holiday. Trades are expected in session 1, session 2, post-trading and the 08:58 and 16:00 match minutes; streaming runs 08:40:00.000 to 16:34:59.999 on trading days. In any other year it fails with ScheduleYearMissing.",
    authority:
      "packages/relay/src/schedule.ts: session times from IDX Rule II-A, Kep-00158/BEI/10-2026 IV.2 (only Friday differs); the match minutes comment; packages/relay/docs/adr/0004-the-relay-streams-08-40-to-16-35-wib.md.",
    limits: "None beyond the trading-days law's.",
  },
  histories: {
    arbitrary: histories(FIRST_DAY, LAST_DAY),
    runs: 300,
    fixedSeeds: SEEDS,
    states: [...BASE_STATES, "match minute"],
    constructed: [
      ...baseConstructed,
      {
        name: "opening match",
        enters: ["match minute"],
        build: onDay("2026-11-12", "08:58:00", inside),
      },
      {
        name: "closing match",
        enters: ["match minute"],
        build: onDay("2026-11-13", "16:00:00", inside),
      },
    ],
  },
  resolve: instantOf,
  reached: (instant) => {
    const day = wibDayAtInstant(instant)
    const at = instant - startOf(day)
    const match =
      dayPlan(day).trading &&
      MATCH_MINUTES.some(([from, to]) => from <= at && at < to)
    return [...instantStates(instant), ...(match ? ["match minute"] : [])]
  },
  model: (instant): Answer => answerOf(momentOf(instant)),
  driver: (instant, observe) =>
    observe(
      "moment",
      answer(
        () => marketMomentAt(utc(instant)),
        (moment) => ({ ...moment })
      )
    ),
  check: checkOne("moment", THE_MOMENT),
  calibrations: [
    {
      name: "Friday's break a millisecond late",
      law: THE_MOMENT,
      history: { constructed: "Friday break starts" },
      corrupt: corrupting("moment", (value) => {
        const moment = value.ok as Moment
        return {
          ...moment,
          phase: moment.phase === "break" ? "session-1" : "break",
        }
      }),
    },
    {
      name: "a quiet match minute",
      law: THE_MOMENT,
      history: { constructed: "opening match" },
      corrupt: corrupting("moment", (value) => ({
        ...(value.ok as object),
        expectsTrades: false,
      })),
    },
  ],
})

// ---- The day as intervals.

const THE_DAY = "the day as intervals"
oracleProperty({
  id: "schedule/the-day-as-intervals",
  owns: [
    "src/schedule.ts#marketPhases",
    "src/schedule.ts#expectedStretches",
    "src/schedule.ts#intervalOf",
    "src/schedule.ts#opening",
    "src/schedule.ts#closing",
    "src/schedule.ts#mondayToThursday",
    "src/schedule.ts#friday",
    "src/schedule.ts#auctionMatchMinutes",
  ],
  law: {
    statement:
      "For every date in a baked year, marketPhases is the day's maximal runs of one phase other than closed, in order, each from its first instant to just after its last, and expectedStretches is the maximal runs of expected trades; both are empty on a weekend or holiday, so both agree with marketMomentAt at every instant. In any other year both fail with ScheduleYearMissing.",
    authority:
      "packages/relay/src/schedule.ts, the comments of marketPhases (pre-opening to post-trading, none on a weekend or holiday) and expectedStretches (adjacent stretches joined); the moment law's authority for each instant.",
    limits: "None beyond the trading-days law's.",
  },
  histories: {
    arbitrary: histories(FIRST_DAY, LAST_DAY),
    runs: 60,
    fixedSeeds: SEEDS,
    bases: 2,
    states: DATE_STATES,
    constructed: dateConstructed,
  },
  resolve: (history: History) => history.day,
  reached: (day) => instantStates(startOf(day) + clock("12:30:00")),
  model: (day) => {
    const plan = dayPlan(day)
    if (!plan.baked)
      return {
        phases: YEAR_MISSING as Answer,
        stretches: YEAR_MISSING as Answer,
      }
    const phases = plan.trading
      ? runsOf(day, (at) => momentIn(plan, at).phase)
      : []
    return {
      phases: ok(phases.filter(([phase]) => phase !== "closed")),
      stretches: ok(
        runsOf(day, (at) =>
          momentIn(plan, at).expectsTrades ? true : undefined
        ).map(([, from, to]) => [from, to])
      ),
    }
  },
  driver: (day, observe) => {
    const date = WibDate.make(dateOf(day))
    observe(
      "marketPhases",
      answer(
        () => marketPhases(date),
        (phases) =>
          phases.map(({ phase, from, to }) => [phase, millis(from), millis(to)])
      )
    )
    observe(
      "expectedStretches",
      answer(
        () => expectedStretches(date),
        (stretches) =>
          stretches.map(({ from, to }) => [millis(from), millis(to)])
      )
    )
  },
  check: (day, observations, expected) =>
    checkOne("marketPhases", THE_DAY)(day, observations, expected.phases) ===
    pass
      ? checkOne("expectedStretches", THE_DAY)(
          day,
          observations,
          expected.stretches
        )
      : checkOne("marketPhases", THE_DAY)(day, observations, expected.phases),
  calibrations: [
    {
      name: "the opening match apart from session 1",
      law: THE_DAY,
      history: { constructed: "Friday break starts" },
      corrupt: corrupting("expectedStretches", (value) => {
        const [first, ...rest] = value.ok as Array<[number, number]>
        return first === undefined ? [] : [[first[0], first[1] - S], ...rest]
      }),
    },
  ],
})

// ---- Auctions.

const AUCTIONS = "auctions"
const AUCTION_PHASES: ReadonlySet<Phase> = new Set([
  "pre-opening",
  "pre-closing",
])
oracleProperty({
  id: "schedule/auctions",
  owns: ["src/schedule.ts#auctionAt", "src/schedule.ts#isAuction"],
  law: {
    statement:
      "For every instant, auctionAt gives its WIB date and phase exactly when the moment law's phase is pre-opening or pre-closing, and nothing otherwise, on a weekend, a holiday and in a year with no holiday list included.",
    authority:
      "packages/relay/src/schedule.ts, the auctionAt comment: none outside the auctions, on a weekend or holiday, or past the baked schedule.",
    limits: "None beyond the trading-days law's.",
  },
  histories: {
    arbitrary: histories(FIRST_DAY, LAST_DAY),
    runs: 300,
    fixedSeeds: SEEDS,
    states: [...BASE_STATES, "auction"],
    constructed: [
      ...baseConstructed,
      {
        name: "pre-closing starts",
        enters: ["auction", "edge millisecond"],
        build: onDay("2026-11-12", "15:50:00", () => 0),
      },
    ],
  },
  resolve: instantOf,
  reached: (instant) => {
    const moment = momentOf(instant)
    return [
      ...instantStates(instant),
      ...("phase" in moment && AUCTION_PHASES.has(moment.phase)
        ? ["auction"]
        : []),
    ]
  },
  model: (instant): Answer => {
    const moment = momentOf(instant)
    return ok(
      "phase" in moment && AUCTION_PHASES.has(moment.phase)
        ? { date: moment.date, phase: moment.phase }
        : null
    )
  },
  driver: (instant, observe) =>
    observe(
      "auctionAt",
      answer(
        () => auctionAt(utc(instant)),
        (auction) => auction ?? null
      )
    ),
  check: checkOne("auctionAt", AUCTIONS),
  calibrations: [
    {
      name: "pre-closing missed",
      law: AUCTIONS,
      history: { constructed: "pre-closing starts" },
      corrupt: corrupting("auctionAt", () => null),
    },
  ],
})

// ---- The closed-market day.

const CLOSED_DAY = "the closed-market day"
// From the first date whose look-back stays in baked years: see the limits.
const FIRST_CLOSED_DAY = dayOf("2025-01-03")
const LAST_BAKED_DAY = dayOf("2027-12-31")
const before = (base: History) => -1 - (Math.abs(base.offset) % EDGE_REACH)
oracleProperty({
  id: "schedule/the-closed-market-day",
  owns: ["src/schedule.ts#closedTradingDay", "src/schedule.ts#streaming"],
  law: {
    statement:
      "For every instant in a baked year, on a trading day closedTradingDay is none from 08:40 WIB until just before the 17:00 seal and that day from the seal; at any other instant it is the latest trading day before the instant's WIB date.",
    authority:
      "packages/relay/src/schedule.ts, the closedTradingDay comment (spec apinrdw/kumora#138, Closed market and recorded days).",
    limits:
      "Instants whose look-back reaches a year with no holiday list (2025-01-01, and 2025-01-02 before 08:40) are outside the domain: the schedule does not say whether the answer fails or is none there.",
  },
  histories: {
    arbitrary: histories(FIRST_CLOSED_DAY, LAST_BAKED_DAY),
    runs: 300,
    fixedSeeds: SEEDS,
    states: [
      "trading Friday",
      "weekday holiday",
      "weekend",
      "edge millisecond",
      "before streaming",
      "live",
      "sealed",
      "year turn",
    ],
    constructed: [
      ...baseConstructed.filter(({ name }) => !name.startsWith("unbaked year")),
      {
        name: "Monday before streaming",
        enters: ["before streaming"],
        build: onDay("2026-11-09", "08:40:00", before),
      },
      {
        name: "streaming starts",
        enters: ["live", "edge millisecond"],
        build: onDay("2026-11-09", "08:40:00", () => 0),
      },
      {
        name: "sealed",
        enters: ["sealed", "edge millisecond"],
        build: onDay("2026-11-09", "17:00:00", () => 0),
      },
      {
        name: "new year's day",
        enters: ["year turn", "weekday holiday"],
        build: onDay("2027-01-01", "09:00:00"),
      },
      {
        name: "into 2026",
        enters: ["year turn", "weekday holiday"],
        build: onDay("2026-01-01", "09:00:00"),
      },
    ],
  },
  resolve: instantOf,
  reached: (instant) => {
    const day = wibDayAtInstant(instant)
    const at = instant - startOf(day)
    const trading = dayPlan(day).trading
    const shown = closedDayOf(instant)
    return [
      ...instantStates(instant),
      ...(trading && at < STREAMING[0] ? ["before streaming"] : []),
      ...(trading && at >= STREAMING[0] && at < SEAL ? ["live"] : []),
      ...(trading && at >= SEAL ? ["sealed"] : []),
      ...(shown !== null && shown.slice(0, 4) !== dateOf(day).slice(0, 4)
        ? ["year turn"]
        : []),
    ]
  },
  model: (instant): Answer => ok(closedDayOf(instant)),
  driver: (instant, observe) =>
    observe(
      "closedTradingDay",
      answer(
        () => closedTradingDay(utc(instant)),
        (day) => Option.getOrNull(day)
      )
    ),
  check: checkOne("closedTradingDay", CLOSED_DAY),
  calibrations: [
    {
      name: "live a millisecond early",
      law: CLOSED_DAY,
      history: { constructed: "Monday before streaming" },
      corrupt: corrupting("closedTradingDay", () => null),
    },
    {
      name: "sealed day not shown",
      law: CLOSED_DAY,
      history: { constructed: "sealed" },
      corrupt: corrupting("closedTradingDay", () => null),
    },
  ],
})

// ---- The next open.

const NEXT_OPEN = "the next open"
oracleProperty({
  id: "schedule/the-next-open",
  owns: ["src/schedule.ts#nextOpenAfter"],
  // The search starts at the instant's WIB date, not its UTC one, which can
  // be the day before and costs a wasted step: a cost law for that shortcut.
  work: { ratio: 1.05 },
  law: {
    statement:
      "For every instant, nextOpenAfter is 08:45 WIB of the first trading day whose 08:45 is strictly after the instant, or none when a date of a year with no holiday list comes first.",
    authority:
      "packages/relay/src/schedule.ts, the nextOpenAfter comment (the next trading day's opening, undefined past the baked schedule) and OPENS_AT (pre-opening, 08:45 WIB).",
    limits: "None beyond the trading-days law's.",
  },
  histories: {
    arbitrary: histories(FIRST_DAY, LAST_DAY),
    runs: 300,
    fixedSeeds: SEEDS,
    states: [...BASE_STATES, "at the open", "year turn", "baked schedule ends"],
    constructed: [
      ...baseConstructed,
      {
        name: "at the open",
        enters: ["at the open", "edge millisecond"],
        build: onDay("2026-11-09", "08:45:00", () => 0),
      },
      {
        name: "into 2026",
        enters: ["year turn"],
        build: onDay("2025-12-30", "17:00:00"),
      },
      {
        name: "into 2027",
        enters: ["year turn"],
        build: onDay("2026-12-30", "17:00:00"),
      },
      {
        name: "into 2028",
        enters: ["baked schedule ends"],
        build: onDay("2027-12-30", "17:00:00"),
      },
    ],
  },
  resolve: instantOf,
  reached: (instant) => {
    const day = wibDayAtInstant(instant)
    const open = nextOpenOf(instant)
    const year = dateOf(day).slice(0, 4)
    return [
      ...instantStates(instant),
      ...(dayPlan(day).trading && instant - startOf(day) === OPEN
        ? ["at the open"]
        : []),
      ...(open !== null && dateOf(wibDayAtInstant(open)).slice(0, 4) !== year
        ? ["year turn"]
        : []),
      ...(open === null && dayPlan(day).baked ? ["baked schedule ends"] : []),
    ]
  },
  model: (instant): Answer => ok(nextOpenOf(instant)),
  driver: (instant, observe) =>
    observe(
      "nextOpenAfter",
      answer(
        () => nextOpenAfter(utc(instant)),
        (open) => (open === undefined ? null : millis(open))
      )
    ),
  check: checkOne("nextOpenAfter", NEXT_OPEN),
  calibrations: [
    {
      name: "the open itself",
      law: NEXT_OPEN,
      history: { constructed: "at the open" },
      corrupt: corrupting(
        "nextOpenAfter",
        () => startOf(dayOf("2026-11-09")) + OPEN
      ),
    },
  ],
})

// ---- Day edges.

const DAY_EDGES = "day edges"
oracleProperty({
  id: "schedule/day-edges",
  owns: [
    "src/schedule.ts#wibDateAt",
    "src/schedule.ts#wibDayStart",
    "src/schedule.ts#wibDayEnd",
    "src/schedule.ts#sealInstant",
    "src/schedule.ts#streamingStartOf",
    "src/schedule.ts#streamingEndOf",
    "src/schedule.ts#streaming",
  ],
  law: {
    statement:
      "For every date of any year from 1971 to 2099, wibDayStart is 00:00 WIB and wibDayEnd the next date's wibDayStart; wibDateAt maps the start, every instant before the end, and nothing after, to the date; sealInstant is 17:00 WIB, streamingStartOf 08:40:00.000 and streamingEndOf 16:34:59.999 WIB.",
    authority:
      "packages/relay/src/schedule.ts, the comments of wibDateAt (needs no baked year), wibDayStart, wibDayEnd, sealInstant, streamingStartOf and streamingEndOf; packages/relay/docs/adr/0004-the-relay-streams-08-40-to-16-35-wib.md.",
    limits: "Years outside 1971 to 2099 are not generated.",
  },
  histories: {
    arbitrary: histories(dayOf("1971-01-01"), dayOf("2099-12-31")),
    runs: 200,
    fixedSeeds: SEEDS,
    states: ["leap day", "year's last day"],
    constructed: [
      {
        name: "leap day",
        enters: ["leap day"],
        build: (base) => ({ ...base, day: dayOf("2028-02-29") }),
      },
      {
        name: "year's last day",
        enters: ["year's last day"],
        build: (base) => ({ ...base, day: dayOf("2031-12-31") }),
      },
    ],
  },
  resolve: (history: History) => ({
    day: history.day,
    instant: startOf(history.day) + history.at,
  }),
  reached: ({ day }) => [
    ...(dateOf(day).endsWith("02-29") ? ["leap day"] : []),
    ...(dateOf(day).endsWith("12-31") ? ["year's last day"] : []),
  ],
  model: ({ day }): Answer => {
    const start = startOf(day)
    return ok({
      start,
      end: startOf(day + 1),
      dates: [dateOf(day), dateOf(day), dateOf(day + 1)],
      seal: start + SEAL,
      streaming: [start + STREAMING[0], start + STREAMING[1] - 1],
    })
  },
  driver: ({ day, instant }, observe) => {
    const date = WibDate.make(dateOf(day))
    observe(
      "day edges",
      answer(
        () =>
          Effect.gen(function* () {
            const start = yield* wibDayStart(date)
            const end = yield* wibDayEnd(date)
            return {
              start: millis(start),
              end: millis(end),
              dates: [
                yield* wibDateAt(start),
                yield* wibDateAt(utc(instant)),
                yield* wibDateAt(end),
              ],
              seal: millis(yield* sealInstant(date)),
              streaming: [
                millis(yield* streamingStartOf(date)),
                millis(yield* streamingEndOf(date)),
              ],
            }
          }),
        (edges) => edges
      )
    )
  },
  check: checkOne("day edges", DAY_EDGES),
  calibrations: [
    {
      name: "UTC midnight",
      law: DAY_EDGES,
      history: { constructed: "leap day" },
      corrupt: corrupting("day edges", (value) => ({
        ...(value.ok as object),
        start: startOf(dayOf("2028-02-29")) + WIB,
      })),
    },
  ],
})

// ---- No failure on valid input.

const NO_FAILURE = "no failure on valid input"
oracleProperty({
  id: "schedule/no-failure",
  owns: [
    "src/schedule.ts#isTradingDay",
    "src/schedule.ts#marketMomentAt",
    "src/schedule.ts#marketPhases",
    "src/schedule.ts#expectedStretches",
    "src/schedule.ts#auctionAt",
    "src/schedule.ts#closedTradingDay",
    "src/schedule.ts#nextOpenAfter",
  ],
  law: {
    statement:
      "For every instant in a baked year whose closed-market look-back stays in baked years, isTradingDay, marketMomentAt, marketPhases, expectedStretches, auctionAt, closedTradingDay and nextOpenAfter each return without failing.",
    authority:
      "packages/relay/src/schedule.ts, which names ScheduleYearMissing only for a year with no entry (the holidays comment, isTradingDay).",
    limits: "The closed-market day law's limit applies.",
  },
  histories: {
    arbitrary: histories(FIRST_CLOSED_DAY, LAST_BAKED_DAY),
    runs: 100,
    fixedSeeds: SEEDS,
    states: [
      "trading Friday",
      "weekday holiday",
      "weekend",
      "edge millisecond",
    ],
    constructed: baseConstructed.filter(
      ({ name }) => !name.startsWith("unbaked year")
    ),
  },
  resolve: instantOf,
  reached: instantStates,
  model: (): Answer => ok([]),
  driver: (instant, observe) => {
    const date = WibDate.make(dateOf(wibDayAtInstant(instant)))
    const calls: ReadonlyArray<[string, Answer]> = [
      [
        "isTradingDay",
        answer(
          () => isTradingDay(date),
          () => null
        ),
      ],
      [
        "marketMomentAt",
        answer(
          () => marketMomentAt(utc(instant)),
          () => null
        ),
      ],
      [
        "marketPhases",
        answer(
          () => marketPhases(date),
          () => null
        ),
      ],
      [
        "expectedStretches",
        answer(
          () => expectedStretches(date),
          () => null
        ),
      ],
      [
        "auctionAt",
        answer(
          () => auctionAt(utc(instant)),
          () => null
        ),
      ],
      [
        "closedTradingDay",
        answer(
          () => closedTradingDay(utc(instant)),
          () => null
        ),
      ],
      [
        "nextOpenAfter",
        answer(
          () => nextOpenAfter(utc(instant)),
          () => null
        ),
      ],
    ]
    observe("failed calls", {
      ok: calls
        .filter(([, result]) => !("ok" in result))
        .map(([name, result]) => [name, result]),
    })
  },
  check: checkOne("failed calls", NO_FAILURE),
  calibrations: [
    {
      name: "a moment that fails",
      law: NO_FAILURE,
      history: { constructed: "weekend" },
      corrupt: corrupting("failed calls", () => [
        ["marketMomentAt", YEAR_MISSING],
      ]),
    },
  ],
})
