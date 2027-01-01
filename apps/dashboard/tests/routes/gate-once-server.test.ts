// The server renders for many accounts in one isolate, so it keeps no answer
// of the sign-in gate: the app's own router and layout, loaded as the server
// loads them.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
} from "@tanstack/react-router"
import { expect, test, vi } from "vitest"

import { getRouter } from "@/router"

const gate = vi.hoisted(() => ({ asks: 0, account: "" }))

vi.mock("@/server/auth/gate.functions", () => ({
  gatePageFn: () => {
    gate.asks += 1
    return Promise.resolve({ _tag: "Allowed", viewer: { name: gate.account } })
  },
}))
vi.mock("@/components/shell/app-shell", () => ({ AppShell: () => null }))
vi.mock("@/routeTree.gen", async () => {
  const { Route: App } = await import("@/routes/_app")
  const root = createRootRoute()
  const app = App.update({ id: "/_app", getParentRoute: () => root } as never)
  const stocks = createRoute({
    getParentRoute: () => app,
    path: "/stocks",
    staticData: { feature: "stocks" },
  })
  return { routeTree: root.addChildren([app.addChildren([stocks])]) }
})

type Router = ReturnType<typeof getRouter>

// Whose page `router` renders at `href`.
const render = async (router: Router, href: string, account: string) => {
  gate.account = account
  router.update({ history: createMemoryHistory({ initialEntries: [href] }) })
  await router.load()
  const { context } = router.state.matches.find(
    (match) => match.routeId === "/_app"
  )!
  return context.access.viewer.name
}

test("each request asks the gate for its own account", async () => {
  expect(await render(getRouter(), "/stocks", "ayu")).toBe("ayu")
  expect(await render(getRouter(), "/stocks?chip=1", "budi")).toBe("budi")
  expect(gate.asks).toBe(2)
})

test("a router that renders twice on the server asks twice", async () => {
  const router = getRouter()
  expect(await render(router, "/stocks", "ayu")).toBe("ayu")
  // What a page on screen would have: the server never sets it.
  router.stores.resolvedLocation.set(router.stores.location.get())
  expect(await render(router, "/stocks?chip=1", "budi")).toBe("budi")
})
