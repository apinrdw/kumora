// @vitest-environment happy-dom
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router"
import type * as Client from "@workspace/client"
import { WibDate, type RecordedDay } from "@workspace/relay"
import { Effect } from "effect"
import { act, useSyncExternalStore } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { DayStrip, useRecordedDays } from "@/components/market-live/day-strip"

import { answered } from "../recorded-answer"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mocks = vi.hoisted(() => ({
  fetchDayStrip:
    vi.fn<
      (fresh?: boolean) => Effect.Effect<ReadonlyArray<RecordedDay>, unknown>
    >(),
}))

// Counted when the load runs, not when the strip builds it.
vi.mock("@workspace/client", async (importOriginal) => ({
  ...(await importOriginal<typeof Client>()),
  fetchDayStrip: (fresh = false) =>
    Effect.suspend(() => mocks.fetchDayStrip(fresh)),
}))

const FRIDAY = WibDate.make("2026-11-06")
const MONDAY = WibDate.make("2026-11-09")

const row = (day: WibDate): RecordedDay => ({
  day,
  ihsg: { close: 8_000, change: 40, changePercent: 0.5 },
  trades: 1,
  gap: false,
})

// The loader's closed day, as the page hands it to the strip.
let closedDay: WibDate | undefined
const listeners = new Set<() => void>()
const setClosedDay = (day: WibDate | undefined) => {
  closedDay = day
  for (const listener of listeners) listener()
}

function Page() {
  const day = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    () => closedDay
  )
  return <DayStrip shown={undefined} days={useRecordedDays(MONDAY, day)} />
}

beforeEach(() => {
  vi.useFakeTimers()
  closedDay = undefined
})

afterEach(() => {
  vi.useRealTimers()
  mocks.fetchDayStrip.mockReset()
})

test("the strip asks for the days again, fresh, a minute after the loader says the day sealed", async () => {
  // The browser's copy, until the seal; the Worker's answer after it.
  mocks.fetchDayStrip.mockImplementation((fresh) =>
    Effect.succeed(fresh ? [row(MONDAY), row(FRIDAY)] : [row(FRIDAY)])
  )
  const rootRoute = createRootRoute({
    component: () => (
      <>
        <Page />
        <Outlet />
      </>
    ),
  })
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  await router.load()
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  await act(async () => {
    root.render(<RouterProvider router={router} />)
  })
  // The dropdown's days, read with it open.
  const links = async () => {
    const trigger = container.querySelector<HTMLElement>(
      '[data-slot="select-trigger"]'
    )!
    await act(async () => {
      trigger.click()
    })
    const days = [...document.querySelectorAll('[role="option"]')].map(
      (option) => option.textContent
    )
    await act(async () => {
      trigger.click()
    })
    return days
  }
  expect(await links()).toEqual(["Today · live", "Fri, Nov 6IHSG ▲ 0.50% naik"])
  expect(mocks.fetchDayStrip.mock.calls).toEqual([[false]])

  // 17:00: the loader turns to the recorded view of today.
  await act(async () => {
    setClosedDay(MONDAY)
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(59_000)
  })
  expect(mocks.fetchDayStrip.mock.calls).toEqual([[false]])
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1_000)
  })
  expect(mocks.fetchDayStrip.mock.calls).toEqual([[false], [true]])
  expect(await links()).toEqual([
    "Today · live",
    "Mon, Nov 9IHSG ▲ 0.50% naik",
    "Fri, Nov 6IHSG ▲ 0.50% naik",
  ])

  // Midnight and 08:40 change the loader's answer, not the days recorded.
  await act(async () => {
    setClosedDay(undefined)
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000)
  })
  expect(mocks.fetchDayStrip.mock.calls).toEqual([[false], [true]])
  await act(async () => {
    root.unmount()
  })
})

test("picking a day from the dropdown opens it under `?day=`, the other search params kept, and Today · live drops it", async () => {
  const rootRoute = createRootRoute({
    component: () => (
      <DayStrip
        shown={rootRoute.useSearch({
          select: (search: { day?: WibDate }) => search.day,
        })}
        days={[row(MONDAY), row(FRIDAY)]}
      />
    ),
  })
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/?code=BBCA"] }),
  })
  await router.load()
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  await act(async () => {
    root.render(<RouterProvider router={router} />)
  })
  const trigger = container.querySelector<HTMLElement>(
    '[data-slot="select-trigger"]'
  )!
  const pick = async (text: string) => {
    await act(async () => trigger.click())
    const option = [
      ...document.querySelectorAll<HTMLElement>('[role="option"]'),
    ].find((found) => found.textContent?.startsWith(text))!
    await act(async () => option.click())
  }
  expect(trigger.textContent).toContain("Today · live")

  await pick("Fri, Nov 6")
  expect(router.state.location.search).toEqual({ code: "BBCA", day: FRIDAY })
  expect(trigger.textContent).toContain("Fri, Nov 6")
  expect(trigger.textContent).toContain("0.50%")

  await pick("Today · live")
  expect(router.state.location.search).toEqual({ code: "BBCA" })
  await act(async () => {
    root.unmount()
  })
})

test("the days load again when the live date turns over, with the day sealed since", async () => {
  mocks.fetchDayStrip
    .mockReturnValueOnce(Effect.succeed([row(FRIDAY)]))
    .mockReturnValue(Effect.succeed([row(MONDAY), row(FRIDAY)]))
  const seen: Array<ReadonlyArray<RecordedDay>> = []
  function Days({ today }: { today: WibDate }) {
    seen.push(useRecordedDays(today))
    return null
  }
  const root = createRoot(document.createElement("div"))
  await act(async () => root.render(<Days today={MONDAY} />))
  await act(() => vi.advanceTimersByTimeAsync(20))
  expect(seen.at(-1)).toEqual([row(FRIDAY)])
  await act(async () =>
    root.render(<Days today={WibDate.make("2026-11-10")} />)
  )
  await act(() => vi.advanceTimersByTimeAsync(20))
  expect(seen.at(-1)).toEqual([row(MONDAY), row(FRIDAY)])
  await act(async () => root.unmount())
})

test("the recorded days whose first answer is a 500 load after 15 s", async () => {
  mocks.fetchDayStrip
    .mockReturnValueOnce(answered(500))
    .mockReturnValue(Effect.succeed([row(FRIDAY)]))
  const seen: Array<ReadonlyArray<RecordedDay>> = []
  function Days() {
    seen.push(useRecordedDays(MONDAY))
    return null
  }
  const root = createRoot(document.createElement("div"))
  await act(async () => root.render(<Days />))
  await act(() => vi.advanceTimersByTimeAsync(20))
  expect(seen.at(-1)).toEqual([])
  await act(() => vi.advanceTimersByTimeAsync(15_000))
  expect(seen.at(-1)).toEqual([row(FRIDAY)])
  await act(async () => root.unmount())
})
