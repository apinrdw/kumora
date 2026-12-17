// @vitest-environment happy-dom
// The Order queue panel (spec apinrdw/kumora#988, ticket #989): what a
// viewer sees of one level's Order queue, from what its loader answers.
import {
  BrokerCode,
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
  orderNumber: `2026121700000${queue}`,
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
  hasNextPage: false,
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
    Deferred.Deferred<Option.Option<OrderQueueAnswer>, string>
  > = []
  const load: OrderQueueLoad = (code, price) =>
    Effect.suspend(() => {
      asked.push({ code, price })
      const answer = Deferred.makeUnsafe<
        Option.Option<OrderQueueAnswer>,
        string
      >()
      answers.push(answer)
      return Deferred.await(answer)
    })
  const settle = async (answer: Option.Option<OrderQueueAnswer> | "fail") => {
    const last = answers.at(-1)!
    await act(async () => {
      await Effect.runPromise(
        answer === "fail"
          ? Deferred.fail(last, "timed out")
          : Deferred.succeed(last, answer)
      )
    })
  }
  return { asked, load, settle }
}

const render = (
  load: OrderQueueLoad,
  level: OrderQueueLevel = { side: "bid", price: 7_800 },
  onClose = () => {}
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
    Option.some(fetched([{ ...QUEUE[0]!, broker: BrokerCode.make("YP") }]))
  )
  expect(headers(host)).not.toContain("Broker")
  expect(rows(host)[0]).toHaveLength(10)
})

test("Refresh fetches the level again and shows the new fetch time", async () => {
  const { asked, load, settle } = loader()
  const { host } = render(load)
  await settle(Option.some(fetched(QUEUE)))
  act(() => button(host, "Refresh")!.click())
  expect(asked).toHaveLength(2)
  await settle(Option.some(fetched(QUEUE.slice(1), "2026-12-17T02:31:15Z")))
  expect(host.textContent).toContain("Stockbit · fetched 09:31:15")
  expect(rows(host)).toHaveLength(3)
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

test("says when Stockbit isn't connected, and when it was last seen", async () => {
  const { load, settle } = loader()
  const { host } = render(load)
  await settle(
    Option.some({
      _tag: "NotConnected",
      lastSeen: DateTime.makeUnsafe("2026-12-17T02:12:03Z"),
    })
  )
  expect(host.textContent).toContain("Stockbit isn't connected")
  expect(host.textContent).toContain("Last seen 09:12:03")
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
  expect(host.textContent).toContain("The Order queue didn't load")
  act(() => button(host, "Try again")!.click())
  expect(asked).toHaveLength(2)
  await settle(Option.some(fetched(QUEUE)))
  expect(rows(host)).toHaveLength(4)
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

test("Close closes it", () => {
  let closed = 0
  const { load } = loader()
  const { host } = render(load, undefined, () => closed++)
  act(() => button(host, "Close Order queue")!.click())
  expect(closed).toBe(1)
})
