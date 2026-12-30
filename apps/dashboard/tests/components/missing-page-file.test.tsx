// @vitest-environment happy-dom
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from "@tanstack/react-router"
import { Effect } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { holdPageForReload } from "@/lib/page-file"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const HERE = "The page on screen"
const NEXT = "The next page"
const ERROR = "Something went wrong!"

// The next page's file, 10 ms away: there, or gone as a Release leaves it, when
// its import rejects in Chromium's words.
const file = (there: boolean) => () =>
  new Promise<{ default: () => string }>((resolve, reject) =>
    setTimeout(
      () =>
        there
          ? resolve({ default: () => NEXT })
          : reject(
              new TypeError(
                "Failed to fetch dynamically imported module: https://kumora.test/assets/next.js"
              )
            ),
      10
    )
  )

const reload = vi.fn<() => void>()
const wait = (ms: number) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)))

beforeEach(() => {
  sessionStorage.clear()
  vi.spyOn(window.location, "reload").mockImplementation(reload)
  // React and the router report the error a page ends on.
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
})

afterEach(() => {
  reload.mockReset()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

// Loads a document at `path`, and notes each thing it shows.
const openDocument = async (path: string, next: ReturnType<typeof file>) => {
  const root = createRootRoute()
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: "/account",
        component: () => HERE,
      }),
      createRoute({
        getParentRoute: () => root,
        path: "/market-summary",
        component: lazyRouteComponent(next),
      }),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  Effect.runSync(holdPageForReload(router))
  const container = document.body.appendChild(document.createElement("div"))
  const shown: Array<string> = []
  const note = () => {
    const text = container.textContent
    if (text !== shown.at(-1)) shown.push(text)
  }
  new MutationObserver(note).observe(container, {
    childList: true,
    subtree: true,
    characterData: true,
  })
  await act(async () => {
    createRoot(container).render(<RouterProvider router={router} />)
  })
  await wait(50)
  return {
    shown,
    hover: () => void router.preloadRoute({ to: "/market-summary" }),
    click: () => void router.navigate({ to: "/market-summary" }),
  }
}

test("a link to a page whose file a Release removed keeps the page on screen, and reloads once", async () => {
  const { shown, click } = await openDocument("/account", file(false))
  act(click)
  await wait(100)
  expect(reload).toHaveBeenCalledTimes(1)
  expect(shown).toEqual([HERE])
})

test("so does one hovered first, whose hover reloads nothing", async () => {
  const { shown, hover, click } = await openDocument("/account", file(false))
  hover()
  await wait(100)
  expect(reload).not.toHaveBeenCalled()
  act(click)
  await wait(100)
  expect(reload).toHaveBeenCalledTimes(1)
  expect(shown).toEqual([HERE])
})

test("so does one clicked while its hover still loads the file", async () => {
  const { shown, hover, click } = await openDocument("/account", file(false))
  hover()
  act(click)
  await wait(100)
  expect(reload).toHaveBeenCalledTimes(1)
  expect(shown).toEqual([HERE])
})

test("the reloaded page shows the error when its file is still missing, and does not reload again", async () => {
  const { click } = await openDocument("/account", file(false))
  act(click)
  await wait(100)
  const { shown } = await openDocument("/market-summary", file(false))
  expect(shown.at(-1)).toContain(ERROR)
  expect(reload).toHaveBeenCalledTimes(1)
})

test("a page whose file is there opens, hovered first or not", async () => {
  for (const hovered of [false, true]) {
    const { shown, hover, click } = await openDocument("/account", file(true))
    if (hovered) hover()
    if (hovered) await wait(100)
    act(click)
    await wait(100)
    expect(shown).toEqual([HERE, NEXT])
  }
  expect(reload).not.toHaveBeenCalled()
})
