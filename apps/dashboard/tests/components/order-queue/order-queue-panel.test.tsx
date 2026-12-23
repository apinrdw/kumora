// @vitest-environment happy-dom
// The Order queue panel (spec apinrdw/kumora#988, ticket #989): what a
// viewer sees of one level's Order queue, from what its loader answers.
import { OrderQueueTimedOut } from "@workspace/client"
import {
  BrokerCode,
  OrderQueueCursor,
  StockCode,
  type OrderQueueAnswer,
  type QueueOrder,
} from "@workspace/relay"
import { DateTime, Deferred, Effect, Option } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, expect, test } from "vitest"

import {
  OrderQueuePanel,
  type OrderQueueLevel,
  type OrderQueueLoad,
} from "@/components/order-queue/order-queue-panel"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
// What happy-dom lacks of a popup's browser APIs.
HTMLElement.prototype.showPopover = function () {}
HTMLElement.prototype.hidePopover = function () {}
Element.prototype.getAnimations = () => []
Element.prototype.scrollIntoView = function () {}
Element.prototype.checkVisibility = () => true

const SINI = StockCode.make("SINI")

let root: Root | undefined

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.innerHTML = ""
})

const order = (
  queue: number,
  status: QueueOrder["status"],
  open: number,
  lot: number
): QueueOrder => ({
  orderNumber: OrderQueueCursor.make(`2026121700000${queue}`),
  orderId: `${100 + queue}`,
  queue,
  // 08:59:00 WIB plus a minute a place.
  time: DateTime.makeUnsafe(
    Date.parse("2026-12-17T01:59:00Z") + queue * 60_000
  ),
  side: "buy",
  price: 7_800,
  status,
  open,
  lot,
  board: "RG",
})

// 09:30:01 WIB, the market open.
const fetched = (
  orders: ReadonlyArray<QueueOrder>,
  at = "2026-12-17T02:30:01Z",
  marketOpen = true
): OrderQueueAnswer => ({
  _tag: "Fetched",
  code: SINI,
  price: 7_800,
  fetchedAt: DateTime.makeUnsafe(at),
  marketOpen,
  orders,
})

const QUEUE = [
  order(1, "partial", 40, 57),
  order(2, "open", 1_200, 1_200),
  order(3, "withdrawn", 0, 30),
  order(4, "open", 10, 10),
]

// A loader whose answers the test gives one at a time, keeping each ask.
const loader = () => {
  const asked: Array<{ code: StockCode; price: number }> = []
  const answers: Array<
    Deferred.Deferred<Option.Option<OrderQueueAnswer>, unknown>
  > = []
  const load: OrderQueueLoad = (code, price) =>
    Effect.suspend(() => {
      asked.push({ code, price })
      const answer = Deferred.makeUnsafe<
        Option.Option<OrderQueueAnswer>,
        unknown
      >()
      answers.push(answer)
      return Deferred.await(answer)
    })
  // "fail": Stockbit refused the fetch, or it failed on the way; "late": the
  // day's wait for the page ran out.
  const settle = async (
    answer: Option.Option<OrderQueueAnswer> | "fail" | "late"
  ) => {
    const last = answers.at(-1)!
    await act(async () => {
      await Effect.runPromise(
        answer === "fail"
          ? Deferred.fail(last, new Error("502 Bad Gateway"))
          : answer === "late"
            ? Deferred.fail(last, new OrderQueueTimedOut())
            : Deferred.succeed(last, answer)
      )
    })
  }
  return { asked, load, settle }
}

const render = (
  load: OrderQueueLoad,
  level: OrderQueueLevel = { side: "bid", price: 7_800 },
  onClose = () => {},
  more: Pick<
    Parameters<typeof OrderQueuePanel>[0],
    "name" | "sideOf" | "onPrice"
  > = {}
) => {
  const host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  const show = (shown: OrderQueueLevel) =>
    act(() =>
      root!.render(
        <OrderQueuePanel
          code={SINI}
          level={shown}
          load={load}
          onClose={onClose}
          {...more}
        />
      )
    )
  show(level)
  return { host, show }
}

