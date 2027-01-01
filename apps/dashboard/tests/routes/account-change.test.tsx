// @vitest-environment happy-dom
// What the pages show after the account of this browser changed: sign-out,
// sign-in, and Viewing as started and stopped. The app's own router, layout,
// Shell, sign-in page, `/account` and `/admin/users`, clicked as a visitor
// clicks them, over a server that answers for whoever is signed in.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  Outlet,
  redirect,
  RouterProvider,
} from "@tanstack/react-router"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { getRouter } from "@/router"

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
HTMLElement.prototype.showPopover = function () {}
HTMLElement.prototype.hidePopover = function () {}
Element.prototype.getAnimations = () => []
Element.prototype.scrollIntoView = function () {}

const AYU = "ayu@example.com"
const BUDI = "budi@example.com"
const ADMIN = "admin@example.com"

const server = vi.hoisted(() => ({
  // A change of account, which the server makes unless it refuses it.
  change(make: () => void) {
    if (server.refuses) return Promise.resolve({ error: { status: 500 } })
    make()
    return Promise.resolve({ error: null })
  },
  // Whose session the browser's cookie is, and the admin viewing as them.
  session: null as string | null,
  admin: null as string | null,
  refuses: false,
  gateAsks: 0,
  // How often `/account` was read.
  reads: 0,
  // Every answer waits for this, so that a test can hold one.
  slow: (): Promise<void> => new Promise((done) => setTimeout(done, 5)),
}))
const quick = server.slow

// As the server does, the account is read before the answer travels.
const signedIn = async (href: string) => {
  const email = server.session
  await server.slow()
  if (email === null)
    throw redirect({ href: `/sign-in?redirect=${encodeURIComponent(href)}` })
  return email
}

vi.mock("@/server/auth/gate.functions", () => ({
  gatePageFn: async ({ data }: { data: { href: string; feature: string } }) => {
    server.gateAsks += 1
    const impersonating = server.admin !== null
    const email = await signedIn(data.href)
    const viewer = {
      name: email,
      email,
      features: ["market-live", "account"],
      impersonating,
    }
    return data.feature === "admin" && email !== ADMIN
      ? { _tag: "NotFound", viewer }
      : { _tag: "Allowed", viewer }
  },
}))
vi.mock("@/server/auth/account-page.functions", () => ({
  accountPageFn: async ({ data }: { data: string }) => {
    server.reads += 1
    const email = await signedIn(data)
    return {
      email,
      name: email,
      role: "member",
      signInMethods: [],
      sessions: [],
      allowed: {},
      configAdmin: false,
    }
  },
}))
vi.mock("@/server/admin/accounts.functions", () => ({
  listAccountsFn: async () => {
    await signedIn("/admin/users")
    const row = {
      id: BUDI,
      email: BUDI,
      name: "Budi",
      role: "member",
      status: "active",
      methods: [],
      sessions: 0,
      createdAt: "2026-11-25T03:00:00.000Z",
      lastActiveAt: null,
      allowed: { "admin.impersonate": true },
    }
    return { total: 1, rows: [row] }
  },
}))
vi.mock("@/server/auth/google.functions", () => ({
  googleSignInFn: () => Promise.resolve(false),
}))
vi.mock("@/server/stocks/stocks.functions", () => ({
  stockListFn: () => new Promise(() => {}),
}))

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    signOut: () =>
      server.change(() => {
        server.session = null
      }),
    signIn: {
      email: ({ email }: { email: string }) =>
        server.change(() => {
          server.session = email
        }),
    },
    admin: {
      impersonateUser: ({ userId }: { userId: string }) =>
        server.change(() => {
          server.admin = server.session
          server.session = userId
        }),
      stopImpersonating: () =>
        server.change(() => {
          server.session = server.admin
          server.admin = null
        }),
    },
  },
}))

// The routes these tests open, nested as the generated tree nests them.
vi.mock("@/routeTree.gen", async () => {
  const { Route: App } = await import("@/routes/_app")
  const { Route: Home } = await import("@/routes/_app/index")
  const { Route: Account } = await import("@/routes/_app/account")
  const { Route: Users } = await import("@/routes/_app/admin/users")
  const { Route: SignIn } = await import("@/routes/sign-in")
  const root = createRootRoute({ component: Outlet })
  const under = (parent: unknown, id: string, path?: string) =>
    ({ id, path, getParentRoute: () => parent }) as never
  const app = App.update(under(root, "/_app"))
  const ocean = createRoute({
    getParentRoute: () => app,
    path: "/market-ocean",
    staticData: { feature: "market-live" },
    component: () => <h1>Market Ocean</h1>,
  })
  return {
    routeTree: root.addChildren([
      SignIn.update(under(root, "/sign-in", "/sign-in")),
      app.addChildren([
        Home.update(under(app, "/", "/")),
        Account.update(under(app, "/account", "/account")),
        Users.update(under(app, "/admin/users", "/admin/users")),
        ocean,
      ]),
    ]),
  }
})

