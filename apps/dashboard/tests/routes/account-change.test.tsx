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
  useLoaderData,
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
  // How often `/admin/users` was.
  accountLists: 0,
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
      allowed: { "own.delete": true },
      configAdmin: false,
    }
  },
}))
vi.mock("@/server/admin/accounts.functions", () => ({
  listAccountsFn: async () => {
    server.accountLists += 1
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
vi.mock("@/server/auth/turnstile.functions", () => ({
  turnstileSiteKeyFn: () => Promise.resolve("site key"),
}))
vi.mock("@/components/auth/turnstile", () => ({
  CAPTCHA_HEADER: "x-captcha-response",
  useTurnstile: () => ({ ref: () => {}, token: "passed", reset: () => {} }),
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
    signUp: {
      email: ({ email }: { email: string }) =>
        server.change(() => {
          server.session = email
        }),
    },
    // The delete link's token, spent.
    $fetch: () =>
      server.change(() => {
        server.session = null
      }),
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
  const { Route: Delete } = await import("@/routes/_app/delete-account")
  const { Route: SignIn } = await import("@/routes/sign-in")
  const { Route: SignUp } = await import("@/routes/sign-up")
  const { Route: Deleted } = await import("@/routes/account-deleted")
  const { accountPageFn } = await import("@/server/auth/account-page.functions")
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
  // A page that reads the account's own data for each chip, and shows it.
  const chips = createRoute({
    getParentRoute: () => app,
    path: "/chips",
    staticData: { feature: "stocks" },
    loaderDeps: ({ search }) => search,
    loader: ({ location }) => accountPageFn({ data: location.href }),
    component: function Chips() {
      const { email } = useLoaderData({ strict: false }) as { email: string }
      return <h1>Chips of {email}</h1>
    },
  })
  return {
    routeTree: root.addChildren([
      SignIn.update(under(root, "/sign-in", "/sign-in")),
      SignUp.update(under(root, "/sign-up", "/sign-up")),
      Deleted.update(under(root, "/account-deleted", "/account-deleted")),
      app.addChildren([
        Delete.update(under(app, "/delete-account", "/delete-account")),
        Home.update(under(app, "/", "/")),
        Account.update(under(app, "/account", "/account")),
        Users.update(under(app, "/admin/users", "/admin/users")),
        ocean,
        chips,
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

// Lets the gate answer and holds each read of `/account`, until the function
// it returns is called.
const holdReads = () => {
  let release = () => {}
  const held = new Promise<void>((done) => {
    release = done
  })
  server.reads = 0
  server.slow = () => (server.reads === 0 ? Promise.resolve() : held)
  return () => {
    server.slow = quick
    release()
  }
}

const signOut = async (name: string) => {
  await click("button", `Account menu for ${name}`)
  await click('[role="menuitem"]', "Sign out")
}
const fill = (fields: Readonly<Record<string, string>>) => {
  for (const [name, value] of Object.entries(fields))
    document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!.value =
      value
}
const signIn = async (email: string) => {
  fill({ email, password: "a passphrase" })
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
  server.accountLists = 0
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

test("the page a sign-in returns to shows nothing of the account before", async () => {
  await open("/account", AYU)
  await go("/market-ocean")
  server.session = null
  await go("/account")
  expect(router.state.location.href).toBe("/sign-in?redirect=%2Faccount")
  expect(await accountsShownBy(() => signIn(BUDI))).toEqual([BUDI])
  expect(router.state.location.pathname).toBe("/account")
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
  const answer = holdReads()
  void router.preloadRoute({ to: "/account" })
  await settle()
  expect(server.reads).toBe(1)
  await signOut(AYU)
  answer()
  await settle()
  server.session = BUDI
  expect(await accountsShownBy(() => go("/account"))).toEqual([BUDI])
})

test("a page a hover had read when the account changed is read again at the click", async () => {
  await open("/market-ocean", AYU)
  await act(() => router.preloadRoute({ to: "/chips" } as never))
  expect(server.reads).toBe(1)
  await signOut(AYU)
  await signIn(BUDI)
  server.reads = 0
  const shown = await accountsShownBy(async () => {
    await act(() => router.navigate({ to: "/chips" } as never))
    await settle()
  })
  expect(text()).toContain(`Chips of ${BUDI}`)
  expect(shown).toEqual([BUDI])
  expect(server.reads).toBe(1)
})

test.each(["/account", "/admin/users"] as const)(
  "%s, hovered, is read again at the click",
  async (to) => {
    await open("/market-ocean", ADMIN)
    const readsOf = () =>
      to === "/account" ? server.reads : server.accountLists
    await act(() => router.preloadRoute({ to }))
    expect(readsOf()).toBe(1)
    await go(to)
    expect(readsOf()).toBe(2)
  }
)

test("a page the admin was opening when Viewing as started shows nothing of them", async () => {
  await open("/admin/users", ADMIN)
  const answer = holdReads()
  await act(async () => void router.navigate({ to: "/account" }))
  await settle()
  expect(server.reads).toBe(1)
  // `/admin/users` is still on screen.
  await impersonateBudi()
  answer()
  await settle()
  expect(router.state.location.pathname).toBe("/market-ocean")
  expect(await accountsShownBy(() => go("/account"))).toEqual([BUDI])
})

test("Stop on an impersonation that already ended leaves nothing of the member", async () => {
  await open("/admin/users", ADMIN)
  await impersonateBudi()
  await go("/account")
  server.session = null
  server.refuses = true
  await click("button", "Stop")
  expect(router.state.location.href).toBe("/sign-in?redirect=%2Faccount")
  server.session = AYU
  server.admin = null
  expect(await accountsShownBy(() => go("/account"))).toEqual([AYU])
})

test("after a sign-up, a page of the account before shows nothing of it", async () => {
  await open("/account", AYU)
  server.session = null
  await go("/market-ocean")
  await click("a", "Create an account")
  fill({ name: "Budi", email: BUDI, password: "a passphrase" })
  await click('button[type="submit"]', "Create account")
  expect(text()).toContain("Check your inbox")
  expect(await accountsShownBy(() => go("/account"))).toEqual([BUDI])
})

test("once an account is deleted, its pages show nothing of it", async () => {
  await open("/account", AYU)
  await act(() =>
    router.navigate({ to: "/delete-account", search: { token: "token" } })
  )
  await settle()
  await click("button", "Delete account")
  expect(router.state.location.pathname).toBe("/account-deleted")
  server.session = BUDI
  expect(await accountsShownBy(() => go("/account"))).toEqual([BUDI])
})

// Two chips, the second on the gate's kept answer alone.
const chips = async (path: string) => {
  for (const chip of ["1", "2"]) {
    server.gateAsks = 0
    await act(() => router.navigate({ href: `${path}?chip=${chip}` }))
    await settle()
  }
  expect(server.gateAsks).toBe(0)
}

test("after a chip, a session that ended elsewhere leaves the next account nothing of it", async () => {
  await open("/chips", AYU)
  await chips("/chips")
  server.session = null
  // The gate isn't asked, and the page's own read sends the tab to sign-in.
  server.gateAsks = 0
  await act(() => router.navigate({ href: "/chips?chip=3" }))
  await settle()
  expect(server.gateAsks).toBe(0)
  expect(router.state.location.pathname).toBe("/sign-in")
  expect(await accountsShownBy(() => signIn(BUDI))).toEqual([BUDI])
  expect(router.state.location.pathname).toBe("/chips")
  expect(server.gateAsks).toBe(1)
})

test("after a chip, a member page opened by Viewing as shows the banner", async () => {
  await open("/market-ocean", ADMIN)
  await chips("/market-ocean")
  await go("/admin/users")
  await impersonateBudi()
  expect(router.state.location.pathname).toBe("/market-ocean")
  expect(text()).toContain(`Viewing as ${BUDI}`)
  await chips("/market-ocean")
  expect(text()).toContain(`Viewing as ${BUDI}`)
})

test("a refused impersonation keeps the admin's page and what they read", async () => {
  await open("/account", ADMIN)
  await go("/admin/users")
  server.refuses = true
  server.gateAsks = 0
  await impersonateBudi()
  expect(router.state.location.pathname).toBe("/admin/users")
  expect(text()).toContain(`Couldn't impersonate ${BUDI}. Try again.`)
  expect(server.gateAsks).toBe(0)
  // Shown at once, before the server answers anew.
  const answer = holdReads()
  await act(async () => void router.navigate({ to: "/account" }))
  await settle()
  expect(text()).toContain("Display name")
  answer()
  await settle()
})

test("a change of account asks the gate once for each page it opens", async () => {
  await open("/account", AYU)
  await click("button", `Account menu for ${AYU}`)
  // Opening the menu points at its Account link, which asks as a hover does.
  server.gateAsks = 0
  await click('[role="menuitem"]', "Sign out")
  expect(server.gateAsks).toBe(0)
  await signIn(ADMIN)
  // Back to the page signed out from.
  expect(router.state.location.pathname).toBe("/account")
  expect(server.gateAsks).toBe(1)
  await go("/admin/users")
  server.gateAsks = 0
  await impersonateBudi()
  // `/` and the page it sends to.
  expect(server.gateAsks).toBe(2)
  server.gateAsks = 0
  await click("button", "Stop")
  expect(server.gateAsks).toBe(1)
})
