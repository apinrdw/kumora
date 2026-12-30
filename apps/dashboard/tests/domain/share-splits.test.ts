// When a KSEI list counts a split's new shares, and what a listed share is
// worth at a close around it.
import { assert, describe, it } from "@effect/vitest"
import { WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { holdsNewShares, listedPrice } from "@/domain/share-splits"

const day = (date: string) => WibDate.make(date)

describe("a KSEI list", () => {
  // RAJA's and PRDA's lists, and KSEI's dates for PKPK, whose second day
  // comes after New Year's Eve and New Year's Day.
  for (const [exDate, lastOld, firstNew] of [
    ["2026-07-16", "2026-07-17", "2026-07-20"],
    ["2026-12-18", "2026-12-21", "2026-12-22"],
    ["2026-12-29", "2026-12-30", "2027-01-04"],
  ] as const)
    it.effect(`counts the new shares of ${exDate} from ${firstNew}`, () =>
      Effect.gen(function* () {
        assert.isFalse(yield* holdsNewShares(day(lastOld), day(exDate)))
        assert.isTrue(yield* holdsNewShares(day(firstNew), day(exDate)))
      })
    )

  it.effect("counts weekdays in a year with no baked calendar", () =>
    Effect.gen(function* () {
      // A Friday.
      const exDate = day("2020-06-12")
      assert.isFalse(yield* holdsNewShares(day("2020-06-15"), exDate))
      assert.isTrue(yield* holdsNewShares(day("2020-06-16"), exDate))
    })
  )
})

// mulberry32: the same history for the same seed.
const random = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
  }
}

// IDX's trading days from 1 October 2026 to 29 January 2027, by its
// calendar: the weekdays but 24, 25 and 31 December and 1 and 5 January.
const CLOSED = [
  "2026-12-24",
  "2026-12-25",
  "2026-12-31",
  "2027-01-01",
  "2027-01-05",
]
const CALENDAR = Array.from({ length: 121 }, (_, at) =>
  new Date(Date.UTC(2026, 9, 1 + at)).toISOString().slice(0, 10)
)
const TRADING = CALENDAR.filter(
  (date) =>
    ![0, 6].includes(new Date(date).getUTCDay()) && !CLOSED.includes(date)
)

const RATIOS = [
  [1, 2],
  [1, 5],
  [1, 10],
  [2, 5],
  [4, 1],
  [10, 1],
] as const
const SEEDS = 400

// A stock's history told day by day, as a holder who never trades lives it:
// on an ex-date the shares they own and the price change together, so their
// stake's worth never does; KSEI's list catches up on the second trading
// day after. A held split happened all the same, but nobody knows its terms
// for sure.
const history = (seed: number) => {
  const next = random(seed)
  const splits = new Map<
    string,
    { readonly times: number; readonly held: boolean }
  >()
  for (let count = Math.floor(next() * 4); count > 0; count--) {
    const [oldShares, newShares] =
      RATIOS[Math.floor(next() * RATIOS.length)] ?? RATIOS[0]
    // Often a few days after another one.
    const at = 5 + Math.floor(next() * (next() < 0.5 ? 6 : TRADING.length - 5))
    const exDate = TRADING[at]
    if (exDate !== undefined)
      splits.set(exDate, {
        times: newShares / oldShares,
        held: next() < 0.3,
      })
  }
  let owned = 1_000_000
  let price = 6_000
  // What the list counts, and how many held splits it doesn't yet.
  let listed = owned
  const days = new Map<
    string,
    {
      readonly price: number
      readonly listed: number
      // The held splits the price is after, and those the list is after.
      readonly priced: ReadonlySet<string>
      readonly counted: ReadonlySet<string>
    }
  >()
  const priced = new Set<string>()
  const counted = new Set<string>()
  const settling: Array<{ exDate: string; times: number; wait: number }> = []
  for (const date of CALENDAR) {
    if (TRADING.includes(date)) {
      for (const each of settling) {
        each.wait -= 1
        if (each.wait !== 0) continue
        listed *= each.times
        counted.add(each.exDate)
      }
      const split = splits.get(date)
      if (split !== undefined) {
        owned *= split.times
        price /= split.times
        priced.add(date)
        settling.push({ exDate: date, times: split.times, wait: 2 })
      }
    }
    days.set(date, {
      price,
      listed,
      priced: new Set(priced),
      counted: new Set(counted),
    })
  }
  return { splits, days, worth: owned * price }
}

describe("a listed share's price", () => {
  it.effect(
    "values a stake nobody trades the same on every list and later close, or not at all where a held split stands between them",
    () =>
      Effect.gen(function* () {
        const met = { plain: 0, converted: 0, held: 0, several: 0 }
        const wrong: Array<string> = []
        for (let seed = 1; seed <= SEEDS; seed++) {
          const { splits, days, worth } = history(seed)
          const known = [...splits].map(([exDate, { times, held }]) => ({
            exDate: day(exDate),
            factor: held ? null : 1 / times,
          }))
          const pick = random(seed + 10_000)
          for (let pair = 0; pair < 40; pair++) {
            const on = TRADING[Math.floor(pick() * TRADING.length)] ?? ""
            // The day's own list, or an older one of any calendar day.
            const last = CALENDAR.indexOf(on)
            const list =
              pair % 2 === 0
                ? on
                : (CALENDAR[Math.max(0, last - Math.floor(pick() * 45))] ?? on)
            const listDay = days.get(list)
            const closeDay = days.get(on)
            assert.isDefined(listDay)
            assert.isDefined(closeDay)
            const between = [...closeDay.priced].filter(
              (exDate) => !listDay.counted.has(exDate)
            )
            const held = between.some((exDate) => splits.get(exDate)?.held)
            const price = yield* listedPrice(
              { close: closeDay.price, on: day(on) },
              day(list),
              known
            )
            const right = held
              ? price === "split held"
              : typeof price === "number" &&
                Math.abs((price * listDay.listed) / worth - 1) < 1e-9
            if (!right)
              wrong.push(`seed ${seed}: list ${list}, close ${on}: ${price}`)
            if (held) met.held += 1
            else if (between.length === 0) met.plain += 1
            else met.converted += 1
            if (between.length > 1) met.several += 1
          }
        }
        assert.deepStrictEqual(wrong.slice(0, 5), [])
        // Each kind of case came up.
        for (const count of Object.values(met)) assert.isAbove(count, 100)
      })
  )
})
