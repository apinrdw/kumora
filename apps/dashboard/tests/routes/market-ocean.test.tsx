// @vitest-environment happy-dom
// The Market Ocean route's own wiring, its loader and its day faked: what
// lives across the day mode the page remounts its day by.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import type * as Client from "@workspace/client"
import { WibDate, type RecordedDay } from "@workspace/relay"
import { Effect } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { kToast } from "@/components/k/toast"
import type { MarketOceanDay } from "@/components/market-ocean/ocean-day"
import { Route } from "@/routes/_app/market-ocean"
import type { ClosedMarket } from "@/server/market-live/closed-market"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mocks = vi.hoisted(() => ({
  fetchDayStrip:
    vi.fn<(fresh?: boolean) => Effect.Effect<ReadonlyArray<RecordedDay>>>(),
  // The loader's answer.
  market: undefined as unknown as ClosedMarket,
  // The day's mounts, each by its market day and shown date.
  mounts: [] as Array<string>,
}))

vi.mock("@workspace/client", async (importOriginal) => ({
  ...(await importOriginal<typeof Client>()),
  fetchDayStrip: (fresh = false) =>
    Effect.suspend(() => mocks.fetchDayStrip(fresh)),
}))
vi.mock("@/server/market-live/market-ocean.functions", () => ({
  marketOceanFn: () => Promise.resolve({ ...mocks.market, clockOffset: 0 }),
}))
// The day's stores and panes have their own tests: here, its strip of days
// only, remounted with each day mode as the page keys it, and its mounts.
vi.mock("@/components/market-ocean/ocean-day", async () => {
  const { useEffect, useState } = await import("react")
  return {
    MarketOceanDay: ({
      days,
      market,
      day,
    }: Parameters<typeof MarketOceanDay>[0]) => {
      // The props it mounted with: a mount's, not a later render's.
      const [mounted] = useState(() => `${market} ${day ?? "-"}`)
      useEffect(() => {
        mocks.mounts.push(mounted)
      }, [mounted])
      return <>{days}</>
    },
  }
})

const FRIDAY = WibDate.make("2026-11-06")
const MONDAY = WibDate.make("2026-11-09")

const row = (day: WibDate): RecordedDay => ({
  day,
  ihsg: { close: 8_000, change: 40, changePercent: 0.5 },
  trades: 1,
  gap: false,
})

// The loads past the browser's copy.
const freshLoads = () =>
  mocks.fetchDayStrip.mock.calls.filter(([fresh]) => fresh).length

// No refresh of the loader's own: the test turns it.
const LATER = 1e9

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  mocks.fetchDayStrip.mockReset()
  mocks.mounts = []
})

// The route under the app's pathless layout, as routeTree.gen.ts nests it,
// opened at `url`.
async function open(url: string) {
  const root = createRootRoute({ component: Outlet })
  const app = createRoute({
    getParentRoute: () => root,
    id: "_app",
    component: Outlet,
  })
  const marketOcean = Route.update({
    id: "/market-ocean",
    path: "/market-ocean",
    getParentRoute: () => app,
  } as Parameters<typeof Route.update>[0])
  // Any other page: it mounts no toaster.
  const elsewhere = createRoute({
    getParentRoute: () => app,
    path: "/elsewhere",
    component: () => null,
  })
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([marketOcean, elsewhere])]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  const container = document.body.appendChild(document.createElement("div"))
  const dom = createRoot(container)
  await act(() => router.load())
  await act(async () => dom.render(<RouterProvider router={router} />))
  return {
    router,
    // The day strip's days, read with its dropdown open.
    links: async () => {
      const trigger = container.querySelector<HTMLElement>(
        '[data-slot="select-trigger"]'
      )!
      await act(async () => trigger.click())
      const days = [...document.querySelectorAll('[role="option"]')].map(
        (option) => option.textContent
      )
      await act(async () => trigger.click())
      return days
    },
    // The toasts on screen, newest first.
    toasts: () =>
      [...container.querySelectorAll("[data-sonner-toast]")].map(
        (toast) => toast.textContent
      ),
    close: () => act(async () => dom.unmount()),
  }
}

