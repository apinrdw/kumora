// The Order queue (spec apinrdw/kumora#988, ticket #989): clicking a level in
// the live order book's ladder asks the relay for its Order queue down the
// ingest socket, and the page the relay sends up fills the panel below the
// book. Refresh asks again; another level switches it.
import { MEMBER, DASHBOARD } from "../support/accounts"
import { freshCode, openIngest } from "../support/ingest"
import { stockbitOrderBookFrame } from "../support/stockbit"
import { expect, test } from "../support/test"

test.use({ storageState: MEMBER.storageState })

// Stockbit's page of orders at one price, each [queue, open, lot, status],
// as its web bundle reads it: times are WIB wall-clock times marked as UTC.
const stockbitPage = (
  code: string,
  price: number,
  orders: ReadonlyArray<readonly [number, number, number, string]>
) =>
  JSON.stringify({
    data: {
      orders: orders.map(([queue, open, lot, status]) => ({
        exchange_order_number: {
          full: `2026121700000${queue}`,
          formatted: `${100 + queue}`,
        },
        time: `2026-12-17T09:0${queue}:00Z`,
        action_type: "ACTION_TYPE_BUY",
        price,
        status,
        open,
        lot,
        board_type: "BOARD_TYPE_REGULAR",
        queue_number: String(queue),
        queue_lot: 0,
        broker_code: "",
        stock_code: code,
        order_number: `${100 + queue}`,
      })),
      pagination: { has_next_page: false },
      is_open_market: true,
    },
  })

test("a ladder level opens its Order queue below the book, fetched through the relay", async ({
  page,
}) => {
  // A code of its own: today's trading-day object keeps every code's last
  // book, from earlier runs too.
  const code = freshCode("OQ")
  const relay = await openIngest()
  await relay.report("Stockbit", "alive")
  await relay.sendStockbit([
    stockbitOrderBookFrame(code, "BID", [
      [1000, 3, 1250],
      [995, 2, 80],
    ]),
    stockbitOrderBookFrame(code, "OFFER", [[1005, 1, 50]]),
  ])

  // The newest request the day sent down after the first `after`, once it
  // came: TanStack Start's default client entry runs React's StrictMode, so
  // the dev server mounts the panel twice and drops the first mount's GET.
  const newest = async (after: number) => {
    await expect
      .poll(() => relay.orderQueueRequests().length)
      .toBeGreaterThan(after)
    return relay.orderQueueRequests().at(-1)!
  }

  await page.goto(`${DASHBOARD}/market-ocean?code=${code}`)
  const book = page.getByRole("region", { name: "Order book" })
  await book.getByRole("button", { name: "Order queue at bid 1,000" }).click()

  // The day asked the relay for the level's first page.
  const first = await newest(0)
  expect(first).toMatchObject({ code, price: 1000 })
  expect(first.cursor).toBeUndefined()
  const queue = page.getByRole("region", { name: "Order queue" })
  await expect(queue.getByText("Fetching from Stockbit…")).toBeVisible()
  await relay.sendOrderQueuePage(
    first.requestId,
    stockbitPage(code, 1000, [
      [1, 40, 57, "ORDER_STATUS_PARTIAL_MATCH"],
      [2, 1200, 1200, "ORDER_STATUS_OPEN"],
    ])
  )
  await expect(queue.getByRole("columnheader")).toHaveText([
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
  await expect(queue.getByRole("row").nth(1).getByRole("cell")).toHaveText([
    "1",
    "09:01:00",
    "Buy",
    "1,000",
    "Partial match",
    "40",
    "57",
    "0",
    "RG",
    "101",
  ])
  await expect(
    queue.getByRole("row").nth(2).getByRole("cell").nth(7)
  ).toHaveText("40")
  await expect(
    queue.getByText(/^Stockbit · fetched \d\d:\d\d:\d\d$/)
  ).toBeVisible()
  await expect(
    book.getByRole("button", { name: "Order queue at bid 1,000" })
  ).toHaveAttribute("aria-pressed", "true")
  // The queue sits below the book.
  const bookBox = (await book.boundingBox())!
  const queueBox = (await queue.boundingBox())!
  expect(queueBox.y).toBeGreaterThanOrEqual(bookBox.y + bookBox.height)

  // Refresh asks the relay again.
  const fetchedBefore = relay.orderQueueRequests().length
  await queue.getByRole("button", { name: "Refresh" }).click()
  const again = await newest(fetchedBefore)
  expect(again).toMatchObject({ code, price: 1000 })
  await relay.sendOrderQueuePage(
    again.requestId,
    stockbitPage(code, 1000, [[2, 1200, 1200, "ORDER_STATUS_OPEN"]])
  )
  await expect(queue.getByRole("row")).toHaveCount(2)

  // Another level switches it, and is highlighted.
  const switchedBefore = relay.orderQueueRequests().length
  await book
    .getByRole("button", { name: "Order queue, lots at bid 995" })
    .click()
  const switched = await newest(switchedBefore)
  expect(switched).toMatchObject({ code, price: 995 })
  await expect(queue.getByText("Bid 995")).toBeVisible()
  await expect(
    book.getByRole("button", { name: "Order queue at bid 995" })
  ).toHaveAttribute("aria-pressed", "true")
  await expect(
    book.getByRole("button", { name: "Order queue at bid 1,000" })
  ).toHaveAttribute("aria-pressed", "false")
  await relay.sendOrderQueuePage(
    switched.requestId,
    stockbitPage(code, 995, [])
  )
  await expect(queue.getByText("No orders at 995.")).toBeVisible()

  await queue.getByRole("button", { name: "Close Order queue" }).click()
  await expect(queue).toBeHidden()
  relay.close()
})