const headers = (host: HTMLElement) =>
  [...host.querySelectorAll("thead th")].map((cell) => cell.textContent)

const rows = (host: HTMLElement) =>
  [...host.querySelectorAll("tbody tr")].map((row) =>
    [...row.querySelectorAll("td")].map((cell) => cell.textContent)
  )

// Picks an option of the filter row's select named `label`.
const pick = async (label: string, option: string) => {
  const select = [
    ...document.querySelectorAll<HTMLButtonElement>('[role="combobox"]'),
  ].find((each) => each.labels[0]?.textContent === label)!
  await act(async () => select.click())
  const list = document.getElementById(select.getAttribute("aria-controls")!)!
  const item = [...list.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (each) => each.textContent === option
  )!
  await act(async () => item.click())
}

// What the filter row's select named `label` shows.
const selected = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="combobox"]')].find(
    (each) => each.labels[0]?.textContent === label
  )?.textContent

// Types `value` into the filter row's field named `label`.
const type = (label: string, value: string) =>
  act(() => {
    const input = [...document.querySelectorAll("input")].find(
      (each) => each.labels?.[0]?.textContent === label
    )!
    // The prototype's setter, so React sees the value change.
    Reflect.set(HTMLInputElement.prototype, "value", value, input)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })

const button = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll("button")].find(
    (each) =>
      each.getAttribute("aria-label") === name || each.textContent === name
  )

test("shows the level's orders first in line on top, in Stockbit's ten columns", async () => {
  const { asked, load, settle } = loader()
  const { host } = render(load)
  expect(asked).toEqual([{ code: SINI, price: 7_800 }])
  expect(host.textContent).toContain("Fetching from Stockbit")
  await settle(Option.some(fetched(QUEUE)))
  await pick("Status", "All")
  expect(headers(host)).toEqual([
    "Queue",
    "Time",
    "Action",
    "Price",
    "Status",
    "Open",
    "Lot",
    "Queue lot",
    "Board",
    "Order ID",
  ])
  // Queue lot: the open lots of the open orders ahead, a partly matched
  // order's open lots counted, a withdrawn one's not.
  expect(rows(host)).toEqual([
    [
      "1",
      "09:00:00",
      "Buy",
      "7,800",
      "Partial match",
      "40",
      "57",
      "0",
      "RG",
      "101",
    ],
    [
      "2",
      "09:01:00",
      "Buy",
      "7,800",
      "Open",
      "1,200",
      "1,200",
      "40",
      "RG",
      "102",
    ],
    [
      "3",
      "09:02:00",
      "Buy",
      "7,800",
      "Withdrawn",
      "0",
      "30",
      "1,240",
      "RG",
      "103",
    ],
    ["4", "09:03:00", "Buy", "7,800", "Open", "10", "10", "1,240", "RG", "104"],
  ])
  expect(host.textContent).toContain("Stockbit · fetched 09:30:01")
  expect(host.querySelector("section")?.getAttribute("aria-label")).toBe(
    "Order queue"
  )
})

test("after the close, a Broker column shows each order's broker code", async () => {
  const { load, settle } = loader()
  const { host } = render(load)
  const [first, second, third] = QUEUE
  await settle(
    Option.some(
      fetched(
        [
          { ...first!, broker: BrokerCode.make("YP") },
          { ...second!, broker: BrokerCode.make("CC") },
          // An order Stockbit sent no broker code for.
          third!,
        ],
        // 16:30:01 WIB.
        "2026-12-17T09:30:01Z",
        false
      )
    )
  )
  await pick("Status", "All")
  expect(headers(host)).toEqual([
    "Queue",
    "Time",
    "Action",
    "Price",
    "Status",
    "Open",
    "Lot",
    "Queue lot",
    "Board",
    "Order ID",
    "Broker",
  ])
  expect(rows(host).map((row) => [row[9], row[10]])).toEqual([
    ["101", "YP"],
    ["102", "CC"],
    ["103", "—"],
  ])
})

