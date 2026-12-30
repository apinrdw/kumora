// @vitest-environment happy-dom
import { StockCode } from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import {
  useStripFigures,
  useStripStore,
} from "@/components/market-bubbles/strip-store"
import {
  applyBubbles,
  applyMessage,
  makeMarketFlow,
  type MarketFlow,
} from "@/lib/bubbles"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const NOW = Date.parse("2026-11-16T10:00:30+07:00")
const MINUTE = Date.parse("2026-11-16T10:00:00+07:00")
const BBCA = StockCode.make("BBCA")

let root: Root | undefined

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  vi.useRealTimers()
  document.body.innerHTML = ""
})

// The day's value as the header would show it.
function Value({ flow }: { flow: MarketFlow }) {
  const figures = useStripFigures(useStripStore(flow))
  return figures === undefined ? "none yet" : `Rp${figures.value}`
}

const show = (flow: MarketFlow) => {
  root ??= createRoot(document.body.appendChild(document.createElement("div")))
  act(() => root?.render(<Value flow={flow} />))
}
const shown = () => document.body.textContent
const aSecond = () =>
  act(() => {
    vi.advanceTimersByTime(1_000)
  })

// One trade of Rp100,000 heard since the page opened.
const heardOneTrade = () =>
  Effect.runSync(
    Effect.gen(function* () {
      const flow = yield* makeMarketFlow()
      yield* applyMessage(flow, {
        _tag: "Delta",
        at: DateTime.makeUnsafe(NOW),
        tape: [],
        candles: [
          {
            code: BBCA,
            minute: DateTime.makeUnsafe(MINUTE),
            open: 100,
            high: 100,
            low: 100,
            close: 100,
            volume: 10,
            value: 100_000,
            buyValue: 0,
            sellValue: 0,
            frequency: 1,
          },
        ],
      })
      return flow
    })
  )

test("the trades heard since the page opened aren't shown as the day's figures: they wait for its backfill", () => {
  const flow = heardOneTrade()
  show(flow)
  expect(shown()).toBe("none yet")
  aSecond()
  expect(shown()).toBe("none yet")

  Effect.runSync(
    applyBubbles(flow, {
      settledBefore: MINUTE,
      codes: [
        {
          code: BBCA,
          previousClose: 98,
          day: [5_000_000, 500, 20, 0, 0],
          minutes: [],
        },
      ],
    })
  )
  aSecond()
  expect(shown()).toBe("Rp5100000")
})

test("a new day has no figures until its own backfill is in", () => {
  const flow = heardOneTrade()
  Effect.runSync(applyBubbles(flow, { settledBefore: MINUTE, codes: [] }))
  show(flow)
  expect(shown()).toBe("Rp100000")

  const nextDay = Effect.runSync(makeMarketFlow())
  show(nextDay)
  expect(shown()).toBe("none yet")
  Effect.runSync(
    applyBubbles(nextDay, { settledBefore: MINUTE + 86_400_000, codes: [] })
  )
  aSecond()
  expect(shown()).toBe("Rp0")
})
