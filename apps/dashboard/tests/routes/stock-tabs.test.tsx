// @vitest-environment happy-dom
// The Stock page's Holdings and Insider tabs, whose files load when a member
// opens them: what the page shows while a file is on its way, and when a
// Release removed it.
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

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const files = vi.hoisted(() => ({
  holdings: (): unknown => undefined,
  // The Holdings tab's read.
  read: (): Promise<unknown> =>
    Promise.resolve({ code: "BBCA", issuerName: "BCA" }),
}))

// The Holdings tab's file: `files.holdings` answers its component, or a promise
// of one, or throws as an import does.
vi.mock("@/components/stocks/holdings-tab", () => ({
  get HoldingsTab() {
    return files.holdings()
  },
}))
vi.mock("@/components/stocks/insider-panels", () => ({
  InsiderPanels: () => <p>Insider panels</p>,
}))
vi.mock("@/server/stocks/stocks.functions", () => ({
  stockListFn: () => new Promise(() => {}),
  stockPageFn: () => files.read(),
  ownershipChangesFn: () =>
    Promise.resolve({ code: "BBCA", issuerName: "BCA", admin: false }),
}))

const HoldingsPanels = () => <p>Holdings panels</p>
const missingFile = () => {
  throw new TypeError(
    "Failed to fetch dynamically imported module: https://kumora.test/assets/holdings-tab.js"
  )
}

const reload = vi.fn<() => void>()
let root: Root
let container: HTMLElement

beforeEach(() => {
  sessionStorage.clear()
  vi.spyOn(window.location, "reload").mockImplementation(reload)
  // React and the router report the error a page ends on.
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
})

afterEach(async () => {
  await act<void>(() => root.unmount())
  container.remove()
  reload.mockReset()
  vi.restoreAllMocks()
})

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))

// A page opened afresh on the Insider tab, under the app's pathless layout as
// routeTree.gen.ts nests it.
const openInsider = async () => {
  vi.resetModules()
  const { Route } = await import("@/routes/_app/stocks.$code")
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

const tab = (name: string) =>
  [...container.querySelectorAll<HTMLElement>('[role="tab"]')].find(
    ({ textContent }) => textContent === name
  )
const openHoldings = async () => {
  await act<void>(() => tab("Holdings")?.click())
  await settle()
}
const shown = () => ({
  selected: container.querySelector('[role="tab"][aria-selected="true"]')
    ?.textContent,
  insider: container.textContent.includes("Insider panels"),
  holdings: container.textContent.includes("Holdings panels"),
  error: container.textContent.includes("Something went wrong!"),
})

const ON_INSIDER = {
  selected: "Insider",
  insider: true,
  holdings: false,
  error: false,
}
const ON_HOLDINGS = {
  selected: "Holdings",
  insider: false,
  holdings: true,
  error: false,
}

test("a tab switch keeps the tab before until the new tab's file is here, then shows it whole", async () => {
  let land: (Component: unknown) => void = () => undefined
  files.holdings = () =>
    new Promise((resolve) => {
      land = resolve
    })
  await openInsider()
  // Every state the page draws, so a frame between the two tabs shows here.
  const frames: Array<ReturnType<typeof shown>> = []
  const observer = new MutationObserver(() => frames.push(shown()))
  observer.observe(container, {
    childList: true,
    subtree: true,
    characterData: true,
  })

  await openHoldings()
  expect(shown()).toStrictEqual(ON_INSIDER)

  await act<void>(() => land(HoldingsPanels))
  await settle()
  observer.disconnect()
  expect(shown()).toStrictEqual(ON_HOLDINGS)
  expect(
    frames.filter(({ insider, holdings }) => insider === holdings)
  ).toStrictEqual([])
})

test("a tab's file is asked for beside its read, not after it", async () => {
  const asked = vi.fn<() => unknown>(() => HoldingsPanels)
  files.holdings = asked
  let answer: (page: unknown) => void = () => undefined
  vi.spyOn(files, "read").mockReturnValue(
    new Promise((resolve) => {
      answer = resolve
    })
  )
  await openInsider()
  expect(asked).not.toHaveBeenCalled()

  await openHoldings()
  expect(asked).toHaveBeenCalled()
  expect(shown()).toStrictEqual(ON_INSIDER)

  await act<void>(() => answer({ code: "BBCA", issuerName: "BCA" }))
  await settle()
  expect(shown()).toStrictEqual(ON_HOLDINGS)
})

test("a tab whose file a Release removed reloads the page once, the tab before still shown, and says so when it is still missing", async () => {
  files.holdings = missingFile
  await openInsider()
  await openHoldings()
  expect(reload).toHaveBeenCalledTimes(1)
  expect(shown()).toStrictEqual(ON_INSIDER)
  await act<void>(() => root.unmount())
  container.remove()

  // The reloaded page, its file still missing.
  await openInsider()
  await openHoldings()
  expect(reload).toHaveBeenCalledTimes(1)
  expect(shown().error).toBe(true)
})

test("preloading a link to a tab whose file is missing reloads nothing, and the visit does", async () => {
  files.holdings = missingFile
  const router = await openInsider()
  await act(() =>
    router.preloadRoute({
      to: "/stocks/$code",
      params: { code: "BBCA" },
      search: { tab: "holdings" },
    } as never)
  )
  await settle()
  expect(reload).not.toHaveBeenCalled()

  await openHoldings()
  expect(reload).toHaveBeenCalledTimes(1)
  expect(shown()).toStrictEqual(ON_INSIDER)
})
