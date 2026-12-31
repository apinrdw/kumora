// @vitest-environment happy-dom
import { redirect } from "@tanstack/react-router"
import { StockCode, WibDate } from "@workspace/relay"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, test, vi } from "vitest"

import {
  type FocusListState,
  useFocusList,
  useMapFocusList,
} from "@/components/investor-harbor/use-focus-list"
import type { FocusList } from "@/lib/investor-harbor-find"

import { pagesOpened } from "../recorded-answer"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mocks = vi.hoisted(() => ({
  list: vi.fn<(request: { data: { day?: string } }) => Promise<unknown>>(),
}))

vi.mock("@/server/stocks/stocks.functions", () => ({
  investorHarborSearchListFn: (request: { data: { day?: string } }) =>
    mocks.list(request),
}))

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  mocks.list.mockReset()
})

const FRIDAY = WibDate.make("2026-11-20")
const THURSDAY = WibDate.make("2026-11-19")

const FRIDAYS: FocusList = {
  stocks: [{ code: StockCode.make("TRUE"), issuerName: "TRUE" }],
  holders: [],
  owners: [],
}

test("loads again, not the day before's list, when the day changes and its load fails", async () => {
  mocks.list.mockImplementation(({ data }) =>
    data.day === FRIDAY
      ? Promise.resolve(FRIDAYS)
      : Promise.reject(new Error("offline"))
  )
  const seen: Array<FocusListState> = []
  const Probe = ({ day }: { day: WibDate }) => {
    seen.push(useFocusList("/investor-harbor", day))
    return null
  }
  const root = createRoot(document.createElement("div"))
  // The load's promise and the runtime's fiber settle.
  const settle = () =>
    act(() => new Promise((settled) => setTimeout(settled, 50)))
  act(() => root.render(<Probe day={FRIDAY} />))
  await settle()
  expect(seen.at(-1)?._tag).toBe("Ready")
  act(() => root.render(<Probe day={THURSDAY} />))
  await settle()
  expect(mocks.list).toHaveBeenCalledTimes(2)
  expect(seen.at(-1)).toEqual({ _tag: "Loading" })
  act(() => root.unmount())
})

const THURSDAYS: FocusList = {
  stocks: [{ code: StockCode.make("ASRI"), issuerName: "ASRI" }],
  holders: [],
  owners: [],
}

test("loads the newer day's list when the map moves onto it", async () => {
  // The newest day is Thursday's until Friday's is parsed (codex review of
  // apinrdw/kumora#741, round 10).
  let newest = THURSDAYS
  mocks.list.mockImplementation(({ data }) =>
    Promise.resolve(
      data.day === FRIDAY ? FRIDAYS : data.day === THURSDAY ? THURSDAYS : newest
    )
  )
  const seen: Array<FocusListState> = []
  const Probe = ({ day }: { day: WibDate }) => {
    seen.push(useMapFocusList("/investor-harbor", { day }))
    return null
  }
  const root = createRoot(document.createElement("div"))
  const settle = () =>
    act(() => new Promise((settled) => setTimeout(settled, 50)))
  act(() => root.render(<Probe day={THURSDAY} />))
  await settle()
  expect(seen.at(-1)).toEqual({ _tag: "Ready", list: THURSDAYS })
  newest = FRIDAYS
  act(() => root.render(<Probe day={FRIDAY} />))
  await settle()
  expect(seen.at(-1)).toEqual({ _tag: "Ready", list: FRIDAYS })
  act(() => root.unmount())
})

// Friday's search list on a clock the test moves.
const mount = async () => {
  vi.useFakeTimers()
  const seen: Array<FocusListState> = []
  const Probe = () => {
    seen.push(useFocusList("/investor-harbor", FRIDAY))
    return null
  }
  const root = createRoot(document.createElement("div"))
  await act(async () => root.render(<Probe />))
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  await pass(20)
  return {
    pass,
    state: () => seen.at(-1),
    unmount: () => act(async () => root.unmount()),
  }
}

test("a search list that fails to load is ready after 15 s", async () => {
  mocks.list
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(FRIDAYS)
  const page = await mount()
  expect(page.state()).toEqual({ _tag: "Loading" })
  await page.pass(15_000)
  expect(page.state()).toEqual({ _tag: "Ready", list: FRIDAYS })
  await page.unmount()
})

test("a search list answered with the sign-in redirect opens sign-in and is not asked for again", async () => {
  const opened = pagesOpened()
  mocks.list.mockRejectedValue(redirect({ href: "/sign-in" }))
  const page = await mount()
  await page.pass(3_600_000)
  expect(mocks.list).toHaveBeenCalledTimes(1)
  expect(opened).toHaveLength(1)
  expect(page.state()).toEqual({ _tag: "Loading" })
  await page.unmount()
})
