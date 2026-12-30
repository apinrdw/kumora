// @vitest-environment happy-dom
// Which of a browser's open Market Ocean tabs plays a Sweep alert, over the
// browser's Web Locks: each tab is the page's `useSelectedCodeDay`, fed the
// messages its viewer socket would bring.
import type * as Client from "@workspace/client"
import {
  StockCode,
  TradeNumber,
  WibDate,
  type AlertSide,
  type ViewerDown,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { useSelectedCodeDay } from "@/components/market-live/selected-code-day"

import { makeLocks } from "../web-locks"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

// What the browser's tabs played and told, in order.
const heard = vi.hoisted(() => ({
  sounds: [] as Array<string>,
  toasts: [] as Array<string>,
}))
vi.mock("@/components/market-live/sweep-alert-sound", async () => {
  const { sync } = (await import("effect")).Effect
  return {
    wakeSound: sync(() => undefined),
    sweepAlertSound: {
      play: (side: AlertSide) => sync(() => void heard.sounds.push(side)),
    },
  }
})
vi.mock("@/components/k/toast", async () => {
  const { sync } = (await import("effect")).Effect
  const show = (title: string) => sync(() => void heard.toasts.push(title))
  return { kToast: { success: show, error: show, info: show } }
})
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => () => Promise.resolve(),
}))
vi.mock("@workspace/client", async (importOriginal) => ({
  ...(await importOriginal<typeof Client>()),
  fetchBubbles: () => Effect.never,
}))

const TODAY = WibDate.make("2026-11-18")
const BBCA = StockCode.make("BBCA")
const AT = DateTime.makeUnsafe("2026-11-18T02:10:00Z")
const select = () => undefined

// A delta with a buy sweep alert and an eaten bid level.
const delta: ViewerDown = {
  _tag: "Delta",
  at: AT,
  tape: [],
  candles: [],
  sweepAlerts: [
    {
      code: BBCA,
      side: "buy",
      lots: 30,
      tradeNumbers: [TradeNumber.make("1")],
    },
  ],
  bookEvents: [
    {
      kind: "eaten",
      code: BBCA,
      at: AT,
      side: "bid",
      price: 9_000,
      lots: 50_000,
      orders: 12,
      share: 0.9,
    },
  ],
}

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))

const tabs: Array<() => void> = []

// A tab opened in front: the live page, or `day`'s recorded one.
const openTab = async (day?: WibDate) => {
  const held: { apply?: ReturnType<typeof useSelectedCodeDay>["apply"] } = {}
  function Page() {
    held.apply = useSelectedCodeDay({
      day,
      today: TODAY,
      selected: BBCA,
      select,
    }).apply
    return null
  }
  const root = createRoot(
    document.body.appendChild(document.createElement("div"))
  )
  act(() => root.render(<Page />))
  tabs.push(() => act(() => root.unmount()))
  await settle()
  return {
    // The sounds this tab plays for one sweep alert.
    hear: async () => {
      const before = heard.sounds.length
      act(() => held.apply!(delta, undefined))
      await settle()
      return heard.sounds.slice(before)
    },
  }
}

let locks = Effect.runSync(makeLocks)

beforeEach(() => {
  locks = Effect.runSync(makeLocks)
  Object.defineProperty(navigator, "locks", {
    value: locks,
    configurable: true,
  })
  // Every read of the page stays loading.
  vi.stubGlobal("fetch", () => new Promise(() => undefined))
  window.localStorage.setItem("kumora:market-live:speaker", "on")
  window.localStorage.setItem(
    "kumora:book-alerts:rules",
    JSON.stringify([
      {
        id: "rule",
        kinds: ["eaten"],
        scope: { _tag: "codes", codes: ["BBCA"] },
        minValue: 0,
      },
    ])
  )
})

afterEach(() => {
  for (const close of tabs.splice(0)) close()
  heard.sounds = []
  heard.toasts = []
  vi.unstubAllGlobals()
  window.localStorage.clear()
  document.body.innerHTML = ""
})

test("when the tab that plays crashes, the next one plays", async () => {
  const first = await openTab()
  const second = await openTab()
  expect(await first.hear(), "the tab behind stays silent").toEqual([])
  expect(await second.hear(), "the tab in front plays").toEqual(["buy"])
  Effect.runSync(locks.crash)
  await settle()
  expect(await first.hear(), "the tab left plays").toEqual(["buy"])
})

test("the tab whose window gains focus plays, and the one left behind stops", async () => {
  const first = await openTab()
  const second = await openTab()
  act(() => void window.dispatchEvent(new Event("focus")))
  await settle()
  expect(await first.hear()).toEqual(["buy"])
  expect(await second.hear()).toEqual([])
})

test("one page plays its sweep alert and tells its book alert, before and after a focus", async () => {
  const page = await openTab()
  expect(await page.hear()).toEqual(["buy"])
  expect(heard.toasts).toHaveLength(1)
  act(() => void window.dispatchEvent(new Event("focus")))
  await settle()
  // No cooldown, so the same event alerts again.
  window.localStorage.removeItem("kumora:book-alerts:limits")
  expect(await page.hear()).toEqual(["buy"])
  expect(heard.toasts).toHaveLength(2)
})

test("a recorded day's tab opened in front leaves the sound to the live one", async () => {
  const live = await openTab()
  const recorded = await openTab(WibDate.make("2026-11-17"))
  expect(await recorded.hear()).toEqual([])
  expect(await live.hear()).toEqual(["buy"])
})
