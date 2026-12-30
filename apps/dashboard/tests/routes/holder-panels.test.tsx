// @vitest-environment happy-dom
// The Holdings tab's Major holders and Daily holders: a press works a panel's
// figures out again only when it changes what the panel shows.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { StockCode, WibDate } from "@workspace/relay"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { DayPicker } from "@/components/stocks/day-picker"
import { MonthHeads } from "@/components/stocks/every-month"
import { dailyHolders } from "@/lib/daily-holders"
import { everyMonth } from "@/lib/every-month"
import { majorHoldersOn } from "@/lib/major-holders"
import { Route } from "@/routes/_app/stocks.$code"
import type {
  DailyHoldersDay,
  MajorHoldersMonth,
  StockPage,
} from "@/server/holdings/stock-page"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

vi.mock("@/lib/daily-holders", { spy: true })
vi.mock("@/lib/every-month", { spy: true })
vi.mock("@/lib/major-holders", { spy: true })
vi.mock("@/components/stocks/day-picker", { spy: true })
vi.mock("@/components/stocks/every-month", { spy: true })

const server = vi.hoisted(() => ({
  page: (): unknown => undefined,
  stocks: (): Promise<unknown> => Promise.resolve([]),
}))
vi.mock("@/server/stocks/stocks.functions", () => ({
  // A new page each time, as a read answers.
  stockPageFn: () => Promise.resolve(server.page()),
  stockListFn: () => server.stocks(),
}))

// The month's one holder, on two rows of the report.
const month = (dataDate: string, hundredths: number): MajorHoldersMonth => {
  const row = {
    name: "PT ALPHA",
    classification: "corporate",
    type: "CP",
    origin: "local",
    domicile: "INDONESIA",
    controller: undefined,
    total: hundredths * 50,
    percentageHundredths: hundredths / 2,
  } as const
  return {
    dataDate,
    holders: [
      {
        key: "ALPHA",
        scripless: hundredths * 100,
        scrip: 0,
        total: hundredths * 100,
        percentageHundredths: hundredths,
        rows: [row, { ...row, name: "ALPHA, PT" }],
      },
    ],
  }
}

const day = (dataDate: string, scripless: number): DailyHoldersDay => ({
  dataDate: WibDate.make(dataDate),
  listedShares: 10_000,
  holders: [
    {
      name: "PT ALPHA",
      key: "ALPHA",
      scripless,
      percentageHundredths: scripless,
      accounts: [
        {
          custodian: "PT TRUST SEKURITAS",
          name: "ALPHA",
          origin: "local",
          domicile: "INDONESIA",
          scripless,
        },
      ],
    },
  ],
})

const readPage = (): StockPage => ({
  code: StockCode.make("BBCA"),
  issuerName: "Bank Central Asia Tbk",
  months: [],
  inKsei: false,
  composition: undefined,
  series: [],
  holderSize: [],
  majorHolders: [month("2026-09-30", 1000), month("2026-10-30", 1200)],
  dailyHolders: [day("2026-11-18", 1100), day("2026-11-19", 1300)],
})

let root: Root
let container: HTMLElement

beforeEach(() => {
  server.page = readPage
  server.stocks = () => Promise.resolve([])
  vi.clearAllMocks()
})
afterEach(async () => {
  await act<void>(() => root.unmount())
  container.remove()
})

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))

// The Holdings tab, under the app's pathless layout as routeTree.gen.ts nests
// it.
const openHoldings = async () => {
  const rootRoute = createRootRoute({ component: Outlet })
  const app = createRoute({
    getParentRoute: () => rootRoute,
    id: "_app",
    component: Outlet,
  })
  const stock = Route.update({
    id: "/stocks/$code",
    path: "/stocks/$code",
    getParentRoute: () => app,
  } as Parameters<typeof Route.update>[0])
  const router = createRouter({
    routeTree: rootRoute.addChildren([app.addChildren([stock])]),
    history: createMemoryHistory({
      initialEntries: ["/stocks/BBCA?tab=holdings"],
    }),
  })
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  await act(() => router.load())
  await act(async () => root.render(<RouterProvider router={router} />))
  await settle()
  return router
}

