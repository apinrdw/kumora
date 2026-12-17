// The Order queue (spec apinrdw/kumora#988, ticket #989): clicking a level in
// the live order book's ladder asks the relay for its Order queue down the
// ingest socket, and the page the relay sends up fills the panel below the
// book. Refresh asks again; another level switches it. The day records what
// was fetched (ticket #993): today replayed shows the level's latest
// snapshot, and a level nobody fetched reads Not recorded.
import {
  StockCode,
  WibDate,
  decodeOrderQueueAnswer,
  encodeBookChunk,
  recordedDayPath,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { MEMBER, DASHBOARD } from "../support/accounts"
import { marketNow, wibTime } from "../support/clock"
import { freshCode, openIngest, wibToday } from "../support/ingest"
import { stockbitOrderBookFrame } from "../support/stockbit"
import { expect, test } from "../support/test"
import type { Locator } from "@playwright/test"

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
  // The live day, then today replayed.
  test.setTimeout(60_000)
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

  // Answers each request the day sends down after the first `after` with
  // `body`, until `shown` is visible. TanStack Start's default client entry
  // runs React's StrictMode, so the dev server mounts the panel twice and
  // drops the first mount's GET: which request the page waits on, and when
  // it comes, isn't fixed.
  const answered = new Set<string>()
  const serve = async (
    after: number,
    price: number,
    body: string,
    shown: Locator
  ) => {
    await expect
      .poll(async () => {
        for (const request of relay.orderQueueRequests().slice(after)) {
          if (answered.has(request.requestId)) continue
          expect(request).toMatchObject({ code, price })
          expect(request.cursor).toBeUndefined()
          answered.add(request.requestId)
          await relay.sendOrderQueuePage(request.requestId, body)
        }
        return shown.isVisible()
      })
      .toBe(true)
  }

  await page.goto(`${DASHBOARD}/market-ocean?code=${code}`)
  const book = page.getByRole("region", { name: "Order book" })
  await book.getByRole("button", { name: "Order queue at bid 1,000" }).click()

  // The day asks the relay for the level's first page.
  const queue = page.getByRole("region", { name: "Order queue" })
  await expect(queue.getByText("Fetching from Stockbit…")).toBeVisible()
  await expect.poll(() => relay.orderQueueRequests().length).toBeGreaterThan(0)
  await serve(
    0,
    1000,
    stockbitPage(code, 1000, [
      [1, 40, 57, "ORDER_STATUS_PARTIAL_MATCH"],
      [2, 1200, 1200, "ORDER_STATUS_OPEN"],
    ]),
    queue.getByRole("table")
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

  // Refresh asks the relay again, a second on at least: the replay below
  // seeks between the two snapshots by whole seconds.
  await page.waitForTimeout(1_000)
  const fetchedBefore = relay.orderQueueRequests().length
  await queue.getByRole("button", { name: "Refresh" }).click()
  await expect
    .poll(() => relay.orderQueueRequests().length)
    .toBeGreaterThan(fetchedBefore)
  await serve(
    fetchedBefore,
    1000,
    stockbitPage(code, 1000, [[2, 1200, 1200, "ORDER_STATUS_OPEN"]]),
    queue.getByRole("row").nth(1).getByRole("cell", { name: "1,200" }).first()
  )
  await expect(queue.getByRole("row")).toHaveCount(2)

  // Another level switches it, and is highlighted.
  const switchedBefore = relay.orderQueueRequests().length
  await book
    .getByRole("button", { name: "Order queue, lots at bid 995" })
    .click()
  await expect(queue.getByText("Bid 995")).toBeVisible()
  await expect(
    book.getByRole("button", { name: "Order queue at bid 995" })
  ).toHaveAttribute("aria-pressed", "true")
  await expect(
    book.getByRole("button", { name: "Order queue at bid 1,000" })
  ).toHaveAttribute("aria-pressed", "false")
  await expect
    .poll(() => relay.orderQueueRequests().length)
    .toBeGreaterThan(switchedBefore)
  await serve(
    switchedBefore,
    995,
    stockbitPage(code, 995, []),
    queue.getByText("No orders at 995.")
  )

  await queue.getByRole("button", { name: "Close Order queue" }).click()
  await expect(queue).toBeHidden()
  relay.close()

  // Today replayed at its close: the level's latest snapshot, the Refresh's,
  // with its fetch time and age and no Refresh, never asking the relay.
  const askedLive = relay.orderQueueRequests().length
  const day = WibDate.make(wibToday())
  // Its book as the ladder showed it, at every minute, with no relay gap:
  // the closed relay leaves today's object a gap to the close.
  await page.route(
    (url) => url.pathname === `/market-live/days/${day}/gaps`,
    (route) => route.fulfill({ json: { gaps: [] } })
  )
  await page.route(
    (url) => url.pathname === `/market-live/days/${day}/books/${code}`,
    (route) => {
      const minute = Number(
        new URL(route.request().url()).searchParams.get("minute")
      )
      const bids = [
        { price: 1000, lots: 1250, orders: 3 },
        { price: 995, lots: 80, orders: 2 },
      ]
      const offers = [{ price: 1005, lots: 50, orders: 1 }]
      return route.fulfill({
        contentType: "application/json",
        body: Effect.runSync(
          encodeBookChunk({
            code: StockCode.make(code),
            minute: DateTime.makeUnsafe(minute),
            start: {
              _tag: "OrderBook",
              code: StockCode.make(code),
              bids,
              offers,
              bidLots: 1330,
              offerLots: 50,
              at: DateTime.makeUnsafe(minute),
              provenance: "Stockbit",
            },
            deltas: [],
          })
        ),
      })
    }
  )
  await page.goto(`${DASHBOARD}/market-ocean?code=${code}&day=${day}`)
  await expect(
    page.getByRole("group", { name: "Market conditions" })
  ).toContainText("RECORDED")
  await book.getByRole("button", { name: "Order queue at bid 1,000" }).click()
  await expect(
    queue.getByText(
      /^Recorded · fetched \d\d:\d\d:\d\d, (under 1|[\d,]+) min before the replay time$/
    )
  ).toBeVisible()
  await expect(queue.getByRole("row")).toHaveCount(2)
  await expect(queue.getByRole("row").nth(1).getByRole("cell")).toHaveText([
    "2",
    "09:02:00",
    "Buy",
    "1,000",
    "Open",
    "1,200",
    "1,200",
    "0",
    "RG",
    "102",
  ])
  await expect(queue.getByRole("button", { name: "Refresh" })).toHaveCount(0)

  // Seeking before the Refresh's fetch shows the first snapshot, and back
  // past it the Refresh's again.
  const recordedAt = async (at: number) => {
    const path = Effect.runSync(
      recordedDayPath(day, {
        _tag: "OrderQueue",
        code: StockCode.make(code),
        price: 1000,
        at: DateTime.makeUnsafe(at),
      })
    )
    const answer = await Effect.runPromise(
      decodeOrderQueueAnswer(
        await (await page.request.get(`${DASHBOARD}${path}`)).text()
      )
    )
    if (answer._tag !== "Recorded") throw new Error(`${answer._tag} at ${at}`)
    return DateTime.toEpochMillis(answer.fetchedAt)
  }
  const refreshed = await recordedAt(marketNow())
  const first = await recordedAt(refreshed - 1)
  const scrubber = page.getByRole("slider", { name: "Replay cursor" })
  const conditions = page.getByRole("group", { name: "Market conditions" })
  const seek = async (at: number) => {
    await scrubber.fill(String(at))
    await expect(conditions).toContainText(`at ${wibTime(at)}`)
  }
  await seek(Math.ceil(first / 1000) * 1000)
  await expect(queue.getByRole("row")).toHaveCount(3)
  await expect(
    queue.getByText(
      /^Recorded · fetched .*, under 1 min before the replay time$/
    )
  ).toBeVisible()
  await seek(Math.ceil(refreshed / 1000) * 1000)
  await expect(queue.getByRole("row")).toHaveCount(2)
  // A level nobody fetched today.
  await book.getByRole("button", { name: "Order queue at offer 1,005" }).click()
  await expect(queue.getByText("Not recorded")).toBeVisible()
  expect(relay.orderQueueRequests()).toHaveLength(askedLive)
})
