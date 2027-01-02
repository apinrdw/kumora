// @vitest-environment happy-dom
// A page's loader asked again when its answer may change: the delay counts
// from the read, a hover's included, and each read arms the next one.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { useLoaderRefresh } from "@/components/use-loader-refresh"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const read = vi.fn<() => number>()
let close: () => Promise<void>

const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

// The app at `url`: a page whose every answer may change in five minutes, and
// another page.
const open = async (url: string) => {
  const root = createRootRoute({ component: Outlet })
  const page = createRoute({
    getParentRoute: () => root,
    path: "/page",
    loader: () => read(),
    component: function Page() {
      useLoaderRefresh(page.useLoaderData())
      return null
    },
  })
  const elsewhere = createRoute({
    getParentRoute: () => root,
    path: "/elsewhere",
    component: () => null,
  })
  const router = createRouter({
    routeTree: root.addChildren([page, elsewhere]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  const dom = createRoot(
    document.body.appendChild(document.createElement("div"))
  )
  close = () => act(async () => dom.unmount())
  await act(() => router.load())
  await act(async () => dom.render(<RouterProvider router={router} />))
  return router
}

beforeEach(() => {
  vi.useFakeTimers()
  read.mockReset().mockReturnValue(300_000)
})
afterEach(async () => {
  await close()
  vi.useRealTimers()
  document.body.innerHTML = ""
})

test("a read naming the same delay as the last arms the next read", async () => {
  await open("/page")
  await wait(300_999)
  expect(read).toHaveBeenCalledTimes(1)
  await wait(1)
  expect(read).toHaveBeenCalledTimes(2)
  await wait(301_000)
  expect(read).toHaveBeenCalledTimes(3)
})

test("a page opened from a hover is read again when the hover's answer may change", async () => {
  const router = await open("/elsewhere")
  await act(() => router.preloadRoute({ to: "/page" } as never))
  await wait(20_000)
  await act(() => router.navigate({ to: "/page" } as never))
  expect(read).toHaveBeenCalledTimes(1)
  await wait(280_999)
  expect(read).toHaveBeenCalledTimes(1)
  await wait(1)
  expect(read).toHaveBeenCalledTimes(2)
})