// How often each panel's figures were worked out, and each panel drawn, while
// `change` ran.
const during = async (change: () => Promise<unknown>) => {
  vi.clearAllMocks()
  await change()
  return {
    dailyHolders: vi.mocked(dailyHolders).mock.calls.length,
    majorHoldersOn: vi.mocked(majorHoldersOn).mock.calls.length,
    everyMonth: vi.mocked(everyMonth).mock.calls.length,
    dailyDrawn: vi.mocked(DayPicker).mock.calls.length > 0,
    majorDrawn: vi.mocked(MonthHeads).mock.calls.length > 0,
  }
}

const button = (name: string) =>
  [...container.querySelectorAll("button")].find(
    (each) =>
      each.getAttribute("aria-label") === name || each.textContent === name
  )
const press = async (name: string) => {
  const found = button(name)
  expect(found).toBeDefined()
  await act<void>(() => found?.click())
  await settle()
}
const summaryOf = (panel: string) =>
  container.querySelector(`[data-summary="${panel}"]`)?.textContent

const QUIET = {
  dailyHolders: 0,
  majorHoldersOn: 0,
  everyMonth: 0,
  dailyDrawn: false,
  majorDrawn: false,
}

test("opening the tab works each panel out once, and the stock list landing after it works out nothing", async () => {
  let land: (stocks: unknown) => void = () => undefined
  server.stocks = () =>
    new Promise((resolve) => {
      land = resolve
    })
  expect(await during(openHoldings)).toMatchObject({
    dailyHolders: 1,
    majorHoldersOn: 1,
    everyMonth: 1,
  })
  expect(
    await during(async () => {
      await act<void>(() => land([{ code: "BBCA", issuerName: "BCA" }]))
      await settle()
    })
  ).toStrictEqual(QUIET)
})

test("the origin, which neither panel shows, works out and draws neither", async () => {
  const router = await openHoldings()
  expect(await during(() => press("Local"))).toStrictEqual(QUIET)
  expect(router.state.location.search).toMatchObject({ origin: "local" })
})

test("opening and closing a holder's rows works nothing out", async () => {
  await openHoldings()
  const toggle = "2 rows in the report"
  const worked = { dailyHolders: 0, majorHoldersOn: 0, everyMonth: 0 }
  expect(await during(() => press(toggle))).toMatchObject(worked)
  expect(container.textContent).toContain("ALPHA, PT · ")
  expect(await during(() => press(toggle))).toMatchObject(worked)
  expect(container.textContent).not.toContain("ALPHA, PT · ")
})

test("a month pick reads the page again and works each panel out once", async () => {
  const router = await openHoldings()
  expect(summaryOf("major-holders")).toContain("12.00%")
  expect(await during(() => press("Sep 26"))).toStrictEqual({
    dailyHolders: 1,
    majorHoldersOn: 1,
    everyMonth: 1,
    dailyDrawn: true,
    majorDrawn: true,
  })
  expect(summaryOf("major-holders")).toContain("10.00%")
  // The newest month is the default, left out of the URL.
  await press("Oct 26")
  expect(summaryOf("major-holders")).toContain("12.00%")
  expect(router.state.location.search).not.toHaveProperty("month")
})

test("a day pick works Daily holders out once and leaves Major holders alone", async () => {
  const router = await openHoldings()
  expect(summaryOf("daily-holders")).toContain("13.00%")
  expect(await during(() => press("Previous trading day"))).toStrictEqual({
    ...QUIET,
    dailyHolders: 1,
    dailyDrawn: true,
  })
  expect(summaryOf("daily-holders")).toContain("11.00%")
  // The newest day is the default, left out of the URL.
  await press("Next trading day")
  expect(summaryOf("daily-holders")).toContain("13.00%")
  expect(router.state.location.search).not.toHaveProperty("holdersDay")
})
