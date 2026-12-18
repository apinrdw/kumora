// @vitest-environment happy-dom
// The Order queue's later pages (spec apinrdw/kumora#988, ticket #991): on a
// thick level, scrolling near the end of the loaded rows loads the next 100
// orders after the last one, until Stockbit says there are no more.
import {
  OrderQueueCursor,
  StockCode,
  type OrderQueueAnswer,
  type QueueOrder,
} from "@workspace/relay"
import { OrderQueueTimedOut } from "@workspace/client"
import { DateTime, Deferred, Effect, Option } from "effect"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, test } from "vitest"

import {
  OrderQueuePanel,
  type OrderQueueLoad,
} from "@/components/order-queue/order-queue-panel"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const SINI = StockCode.make("SINI")

// An IntersectionObserver the test drives: `scrollTo` says whether the
// observed end of the table is near the viewer's view.
const observers = new Set<FakeObserver>()
class FakeObserver {
  readonly targets = new Set<Element>()
  constructor(private readonly callback: IntersectionObserverCallback) {
    observers.add(this)
  }
  observe(target: Element) {
    this.targets.add(target)
  }
  unobserve(target: Element) {
    this.targets.delete(target)
  }
  disconnect() {
    this.targets.clear()
    observers.delete(this)
  }
  takeRecords() {
    return []
  }
  report(isIntersecting: boolean) {
    this.callback(
      [...this.targets].map(
        (target) => ({ target, isIntersecting }) as IntersectionObserverEntry
      ),
      this as unknown as IntersectionObserver
    )
  }
}

const scrolled = (nearEnd: boolean) =>
  act(() => {
    for (const observer of observers) observer.report(nearEnd)
  })

let root: Root | undefined
const original = globalThis.IntersectionObserver

beforeEach(() => {
  globalThis.IntersectionObserver =
    FakeObserver as unknown as typeof IntersectionObserver
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.innerHTML = ""
  observers.clear()
  globalThis.IntersectionObserver = original
})

const order = (queue: number): QueueOrder => ({
  orderNumber: OrderQueueCursor.make(
    `202612170${String(queue).padStart(5, "0")}`
  ),
  orderId: `${queue}`,
  queue,
  time: DateTime.makeUnsafe(Date.parse("2026-12-17T01:59:00Z") + queue * 1_000),
  side: "buy",
  price: 7_800,
  status: "open",
  open: 10,
  lot: 10,
  board: "RG",
})

const queue = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => order(from + index))

// A page of `orders`; with `more`, Stockbit holds a next page after its last
// order, or after the row `unread` names when its last rows didn't read.
const fetched = (
  orders: ReadonlyArray<QueueOrder>,
  more: boolean,
  at = "2026-12-17T02:30:01Z",
  unread?: { readonly count: number; readonly last: OrderQueueCursor }
): OrderQueueAnswer => {
  const next = unread?.last ?? orders.at(-1)?.orderNumber
  return {
    _tag: "Fetched",
    code: SINI,
    price: 7_800,
    fetchedAt: DateTime.makeUnsafe(at),
    ...(more && next !== undefined ? { next } : {}),
    ...(unread === undefined ? {} : { unread: unread.count }),
    marketOpen: true,
    orders,
  }
}

// A loader whose answers the test gives one at a time, keeping each ask.
const loader = () => {
  const asked: Array<string | undefined> = []
  const answers: Array<
    Deferred.Deferred<Option.Option<OrderQueueAnswer>, unknown>
  > = []
  const load: OrderQueueLoad = (_code, _price, cursor) =>
    Effect.suspend(() => {
      asked.push(cursor)
      const answer = Deferred.makeUnsafe<
        Option.Option<OrderQueueAnswer>,
        unknown
      >()
      answers.push(answer)
      return Deferred.await(answer)
    })
  // "fail": refused or failed on the way; "late": the day's wait ran out.
  const settle = async (answer: OrderQueueAnswer | "fail" | "late") => {
    const last = answers.at(-1)!
    await act(async () => {
      await Effect.runPromise(
        answer === "fail"
          ? Deferred.fail(last, new Error("502 Bad Gateway"))
          : answer === "late"
            ? Deferred.fail(last, new OrderQueueTimedOut())
            : Deferred.succeed(last, Option.some(answer))
      )
    })
  }
  return { asked, load, settle }
}

