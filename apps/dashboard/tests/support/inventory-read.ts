// A made-up Broker inventory read, from its rows.
import { BrokerCode, type InvestorType, WibDate } from "@workspace/relay"

import type { BrokerInventoryRead } from "@/server/broker-totals/inventory"

export type Row = readonly [
  day: number,
  broker: string,
  investorType: InvestorType,
  buyLots: number,
  sellLots: number,
  price?: number,
  buyFreq?: number,
  sellFreq?: number,
]

// A read over `days`, each built unless named in `gaps`. A row's lots are
// at its price, 1,000 a share unless it names one, so a lot's value is
// 100 times the price. Its trades bought and sold in are 0 unless it names
// them.
export const inventoryRead = (
  days: ReadonlyArray<string>,
  gaps: ReadonlyArray<string>,
  rows: ReadonlyArray<Row>
): BrokerInventoryRead => {
  // A read holds only its own days' rows.
  rows = rows.filter(([day]) => day < days.length)
  const brokers = [...new Set(rows.map(([, broker]) => broker))].sort()
  return {
    from: WibDate.make(days[0] ?? "2026-11-02"),
    to: WibDate.make(days.at(-1) ?? "2026-11-02"),
    earliest: WibDate.make(days[0] ?? "2026-11-02"),
    pending: undefined,
    days: days.map((day) => WibDate.make(day)),
    built: days.map((day) => !gaps.includes(day)),
    missingTrades: days.map(() => 0),
    candles: {
      day: [],
      open: [],
      high: [],
      low: [],
      close: [],
      volume: [],
      value: [],
      trades: [],
    },
    brokers: brokers.map((broker) => BrokerCode.make(broker)),
    totals: {
      day: rows.map(([day]) => day),
      broker: rows.map(([, broker]) => brokers.indexOf(broker)),
      investorType: rows.map(([, , type]) => type),
      buyLots: rows.map(([, , , buy]) => buy),
      buyValue: rows.map(([, , , buy, , price = 1000]) => buy * price * 100),
      sellLots: rows.map(([, , , , sell]) => sell),
      sellValue: rows.map(([, , , , sell, price = 1000]) => sell * price * 100),
      buyFreq: rows.map(([, , , , , , buyFreq = 0]) => buyFreq),
      sellFreq: rows.map(([, , , , , , , sellFreq = 0]) => sellFreq),
    },
    averageFactor: days.map(() => 1),
    exDates: [],
  }
}

// A repeatable random number from 0 to 1, by mulberry32.
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
}

const DAYS = 24
// The day that isn't built, and the one nothing traded on.
const GAP = 5
const QUIET = 9

// A read of 24 days and 12 brokers, each investor type of a broker first
// trading on a day of its own, some on the last. A split leaves the lots of
// the first days with fractions, and some rows buy as much as they sell.
export const seededRead = (seed = 1): BrokerInventoryRead => {
  const next = seeded(seed)
  const pairs = Array.from("ABCDEFGHIJKL").flatMap((letter, broker) =>
    (["D", "F"] as const).map((investorType, side) => ({
      code: `${letter}${letter}`,
      investorType,
      first: broker === 0 ? side * (DAYS - 1) : Math.floor(next() * DAYS),
    }))
  )
  const rows: Array<Row> = []
  for (let day = 0; day < DAYS; day++) {
    if (day === GAP || day === QUIET) continue
    const lots = () => Math.floor(next() * 5000) * (day < 12 ? 1 / 3 : 1)
    for (const { code, investorType, first } of pairs) {
      // Every pair trades on its first day, and on two of three after it.
      if (day < first || (day > first && next() < 1 / 3)) continue
      const buy = lots()
      const sell = next() < 0.1 ? buy : lots()
      rows.push([day, code, investorType, buy, sell, 900 + day * 7, 3, 4])
    }
  }
  const days = Array.from({ length: DAYS }, (_, day) =>
    new Date(Date.UTC(2026, 9, 1 + day)).toISOString().slice(0, 10)
  )
  const read = inventoryRead(days, [days[GAP] ?? ""], rows)
  const traded = days.flatMap((_, day) =>
    day === GAP || day === QUIET ? [] : [day]
  )
  return {
    ...read,
    candles: {
      day: traded,
      open: traded.map((day) => 900 + day),
      high: traded.map((day) => 950 + day),
      low: traded.map((day) => 850 + day),
      close: traded.map((day) => 910 + day),
      volume: traded.map(() => 1000),
      value: traded.map(() => 0),
      trades: traded.map(() => 10),
    },
  }
}