test("during the session, the Broker column is hidden", async () => {
  const { load, settle } = loader()
  const { host } = render(load)
  // Even were a broker code sent while the market is open.
  await settle(
    Option.some(fetched([{ ...QUEUE[1]!, broker: BrokerCode.make("YP") }]))
  )
  expect(headers(host)).not.toContain("Broker")
  expect(rows(host)[0]).toHaveLength(10)
})

// After the close: open orders with broker codes, the second without one.
const closedWithBrokers = () =>
  fetched(
    [
      { ...QUEUE[0]!, status: "open", broker: BrokerCode.make("YP") },
      QUEUE[1]!,
      { ...QUEUE[3]!, broker: BrokerCode.make("CC") },
    ],
    "2026-12-17T09:30:01Z",
    false
  )

test("sorts by Broker either way, orders without a code last", async () => {
  const { load, settle } = loader()
  const { host } = render(load)
  await settle(Option.some(closedWithBrokers()))
  sortBy(host, "Broker")
  expect(column(host, "Broker")).toEqual(["CC", "YP", "—"])
  sortBy(host, "Broker")
  expect(column(host, "Broker")).toEqual(["YP", "CC", "—"])
})

test("after the close, filters by broker code", async () => {
  const { load, settle } = loader()
  const { host } = render(load)
  await settle(Option.some(closedWithBrokers()))
  type("Broker", "cc")
  expect(column(host, "Order ID")).toEqual(["104"])
  type("Broker", "")
  expect(column(host, "Order ID")).toEqual(["101", "102", "104"])
})

test("during the session, there is no Broker filter", async () => {
  const { load, settle } = loader()
  render(load)
  await settle(Option.some(fetched(QUEUE)))
  const labels = [...document.querySelectorAll("label")].map(
    (each) => each.textContent
  )
  expect(labels).toContain("Order ID")
  expect(labels).not.toContain("Broker")
})

test("Refresh fetches the level again and shows the new fetch time", async () => {
  const { asked, load, settle } = loader()
  const { host } = render(load)
  await settle(Option.some(fetched(QUEUE)))
  act(() => button(host, "Refresh")!.click())
  expect(asked).toHaveLength(2)
  await settle(Option.some(fetched(QUEUE.slice(1), "2026-12-17T02:31:15Z")))
  expect(host.textContent).toContain("Stockbit · fetched 09:31:15")
  // Orders still in line, by default: the withdrawn order is filtered out.
  expect(rows(host)).toHaveLength(2)
})

test("another level switches the queue to it", async () => {
  const { asked, load, settle } = loader()
  const { host, show } = render(load)
  await settle(Option.some(fetched(QUEUE)))
  show({ side: "offer", price: 7_825 })
  expect(asked.at(-1)).toEqual({ code: SINI, price: 7_825 })
  expect(host.textContent).toContain("Offer 7,825")
  expect(rows(host)).toHaveLength(0)
})

test("says when Stockbit isn't connected, and since when", async () => {
  const { load, settle } = loader()
  const { host } = render(load)
  await settle(
    Option.some({
      _tag: "NotConnected",
      since: DateTime.makeUnsafe("2026-12-17T02:12:03Z"),
    })
  )
  expect(host.textContent).toContain(
    "Stockbit hasn't been connected since 09:12:03"
  )
  act(() => root?.unmount())

  const never = loader()
  const shown = render(never.load)
  await never.settle(Option.some({ _tag: "NotConnected" }))
  expect(shown.host.textContent).toContain("Not seen today")
})

test("a failed fetch says so and tries again", async () => {
  const { asked, load, settle } = loader()
  const { host } = render(load)
  await settle("fail")
  expect(host.textContent).toContain(
    "The Order queue didn't load: Stockbit refused it, or the relay couldn't fetch it."
  )
  expect(host.textContent).not.toContain("in time")
  act(() => button(host, "Try again")!.click())
  expect(asked).toHaveLength(2)
  await settle(Option.some(fetched(QUEUE)))
  expect(rows(host)).toHaveLength(3)
})

test("a fetch that ran out of time says so", async () => {
  const { load, settle } = loader()
  const { host } = render(load)
  await settle("late")
  expect(host.textContent).toContain(
    "The Order queue didn't load: Stockbit didn't answer in time."
  )
})

