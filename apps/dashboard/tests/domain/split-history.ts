// A stock with splits, told day by day: what share-splits.test.ts holds a
// listed share's price to, and ../server/holdings/split-moves.test.ts the
// change between two lists.

// mulberry32: the same history for the same seed.
export const random = (seed: number) => {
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
export const CALENDAR = Array.from({ length: 121 }, (_, at) =>
  new Date(Date.UTC(2026, 9, 1 + at)).toISOString().slice(0, 10)
)
export const TRADING = CALENDAR.filter(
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
// What each share is after bonus shares of 100:30, 2:1 and 1:1.
const BONUSES = [1.3, 1.5, 2] as const
export const SEEDS = 400

// A stock's history told day by day, as a holder who never trades lives it:
// on an ex-date the shares they own and the price change together, so their
// stake's worth never does; KSEI's list catches up on the second trading
// day after, or the day bonus shares are paid out. A held split happened all the same, but nobody knows its terms
// for sure.
export const history = (seed: number) => {
  const next = random(seed)
  const splits = new Map<
    string,
    {
      readonly times: number
      readonly held: boolean
      // A bonus issue's alone.
      readonly paidOn: string | null
    }
  >()
  for (let count = Math.floor(next() * 4); count > 0; count--) {
    const [oldShares, newShares] =
      RATIOS[Math.floor(next() * RATIOS.length)] ?? RATIOS[0]
    // Often a few days after another one.
    const at = 5 + Math.floor(next() * (next() < 0.5 ? 6 : TRADING.length - 5))
    const exDate = TRADING[at]
    const held = next() < 0.3
    const bonus = next() < 0.3
    if (exDate !== undefined)
      splits.set(exDate, {
        times: bonus
          ? (BONUSES[Math.floor(next() * BONUSES.length)] ?? BONUSES[0])
          : newShares / oldShares,
        held,
        // After the last day told, when that is too soon.
        paidOn: bonus
          ? (TRADING[at + 1 + Math.floor(next() * 20)] ?? "2027-02-26")
          : null,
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
  const settling: Array<{
    exDate: string
    times: number
    from: string | undefined
  }> = []
  for (const date of CALENDAR) {
    if (TRADING.includes(date)) {
      for (const each of settling) {
        if (each.from !== date) continue
        listed *= each.times
        counted.add(each.exDate)
      }
      const split = splits.get(date)
      if (split !== undefined) {
        owned *= split.times
        price /= split.times
        priced.add(date)
        settling.push({
          exDate: date,
          times: split.times,
          from: split.paidOn ?? TRADING[TRADING.indexOf(date) + 2],
        })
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
