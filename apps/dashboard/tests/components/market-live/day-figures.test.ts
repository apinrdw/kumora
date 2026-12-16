import { StockCode, type DayState } from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { expect, test } from "vitest"

import {
  ORDER_BOOK_GRID,
  WATCHED_GRID,
  dayFigures,
} from "@/components/market-live/day-figures"

const day = (extra: Partial<DayState> = {}): DayState => ({
  code: StockCode.make("BBCA"),
  last: 9_050,
  previousClose: 9_000,
  change: { amount: 50, percent: 0.56 },
  open: 9_000,
  high: 9_125,
  low: 8_950,
  volume: 1_234_567,
  value: 11_172_830_000,
  frequency: 4_321,
  asOf: DateTime.makeUnsafe(0),
  provenance: "Stockbit",
  ...extra,
})

const read = (state: DayState | undefined, withLast: boolean, vwap?: number) =>
  Effect.runSync(
    dayFigures(state, vwap, withLast ? ORDER_BOOK_GRID : WATCHED_GRID)
  ).map(({ label, text, tone }) => [label, text, tone])

test("Open, High, Low, VWAP and Last are tinted against the previous close: up green, down red, Amber at it; the totals are untinted and compact", () => {
  expect(read(day(), true, 8_990.4)).toEqual([
    ["Open", "9,000", "text-warning"],
    ["High", "9,125", "text-up"],
    ["Low", "8,950", "text-down"],
    ["Prev", "9,000", undefined],
    ["VWAP", "8,990", "text-down"],
    ["Val", "11.17 B", undefined],
    ["Vol", "1.23 M", undefined],
    ["Freq", "4.32 K", undefined],
    ["Last", "9,050", "text-up"],
  ])
})

test("Last joins only where asked: a watched book keeps it in its header", () => {
  expect(read(day(), false).map(([label]) => label)).toEqual([
    "Open",
    "High",
    "Low",
    "Prev",
    "VWAP",
    "Val",
    "Vol",
    "Freq",
  ])
})

test("an index has no previous close: Prev is a dash and the prices are neutral, fractional to 2 digits", () => {
  const ihsg = day({
    code: StockCode.make("IHSG"),
    last: 7_243.18,
    open: 7_200.5,
    high: 7_250,
    low: 7_190.25,
    volume: 674_825,
    value: 4_224_616_955_900,
    frequency: 1_234_567,
  })
  const { previousClose: _close, change: _change, ...index } = ihsg
  expect(read(index, true)).toEqual([
    ["Open", "7,200.50", "text-neutral"],
    ["High", "7,250", "text-neutral"],
    ["Low", "7,190.25", "text-neutral"],
    ["Prev", "—", undefined],
    ["VWAP", "—", undefined],
    ["Val", "4,224.62 B", undefined],
    ["Vol", "674.83 K", undefined],
    ["Freq", "1.23 M", undefined],
    ["Last", "7,243.18", "text-neutral"],
  ])
})

test("with no Day state yet every figure is an untinted dash", () => {
  expect(read(undefined, true)).toEqual(
    ["Open", "High", "Low", "Prev", "VWAP", "Val", "Vol", "Freq", "Last"].map(
      (label) => [label, "—", undefined]
    )
  )
})

test("VWAP needs no Day state: before the code's first, it shows neutral beside dashes", () => {
  expect(read(undefined, false, 8_990.4)).toEqual([
    ...["Open", "High", "Low", "Prev"].map((label) => [label, "—", undefined]),
    ["VWAP", "8,990", "text-neutral"],
    ...["Val", "Vol", "Freq"].map((label) => [label, "—", undefined]),
  ])
})

test("VWAP rounds to the rupiah, Amber at the previous close, and is a dash before the first trade", () => {
  expect(read(day(), false, 9_000.49)[4]).toEqual([
    "VWAP",
    "9,000",
    "text-warning",
  ])
  expect(read(day(), false, 9_000.5)[4]).toEqual(["VWAP", "9,001", "text-up"])
  expect(read(day(), false)[4]).toEqual(["VWAP", "—", undefined])
})
