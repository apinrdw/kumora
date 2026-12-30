// @vitest-environment happy-dom
// The Broker inventory tab as the Stock page mounts it, the pointer over a
// plot whose day `d` is 10 px wide: what a move redraws, and what the Broker
// summary reads from it.
import {
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router"
import { StockCode } from "@workspace/relay"
import { Effect } from "effect"
import { act, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { BrokerInventory } from "@/components/stocks/broker-inventory"
import type { BrokerInventoryChart } from "@/components/stocks/broker-inventory-chart"
import { netCell } from "@/components/stocks/broker-summary"
import type * as Summary from "@/components/stocks/broker-summary"
import { useDayPointer } from "@/components/stocks/inventory-pointer"
import { brokerSummary, type DaySpan } from "@/lib/broker-inventory"
import { BrokerPair, type Chip, type Lens } from "@/lib/inventory-view"
import type { BrokerInventoryRead } from "@/server/broker-totals/inventory"

import { seededRead } from "../../support/inventory-read"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

// How often the Broker summary was drawn.
const drawn = vi.hoisted(() => ({ summary: 0 }))

vi.mock("@/components/stocks/broker-summary", async (importOriginal) => {
  const actual = await importOriginal<typeof Summary>()
  return {
    ...actual,
    BrokerSummary: (props: ComponentProps<typeof actual.BrokerSummary>) => {
      drawn.summary++
      return actual.BrokerSummary(props)
    },
  }
})

// The real pointer over a plain box: happy-dom has no canvas to draw on.
vi.mock("@/components/stocks/broker-inventory-canvas", () => ({
  default: function Plot({
    days,
    onHover,
    onPin,
    onSelect,
    onPrice,
  }: ComponentProps<typeof BrokerInventoryChart> & {
    onPrice: (price: string | undefined) => void
  }) {
    const { handlers } = useDayPointer({
      geometry: () => ({
        dayAt: (x) => Math.min(Math.floor(x / 10), days.length - 1),
        priceAt: (y) => String(y),
        candleAt: () => undefined,
        areaAt: () => "plot",
        panBy: () => undefined,
        fit: () => undefined,
      }),
      onHover,
      onPin,
      onSelect,
      onCandle: () => undefined,
      onPrice,
    })
    return <div data-plot="" {...handlers} />
  },
}))

type Props = ComponentProps<typeof BrokerInventory>

const LOTS: Lens = { measure: "lots", investor: "all" }
const LENSES = (["lots", "value"] as const).flatMap((measure) =>
  (["all", "foreign", "domestic"] as const).map((investor): Lens => ({
    measure,
    investor,
  }))
)
const TOP: ReadonlyArray<Chip> = ["buy", "sell"]

let root: Root
let container: HTMLElement
beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

// Mounts the tab, and gives a way to change its props as the page does.
const mount = async (props: Partial<Props> = {}) => {
  const router = createRouter({ routeTree: createRootRoute() })
  const nothing = () => undefined
  let shown: Props = {
    code: StockCode.make("BBCA"),
    read: seededRead(),
    window: { range: "3M" },
    lens: LOTS,
    chips: TOP,
    selection: undefined,
    onWindow: nothing,
    onLens: nothing,
    onChips: nothing,
    onSelection: nothing,
    order: {
      sort: undefined,
      onSort: nothing,
      segment: "all",
      onSegment: nothing,
    },
    scale: "own",
    onScale: nothing,
    ...props,
  }
  const show = async (change: Partial<Props>) => {
    shown = { ...shown, ...change }
    await act(async () =>
      root.render(
        <RouterContextProvider router={router}>
          <BrokerInventory {...shown} />
        </RouterContextProvider>
      )
    )
  }
  await show({})
  await vi.waitFor(() => plot())
  return show
}

const find = (selector: string) => {
  const found = container.querySelector(selector)
  if (found === null) throw new Error(`no ${selector}`)
  return found
}
const plot = () => find("[data-plot]")

const fire = (at: Element, type: string, x = 0, y = 0) =>
  act(() => {
    at.dispatchEvent(
      new PointerEvent(type, { bubbles: true, clientX: x, clientY: y })
    )
  })
const move = (x: number, y = 0) => fire(plot(), "pointermove", x, y)

// How many times the Broker summary is drawn by `change`.
const drawsOf = async (change: () => unknown) => {
  const before = drawn.summary
  await change()
  return drawn.summary - before
}

const heading = () => find("#broker-summary").nextElementSibling?.textContent

// One column of the Broker summary, by each row's broker and type.
const column = (label: string) => {
  const at = [...container.querySelectorAll("thead th")].findIndex(
    (head) => head.textContent === label
  )
  expect(at).toBeGreaterThan(0)
  return Object.fromEntries(
    [...container.querySelectorAll("tbody tr")].map((row) => [
      row.querySelector("th")?.textContent,
      row.children[at]?.textContent,
    ])
  )
}

// Each broker's net over `span`'s days, as the summary writes them.
const netsOver = (read: BrokerInventoryRead, lens: Lens, span: DaySpan) =>
  new Map(
    Effect.runSync(brokerSummary(read, lens, span)).map((row) => [
      `${row.broker}[${row.investorType}]`,
      Effect.runSync(netCell(row.net, lens.measure)),
    ])
  )

describe("the pointer over the Broker inventory chart", () => {
  test("a move within the same day redraws neither the Broker summary nor the candles' links", async () => {
    let candlesRead = 0
    const read = seededRead()
    const { high } = read.candles
    Object.defineProperty(read.candles, "high", {
      get: () => {
        candlesRead++
        return high
      },
    })
    await mount({ read })
    expect(await drawsOf(() => move(71, 1))).toBe(1)

    const before = candlesRead
    expect(
      await drawsOf(() => {
        move(73, 1)
        move(78, 40)
      })
    ).toBe(0)
    expect(candlesRead).toBe(before)
    // The crosshair's price still follows it.
    expect(container.textContent).toContain("Crosshair price: 40")
  })

  test("a move to another day redraws the Broker summary once, over that day", async () => {
    await mount()
    move(71)
    expect(heading()).toBe("Thu, Oct 8")
    expect(await drawsOf(() => move(81))).toBe(1)
    expect(heading()).toBe("Fri, Oct 9")
  })

  test("the pointer on a Broker summary row, for its Avg lines, doesn't redraw the summary", async () => {
    await mount()
    const row = find("tbody tr:last-child")
    expect(await drawsOf(() => fire(row, "pointerover"))).toBe(0)
    expect(
      find('ul[aria-label="Avg lines"]').childElementCount
    ).toBeGreaterThan(0)
  })

  test("Running net is each row's net from the range's start through the day, or a dash before its first trade, on every day under every filter", async () => {
    const read = seededRead()
    // A pair of one investor type is still plotted under the other's filter.
    const show = await mount({ read, chips: [...TOP, BrokerPair.make("AA.F")] })
    let dashes = 0
    for (const lens of LENSES) {
      await show({ lens })
      for (let day = 0; day < read.days.length; day++) {
        move(day * 10)
        const through = netsOver(read, lens, [0, day])
        const shown = Object.entries(column("Running net"))
        expect(shown.length).toBeGreaterThanOrEqual(12)
        for (const [name, text] of shown) {
          expect(text).toBe(through.get(name) ?? "–")
          if (text === "–") dashes++
        }
      }
    }
    expect(dashes).toBeGreaterThan(0)
  })
})

describe("the pointer standing still on a day", () => {
  test("the Broker summary follows the investor, the measure and the plotted brokers", async () => {
    const read = seededRead()
    const show = await mount({ read })
    move(200)
    const all = column("Net lots")
    await show({ lens: { measure: "lots", investor: "foreign" } })
    expect(Object.keys(column("Net lots")).length).toBeLessThan(
      Object.keys(all).length
    )
    await show({ lens: { measure: "value", investor: "all" } })
    expect(Object.values(column("Net value")).join()).toContain("Rp")
    expect(heading()).toBe("Wed, Oct 21")

    const pinned = () =>
      [...container.querySelectorAll('[aria-label^="Stop plotting"]')].map(
        (stop) => stop.getAttribute("aria-label")
      )
    await show({ chips: [BrokerPair.make("CC.D")] })
    expect(pinned()).toStrictEqual(["Stop plotting CC [D]"])
    await show({ chips: [BrokerPair.make("DD.F")] })
    expect(pinned()).toStrictEqual(["Stop plotting DD [F]"])
  })

  test("a new read shows its own range, then its own day once the pointer moves on that day", async () => {
    const show = await mount()
    move(200)
    const before = column("Net lots")
    const read = seededRead(2)
    await show({ read })
    // The day was the old read's: the summary reads the new range.
    expect(heading()).not.toBe("Wed, Oct 21")
    const range = column("Net lots")
    expect(range).not.toStrictEqual(before)
    // The same day by its index, in the new read.
    move(201)
    expect(heading()).toBe("Wed, Oct 21")
    const day = netsOver(read, LOTS, [20, 20])
    for (const [name, text] of Object.entries(column("Net lots")))
      expect(text).toBe(day.get(name) ?? "–")
  })

  test("the Broker summary follows a drag selection once the pointer leaves", async () => {
    const show = await mount()
    move(200)
    await show({ selection: [2, 4] })
    expect(heading()).toBe("Wed, Oct 21")
    fire(plot(), "pointerout")
    expect(heading()).toBe("Oct 3 – Oct 5")
    move(200)
    expect(heading()).toBe("Wed, Oct 21")
  })
})
