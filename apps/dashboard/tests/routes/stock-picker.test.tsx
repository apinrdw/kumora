// @vitest-environment happy-dom
// The Stock page's picker: its list is asked for when the picker takes focus,
// not when a stock opens.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { Route } from "@/routes/_app/stocks.$code"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const stockList = vi.hoisted(() => vi.fn<() => Promise<unknown>>())
vi.mock("@/server/stocks/stocks.functions", () => ({
  stockListFn: () => stockList(),
  ownershipChangesFn: ({ data }: { data: { code: string } }) =>
    Promise.resolve({ code: data.code, issuerName: undefined, admin: false }),
}))
vi.mock("@/components/stocks/insider-panels", () => ({
  InsiderPanels: () => null,
}))

const STOCKS = [
  { code: "BBCA", issuerName: "BANK CENTRAL ASIA Tbk" },
  { code: "WBSA", issuerName: "BSA LOGISTICS INDONESIA Tbk" },
]

let root: Root
let container: HTMLElement

beforeEach(() => {
  stockList.mockReset()
  stockList.mockResolvedValue(STOCKS)
})
afterEach(async () => {
  await act<void>(() => root.unmount())
  container.remove()
})

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))

// The Insider tab, whose read is the smallest, under the app's pathless layout
// as routeTree.gen.ts nests it.
const openStock = async () => {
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
      initialEntries: ["/stocks/BBCA?tab=ownership-changes"],
    }),
  })
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  await act(() => router.load())
  await act(async () => root.render(<RouterProvider router={router} />))
  await settle()
  return router
}

const picker = () => {
  const input = container.querySelector<HTMLInputElement>('[role="combobox"]')
  if (input === null) throw new Error("The page has no picker.")
  return input
}
const type = (text: string) =>
  act<void>(() => {
    // The prototype's setter, so React sees the value change.
    Reflect.set(HTMLInputElement.prototype, "value", text, picker())
    picker().dispatchEvent(new Event("input", { bubbles: true }))
  })
const listbox = () =>
  container.querySelector('[role="listbox"]')?.textContent ?? undefined

test("opening stocks asks for no stock list until the picker takes focus, then once", async () => {
  const router = await openStock()
  await act(() =>
    router.navigate({
      to: "/stocks/$code",
      params: { code: "WBSA" },
      search: { tab: "ownership-changes" },
    } as never)
  )
  await settle()
  expect(container.querySelector("h1")?.textContent).toContain("WBSA")
  expect(stockList).not.toHaveBeenCalled()

  await act<void>(() => picker().focus())
  await settle()
  expect(listbox()).toContain("WBSA")
  await act<void>(() => picker().blur())
  await act<void>(() => picker().focus())
  await settle()
  expect(stockList).toHaveBeenCalledTimes(1)
})

test("typing before the list is here shows it loading, then the matches", async () => {
  let land: (stocks: unknown) => void = () => undefined
  stockList.mockReturnValue(
    new Promise((resolve) => {
      land = resolve
    })
  )
  await openStock()
  await act<void>(() => picker().focus())
  expect(listbox()).toBe("Loading codes…")
  await type("WB")
  expect(listbox()).toBe("Loading codes…")

  await act<void>(() => land(STOCKS))
  await settle()
  expect(listbox()).toBe("WBSABSA LOGISTICS INDONESIA Tbk")
})

test("a list that failed to load is asked for again at the next focus", async () => {
  stockList.mockRejectedValueOnce(new TypeError("Failed to fetch"))
  await openStock()
  await act<void>(() => picker().focus())
  await settle()
  expect(listbox()).toBe("Loading codes…")

  await act<void>(() => picker().blur())
  await act<void>(() => picker().focus())
  await settle()
  expect(stockList).toHaveBeenCalledTimes(2)
  expect(listbox()).toContain("WBSA")
})
