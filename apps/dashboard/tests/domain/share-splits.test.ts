// When a KSEI list counts a split's new shares, and what a listed share is
// worth at a close around it.
import { assert, describe, it } from "@effect/vitest"
import { WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { holdsNewShares, listedPrice } from "@/domain/share-splits"

import { CALENDAR, history, random, SEEDS, TRADING } from "./split-history.ts"

const day = (date: string) => WibDate.make(date)
const splitOf = (exDate: string) => ({ exDate: day(exDate), paidOn: null })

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
        assert.isFalse(yield* holdsNewShares(day(lastOld), splitOf(exDate)))
        assert.isTrue(yield* holdsNewShares(day(firstNew), splitOf(exDate)))
      })
    )

  // SPMA's 100:30.
  it.effect("counts bonus shares from the day they are paid out", () =>
    Effect.gen(function* () {
      const bonus = { exDate: day("2026-07-09"), paidOn: day("2026-07-30") }
      assert.isFalse(yield* holdsNewShares(day("2026-07-29"), bonus))
      assert.isTrue(yield* holdsNewShares(day("2026-07-30"), bonus))
    })
  )

  it.effect("counts weekdays in a year with no baked calendar", () =>
    Effect.gen(function* () {
      // A Friday.
      const split = splitOf("2020-06-12")
      assert.isFalse(yield* holdsNewShares(day("2020-06-15"), split))
      assert.isTrue(yield* holdsNewShares(day("2020-06-16"), split))
    })
  )
})

describe("a listed share's price", () => {
  it.effect(
    "values a stake nobody trades the same on every list and later close, or not at all where a held split stands between them",
    () =>
      Effect.gen(function* () {
        const met = { plain: 0, converted: 0, held: 0, several: 0 }
        const wrong: Array<string> = []
        for (let seed = 1; seed <= SEEDS; seed++) {
          const { splits, days, worth } = history(seed)
          const known = [...splits].map(
            ([exDate, { times, held, paidOn }]) => ({
              exDate: day(exDate),
              paidOn: paidOn === null ? null : day(paidOn),
              factor: held ? null : 1 / times,
            })
          )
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