const render = (load: OrderQueueLoad) => {
  const host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  act(() =>
    root!.render(
      <OrderQueuePanel
        code={SINI}
        level={{ side: "bid", price: 7_800 }}
        load={load}
        onClose={() => {}}
      />
    )
  )
  return host
}

// Each row's Queue and Queue lot cells.
const queues = (host: HTMLElement) =>
  [...host.querySelectorAll("tbody tr")].map((row) => {
    const cells = row.querySelectorAll("td")
    return [cells[0]?.textContent, cells[7]?.textContent]
  })

const button = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll("button")].find((each) => each.textContent === name)

test("scrolling near the end loads the page after the last order and appends it in queue order", async () => {
  const { asked, load, settle } = loader()
  const host = render(load)
  await settle(fetched(queue(1, 100), true))
  expect(asked).toEqual([undefined])
  scrolled(false)
  expect(asked).toHaveLength(1)
  scrolled(true)
  expect(asked).toEqual([undefined, order(100).orderNumber])
  expect(host.textContent).toContain("Loading more orders")
  await settle(fetched(queue(101, 150), false))
  const shown = queues(host)
  expect(shown).toHaveLength(150)
  expect(shown.map(([place]) => place)).toEqual(
    queue(1, 150).map((each) => `${each.queue}`)
  )
  // Queue lot runs on across pages: ten open lots for each order ahead.
  expect(shown[100]).toEqual(["101", "1,000"])
  expect(host.textContent).not.toContain("Loading more orders")
})

test("asks for no page when Stockbit says there is no next one", async () => {
  const { asked, load, settle } = loader()
  render(load)
  await settle(fetched(queue(1, 40), false))
  scrolled(true)
  expect(asked).toHaveLength(1)

  const paged = loader()
  render(paged.load)
  await paged.settle(fetched(queue(1, 100), true))
  scrolled(true)
  await paged.settle(fetched(queue(101, 120), false))
  scrolled(false)
  scrolled(true)
  expect(paged.asked).toHaveLength(2)
})

test("keeps loading while the end stays in view, one page at a time", async () => {
  const { asked, load, settle } = loader()
  render(load)
  await settle(fetched(queue(1, 100), true))
  scrolled(true)
  scrolled(true)
  expect(asked).toHaveLength(2)
  await settle(fetched(queue(101, 200), true))
  expect(asked).toEqual([
    undefined,
    order(100).orderNumber,
    order(200).orderNumber,
  ])
})