test("the header names the code's company", async () => {
  const { load, settle } = loader()
  const { host } = render(load, undefined, undefined, {
    name: "Sinar Mas Multiartha",
  })
  await settle(Option.some(fetched(QUEUE)))
  expect(host.querySelector("header")?.textContent).toContain(
    "SINISinar Mas Multiartha"
  )
})

test("an empty level says no orders are queued at its price", async () => {
  const { load, settle } = loader()
  const { host } = render(load)
  await settle(Option.some(fetched([])))
  expect(host.textContent).toContain("No orders at 7,800")
})

test("a day with no Order queue says it wasn't recorded", async () => {
  const { load, settle } = loader()
  const { host } = render(load)
  await settle(Option.none())
  expect(host.textContent).toContain("Not recorded")
})

// A whole level as the day answers it: every side, status and board, in
// queue order. Queue 1 to 8; an order's Queue lot counts the open and partly
// matched orders ahead of it in its own queue, its side on its board.
const LEVEL = [
  { ...order(1, "open", 50, 50), side: "sell" as const },
  order(2, "partial", 40, 57),
  { ...order(3, "open", 300, 300), board: "NG" as const },
  order(4, "matched", 0, 20),
  order(5, "open", 1_200, 1_200),
  order(6, "withdrawn", 0, 30),
  order(7, "amended", 0, 15),
  order(8, "open", 10, 10),
]

const column = (host: HTMLElement, name: string) => {
  const at = headers(host).indexOf(name)
  return rows(host).map((cells) => cells[at])
}

test("opens on the clicked level's side, its open and partly matched orders and the Regular board", async () => {
  const { load, settle } = loader()
  const offer = render(load, { side: "offer", price: 7_800 })
  await settle(Option.some(fetched(LEVEL)))
  expect(column(offer.host, "Queue")).toEqual(["1"])
  act(() => root?.unmount())

  const bid = loader()
  const { host } = render(bid.load)
  await bid.settle(Option.some(fetched(LEVEL)))
  // Every order still in line: open, or partly matched with lots left.
  expect(column(host, "Queue")).toEqual(["2", "5", "8"])
  expect(column(host, "Queue lot")).toEqual(["0", "40", "1,240"])
  expect(selected("Status")).toBe("Open + Partial match")
})

test.each<[string, ReadonlyArray<readonly [string, string]>, Array<string>]>([
  ["Side", [["Side", "All"]], ["1", "2", "5", "8"]],
  ["Board", [["Board", "All"]], ["2", "3", "5", "8"]],
  [
    "Board, one",
    [
      ["Side", "All"],
      ["Board", "Negotiated"],
    ],
    ["3"],
  ],
  // Open shows open orders; Partial match is a status of its own.
  ["Status, open", [["Status", "Open"]], ["5", "8"]],
  ["Status, partly matched", [["Status", "Partial match"]], ["2"]],
  [
    "Status, open and partly matched again",
    [
      ["Status", "All"],
      ["Status", "Open + Partial match"],
    ],
    ["2", "5", "8"],
  ],
  ["Status, matched", [["Status", "Matched"]], ["4"]],
  ["Status, withdrawn", [["Status", "Withdrawn"]], ["6"]],
  ["Status, amended", [["Status", "Amended"]], ["7"]],
  [
    "every filter opened",
    [
      ["Side", "All"],
      ["Status", "All"],
      ["Board", "All"],
    ],
    ["1", "2", "3", "4", "5", "6", "7", "8"],
  ],
])("%s narrows the rows shown", async (_, picks, queues) => {
  const { load, settle } = loader()
  const { host } = render(load)
  await settle(Option.some(fetched(LEVEL)))
  for (const [label, option] of picks) await pick(label, option)
  expect(column(host, "Queue")).toEqual(queues)
})

test("Order ID and entry time narrow the rows shown", async () => {
  const { load, settle } = loader()
  const { host } = render(load)
  await settle(Option.some(fetched(LEVEL)))
  for (const label of ["Side", "Status", "Board"]) await pick(label, "All")
  type("Order ID", "105")
  expect(column(host, "Queue")).toEqual(["5"])
  type("Order ID", " ")
  type("From", "09:02")
  expect(column(host, "Queue")).toEqual(["3", "4", "5", "6", "7", "8"])
  // To takes in its whole minute.
  type("To", "09:04")
  expect(column(host, "Time")).toEqual(["09:02:00", "09:03:00", "09:04:00"])
})

