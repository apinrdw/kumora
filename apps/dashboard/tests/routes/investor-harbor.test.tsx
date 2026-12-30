// @vitest-environment happy-dom
// The Investor Harbor route's own wiring, its read and search list faked: the
// loader's redirect of a holder focus the read took under another key and of
// a URL naming a day, and the search list's day.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { StockCode, WibDate } from "@workspace/relay"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, test, vi } from "vitest"

import type { InvestorHarborPageProps } from "@/components/investor-harbor/investor-harbor"
import { HolderKey, type InvestorHarborQuery } from "@/domain/holdings"
import { Route } from "@/routes/_app/investor-harbor"
import type { InvestorHarborRead } from "@/server/holdings/investor-harbor-schema"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mocks = vi.hoisted(() => ({
  read: vi.fn<(request: { data: InvestorHarborQuery }) => Promise<unknown>>(),
  list: vi.fn<(request: { data: { day?: string } }) => Promise<unknown>>(),
  // What the page was last rendered with.
  page: undefined as InvestorHarborPageProps | undefined,
}))

vi.mock("@/server/stocks/stocks.functions", () => ({
  investorHarborFn: (request: { data: InvestorHarborQuery }) =>
    mocks.read(request),
  investorHarborSearchListFn: (request: { data: { day?: string } }) =>
    mocks.list(request),
}))
// The page itself has its own tests.
vi.mock("@/components/investor-harbor/investor-harbor", () => ({
  InvestorHarborPage: (props: InvestorHarborPageProps) => {
    mocks.page = props
    return null
  },
}))

afterEach(() => {
  mocks.read.mockReset()
  mocks.list.mockReset()
})

const DAY = WibDate.make("2026-11-20")
const MANUNGGAL = HolderKey.make("DEVELOPMENT MANUNGGAL PRIME")
const ALIAS = HolderKey.make("DEVELOPMENT HOLDINGS LTD MANUNGGAL PRIME")

// The read of a holder focus on `key` as of DAY, holding nothing.
const holderRead = (key: HolderKey): InvestorHarborRead => ({
  day: DAY,
  month: WibDate.make("2026-10-30"),
  focus: { kind: "holder", key, name: undefined },
  links: [],
  hops: [],
  custodians: [],
  issuers: [],
  closes: [],
  splits: [],
  offList: [],
  offListCut: false,
  registerReport: undefined,
  owners: [],
  reported: [],
  reportedCut: false,
  undrawnRows: [],
  unreadReport: undefined,
})

// A focus read as asked.
const focusOf = ({ focus }: InvestorHarborQuery): InvestorHarborRead["focus"] =>
  focus?.kind === "stock"
    ? { ...focus, issuerName: undefined }
    : focus?.kind === "holder"
      ? { ...focus, name: undefined }
      : undefined

// The route under the app's pathless layout, as routeTree.gen.ts nests it,
// opened at `url`.
async function open(url: string) {
  const root = createRootRoute({ component: Outlet })
  const app = createRoute({
    getParentRoute: () => root,
    id: "_app",
    component: Outlet,
  })
  const investorHarbor = Route.update({
    id: "/investor-harbor",
    path: "/investor-harbor",
    getParentRoute: () => app,
  } as Parameters<typeof Route.update>[0])
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([investorHarbor])]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  const dom = createRoot(document.createElement("div"))
  await act(() => router.load())
  await act(async () => dom.render(<RouterProvider router={router} />))
  // The search list's load and the runtime's fiber settle.
  await act(() => new Promise((settled) => setTimeout(settled, 50)))
  return { router, close: () => act(() => dom.unmount()) }
}

test("opens a holder focus the read took under another key on that key, in place", async () => {
  // ASRI's later Manunggal blocks repeat its first under another name: the
  // read of that name's key is Manunggal's.
  mocks.read.mockImplementation(() => Promise.resolve(holderRead(MANUNGGAL)))
  mocks.list.mockResolvedValue({ stocks: [], holders: [], owners: [] })
  const { router, close } = await open(
    `/investor-harbor?holder=${encodeURIComponent(ALIAS)}`
  )
  expect(router.state.location.search).toEqual({ holder: MANUNGGAL })
  expect(
    mocks.read.mock.calls.map(([{ data }]) =>
      data.focus?.kind === "holder" ? data.focus.key : undefined
    )
  ).toEqual([ALIAS, MANUNGGAL])
  expect(router.history.length).toBe(1)
  close()
})

test("opens BBCA for a URL naming no focus, without its day, in place", async () => {
  mocks.read.mockImplementation(() => Promise.resolve(holderRead(MANUNGGAL)))
  mocks.list.mockResolvedValue({ stocks: [], holders: [], owners: [] })
  const { router, close } = await open(`/investor-harbor?day=${DAY}`)
  expect(router.state.location.search).toEqual({ stock: "BBCA" })
  // Only BBCA's map is read: none with no focus.
  expect(mocks.read.mock.calls.map(([{ data }]) => data.focus)).toEqual([
    { kind: "stock", code: "BBCA" },
  ])
  expect(router.history.length).toBe(1)
  close()
})

