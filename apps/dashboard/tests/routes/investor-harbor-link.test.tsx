// @vitest-environment happy-dom
// The sidebar's Investor Harbor link, on the real route under the real sign-in
// gate's layout. The server functions, the page itself and the shell around
// the sidebar are faked.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { act, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, test, vi } from "vitest"

import { AppSidebar } from "@/components/shell/app-sidebar"
import { Route as AppRoute } from "@/routes/_app"
import { Route as HarborRoute } from "@/routes/_app/investor-harbor"
import type { Viewer } from "@/server/auth/gate"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mocks = vi.hoisted(() => ({
  // The href of each ask of the gate.
  gate: vi.fn<(href: string) => void>(),
}))

vi.mock("@/server/auth/gate.functions", () => ({
  gatePageFn: async ({ data }: { data: { href: string } }) => {
    mocks.gate(data.href)
    return {
      _tag: "Allowed",
      viewer: {
        name: "Ayu Lestari",
        email: "ayu@example.com",
        features: ["stocks", "account"],
        impersonating: false,
      },
    }
  },
}))
vi.mock("@/server/stocks/stocks.functions", () => ({
  investorHarborFn: async () => ({}),
  investorHarborSearchListFn: async () => ({
    stocks: [],
    holders: [],
    owners: [],
  }),
}))
vi.mock("@/lib/investor-harbor", async () => {
  const { Effect } = await import("effect")
  return { investorHarborView: () => Effect.succeed({}) }
})
vi.mock("@/components/investor-harbor/investor-harbor", () => ({
  InvestorHarborPage: () => <h1>The map</h1>,
}))
vi.mock("@/components/shell/app-shell", () => ({
  AppShell: ({ viewer, children }: { viewer: Viewer; children: ReactNode }) => (
    <>
      <AppSidebar viewer={viewer} />
      {children}
    </>
  ),
}))

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
  mocks.gate.mockReset()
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
  const account = createRoute({
    getParentRoute: () => app,
    path: "/account",
    staticData: { feature: "account" },
    component: () => <h1>The account</h1>,
  })
  const harbor = HarborRoute.update({
    id: "/investor-harbor",
    path: "/investor-harbor",
    getParentRoute: () => app,
  } as never)
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([account, harbor])]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  const container = document.body.appendChild(document.createElement("div"))
  const dom = createRoot(container)
  close = async () => {
    await act(async () => dom.unmount())
    container.remove()
  }
  await act(() => router.load())
  await act(async () => dom.render(<RouterProvider router={router} />))
  mocks.gate.mockClear()
  return {
    href: () => router.state.location.href,
    heading: () => container.querySelector("h1")?.textContent,
    link: () => {
      const link = container.querySelector<HTMLAnchorElement>(
        'nav a[title="Investor Harbor"]'
      )
      if (link === null) throw new Error("The sidebar has no Harbor link.")
      return link
    },
  }
}

test("one click on the link opens BBCA's map and asks the gate once", async () => {
  const page = await open("/account")
  expect(page.link().dataset.status).toBeUndefined()

  await act(async () => page.link().click())

  await vi.waitFor(() => expect(page.heading()).toBe("The map"))
  expect(page.href()).toBe("/investor-harbor?stock=BBCA")
  expect(mocks.gate.mock.calls).toEqual([["/investor-harbor?stock=BBCA"]])
})

test.each([
  ["the default stock", "stock=BBCA"],
  ["another stock", "stock=TLKM"],
  ["a holder", "holder=DEVELOPMENT%20MANUNGGAL%20PRIME"],
  ["a custodian", "custodian=YP"],
  ["another stock with a filter on", "stock=TLKM&offList=hide"],
])("the link stays highlighted on %s", async (_, search) => {
  const page = await open(`/investor-harbor?${search}`)
  expect(page.heading()).toBe("The map")
  expect(page.link().dataset.status).toBe("active")
})