test("an empty result says no orders match at that price", async () => {
  const { load, settle } = loader()
  const { host } = render(load)
  await settle(Option.some(fetched(LEVEL)))
  type("Order ID", "999")
  expect(rows(host)).toHaveLength(0)
  expect(host.textContent).toContain("No orders match the filters at 7,800.")
})

// Sorts by the column headed `name`.
const sortBy = (host: HTMLElement, name: string) =>
  act(() =>
    [...host.querySelectorAll<HTMLButtonElement>("thead th button")]
      .find((each) => each.textContent === name)!
      .click()
  )

const sortedAs = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll("thead th")]
    .find((each) => each.textContent === name)
    ?.getAttribute("aria-sort")

// LEVEL with an amended order at its new price, every filter opened.
const everyOrder = async () => {
  const { load, settle } = loader()
  const { host } = render(load)
  await settle(
    Option.some(
      fetched(
        LEVEL.map((each) =>
          each.status === "amended" ? { ...each, price: 7_825 } : each
        )
      )
    )
  )
  for (const label of ["Side", "Status", "Board"]) await pick(label, "All")
  return host
}

test("opens sorted by queue, first in line on top", async () => {
  const host = await everyOrder()
  expect(sortedAs(host, "Queue")).toBe("ascending")
  expect(column(host, "Queue")).toEqual([
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
  ])
})

// Each column's order IDs sorted up, then down; ties keep queue order.
test.each<[string, Array<string>, Array<string>]>([
  [
    "Queue",
    ["1", "2", "3", "4", "5", "6", "7", "8"],
    ["8", "7", "6", "5", "4", "3", "2", "1"],
  ],
  [
    "Time",
    ["1", "2", "3", "4", "5", "6", "7", "8"],
    ["8", "7", "6", "5", "4", "3", "2", "1"],
  ],
  [
    "Action",
    ["2", "3", "4", "5", "6", "7", "8", "1"],
    ["1", "2", "3", "4", "5", "6", "7", "8"],
  ],
  [
    "Price",
    ["1", "2", "3", "4", "5", "6", "8", "7"],
    ["7", "1", "2", "3", "4", "5", "6", "8"],
  ],
  [
    "Status",
    ["7", "4", "1", "3", "5", "8", "2", "6"],
    ["6", "2", "1", "3", "5", "8", "4", "7"],
  ],
  [
    "Open",
    ["4", "6", "7", "8", "2", "1", "3", "5"],
    ["5", "3", "1", "2", "8", "4", "6", "7"],
  ],
  [
    "Lot",
    ["8", "7", "4", "6", "1", "2", "3", "5"],
    ["5", "3", "2", "1", "6", "4", "7", "8"],
  ],
  [
    "Queue lot",
    ["1", "2", "3", "4", "5", "6", "7", "8"],
    ["6", "7", "8", "4", "5", "1", "2", "3"],
  ],
  [
    "Board",
    ["3", "1", "2", "4", "5", "6", "7", "8"],
    ["1", "2", "4", "5", "6", "7", "8", "3"],
  ],
  [
    "Order ID",
    ["1", "2", "3", "4", "5", "6", "7", "8"],
    ["8", "7", "6", "5", "4", "3", "2", "1"],
  ],
])("%s sorts both ways", async (name, up, down) => {
  const host = await everyOrder()
  const ids = (queues: Array<string>) => queues.map((each) => `10${each}`)
  // Queue starts sorted up, so its first click turns it down.
  if (name === "Queue") sortBy(host, "Time")
  sortBy(host, name)
  expect(sortedAs(host, name)).toBe("ascending")
  expect(column(host, "Order ID")).toEqual(ids(up))
  sortBy(host, name)
  expect(sortedAs(host, name)).toBe("descending")
  expect(column(host, "Order ID")).toEqual(ids(down))
})

