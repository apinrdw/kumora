// @vitest-environment happy-dom
import { clientRuntime } from "@workspace/client"
import {
  IHSG,
  StockCode,
  WibDate,
  type Freshness,
  type MarketPhase,
  type RecordedDay,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, expect, test } from "vitest"

import { makeDayStateStore } from "@/components/market-live/day-state-store"
import {
  applyConditions,
  resetConditions,
} from "@/components/market-live/market-conditions"
import {
  OceanStrip,
  PaneFreshness,
} from "@/components/market-ocean/ocean-panes"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let root: Root | undefined

afterEach(() => {
  act(() => Effect.runSync(resetConditions))
  act(() => root?.unmount())
  root = undefined
  document.body.innerHTML = ""
})

const mount = (node: React.ReactNode) => {
  const container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
  act(() => root?.render(node))
  return container
}

// The viewer socket's first message, in `phase` with both feeds `feeds`.
const conditions = (phase: MarketPhase, feeds: Freshness = "live") =>
  act(() =>
    Effect.runSync(
      applyConditions({
        _tag: "Snapshot",
        at: DateTime.makeUnsafe(0),
        selected: StockCode.make("IHSG"),
        tape: [],
        candles: [],
        footprints: [],
        conditions: {
          phase,
          relayOnline: true,
          feeds: { Stockbit: feeds, Ajaib: feeds },
          gaps: [],
        },
      })
    )
  )

// IHSG's Day state as a Stockbit index frame gives it: no previous close, no
// change.
const ihsgAt = (last: number) => ({
  code: IHSG,
  last,
  open: last,
  high: last,
  low: last,
  volume: 0,
  value: 0,
  frequency: 0,
  asOf: DateTime.makeUnsafe(0),
  provenance: "Stockbit" as const,
})

const sealed = (day: string, close: number): RecordedDay => ({
  day: WibDate.make(day),
  ihsg: { close, change: 0, changePercent: 0 },
  trades: 1,
  gap: false,
})

const pill = (container: HTMLElement) => container.textContent ?? ""

test("the strip shows the market phase once the socket tells it", () => {
  const container = mount(
    <OceanStrip
      dayStates={clientRuntime.runSync(makeDayStateStore())}
      figures="The live day's figures"
      days={undefined}
      sealedDays={[]}
      date={WibDate.make("2026-12-03")}
      alert={undefined}
    />
  )
  expect(container.querySelector('[aria-label="Market phase"]')).toBeNull()
  conditions("session-2")
  expect(
    container.querySelector('[aria-label="Market phase"]')?.textContent
  ).toBe("Session 2")
})

test("a market pane on the live day says Live once its feed is live", () => {
  const container = mount(<PaneFreshness market="live" status="connecting" />)
  expect(pill(container)).toBe("")
  act(() => root?.render(<PaneFreshness market="live" status="live" />))
  expect(pill(container)).toContain("LIVE")
})

test("a market pane goes Stale when both feeds stop or a new version is out", () => {
  const container = mount(<PaneFreshness market="live" status="live" />)
  conditions("session-1", "stale")
  expect(pill(container)).toContain("STALE")
  act(() => Effect.runSync(resetConditions))
  act(() => root?.render(<PaneFreshness market="live" status="new-version" />))
  expect(pill(container)).toContain("STALE")
})

test("a market pane at today's close says Recorded, as the charts beside it do", () => {
  const container = mount(<PaneFreshness market="close" status="live" />)
  // The feeds are shut at night; that doesn't make the close stale.
  conditions("closed", "unavailable")
  expect(pill(container)).toContain("RECORDED")
})

test("the strip's IHSG change comes from the sealed day before the shown date when its frame has none", async () => {
  const dayStates = clientRuntime.runSync(makeDayStateStore())
  const container = mount(
    <OceanStrip
      dayStates={dayStates}
      figures={undefined}
      days={undefined}
      // Showing 2 December: its own close and later ones aren't its base.
      sealedDays={[sealed("2026-12-01", 7_000), sealed("2026-12-02", 7_140)]}
      date={WibDate.make("2026-12-02")}
      alert={undefined}
    />
  )
  // The store drains its queue a frame later.
  await act(async () => {
    dayStates.replace([ihsgAt(7_140)])
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
  expect(container.querySelector('[aria-label="IHSG"]')?.textContent).toContain(
    "7,140"
  )
  expect(container.querySelector('[aria-label="IHSG"]')?.textContent).toContain(
    "2.00%"
  )
})
