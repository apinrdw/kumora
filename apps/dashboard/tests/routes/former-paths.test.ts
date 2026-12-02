// @vitest-environment happy-dom
// The paths Investor Tides and Investor Harbor had as Holder moves and Holder
// map: each opens the page at its new path, its search params kept.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router"
import { expect, test } from "vitest"

import { Route as HolderMap } from "@/routes/holder-map"
import { Route as HolderMoves } from "@/routes/holder-moves"

async function landsOn(url: string) {
  const root = createRootRoute()
  const under = { getParentRoute: () => root }
  const tides = createRoute({ ...under, path: "/investor-tides" })
  const harbor = createRoute({ ...under, path: "/investor-harbor" })
  const moves = HolderMoves.update({
    ...under,
    id: "/holder-moves",
    path: "/holder-moves",
  } as Parameters<typeof HolderMoves.update>[0])
  const map = HolderMap.update({
    ...under,
    id: "/holder-map",
    path: "/holder-map",
  } as Parameters<typeof HolderMap.update>[0])
  const router = createRouter({
    routeTree: root.addChildren([tides, harbor, moves, map]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  await router.load()
  return router.state.location.href
}

test.each([
  ["/holder-moves", "/investor-tides"],
  ["/holder-moves?day=2026-11-20", "/investor-tides?day=2026-11-20"],
  ["/holder-map", "/investor-harbor"],
  [
    "/holder-map?stock=BBCA&day=2026-11-20",
    "/investor-harbor?stock=BBCA&day=2026-11-20",
  ],
])("%s opens %s", async (from, to) => {
  expect(await landsOn(from)).toBe(to)
})