test("Queue and Queue lot show only under a queue or time sort", async () => {
  const host = await everyOrder()
  sortBy(host, "Lot")
  expect(headers(host)).toEqual([
    "Time",
    "Action",
    "Price",
    "Status",
    "Open",
    "Lot",
    "Board",
    "Order ID",
  ])
  sortBy(host, "Time")
  expect(headers(host)).toContain("Queue")
  expect(headers(host)).toContain("Queue lot")
})

test("Queue lot counts the open orders ahead in its own queue, whatever the filters show", async () => {
  const { load, settle } = loader()
  const { host } = render(load)
  await settle(Option.some(fetched(LEVEL)))
  // Ahead of 5 in the Regular board's buys: 2 (partly matched, 40); 1 is a
  // sell and 3 Negotiated, queues of their own.
  await pick("Status", "Partial match")
  expect(column(host, "Queue lot")).toEqual(["0"])
  await pick("Status", "Open")
  expect(column(host, "Queue lot")).toEqual(["40", "1,240"])
  sortBy(host, "Time")
  sortBy(host, "Time")
  expect(column(host, "Queue lot")).toEqual(["1,240", "40"])
  // Each queue counts its own: the sell first in its, the Negotiated buy
  // first in its.
  await pick("Side", "All")
  await pick("Board", "All")
  sortBy(host, "Queue")
  expect(column(host, "Queue")).toEqual(["1", "3", "5", "8"])
  expect(column(host, "Queue lot")).toEqual(["0", "0", "40", "1,240"])
})

// Each shown row's open-lot bar width.
const bars = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLElement>("tbody [data-bar]")].map(
    (each) => each.style.width
  )

const summary = (host: HTMLElement) =>
  host.querySelector('[aria-label="Order queue summary"]')?.textContent

test("the summary and the open-lot bars follow the rows shown", async () => {
  const { load, settle } = loader()
  const { host } = render(load)
  await settle(Option.some(fetched(LEVEL)))
  expect(summary(host)).toBe(
    "3 orders shown · 1,250 open lots · largest 1,200 lots"
  )
  // Each against the largest shown.
  expect(bars(host)).toEqual(["3.3%", "100%", "0.8%"])
  await pick("Status", "Open")
  expect(summary(host)).toBe(
    "2 orders shown · 1,210 open lots · largest 1,200 lots"
  )
  expect(bars(host)).toEqual(["100%", "0.8%"])
  await pick("Status", "Partial match")
  expect(summary(host)).toBe("1 order shown · 40 open lots · largest 40 lots")
  expect(bars(host)).toEqual(["100%"])
  await pick("Status", "Withdrawn")
  expect(summary(host)).toBe("1 order shown · 0 open lots · largest 0 lots")
  expect(bars(host)).toEqual(["0%"])
})

// Types `price` into Price and takes it with Enter.
const enterPrice = (host: HTMLElement, price: string) => {
  type("Price", price)
  act(() => {
    const input = [...host.querySelectorAll("input")].find(
      (each) => each.labels?.[0]?.textContent === "Price"
    )!
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
    )
  })
}

// The header's level: its text and its tone.
const headerLevel = (host: HTMLElement) => {
  const badge = host.querySelector<HTMLElement>("header [data-level]")!
  return {
    text: badge.textContent,
    tone: ["text-up", "text-down"].filter((tone) =>
      badge.classList.contains(tone)
    ),
  }
}

test("the header and the ladder follow an edited price to its side of the book, or none off it", async () => {
  const taken: Array<number> = []
  const { load, settle } = loader()
  const { host } = render(load, undefined, undefined, {
    sideOf: (price) => (price === 7_825 ? "offer" : undefined),
    onPrice: (price) => taken.push(price),
  })
  await settle(Option.some(fetched(LEVEL)))
  expect(headerLevel(host)).toEqual({ text: "Bid 7,800", tone: ["text-up"] })
  enterPrice(host, "7,825")
  expect(headerLevel(host)).toEqual({
    text: "Offer 7,825",
    tone: ["text-down"],
  })
  enterPrice(host, "7,900")
  expect(headerLevel(host)).toEqual({ text: "7,900", tone: [] })
  expect(taken).toEqual([7_825, 7_900])
})