let root: Root
let box: HTMLElement
let router: ReturnType<typeof getRouter>
// Every state the document draws, so a page shown for one frame is here too.
let frames: Array<string>

const text = () =>
  [document.body, ...document.querySelectorAll("input")]
    .map((node) =>
      node instanceof HTMLInputElement ? node.value : node.textContent
    )
    .join(" ")
const observer = new MutationObserver(() => frames.push(text()))

const settle = (ms = 60) =>
  act(() => new Promise<void>((done) => setTimeout(done, ms)))

const open = async (url: string, as: string | null) => {
  server.session = as
  router = getRouter()
  router.update({ history: createMemoryHistory({ initialEntries: [url] }) })
  box = document.body.appendChild(document.createElement("div"))
  root = createRoot(box)
  await act(() => router.load())
  await act(async () => root.render(<RouterProvider router={router} />))
  await settle()
}

const find = (selector: string, name: string) => {
  const found = [...document.querySelectorAll<HTMLElement>(selector)].find(
    (each) =>
      (each.getAttribute("aria-label") ?? each.textContent).includes(name)
  )
  if (!found) throw new Error(`No ${selector} "${name}" in: ${text()}`)
  return found
}
const click = async (selector: string, name: string) => {
  await act(async () => find(selector, name).click())
  await settle()
}
const go = async (to: "/account" | "/market-ocean" | "/admin/users") => {
  await act(() => router.navigate({ to }))
  await settle()
}

const signOut = async (name: string) => {
  await click("button", `Account menu for ${name}`)
  await click('[role="menuitem"]', "Sign out")
}
const signIn = async (email: string) => {
  const set = (name: string, value: string) => {
    document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!.value =
      value
  }
  set("email", email)
  set("password", "a passphrase")
  await click('button[type="submit"]', "Sign in")
}
const impersonateBudi = async () => {
  await click("button", `Actions for ${BUDI}`)
  await click('[role="menuitem"]', "Impersonate")
}

// Opens a page, and says whose data it showed on the way there.
const accountsShownBy = async (visit: () => Promise<void>) => {
  frames = []
  await visit()
  frames.push(text())
  return [AYU, BUDI, ADMIN].filter((email) =>
    frames.some((frame) => frame.includes(email))
  )
}

beforeEach(() => {
  frames = []
  server.admin = null
  server.refuses = false
  server.gateAsks = 0
  server.reads = 0
  server.slow = quick
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  })
})

afterEach(async () => {
  observer.disconnect()
  await act<void>(() => root.unmount())
  document.body.replaceChildren()
})

test("after a sign-out, the page left shows nothing of its account", async () => {
  await open("/account", AYU)
  await signOut(AYU)
  expect(router.state.location.href).toBe("/sign-in?redirect=%2Faccount")
  // Another tab signs in, so this one's sign-in form changes nothing here.
  server.session = BUDI
  expect(await accountsShownBy(() => go("/account"))).toEqual([BUDI])
})

test("after a sign-in, a page of the account before shows nothing of it", async () => {
  await open("/account", AYU)
  // The session ends elsewhere, and the gate sends the next page to sign-in.
  server.session = null
  await go("/market-ocean")
  expect(router.state.location.pathname).toBe("/sign-in")
  await signIn(BUDI)
  expect(router.state.location.pathname).toBe("/market-ocean")
  expect(await accountsShownBy(() => go("/account"))).toEqual([BUDI])
})

test("once Viewing as starts, no page shows the admin's own data", async () => {
  await open("/account", ADMIN)
  await go("/admin/users")
  await impersonateBudi()
  expect(router.state.location.pathname).toBe("/market-ocean")
  expect(await accountsShownBy(() => go("/account"))).toEqual([BUDI])
})

test("once Viewing as stops, no page shows the member's data", async () => {
  await open("/admin/users", ADMIN)
  await impersonateBudi()
  await go("/account")
  await click("button", "Stop")
  expect(router.state.location.pathname).toBe("/admin/users")
  expect(await accountsShownBy(() => go("/account"))).toEqual([ADMIN])
})

test("a page a hover was still reading when the account changed shows nothing of it", async () => {
  await open("/market-ocean", AYU)
  let answer = () => {}
  const held = new Promise<void>((done) => {
    answer = done
  })
  // The gate's answer is in, and the page's read is on its way.
  server.slow = () => (server.reads === 0 ? Promise.resolve() : held)
  void router.preloadRoute({ to: "/account" })
  await settle()
  expect(server.reads).toBe(1)
  await signOut(AYU)
  server.slow = quick
  answer()
  await settle()
  server.session = BUDI
  expect(await accountsShownBy(() => go("/account"))).toEqual([BUDI])
})
