// Seeds the Test stage's broker totals (the BrokerTotalsDb local D1) as
// trading-day builds would leave them, for the stock page's Broker inventory
// tab, which only reads them.
import { isTradingDay } from "@workspace/relay"
import { Effect } from "effect"

import { BROKER_TOTALS_VERSION } from "../../dashboard/src/server/broker-totals/version.ts"

import { marketNow, wibDate } from "./clock"
import { replaceTables, writeTo } from "./local-d1"

const DAY = 86_400_000

/** One broker's lots bought and sold on a day. */
export interface SeededFlow {
  readonly broker: string
  readonly investorType: "D" | "F"
  readonly buyLots: number
  readonly sellLots: number
}

/**
 * A built day's flows in one stock code, at one price. Its candle opens and
 * closes at that price unless `open` or `close` names another.
 */
export interface SeededDay {
  readonly day: string
  readonly price: number
  readonly open?: number
  readonly close?: number
  readonly flows: ReadonlyArray<SeededFlow>
  /** The trades of the day its build missed; none by default. */
  readonly missingTrades?: number
}

/**
 * The `count` trading days before today on the Test stage's market clock,
 * oldest first. Today stays unbuilt, so the tab notes it pending.
 */
export function tradingDaysBeforeToday(count: number): ReadonlyArray<string> {
  const days: Array<string> = []
  for (let back = 1; days.length < count; back++) {
    const day = wibDate(marketNow() - back * DAY)
    if (Effect.runSync(isTradingDay(day))) days.unshift(day)
  }
  return days
}

/**
 * Replaces every built day with each code's `days`. A day is built once for
 * every code: the first code to name it gives its missing trades.
 */
export function seedBrokerTotals(
  byCode: Readonly<Record<string, ReadonlyArray<SeededDay>>>
) {
  replaceTables("BrokerTotalsDb", ["totals", "candles", "built_days"], (db) => {
    const total = db.prepare(
      "INSERT INTO totals VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    const candle = db.prepare(
      "INSERT INTO candles VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    const built = db.prepare(
      "INSERT OR IGNORE INTO built_days VALUES (?, ?, '2026-11-14T10:00:00.000Z', ?)"
    )
    for (const [code, days] of Object.entries(byCode))
      for (const {
        day,
        price,
        open = price,
        close = price,
        flows,
        missingTrades = 0,
      } of days) {
        // A lot is 100 shares.
        const value = (lots: number) => lots * 100 * price
        // One trade every 5 lots.
        const trades = (lots: number) => Math.ceil(lots / 5)
        let volume = 0
        for (const { broker, investorType, buyLots, sellLots } of flows) {
          total.run(
            code,
            day,
            broker,
            investorType,
            buyLots,
            value(buyLots),
            sellLots,
            value(sellLots),
            trades(buyLots),
            trades(sellLots)
          )
          volume += buyLots
        }
        candle.run(
          code,
          day,
          open,
          Math.max(open, close),
          Math.min(open, close),
          close,
          volume,
          value(volume),
          trades(volume)
        )
        built.run(day, BROKER_TOTALS_VERSION, missingTrades)
      }
  })
}

/**
 * Adds a built `day` of one candle a code at its close, beside the days
 * there: the cold day spec's build may be writing its own. A day built
 * already is built anew, unless `keepBuilt` leaves its row as it is.
 */
export function seedCloses(
  day: string,
  closes: Readonly<Record<string, number>>,
  { keepBuilt = false }: { readonly keepBuilt?: boolean } = {}
) {
  writeTo("BrokerTotalsDb", (db) => {
    const candle = db.prepare(
      "INSERT OR REPLACE INTO candles VALUES (?, ?, ?, ?, ?, ?, 1, ?, 1)"
    )
    for (const [code, close] of Object.entries(closes))
      candle.run(code, day, close, close, close, close, close * 100)
    db.prepare(
      `INSERT OR ${keepBuilt ? "IGNORE" : "REPLACE"} INTO built_days VALUES (?, ?, '2026-11-20T10:00:00.000Z', 0)`
    ).run(day, BROKER_TOTALS_VERSION)
  })
}

/** When every day of seedBuiltDays was built, which its matches name. */
export const BUILT_AT = "2026-11-20T10:00:00.000Z"

/** Makes each of `days` a built day of no totals, beside the days there. */
export function seedBuiltDays(days: ReadonlyArray<string>) {
  writeTo("BrokerTotalsDb", (db) => {
    const built = db.prepare(
      "INSERT OR REPLACE INTO built_days VALUES (?, ?, ?, 0)"
    )
    for (const day of days) built.run(day, BROKER_TOTALS_VERSION, BUILT_AT)
  })
}

/** One broker's day in one stock code by one investor type, in rupiah. */
export interface SeededTotal {
  readonly code: string
  readonly broker: string
  readonly investorType: "D" | "F"
  readonly buyValue: number
  readonly sellValue: number
}

/**
 * Makes `day` a built day of `totals` alone, beside the days there, for
 * Market Summary's whole-day reads. The Broker inventory spec replaces every
 * built day, so a caller retries when its day is gone.
 */
export function seedBuiltDay(day: string, totals: ReadonlyArray<SeededTotal>) {
  writeTo("BrokerTotalsDb", (db) => {
    for (const table of ["totals", "candles", "built_days"])
      db.prepare(`DELETE FROM ${table} WHERE day = ?`).run(day)
    const total = db.prepare(
      "INSERT INTO totals VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1)"
    )
    // At Rp1,000 a share, a lot is Rp100,000.
    for (const { code, broker, investorType, buyValue, sellValue } of totals)
      total.run(
        code,
        day,
        broker,
        investorType,
        buyValue / 100_000,
        buyValue,
        sellValue / 100_000,
        sellValue
      )
    db.prepare(
      "INSERT INTO built_days VALUES (?, ?, '2026-11-20T10:00:00.000Z', 0)"
    ).run(day, BROKER_TOTALS_VERSION)
  })
}
