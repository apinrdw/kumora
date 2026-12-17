// @vitest-environment happy-dom
// Market Ocean's day as the route mounts it, its selected code's day and
// its market listeners faked, and its layout drawing the strip only: what
// the day hands the strip.
import type * as Router from "@tanstack/react-router"
import { clientRuntime } from "@workspace/client"
import { DateTime } from "effect"
import { IHSG, WibDate, type RecordedDay } from "@workspace/relay"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, test, vi } from "vitest"

import {
  makeDayStateStore,
  type DayStateStore,
} from "@/components/market-live/day-state-store"
import type * as SelectedCodeDay from "@/components/market-live/selected-code-day"
import type * as Layout from "@/components/market-ocean/ocean-layout"
import { MarketOceanDay } from "@/components/market-ocean/ocean-day"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mocks = vi.hoisted(() => ({
  // The selected code's day: only its Day state store is read here.
  dayStates: undefined as unknown as DayStateStore,
}))

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof Router>()),
  useRouter: () => ({ buildLocation: () => ({ href: "" }) }),
}))
vi.mock(
  "@/components/market-live/selected-code-day",
  async (importOriginal) => ({
    ...(await importOriginal<typeof SelectedCodeDay>()),
    useSelectedCodeDay: ({ day }: { day: WibDate | undefined }) => ({
      day,
      selected: IHSG,
      select: () => undefined,
      watched: [],
      watchlist: { codes: [], add: () => undefined, remove: () => undefined },
      codes: { _tag: "Loading" },
      stores: {
        dayStates: mocks.dayStates,
        readings: { apply: () => undefined },
        watchedBooks: { apply: () => undefined },
      },
      apply: () => undefined,
      newVersion: { outdated: () => undefined, alert: undefined },
      flow: undefined,
      cursor: undefined,
    }),
    // What the page's socket feeds: no socket opens here.
    usePageFeed: () => ({ tape: undefined, apply: () => undefined }),
  })
)
vi.mock("@/components/market-ocean/market-listeners", () => ({
  useMarketListeners: () => ({
    bubbles: { flow: undefined, status: "connecting" },
    radar: { status: "connecting" },
  }),
}))
// The panes have their own tests: the layout draws the strip alone.
vi.mock("@/components/market-ocean/ocean-layout", async (importOriginal) => ({
  ...(await importOriginal<typeof Layout>()),
  OceanLayout: ({ panes }: Parameters<typeof Layout.OceanLayout>[0]) =>
    panes.strip,
}))
vi.mock("@/components/market-live/stock-code-palette", () => ({
  StockCodePalette: () => null,
}))

afterEach(() => {
  document.body.innerHTML = ""
})

const TODAY = WibDate.make("2026-12-03")

const sealed = (day: string, close: number): RecordedDay => ({
  day: WibDate.make(day),
  ihsg: { close, change: 0, changePercent: 0 },
  trades: 1,
  gap: false,
})

// IHSG's Day state as a Stockbit index frame gives it: no change.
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

test("a recorded day's strip takes IHSG's change against the sealed day before the shown date, not before today", async () => {
  mocks.dayStates = clientRuntime.runSync(makeDayStateStore())
  const day = WibDate.make("2026-12-01")
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  await act(async () =>
    root.render(
      <MarketOceanDay
        route={{
          search: { code: IHSG, day },
          navigate: () => Promise.resolve(),
        }}
        selected={IHSG}
        day={day}
        clock={{ today: TODAY, clockOffset: 0 }}
        market="past"
        days={undefined}
        // 1 December's close is 7,140: before it, 30 November's 7,000; before
        // today, 2 December's 7,140.
        sealedDays={[
          sealed("2026-11-30", 7_000),
          sealed("2026-12-01", 7_140),
          sealed("2026-12-02", 7_140),
        ]}
        closed={undefined}
      />
    )
  )
  // The store drains its queue a frame later.
  await act(async () => {
    mocks.dayStates.replace([ihsgAt(7_140)])
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
  const ihsg = container.querySelector('[aria-label="IHSG"]')?.textContent
  expect(ihsg).toContain("7,140")
  expect(ihsg, "IHSG's change on 1 December, against 30 November").toContain(
    "2.00%"
  )
  await act(async () => root.unmount())
})
