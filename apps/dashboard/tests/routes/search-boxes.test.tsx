// @vitest-environment happy-dom
// A search box typed into on its real route, under the real sign-in gate's
// layout: Investor Tides' and the admin accounts'. Only the server functions
// and the shell are faked, the gate and the stock's page with a delay.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { StockCode, WibDate } from "@workspace/relay"
import { act, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { stringifySearch } from "@/lib/search-url"
import { Route as AppRoute } from "@/routes/_app"
import { Route as UsersRoute } from "@/routes/_app/admin/users"
import { Route as TidesRoute } from "@/routes/_app/investor-tides"
import type { InvestorTidesRead } from "@/server/holdings/investor-tides"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
// happy-dom lacks it; a picked stock is scrolled to.
Element.prototype.scrollIntoView = () => {}

const GATE_MS = 100
const STOCK_PAGE_MS = 400
const LETTER_MS = 60

const mocks = vi.hoisted(() => ({
  // The href of each ask of the gate.
  gate: vi.fn<(href: string) => void>(),
  tides: vi.fn<() => Promise<unknown>>(),
}))

const later = (ms: number) => new Promise((done) => setTimeout(done, ms))

vi.mock("@/server/auth/gate.functions", () => ({
  gatePageFn: async ({ data }: { data: { href: string } }) => {
    mocks.gate(data.href)
    await later(GATE_MS)
    return { _tag: "Allowed", viewer: {} }
  },
}))
vi.mock("@/server/stocks/stocks.functions", () => ({
  investorTidesFn: () => mocks.tides(),
}))
vi.mock("@/server/admin/accounts.functions", () => ({
  listAccountsFn: () => Promise.resolve({ rows: [], total: 0 }),
}))
vi.mock("@/components/admin/account-actions", () => ({
  AccountActions: () => null,
  ConfirmAction: () => null,
}))
vi.mock("@/components/shell/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
}))

const PERIOD = WibDate.make("2026-11-20")
const AGAINST = WibDate.make("2026-11-19")

const mover = (
  code: string,
  name: string
): InvestorTidesRead["lines"][number] => ({
  code: StockCode.make(code),
  issuerName: `${code} TBK`,
  holder: `${name}#1`,
  name,
  aliases: [],
  renamedFrom: undefined,
  move: "up",
  custodians: [],
  shareChange: 1_000,
  stake: { before: 600, now: 700 },
  percentageChange: 100,
  transfer: undefined,
  trend: [1_000],
})

const READ: InvestorTidesRead = {
  kind: "daily",
  periods: [AGAINST, PERIOD],
  period: PERIOD,
  against: AGAINST,
  lines: [
    mover("ENRG", "TRIMEGAH SEKURITAS"),
    mover("NSSS", "PARADISO RESOURCES"),
  ],
  closes: [
    { code: StockCode.make("ENRG"), close: 400 },
    { code: StockCode.make("NSSS"), close: 90 },
  ],
  strip: [
    {
      period: PERIOD,
      counts: { new: 0, up: 2, down: 0, transfer: 0, offList: 0 },
      tide: { in: 490_000, out: 0 },
    },
  ],
}

let close: (() => Promise<void>) | undefined
beforeEach(() => {
  vi.useFakeTimers()
  mocks.tides.mockResolvedValue(READ)
})
afterEach(async () => {
  await close?.()
  close = undefined
  vi.useRealTimers()
  mocks.gate.mockReset()
  mocks.tides.mockReset()
})

const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

type RouteUpdate = Parameters<typeof AppRoute.update>[0]

