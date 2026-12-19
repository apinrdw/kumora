// @vitest-environment happy-dom
// The Stock page route's redirect of an old link: its panel month folded into
// the Holdings month, the panel anchor it named kept.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
} from "@tanstack/react-router"
import { expect, test, vi } from "vitest"

import { Route } from "@/routes/_app/stocks.$code"

// The loader's reads never settle: only the redirect before them is tested.
vi.mock("@/server/stocks/stocks.functions", () => ({
  stockPageFn: () => new Promise(() => {}),
  brokerInventoryFn: () => new Promise(() => {}),
}))

// The route under the app's pathless layout, as routeTree.gen.ts nests it,
// opened at `url`, without waiting on its loader.
async function landsOn(url: string) {
  const root = createRootRoute({ component: Outlet })
  const app = createRoute({
    getParentRoute: () => root,
    id: "_app",
    component: Outlet,
  })
  const stock = Route.update({
    id: "/stocks/$code",
    path: "/stocks/$code",
    getParentRoute: () => app,
  } as Parameters<typeof Route.update>[0])
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([stock])]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  void router.load()
  await vi.waitFor(() => {
    expect(router.state.location.search).not.toHaveProperty("holdersMonth")
  })
  return router.state.location
}

test("keeps an old link's panel anchor when it folds its panel month into the Holdings month", async () => {
  const location = await landsOn(
    "/stocks/BBCA?tab=holdings&holdersMonth=2026-08#major-holders"
  )
  expect(location.search).toEqual({ tab: "holdings", month: "2026-08" })
  expect(location.hash).toBe("major-holders")
})