test("opens the latest day's map for a URL naming another day, its focus and filters kept, in place", async () => {
  mocks.read.mockImplementation(({ data }) =>
    Promise.resolve({ ...holderRead(MANUNGGAL), focus: focusOf(data) })
  )
  mocks.list.mockResolvedValue({ stocks: [], holders: [], owners: [] })
  const { router, close } = await open(
    "/investor-harbor?stock=TRUE&day=2026-06-25&offList=hide"
  )
  expect(router.state.location.search).toEqual({
    stock: "TRUE",
    offList: "hide",
  })
  expect(router.state.location.href).toBe(
    "/investor-harbor?stock=TRUE&offList=hide"
  )
  expect(mocks.read.mock.calls.map(([{ data }]) => data)).toEqual([
    { focus: { kind: "stock", code: "TRUE" } },
  ])
  expect(router.history.length).toBe(1)
  close()
})

test("loads the search list as of the day the map was read as of", async () => {
  mocks.read.mockImplementation(() => Promise.resolve(holderRead(MANUNGGAL)))
  mocks.list.mockResolvedValue({ stocks: [], holders: [], owners: [] })
  const { close } = await open(
    `/investor-harbor?holder=${encodeURIComponent(MANUNGGAL)}`
  )
  expect(mocks.list.mock.calls.map(([{ data }]) => data.day)).toEqual([DAY])
  close()
})

test("opens a one-word owner's focus, and keeps it back and forward", async () => {
  const RUDY = HolderKey.make("RUDY")
  const TRUE = StockCode.make("TRUE")
  mocks.read.mockImplementation(({ data }) =>
    Promise.resolve({ ...holderRead(RUDY), focus: focusOf(data) })
  )
  mocks.list.mockResolvedValue({ stocks: [], holders: [], owners: [] })
  const { router, close } = await open("/investor-harbor?stock=TRUE")
  const step = (go: () => void) =>
    act(async () => {
      go()
      await new Promise((settled) => setTimeout(settled, 50))
    })
  const search = () => router.state.location.search
  await step(() => mocks.page?.onRefocus({ holder: RUDY, of: TRUE }))
  expect(search()).toEqual({ holder: RUDY, of: TRUE })
  expect(mocks.read.mock.calls.at(-1)?.[0].data).toEqual({
    focus: { kind: "holder", key: RUDY, of: TRUE },
  })
  await step(() => router.history.back())
  expect(search()).toEqual({ stock: TRUE })
  await step(() => router.history.forward())
  expect(search()).toEqual({ holder: RUDY, of: TRUE })
  // A holder focus from it has no stock.
  await step(() => mocks.page?.onRefocus({ holder: MANUNGGAL }))
  expect(search()).toEqual({ holder: MANUNGGAL })
  close()
})

test("opens a one-word owner the read took as a holder on the holder, in place", async () => {
  const RUDY = HolderKey.make("RUDY")
  mocks.read.mockImplementation(() => Promise.resolve(holderRead(RUDY)))
  mocks.list.mockResolvedValue({ stocks: [], holders: [], owners: [] })
  const { router, close } = await open("/investor-harbor?holder=RUDY&of=TRUE")
  expect(router.state.location.search).toEqual({ holder: RUDY })
  expect(router.history.length).toBe(1)
  close()
})

test("hides the owners in the URL, kept by a refocus, the Off list's filter beside it", async () => {
  mocks.read.mockImplementation(({ data }) =>
    Promise.resolve({ ...holderRead(MANUNGGAL), focus: focusOf(data) })
  )
  mocks.list.mockResolvedValue({ stocks: [], holders: [], owners: [] })
  const { router, close } = await open(
    "/investor-harbor?stock=TRUE&offList=hide"
  )
  const step = (go: () => void) =>
    act(async () => {
      go()
      await new Promise((settled) => setTimeout(settled, 50))
    })
  expect(mocks.page?.showOwners).toBe(true)
  await step(() => mocks.page?.onShowOwners(false))
  const hidden = { offList: "hide", owners: "hide" }
  expect(router.state.location.search).toEqual({ stock: "TRUE", ...hidden })
  expect(mocks.page?.showOwners).toBe(false)
  await step(() => mocks.page?.onRefocus({ holder: MANUNGGAL }))
  expect(router.state.location.search).toEqual({
    holder: MANUNGGAL,
    ...hidden,
  })
  await step(() => mocks.page?.onShowOwners(true))
  expect(router.state.location.search).toEqual({
    holder: MANUNGGAL,
    offList: "hide",
  })
  await step(() => router.history.go(-2))
  expect(mocks.page?.showOwners).toBe(false)
  await step(() => router.history.back())
  expect(mocks.page?.showOwners).toBe(true)
  close()
})