// The routes as routeTree.gen.ts nests them, opened at `url`, with the gate's
// asks counted from there.
async function open(url: string) {
  const root = createRootRoute({ component: Outlet })
  const app = AppRoute.update({
    id: "/_app",
    getParentRoute: () => root,
  } as RouteUpdate)
  const under = (path: string) =>
    ({ id: path, path, getParentRoute: () => app }) as RouteUpdate
  const stock = createRoute({
    getParentRoute: () => app,
    path: "/stocks/$code",
    staticData: { feature: "stocks" },
    loader: () => later(STOCK_PAGE_MS),
    component: () => <h1>The stock's page</h1>,
  })
  const router = createRouter({
    routeTree: root.addChildren([
      app.addChildren([
        TidesRoute.update(under("/investor-tides") as never),
        UsersRoute.update(under("/admin/users") as never),
        stock,
      ]),
    ]),
    stringifySearch,
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  const container = document.createElement("div")
  document.body.append(container)
  const dom = createRoot(container)
  close = async () => {
    await act(async () => dom.unmount())
    container.remove()
  }
  await act(async () => dom.render(<RouterProvider router={router} />))
  await wait(1_000)
  mocks.gate.mockClear()

  const box = () => {
    const input = container.querySelector<HTMLInputElement>(
      'input[type="search"]'
    )
    if (input === null) throw new Error("The page has no search box.")
    return input
  }
  const type = (text: string) =>
    act(async () => {
      // The prototype's setter, so React sees the value change.
      Reflect.set(HTMLInputElement.prototype, "value", text, box())
      box().dispatchEvent(new Event("input", { bubbles: true }))
    })
  return {
    router,
    box,
    type,
    // Each letter after what the box then shows, as a keyboard does.
    typeLetters: async (text: string) => {
      for (const letter of text) {
        await type(box().value + letter)
        await wait(LETTER_MS)
      }
    },
    href: () => router.state.location.href,
    heading: () => container.querySelector("h1")?.textContent,
    stocks: () =>
      [...container.querySelectorAll<HTMLElement>("tbody[data-stock]")].map(
        (tbody) => tbody.dataset.stock
      ),
    click: (selector: string) =>
      act(async () => {
        const found = container.querySelector<HTMLElement>(selector)
        if (found === null) throw new Error(`Nothing matches ${selector}.`)
        found.click()
      }),
  }
}

test("Investor Tides keeps every letter typed faster than the gate answers, and asks it once", async () => {
  const page = await open("/investor-tides")
  await page.typeLetters("TRIMEGAH")
  expect(page.box().value).toBe("TRIMEGAH")
  await wait(1_000)
  expect(page.box().value).toBe("TRIMEGAH")
  expect(page.href()).toBe("/investor-tides?q=TRIMEGAH")
  expect(mocks.gate.mock.calls).toEqual([["/investor-tides?q=TRIMEGAH"]])
})

test("Investor Tides filters by each letter at once, before the address follows", async () => {
  const page = await open("/investor-tides")
  expect(page.stocks()).toEqual(["ENRG", "NSSS"])
  await page.type("PARADISO")
  expect(page.stocks()).toEqual(["NSSS"])
  await wait(299)
  expect(page.href()).toBe("/investor-tides")
  await wait(1)
  expect(page.href()).toBe("/investor-tides?q=PARADISO")
})

test("a stock picked within the 300 ms doesn't write the old text back", async () => {
  const page = await open("/investor-tides?q=T")
  await page.typeLetters("RIMEGAH")
  await page.click('button[aria-label^="ENRG tide "]')
  // The pick's own navigation settles before the search is sent.
  await wait(GATE_MS + 50)
  expect(page.box().value).toBe("TRIMEGAH")
  await wait(1_000)
  expect(page.box().value).toBe("TRIMEGAH")
  expect(page.router.state.location.search).toMatchObject({
    q: "TRIMEGAH",
    stock: "ENRG",
  })
})

test.each([
  ["the stock's page still loading", "PARADISO"],
  ["more typed while the stock's page loads", "PARADISO RESOURCES"],
])(
  "a stock link clicked within the 300 ms opens the stock, %s",
  async (_, typed) => {
    const page = await open("/investor-tides")
    await page.type("PARADISO")
    await page.click('tbody[data-stock="NSSS"] a[href^="/stocks/"]')
    await page.type(typed)
    // Past the search's pause, the stock's page still loading.
    await wait(400)
    expect(page.heading()).toBe("Investor Tides")
    await wait(1_000)
    expect(page.heading()).toBe("The stock's page")
    expect(page.router.state.location.pathname).toBe("/stocks/NSSS")
    expect(mocks.gate).toHaveBeenCalledTimes(1)
  }
)

test("a member who turns back before the stock's page opens gets the search in the address", async () => {
  const page = await open("/investor-tides")
  await page.type("PARADISO")
  await page.click('tbody[data-stock="NSSS"] a[href^="/stocks/"]')
  await wait(200)
  await act(async () => page.router.history.back())
  await wait(1_000)
  expect(page.box().value).toBe("PARADISO")
  expect(page.href()).toBe("/investor-tides?q=PARADISO")
})

test("a box nobody types in follows the address", async () => {
  const page = await open("/investor-tides?q=TRIMEGAH")
  await act(
    async () => void page.router.navigate({ to: "/investor-tides" as never })
  )
  await wait(1_000)
  expect(page.box().value).toBe("")
  expect(page.stocks()).toEqual(["ENRG", "NSSS"])
  expect(page.href()).toBe("/investor-tides")
})

test("the accounts' box cuts the spaces around its search, and keeps them on screen", async () => {
  const page = await open("/admin/users")
  await page.typeLetters(" mira ")
  await wait(1_000)
  expect(page.box().value).toBe(" mira ")
  expect(page.router.state.location.search).toEqual({ q: "mira" })
  expect(mocks.gate).toHaveBeenCalledTimes(1)
})

test("Investor Tides' box sends its search as typed", async () => {
  const page = await open("/investor-tides")
  await page.typeLetters("pt ")
  await wait(1_000)
  expect(page.box().value).toBe("pt ")
  expect(page.router.state.location.search).toMatchObject({ q: "pt " })
})