test("editing Price fetches that level and shows it", async () => {
  const { asked, load, settle } = loader()
  const { host } = render(load)
  await settle(Option.some(fetched(LEVEL)))
  enterPrice(host, "7,825")
  expect(asked.at(-1)).toEqual({ code: SINI, price: 7_825 })
  expect(host.textContent).toContain("Fetching from Stockbit")
  await settle(
    Option.some(
      fetched([{ ...order(1, "open", 70, 70), price: 7_825, orderId: "901" }])
    )
  )
  expect(column(host, "Order ID")).toEqual(["901"])
  expect(column(host, "Price")).toEqual(["7,825"])
})

test("a Broker filter set after the close stops filtering where its field is hidden, and holds again where it shows", async () => {
  const { load, settle } = loader()
  const { host } = render(load)
  await settle(Option.some(closedWithBrokers()))
  type("Broker", "cc")
  expect(column(host, "Order ID")).toEqual(["104"])
  // A level fetched in the session: no broker codes, no Broker field.
  enterPrice(host, "7,825")
  await settle(
    Option.some(
      fetched([{ ...order(1, "open", 70, 70), price: 7_825, orderId: "901" }])
    )
  )
  expect(column(host, "Order ID")).toEqual(["901"])
  enterPrice(host, "7,800")
  await settle(Option.some(closedWithBrokers()))
  expect(column(host, "Order ID")).toEqual(["104"])
})

test("Close closes it", () => {
  let closed = 0
  const { load } = loader()
  const { host } = render(load, undefined, () => closed++)
  act(() => button(host, "Close Order queue")!.click())
  expect(closed).toBe(1)
})

// A recorded day's panel: replayed at `replayAt`, epoch millis.
const renderRecorded = (load: OrderQueueLoad, replayAt: number) => {
  const host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  const show = (at: number) =>
    act(() =>
      root!.render(
        <OrderQueuePanel
          code={SINI}
          level={{ side: "bid", price: 7_800 }}
          load={load}
          onClose={() => {}}
          replayAt={at}
        />
      )
    )
  show(replayAt)
  return { host, show }
}

const recorded = (
  orders: ReadonlyArray<QueueOrder>,
  marketOpen = true
): OrderQueueAnswer => ({
  _tag: "Recorded",
  marketOpen,
  code: SINI,
  price: 7_800,
  // 09:30:01 WIB.
  fetchedAt: DateTime.makeUnsafe("2026-12-17T02:30:01Z"),
  orders,
})

test("a recorded Order queue says when it was fetched, how long before the replay time, with no Refresh", async () => {
  const { load, settle } = loader()
  // 09:42:30 WIB.
  const { host, show } = renderRecorded(
    load,
    Date.parse("2026-12-17T02:42:30Z")
  )
  expect(button(host, "Refresh")).toBeUndefined()
  await settle(Option.some(recorded(QUEUE)))
  expect(host.textContent).toContain(
    "Recorded · fetched 09:30:01, 12 min before the replay time"
  )
  expect(host.textContent).not.toContain("Stockbit · fetched")
  // It opens on the orders still in line, as live.
  expect(rows(host)).toHaveLength(3)
  expect(button(host, "Refresh")).toBeUndefined()
  // The age follows the replay time.
  show(Date.parse("2026-12-17T02:30:31Z"))
  expect(host.textContent).toContain(
    "Recorded · fetched 09:30:01, under 1 min before the replay time"
  )
})

test("a recorded snapshot fetched after the close shows its brokers, and filters and sorts as live", async () => {
  const { load, settle } = loader()
  const { host } = renderRecorded(load, Date.parse("2026-12-17T09:15:00Z"))
  await settle(
    Option.some(
      recorded(
        [
          { ...QUEUE[0]!, status: "open", broker: BrokerCode.make("YP") },
          { ...QUEUE[1]!, broker: BrokerCode.make("CC") },
          { ...QUEUE[2]!, broker: BrokerCode.make("CC") },
          QUEUE[3]!,
        ],
        false
      )
    )
  )
  // Open by default: the withdrawn order is filtered out.
  expect(column(host, "Broker")).toEqual(["YP", "CC", "—"])
  sortBy(host, "Lot")
  sortBy(host, "Lot")
  expect(column(host, "Order ID")).toEqual(["102", "101", "104"])
  await pick("Status", "All")
  type("Broker", "C")
  expect(column(host, "Order ID")).toEqual(["102", "103"])
})