test("at 17:00 the live day turns to today's close and the day strip still asks for the days again, fresh, a minute later", async () => {
  // The browser's copy, until the seal; the Worker's answer after it.
  mocks.fetchDayStrip.mockImplementation((fresh) =>
    Effect.succeed(fresh ? [row(MONDAY), row(FRIDAY)] : [row(FRIDAY)])
  )
  mocks.market = { today: MONDAY, changesIn: LATER }
  const { router, links, close } = await open("/market-ocean?code=BBCA")
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(await links()).toEqual(["Today · live", "Fri, Nov 6IHSG ▲ 0.50% naik"])

  // 17:00: the loader turns to today's close, and the page remounts its day.
  mocks.market = {
    closed: { day: MONDAY, phase: "closed" },
    today: MONDAY,
    changesIn: LATER,
  }
  await act(() => router.invalidate())
  await act(() => vi.advanceTimersByTimeAsync(59_000))
  expect(freshLoads()).toBe(0)
  await act(() => vi.advanceTimersByTimeAsync(1_000))
  expect(freshLoads()).toBe(1)
  expect(await links()).toEqual([
    "Today · live",
    "Mon, Nov 9IHSG ▲ 0.50% naik",
    "Fri, Nov 6IHSG ▲ 0.50% naik",
  ])
  await close()
})

test("the day remounts with each day mode, today's close picked as a recorded day included", async () => {
  mocks.fetchDayStrip.mockImplementation(() => Effect.succeed([row(FRIDAY)]))
  mocks.market = { today: MONDAY, changesIn: LATER }
  const { router, close } = await open("/market-ocean?code=BBCA")
  expect(mocks.mounts).toEqual(["live -"])
  // 17:00: today's close.
  mocks.market = {
    closed: { day: MONDAY, phase: "closed" },
    today: MONDAY,
    changesIn: LATER,
  }
  await act(() => router.invalidate())
  expect(mocks.mounts).toEqual(["live -", "close 2026-11-09"])
  // The same date picked from the strip: recorded, on fresh stores.
  await act(async () =>
    router.history.push(`/market-ocean?code=BBCA&day=${MONDAY}`)
  )
  expect(
    mocks.mounts,
    "today's close picked as a recorded day mounts a fresh day"
  ).toEqual(["live -", "close 2026-11-09", "past 2026-11-09"])
  await close()
})

// Shows a toast as a book alert does, for 8 s.
const tell = (title: string) =>
  act(async () => {
    Effect.runSync(kToast.info(title, { duration: 8_000 }))
    await vi.advanceTimersByTimeAsync(100)
  })

test("a toast stays on screen through a change of day, and the next day's toasts show", async () => {
  mocks.fetchDayStrip.mockImplementation(() => Effect.succeed([row(FRIDAY)]))
  mocks.market = { today: MONDAY, changesIn: LATER }
  const { router, toasts, close } = await open("/market-ocean?code=BBCA")
  await tell("BBCA · Wall pulled")
  expect(toasts()).toEqual(["BBCA · Wall pulled"])
  await act(async () =>
    router.history.push(`/market-ocean?code=BBCA&day=${FRIDAY}`)
  )
  expect(mocks.mounts).toEqual(["live -", "past 2026-11-06"])
  expect(toasts()).toEqual(["BBCA · Wall pulled"])
  await act(async () => router.history.push("/market-ocean?code=BBCA"))
  expect(mocks.mounts).toHaveLength(3)
  await tell("BBRI · Wall pulled")
  expect(toasts()).toEqual(["BBRI · Wall pulled", "BBCA · Wall pulled"])
  await close()
})

test("a toast on screen when the user leaves Market Ocean is gone when they come back", async () => {
  mocks.fetchDayStrip.mockImplementation(() => Effect.succeed([row(FRIDAY)]))
  mocks.market = { today: MONDAY, changesIn: LATER }
  const { router, toasts, close } = await open("/market-ocean?code=BBCA")
  await tell("TLKM · Wall pulled")
  expect(toasts()).toEqual(["TLKM · Wall pulled"])
  await act(async () => router.history.push("/elsewhere"))
  expect(toasts()).toEqual([])
  await act(() => vi.advanceTimersByTimeAsync(60_000))
  await act(async () => router.history.push("/market-ocean?code=BBCA"))
  await act(() => vi.advanceTimersByTimeAsync(100))
  expect(toasts()).toEqual([])
  await close()
})
