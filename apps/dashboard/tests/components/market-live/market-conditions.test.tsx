import type { MarketConditions, ViewerDown } from "@workspace/relay"
import { StockCode } from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { renderToString } from "react-dom/server"
import { expect, test } from "vitest"

import {
  MarketConditionsBar,
  applyConditions,
  conditionsReconnecting,
  resetConditions,
} from "@/components/market-live/market-conditions"

import { everySplit } from "../../interleaved"

const conditionsOf = (phase: MarketConditions["phase"]): MarketConditions => ({
  phase,
  relayOnline: true,
  feeds: { Stockbit: "live", Ajaib: "live" },
  gaps: [],
})

const snapshot: ViewerDown = {
  _tag: "Snapshot",
  at: DateTime.makeUnsafe(0),
  selected: StockCode.make("BBCA"),
  tape: [],
  candles: [],
  footprints: [],
  conditions: conditionsOf("pre-opening"),
}

const delta: ViewerDown = {
  _tag: "Delta",
  at: DateTime.makeUnsafe(0),
  tape: [],
  candles: [],
  footprints: [],
  conditions: conditionsOf("session-1"),
}

// The page as the socket's snapshot left it, before the drop.
const connected = Effect.andThen(resetConditions, applyConditions(snapshot))

// The bar as the page renders it, read straight from the store.
const bar = () => renderToString(<MarketConditionsBar />)

// After a delta and the socket's drop, in either order, the bar shows the
// delta's phase and that the socket reconnects.
const showsBoth = (at: number) =>
  Effect.sync(() => {
    const html = bar()
    expect(html, `split at operation ${at}`).toContain("Session 1")
    expect(html, `split at operation ${at}`).toContain("Reconnecting")
  })

// The socket's consumer applies a queued delta on one fiber while the
// socket's own fiber reports the drop that ends the connection
// (use-viewer-socket.ts), so either can be suspended at any operation while the
// other runs whole. everySplit returns how many operations `first` took, so
// the split loop ran.
test("a delta suspended as the socket drops keeps its phase and the reconnect", () =>
  Effect.runPromise(
    everySplit({
      setup: connected,
      first: () => applyConditions(delta),
      second: () => conditionsReconnecting,
      check: (_, at) => showsBoth(at),
    })
  ).then((ops) => expect(ops).toBeGreaterThan(0)))

// The bar's text as a reader gets it, tags dropped.
const barText = () => bar().replaceAll(/<[^>]+>/g, "")

// The bar's text under `conditions`.
const textUnder = (conditions: Partial<MarketConditions>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* connected
      yield* applyConditions({
        ...delta,
        conditions: { ...conditionsOf("session-2"), ...conditions },
      })
      return barText()
    })
  )

const MINUTE = 60_000

test.each<{
  readonly name: string
  readonly conditions: Partial<MarketConditions>
  readonly status: string
}>([
  { name: "both feeds live", conditions: {}, status: "LIVE" },
  {
    name: "Stockbit delayed, Ajaib live",
    conditions: {
      feeds: { Stockbit: "delayed", Ajaib: "live" },
      lags: { Stockbit: 17 * MINUTE + 25_000 },
    },
    status: "DELAYED · 17m",
  },
  {
    name: "a lag under a minute",
    conditions: {
      feeds: { Stockbit: "delayed", Ajaib: "live" },
      lags: { Stockbit: 6_400 },
    },
    status: "DELAYED · 6s",
  },
  {
    name: "Ajaib, on standby, unavailable",
    conditions: { feeds: { Stockbit: "live", Ajaib: "unavailable" } },
    status: "LIVE",
  },
  {
    name: "Stockbit unavailable, Ajaib live",
    conditions: { feeds: { Stockbit: "unavailable", Ajaib: "live" } },
    status: "LIVE",
  },
  {
    name: "both feeds down",
    conditions: { feeds: { Stockbit: "stale", Ajaib: "unavailable" } },
    status: "STALE",
  },
  {
    name: "Ajaib's trades in use and delayed, Stockbit's other frames live",
    conditions: {
      feeds: { Stockbit: "live", Ajaib: "delayed" },
      lags: { Ajaib: 6_400 },
      backup: true,
    },
    status: "DELAYED · 6s",
  },
])("one pill, naming no feed: $name", async ({ conditions, status }) => {
  const text = await textUnder(conditions)
  expect(text.startsWith(status)).toBe(true)
  expect(text.match(/LIVE|DELAYED|STALE|UNAVAILABLE/g)).toHaveLength(1)
  expect(text).not.toMatch(/Stockbit|Ajaib/)
  expect(text.includes("BACKUP")).toBe(conditions.backup === true)
})

test("the drop suspended as a delta applies keeps the delta's phase and the reconnect", () =>
  Effect.runPromise(
    everySplit({
      setup: connected,
      first: () => conditionsReconnecting,
      second: () => applyConditions(delta),
      check: (_, at) => showsBoth(at),
    })
  ).then((ops) => expect(ops).toBeGreaterThan(0)))
