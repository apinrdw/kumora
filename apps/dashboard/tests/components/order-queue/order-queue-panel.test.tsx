// @vitest-environment happy-dom
// The Order queue panel (spec apinrdw/kumora#988, ticket #989): what a
// viewer sees of one level's Order queue, from what its loader answers.
import {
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

// 09:30:01 WIB.
const fetched = (
  orders: ReadonlyArray<QueueOrder>,
  at = "2026-12-17T02:30:01Z"
): OrderQueueAnswer => ({
  _tag: "Fetched",
  code: SINI,
  price: 7_800,
  fetchedAt: DateTime.makeUnsafe(at),
  hasNextPage: false,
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

const recorded = (orders: ReadonlyArray<QueueOrder>): OrderQueueAnswer => ({
  _tag: "Recorded",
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
  expect(rows(host)).toHaveLength(4)
  expect(button(host, "Refresh")).toBeUndefined()
  // The age follows the replay time.
  show(Date.parse("2026-12-17T02:30:31Z"))
  expect(host.textContent).toContain(
    "Recorded · fetched 09:30:01, under 1 min before the replay time"
  )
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
