// @vitest-environment happy-dom
// When the browser asks the sign-in gate, and when it reuses the gate's last
// answer; and when a click reads its page, and when it uses what the hover
// read. The app's own router and signed-in layout over small pages, with a
// gate that takes 100 ms on a fake clock.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  Link,
  Outlet,
  RouterProvider,
  useLoaderData,
} from "@tanstack/react-router"
import { Effect } from "effect"
import { act, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { accountChanged } from "@/lib/account-change"
import { getRouter } from "@/router"
import type { Viewer } from "@/server/auth/gate"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const GATE_MS = 100
const MINUTE = 60_000

const gate = vi.hoisted(() => ({
  // The address of each ask.
  asks: [] as Array<string>,
  // Whose session it is, and how long the gate takes.
  account: "ayu",
  takes: 100,
  // Whether the account lost its features.
  refuses: false,
}))

// The address of each page loaded, by a click or by a hover.
const loads = vi.hoisted((): Array<string> => [])
// How long a page's own read takes.
const reads = vi.hoisted(() => ({ takes: 0 }))

vi.mock("@/server/auth/gate.functions", () => ({
  gatePageFn: async ({ data }: { data: { href: string; feature: string } }) => {
    gate.asks.push(data.href)
    const viewer = { name: gate.account }
    await new Promise((done) => setTimeout(done, gate.takes))
    return gate.refuses || data.feature === "market-summary"
      ? { _tag: "NoAccess", viewer, feature: data.feature }
      : { _tag: "Allowed", viewer }
  },
}))
vi.mock("@/components/shell/app-shell", () => ({
  AppShell: ({ viewer, children }: { viewer: Viewer; children: ReactNode }) => (
    <>
      <b>{viewer.name}</b>
      {children}
    </>
  ),
}))
vi.mock("@/components/no-access", () => ({ NoAccess: () => <h1>Refused</h1> }))

vi.mock("@/routeTree.gen", async () => {
  const { Route: App } = await import("@/routes/_app")
  const root = createRootRoute({ component: Outlet })
  const app = App.update({ id: "/_app", getParentRoute: () => root } as never)
  const page = (
    path: string,
    feature?: "stocks" | "account" | "admin" | "market-summary"
  ) =>
    createRoute({
      getParentRoute: () => app,
      path,
      ...(feature === undefined ? {} : { staticData: { feature } }),
      // As a page that reads something for its chip.
      loaderDeps: ({ search }) => search,
      loader: async ({ location }) => {
        loads.push(location.href)
        if (reads.takes > 0)
          await new Promise((done) => setTimeout(done, reads.takes))
        return location.href
      },
      component: function Page() {
        const href = useLoaderData({ strict: false }) as string
        return (
          <>
            <h1>{href}</h1>
            <Link to={"/stocks" as never} search={{ chip: "linked" } as never}>
              The chip
            </Link>
            <Link to={"/harbor" as never}>The other page</Link>
            <Link to={"/admin" as never}>The admin page</Link>
            <Link to={"/account" as never}>The account page</Link>
          </>
        )
      },
    })
  const outside = createRoute({
    getParentRoute: () => root,
    path: "/outside",
    component: () => <h1>Outside</h1>,
  })
  return {
    routeTree: root.addChildren([
      outside,
      app.addChildren([
        page("/stocks", "stocks"),
        page("/harbor", "stocks"),
        page("/account", "account"),
        page("/admin", "admin"),
        page("/refused", "market-summary"),
        page("/nameless"),
      ]),
    ]),
  }
})

let router: ReturnType<typeof getRouter>
let close: () => Promise<void>

const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

// Starts a navigation, without waiting for its page.
const click = async (href: string) => {
  await act(async () => void router.navigate({ href }))
  await wait(0)
}
const go = async (href: string) => {
  await click(href)
  await wait(gate.takes)
}
const refresh = async () => {
  await act(async () => void router.invalidate())
  await wait(gate.takes)
}
// Points at a link for long enough that the router loads its page.
const hover = async (name: string) => {
  const link = [...document.querySelectorAll("a")].find(
    (each) => each.textContent === name
  )
  await act(async () => {
    link!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
  })
  await wait(50 + gate.takes)
  const { pathname, search } = new URL(link!.href)
  expect(loads).toContain(`${pathname}${search}`)
}

const title = () => document.querySelector("h1")?.textContent
const viewer = () => document.querySelector("b")?.textContent

// The addresses the gate is asked about meanwhile.
const asksOf = async (visit: () => Promise<void>) => {
  gate.asks.length = 0
  await visit()
  return [...gate.asks]
}

const open = async (url: string) => {
  router = getRouter()
  router.update({ history: createMemoryHistory({ initialEntries: [url] }) })
  const box = document.body.appendChild(document.createElement("div"))
  const root = createRoot(box)
  close = async () => {
    await act(async () => root.unmount())
    box.remove()
  }
  await act(async () => root.render(<RouterProvider router={router} />))
  await wait(gate.takes)
  expect(title()).toBe(url)
}

beforeEach(() => {
  vi.useFakeTimers()
  gate.asks.length = 0
  loads.length = 0
  reads.takes = 0
  gate.account = "ayu"
  gate.takes = GATE_MS
  gate.refuses = false
})
afterEach(async () => {
  await close()
  vi.useRealTimers()
})

test("a chip shows at once, without asking the gate again", async () => {
  await open("/stocks")
  expect(await asksOf(() => click("/stocks?chip=1"))).toEqual([])
  expect(title()).toBe("/stocks?chip=1")
  expect(await asksOf(() => click("/stocks?chip=2"))).toEqual([])
  expect(title()).toBe("/stocks?chip=2")
})

test("a refresh asks, before a chip and after one", async () => {
  await open("/stocks")
  expect(await asksOf(refresh)).toEqual(["/stocks"])
  await go("/stocks?chip=1")
  expect(await asksOf(refresh)).toEqual(["/stocks?chip=1"])
  expect(await asksOf(() => go("/stocks?chip=1"))).toEqual(["/stocks?chip=1"])
})

test("a refresh of a chip whose page is still loading asks", async () => {
  await open("/stocks")
  const asks = await asksOf(async () => {
    await act(async () => {
      void router.navigate({ href: "/stocks?chip=1" })
      await Promise.resolve()
      void router.invalidate()
    })
    await wait(GATE_MS)
  })
  expect(asks).toEqual(["/stocks?chip=1"])
})

test("a page change asks, and so does the way back", async () => {
  await open("/stocks")
  await go("/stocks?chip=1")
  expect(await asksOf(() => go("/harbor"))).toEqual(["/harbor"])
  expect(await asksOf(() => go("/stocks?chip=2"))).toEqual(["/stocks?chip=2"])
})

test.each(["/outside", "/nameless"])(
  "a page is asked for again after %s, which asks nothing",
  async (href) => {
    await open("/stocks")
    gate.account = "budi"
    expect(await asksOf(() => go(href))).toEqual([])
    expect(await asksOf(() => go("/stocks?chip=1"))).toEqual(["/stocks?chip=1"])
    expect(viewer()).toBe("budi")
  }
)

test("an admin page asks for every chip", async () => {
  await open("/admin")
  expect(await asksOf(() => go("/admin?chip=1"))).toEqual(["/admin?chip=1"])
  expect(await asksOf(() => go("/admin?chip=2"))).toEqual(["/admin?chip=2"])
})

test("a refused page asks for every chip", async () => {
  await open("/stocks")
  await go("/refused")
  expect(title()).toBe("Refused")
  expect(await asksOf(() => go("/refused?chip=1"))).toEqual(["/refused?chip=1"])
})

test.each(["/harbor", "/admin", "/refused", "/nameless"])(
  "a visitor who turns back from %s before it opens is asked for again",
  async (href) => {
    await open("/stocks")
    await act(async () => {
      void router.navigate({ href })
      await Promise.resolve()
      await Promise.resolve()
      void router.navigate({ href: "/stocks?chip=1" })
    })
    await wait(GATE_MS)
    expect(title()).toBe("/stocks?chip=1")
    expect(gate.asks.at(-1)).toBe("/stocks?chip=1")
  }
)

test("the answer for a page that still reads isn't the page on screen's", async () => {
  await open("/stocks")
  reads.takes = 1_000
  await go("/harbor")
  expect(loads.at(-1)).toBe("/harbor")
  expect(title()).toBe("/stocks")
  expect(await asksOf(() => click("/stocks?chip=1"))).toEqual([
    "/stocks?chip=1",
  ])
})

test("turning back from a chip that still reads asks, as a refresh does", async () => {
  await open("/stocks")
  reads.takes = 1_000
  expect(await asksOf(() => click("/stocks?chip=1"))).toEqual([])
  expect(title()).toBe("/stocks")
  expect(await asksOf(() => click("/stocks"))).toEqual(["/stocks"])
})

test("the answer is reused for a minute from its ask, which no reuse extends", async () => {
  await open("/stocks")
  await wait(MINUTE - GATE_MS - 1)
  expect(await asksOf(() => go("/stocks?chip=1"))).toEqual([])
  expect(await asksOf(() => go("/stocks?chip=2"))).toEqual(["/stocks?chip=2"])
})

test("a clock set back makes the next chip ask", async () => {
  await open("/stocks")
  vi.setSystemTime(Date.now() - 10 * MINUTE)
  expect(await asksOf(() => go("/stocks?chip=1"))).toEqual(["/stocks?chip=1"])
})

test("neither a hover nor the click on its link asks, and a refresh then does", async () => {
  await open("/stocks")
  expect(await asksOf(() => hover("The chip"))).toEqual([])
  expect(await asksOf(refresh)).toEqual(["/stocks"])
  expect(await asksOf(() => hover("The chip"))).toEqual([])
  expect(await asksOf(() => click("/stocks?chip=linked"))).toEqual([])
  expect(title()).toBe("/stocks?chip=linked")
  expect(await asksOf(refresh)).toEqual(["/stocks?chip=linked"])
})

test("a hover over another page's link leaves the kept answer alone", async () => {
  await open("/stocks")
  expect(await asksOf(() => hover("The other page"))).toEqual(["/harbor"])
  expect(await asksOf(() => click("/stocks?chip=1"))).toEqual([])
  expect(title()).toBe("/stocks?chip=1")
})

test("the answer to a hover's own ask isn't kept", async () => {
  await open("/stocks")
  await wait(MINUTE)
  expect(await asksOf(() => hover("The chip"))).toEqual(["/stocks?chip=linked"])
  expect(await asksOf(() => go("/stocks?chip=linked"))).toEqual([
    "/stocks?chip=linked",
  ])
})

test("once the account changed, the next chip asks", async () => {
  await open("/stocks")
  gate.account = "budi"
  await act(() => Effect.runPromise(accountChanged(router)))
  expect(await asksOf(() => go("/stocks?chip=1"))).toEqual(["/stocks?chip=1"])
  expect(viewer()).toBe("budi")
  // The new account's own answer is kept as any other.
  expect(await asksOf(() => click("/stocks?chip=2"))).toEqual([])
})

test("an answer asked for before the account changed isn't kept", async () => {
  await open("/stocks")
  await act(async () => void router.invalidate())
  await act(() => Effect.runPromise(accountChanged(router)))
  gate.account = "budi"
  await wait(GATE_MS)
  expect(await asksOf(() => go("/stocks?chip=1"))).toEqual(["/stocks?chip=1"])
  expect(viewer()).toBe("budi")
})

test("of two navigations at once, the newer one's answer is kept", async () => {
  await open("/stocks")
  await wait(MINUTE)
  gate.takes = 3 * GATE_MS
  await click("/stocks?chip=1")
  gate.account = "budi"
  gate.takes = GATE_MS
  await go("/stocks?chip=2")
  // The older one answers last.
  await wait(3 * GATE_MS)
  expect(await asksOf(() => click("/stocks?chip=3"))).toEqual([])
  expect(viewer()).toBe("budi")
})

// How often the page at `href` was read.
const readsOf = (href: string) => loads.filter((each) => each === href).length

test("a click uses what its hover read, and still asks the gate", async () => {
  await open("/stocks")
  await hover("The other page")
  expect(await asksOf(() => go("/harbor"))).toEqual(["/harbor"])
  expect(title()).toBe("/harbor")
  expect(readsOf("/harbor")).toBe(1)
})

test("a click 30 seconds after its hover's read reads the page again", async () => {
  await open("/stocks")
  await hover("The other page")
  await wait(30_000)
  await go("/harbor")
  expect(readsOf("/harbor")).toBe(2)
})

test.each([
  ["/admin", "The admin page"],
  ["/account", "The account page"],
])("a click on %s reads it again, hovered or not", async (href, name) => {
  await open("/stocks")
  await hover(name)
  expect(readsOf(href)).toBe(1)
  await go(href)
  expect(title()).toBe(href)
  expect(readsOf(href)).toBe(2)
})

test("a member's own action has the next click read again what a hover read", async () => {
  await open("/stocks")
  await hover("The other page")
  // As each action's section does once the server has answered.
  await refresh()
  await go("/harbor")
  expect(readsOf("/harbor")).toBe(2)
})

test("a member's own action has the next click read again what a hover is still reading", async () => {
  await open("/stocks")
  reads.takes = 1_000
  await hover("The other page")
  await refresh()
  await go("/harbor")
  expect(readsOf("/harbor")).toBe(2)
})

test("once the account changed, a click reads again what a hover read", async () => {
  await open("/stocks")
  await hover("The other page")
  gate.account = "budi"
  await act(() => Effect.runPromise(accountChanged(router)))
  await go("/harbor")
  expect(viewer()).toBe("budi")
  expect(readsOf("/harbor")).toBe(2)
})

test("a page the gate refuses at the click shows nothing of what its hover read", async () => {
  await open("/stocks")
  await hover("The other page")
  gate.refuses = true
  await go("/harbor")
  expect(title()).toBe("Refused")
})