test("a failed page says so at the end of the table, keeps the rows, and tries again", async () => {
  const { asked, load, settle } = loader()
  const host = render(load)
  await settle(fetched(queue(1, 100), true))
  scrolled(true)
  await settle("fail")
  expect(queues(host)).toHaveLength(100)
  const table = host.querySelector("table")!
  const note = [...host.querySelectorAll("p")].find((each) =>
    each.textContent?.includes(
      "The next orders didn't load: Stockbit refused them, or the relay couldn't fetch them."
    )
  )
  expect(note).toBeDefined()
  expect(
    table.compareDocumentPosition(note!) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  // Scrolling again doesn't retry on its own.
  scrolled(false)
  scrolled(true)
  expect(asked).toHaveLength(2)
  act(() => button(host, "Try again")!.click())
  expect(asked).toEqual([
    undefined,
    order(100).orderNumber,
    order(100).orderNumber,
  ])
  await settle(fetched(queue(101, 110), false))
  expect(queues(host)).toHaveLength(110)
  expect(host.textContent).not.toContain("didn't load")
})

test("a page that ran out of time says so, and tries again", async () => {
  const { asked, load, settle } = loader()
  const host = render(load)
  await settle(fetched(queue(1, 100), true))
  scrolled(true)
  await settle("late")
  expect(host.textContent).toContain(
    "The next orders didn't load: Stockbit didn't answer in time."
  )
  act(() => button(host, "Try again")!.click())
  expect(asked).toHaveLength(3)
})

test("Refresh starts again from the first page", async () => {
  const { asked, load, settle } = loader()
  const host = render(load)
  await settle(fetched(queue(1, 100), true))
  scrolled(true)
  await settle(fetched(queue(101, 200), true))
  expect(queues(host)).toHaveLength(200)
  act(() => button(host, "Refresh")!.click())
  expect(asked.at(-1)).toBeUndefined()
  await settle(fetched(queue(1, 100), true, "2026-12-17T02:31:15Z"))
  expect(queues(host)).toHaveLength(100)
  scrolled(false)
  scrolled(true)
  expect(asked.at(-1)).toBe(order(100).orderNumber)
})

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

test("a filter that hides every loaded order still loads the next page, and its match counts the queue before it", async () => {
  const { asked, load, settle } = loader()
  const host = render(load)
  await settle(fetched(queue(1, 100), true))
  // Order 120 is on the next page: nothing loaded matches yet.
  type("Order ID", "120")
  expect(queues(host)).toEqual([])
  expect(host.textContent).toContain("No orders match the filters")
  scrolled(true)
  expect(asked).toEqual([undefined, order(100).orderNumber])
  await settle(fetched(queue(101, 150), false))
  // Its Queue lot: the 119 orders of 10 open lots ahead, across both pages.
  expect(queues(host)).toEqual([["120", "1,190"]])
})

test("a first page none of whose rows read says how many were left out, not that none are queued, and pages on from its last row", async () => {
  const { asked, load, settle } = loader()
  const host = render(load)
  await settle(
    fetched([], true, undefined, { count: 100, last: order(100).orderNumber })
  )
  expect(host.textContent).not.toContain("No orders at")
  expect(host.textContent).toContain(
    "100 orders from Stockbit couldn't be read and are left out."
  )
  scrolled(true)
  expect(asked).toEqual([undefined, order(100).orderNumber])
  await settle(fetched(queue(101, 110), false))
  expect(queues(host)).toHaveLength(10)
  expect(host.textContent).toContain(
    "100 orders from Stockbit couldn't be read and are left out."
  )
})

test("a page whose last row didn't read pages on from that row, not the last one shown", async () => {
  const { asked, load, settle } = loader()
  const host = render(load)
  await settle(
    fetched(queue(1, 99), true, undefined, {
      count: 1,
      last: order(100).orderNumber,
    })
  )
  scrolled(true)
  expect(asked).toEqual([undefined, order(100).orderNumber])
  expect(host.textContent).toContain(
    "1 order from Stockbit couldn't be read and is left out."
  )
})

test("a later page none of whose rows read keeps the next ones loading", async () => {
  const { asked, load, settle } = loader()
  const host = render(load)
  await settle(fetched(queue(1, 100), true))
  scrolled(true)
  await settle(
    fetched([], true, undefined, { count: 100, last: order(200).orderNumber })
  )
  // The end is still in view: the page after it is asked at once.
  expect(asked).toEqual([
    undefined,
    order(100).orderNumber,
    order(200).orderNumber,
  ])
  await settle(fetched(queue(201, 210), false))
  expect(queues(host)).toHaveLength(110)
  expect(host.textContent).toContain(
    "100 orders from Stockbit couldn't be read and are left out."
  )
})

test("orders on a page after rows that didn't read show their Queue lot as unknown; the pages before keep theirs", async () => {
  const { load, settle } = loader()
  const host = render(load)
  await settle(fetched(queue(1, 100), true))
  scrolled(true)
  await settle(
    fetched([], true, undefined, { count: 100, last: order(200).orderNumber })
  )
  await settle(fetched(queue(201, 210), false))
  const shown = queues(host)
  expect(shown[99]).toEqual(["100", "990"])
  expect(shown.slice(100)).toEqual(
    queue(201, 210).map((each) => [`${each.queue}`, "—"])
  )
})