test("a level nobody fetched by the replay time says Not recorded", async () => {
  const { load, settle } = loader()
  const { host } = renderRecorded(load, Date.parse("2026-12-17T02:42:30Z"))
  await settle(Option.some({ _tag: "NotRecorded" }))
  expect(host.textContent).toContain("Not recorded")
  expect(rows(host)).toHaveLength(0)
})

test("a snapshot fetched after the close, replayed at the close, says so", async () => {
  const { load, settle } = loader()
  // Replayed at 16:15:00 WIB, the close; fetched at 16:20:00 WIB.
  const { host } = renderRecorded(load, Date.parse("2026-12-17T09:15:00Z"))
  await settle(
    Option.some({
      ...recorded(QUEUE),
      fetchedAt: DateTime.makeUnsafe("2026-12-17T09:20:00Z"),
    })
  )
  expect(host.textContent).toContain(
    "Recorded · fetched 16:20:00, after the close"
  )
})

test("a recorded snapshot none of whose rows read says how many were left out, not that none are queued", async () => {
  const { load, settle } = loader()
  const { host } = renderRecorded(load, Date.parse("2026-12-17T02:42:30Z"))
  await settle(Option.some({ ...recorded([]), unread: 3 }))
  expect(host.textContent).not.toContain("No orders at")
  expect(host.textContent).toContain(
    "3 orders from Stockbit couldn't be read and are left out."
  )
})

test("a recorded snapshot with rows left out shows the rest and says so", async () => {
  const { load, settle } = loader()
  const { host } = renderRecorded(load, Date.parse("2026-12-17T02:42:30Z"))
  await settle(Option.some({ ...recorded(QUEUE), unread: 1 }))
  expect(rows(host)).toHaveLength(3)
  expect(host.textContent).toContain(
    "1 order from Stockbit couldn't be read and is left out."
  )
})

// Stockbit's first order, 40 open lots, didn't read: the orders behind it
// have a Queue lot nobody can vouch for, so it shows as unknown, never as a
// figure that leaves those lots out.
test("an order behind a row that didn't read shows its Queue lot as unknown", async () => {
  const { load, settle } = loader()
  const { host } = render(load)
  await settle(Option.some({ ...fetched([QUEUE[1]!, QUEUE[3]!]), unread: 1 }))
  expect(column(host, "Queue")).toEqual(["2", "4"])
  expect(column(host, "Queue lot")).toEqual(["—", "—"])
})

test("a recorded snapshot's orders behind a row that didn't read show their Queue lot as unknown", async () => {
  const { load, settle } = loader()
  const { host } = renderRecorded(load, Date.parse("2026-12-17T02:42:30Z"))
  await settle(Option.some({ ...recorded([QUEUE[1]!, QUEUE[3]!]), unread: 1 }))
  expect(column(host, "Queue lot")).toEqual(["—", "—"])
})

test("sorted by Queue lot either way, orders whose Queue lot is unknown come last, in queue order", async () => {
  const { load, settle } = loader()
  const { host } = render(load)
  // A row between orders 2 and 4 didn't read.
  await settle(
    Option.some({
      ...fetched([
        { ...QUEUE[0]!, status: "open" },
        QUEUE[1]!,
        QUEUE[3]!,
        order(5, "open", 5, 5),
      ]),
      unread: 1,
      readThrough: 2,
    })
  )
  sortBy(host, "Queue lot")
  expect(column(host, "Queue lot")).toEqual(["0", "40", "—", "—"])
  sortBy(host, "Queue lot")
  expect(column(host, "Queue lot")).toEqual(["40", "0", "—", "—"])
  expect(column(host, "Queue")).toEqual(["2", "1", "4", "5"])
})
