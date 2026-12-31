// @vitest-environment happy-dom
// Market Ocean's day as the route mounts it, over a faked viewer socket, its
// layout counting the page's draws and drawing the strip only: which
// messages redraw the page.
import {
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router"
import type * as Client from "@workspace/client"
import {
  IHSG,
  StockCode,
  WibDate,
  type RecordedDay,
  type ViewerDown,
} from "@workspace/relay"
import { DateTime, Effect, Option, Queue, Stream } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, test, vi } from "vitest"

import type * as Layout from "@/components/market-ocean/ocean-layout"
import { MarketOceanDay } from "@/components/market-ocean/ocean-day"

import { makeLocks } from "../web-locks"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mocks = vi.hoisted(() => ({
  messages: undefined as unknown,
  // How often the page drew its layout.
  draws: 0,
}))

vi.mock("@workspace/client", async (importOriginal) => ({
  ...(await importOriginal<typeof Client>()),
  fetchBubbles: () => Effect.succeed(Option.none()),
  viewerMessages: () =>
    Stream.map(mocks.messages as Stream.Stream<ViewerDown>, (message) => ({
      message,
    })),
}))
vi.mock("@/components/market-ocean/ocean-layout", async (importOriginal) => ({
  ...(await importOriginal<typeof Layout>()),
  OceanLayout: ({ panes }: Parameters<typeof Layout.OceanLayout>[0]) => {
    mocks.draws++
    return panes.strip
  },
}))
vi.mock("@/components/market-live/stock-code-palette", () => ({
  StockCodePalette: () => null,
}))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.innerHTML = ""
})

const TODAY = WibDate.make("2026-12-03")
const NOW = Date.parse("2026-12-03T10:00:30+07:00")
const BBCA = StockCode.make("BBCA")
const NO_DAYS: ReadonlyArray<RecordedDay> = []

const snapshot = (): ViewerDown => ({
  _tag: "Snapshot",
  at: DateTime.makeUnsafe(Date.now()),
  selected: BBCA,
  tape: [],
  candles: [],
  footprints: [],
  conditions: {
    phase: "session-1",
    relayOnline: true,
    feeds: { Stockbit: "live", Ajaib: "live" },
    gaps: [],
  },
})

// A message that carries only IHSG's Day state.
const ihsgAt = (last: number): ViewerDown => ({
  _tag: "Delta",
  at: DateTime.makeUnsafe(Date.now()),
  tape: [],
  candles: [],
  dayStates: [
    {
      code: IHSG,
      last,
      open: 7_150,
      high: 7_210,
      low: 7_140,
      volume: 0,
      value: 0,
      frequency: 0,
      asOf: DateTime.makeUnsafe(Date.now()),
      provenance: "Stockbit",
    },
  ],
})

test("messages that carry only IHSG move its figure and don't redraw the page", async () => {
  vi.useFakeTimers({ now: NOW })
  // The alert lock's, which happy-dom has none of.
  Object.defineProperty(navigator, "locks", {
    value: Effect.runSync(makeLocks),
    configurable: true,
  })
  // Every other read of the page stays loading.
  vi.stubGlobal("fetch", () => new Promise(() => undefined))
  const socket = Effect.runSync(Queue.unbounded<ViewerDown>())
  mocks.messages = Stream.fromQueue(socket)
  // Past the frame the Day state store tells its readers in.
  const settle = () => act(() => vi.advanceTimersByTimeAsync(20))
  const router = createRouter({ routeTree: createRootRoute() })
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  await act<void>(() =>
    root.render(
      <RouterContextProvider router={router}>
        <MarketOceanDay
          route={{
            search: { code: BBCA },
            navigate: () => Promise.resolve(),
          }}
          selected={BBCA}
          day={undefined}
          clock={{ today: TODAY, clockOffset: 0 }}
          market="live"
          days={undefined}
          sealedDays={NO_DAYS}
          closed={undefined}
        />
      </RouterContextProvider>
    )
  )
  Queue.offerUnsafe(socket, snapshot())
  await settle()

  const drawn = mocks.draws
  const shown: Array<string | undefined> = []
  for (const last of [7_200, 7_201, 7_201, 7_202]) {
    Queue.offerUnsafe(socket, ihsgAt(last))
    await settle()
    shown.push(
      container
        .querySelector('[aria-label="IHSG"]')
        ?.textContent?.match(/[\d,]+/)?.[0]
    )
  }
  expect(shown).toEqual(["7,200", "7,201", "7,201", "7,202"])
  expect(mocks.draws - drawn, "the page's draws").toBe(0)
  await act<void>(() => root.unmount())
})
