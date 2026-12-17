// The Order queue's later pages (spec apinrdw/kumora#988, ticket #991): on a
// thick level, scrolling to the end of the loaded orders asks the relay for
// the page after the last one, and stops when Stockbit has no next page.
import { MEMBER, DASHBOARD } from "../support/accounts"
import { freshCode, openIngest } from "../support/ingest"
import { stockbitOrderBookFrame } from "../support/stockbit"
import { expect, test } from "../support/test"

test.use({ storageState: MEMBER.storageState })

// The full exchange order number of the order `queue`-th in line.
const orderNumber = (queue: number) =>
  `2026121700${String(queue).padStart(5, "0")}`

// Stockbit's page of open buy orders `from` to `to` in line at `price`.
const stockbitPage = (
  code: string,
  price: number,
  from: number,
  to: number,
  hasNextPage: boolean
) =>
  JSON.stringify({
    data: {
      orders: Array.from({ length: to - from + 1 }, (_, index) => {
        const queue = from + index
        return {
          exchange_order_number: {
            full: orderNumber(queue),
            formatted: `${queue}`,
          },
          time: "2026-12-17T09:00:00Z",
          action_type: "ACTION_TYPE_BUY",
          price,
          status: "ORDER_STATUS_OPEN",
          open: 10,
          lot: 10,
          board_type: "BOARD_TYPE_REGULAR",
          queue_number: String(queue),
          queue_lot: 0,
          broker_code: "",
          stock_code: code,
          order_number: `${queue}`,
        }
      }),
      pagination: { has_next_page: hasNextPage },
      is_open_market: true,
    },
  })

test("scrolling to the end of a thick level loads its next page", async ({
  page,
}) => {
  const code = freshCode("OP")
  const relay = await openIngest()
  await relay.report("Stockbit", "alive")
  await relay.sendStockbit([
    stockbitOrderBookFrame(code, "BID", [[1000, 150, 1500]]),
    stockbitOrderBookFrame(code, "OFFER", [[1005, 1, 50]]),
  ])

  // Answers every request not yet answered whose cursor is `cursor` with
  // `body`. Dev StrictMode mounts the panel twice, so a page may be asked
  // for more than once.
  const answered = new Set<string>()
  const serve = async (cursor: string | undefined, body: string) => {
    for (const request of relay.orderQueueRequests()) {
      if (answered.has(request.requestId) || request.cursor !== cursor) continue
      answered.add(request.requestId)
      await relay.sendOrderQueuePage(request.requestId, body)
    }
  }

  await page.goto(`${DASHBOARD}/market-ocean?code=${code}`)
  const book = page.getByRole("region", { name: "Order book" })
  await book.getByRole("button", { name: "Order queue at bid 1,000" }).click()
  const queue = page.getByRole("region", { name: "Order queue" })
  const rows = queue.getByRole("row")

  // The first page: 100 orders, and Stockbit holds more.
  await expect
    .poll(async () => {
      await serve(undefined, stockbitPage(code, 1000, 1, 100, true))
      return rows.count()
    })
    .toBe(101)

  // Scrolling to the last order asks for the page after it.
  await rows.last().scrollIntoViewIfNeeded()
  await expect
    .poll(() =>
      relay
        .orderQueueRequests()
        .some((request) => request.cursor === orderNumber(100))
    )
    .toBe(true)
  await expect
    .poll(async () => {
      await serve(orderNumber(100), stockbitPage(code, 1000, 101, 120, false))
      return rows.count()
    })
    .toBe(121)
  await expect(rows.last().getByRole("cell").first()).toHaveText("120")
  await expect(rows.last().getByRole("cell").nth(7)).toHaveText("1,190")

  // Stockbit has no page after it: the end asks for nothing more.
  const asked = relay.orderQueueRequests().length
  await rows.last().scrollIntoViewIfNeeded()
  await page.mouse.wheel(0, 2_000)
  await page.waitForTimeout(1_000)
  expect(relay.orderQueueRequests().length).toBe(asked)
  relay.close()
})
