// The Order queue (spec apinrdw/kumora#988, tickets #989 and #992): clicking
// a level in the live order book's ladder asks the relay for its Order queue
// down the ingest socket, and the page the relay sends up fills a modal
// dialog over Market Ocean, whose book column is too narrow for its ten
// columns. Refresh asks again; Escape or Close returns to the clicked cell.
// The day records what was fetched (ticket #993): today replayed shows the
// level's latest snapshot in the same dialog, and a level nobody fetched
// reads Not recorded.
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
        time: `2026-12-17T09:${String(queue).padStart(2, "0")}:00Z`,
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

// Whether focus is inside `locator`.
const holdsFocus = (locator: Locator) =>
  locator.evaluate((element) => element.contains(document.activeElement))

// Whether `table` is wider than the frame it scrolls in.
const scrollsSideways = (table: Locator) =>
  table.evaluate(
    (element) =>
      element.parentElement!.scrollWidth > element.parentElement!.clientWidth
  )

test("a ladder level opens its Order queue in a dialog, fetched through the relay", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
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
  const bid1000 = book.getByRole("button", { name: "Order queue at bid 1,000" })
  await bid1000.click()

  // The day asks the relay for the level's first page, shown in a dialog.
  const dialog = page.getByRole("dialog", { name: "Order queue" })
  const table = dialog.getByRole("table")
  await expect(dialog.getByText("Fetching from Stockbit…")).toBeVisible()
  await expect.poll(() => relay.orderQueueRequests().length).toBeGreaterThan(0)
  await serve(
    0,
    1000,
    stockbitPage(code, 1000, [
      [1, 40, 57, "ORDER_STATUS_PARTIAL_MATCH"],
      [2, 1200, 1200, "ORDER_STATUS_OPEN"],
    ]),
    table
  )
  // It opens on every order still in line: open, or partly matched.
  await expect(dialog.getByRole("combobox", { name: "Status" })).toHaveText(
    "Open + Partial match"
  )
  await expect(dialog.getByRole("columnheader")).toHaveText([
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
  await expect(dialog.getByRole("row").nth(1).getByRole("cell")).toHaveText([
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
    dialog.getByRole("row").nth(2).getByRole("cell").nth(7)
  ).toHaveText("40")
  await expect(
    dialog.getByText(/^Stockbit · fetched \d\d:\d\d:\d\d$/)
  ).toBeVisible()
  await expect(dialog.getByLabel("Order queue summary")).toHaveText(
    "2 orders shown · 1,240 open lots · largest 1,200 lots"
  )
  // Sorting by lot, largest first, hides Queue and Queue lot.
  const lotHeader = dialog.getByRole("columnheader", {
    name: "Lot",
    exact: true,
  })
  await lotHeader.getByRole("button").click()
  await lotHeader.getByRole("button").click()
  await expect(lotHeader).toHaveAttribute("aria-sort", "descending")
  await expect(dialog.getByRole("columnheader")).toHaveText([
    "Time",
    "Action",
    "Price",
    "Status",
    "Open",
    "Lot",
    "Board",
    "Order ID",
  ])
  await expect(
    dialog.getByRole("row").nth(1).getByRole("cell").last()
  ).toHaveText("102")
  await dialog.getByRole("button", { name: "Time" }).click()
  await expect(dialog.getByRole("columnheader")).toHaveCount(10)
  await expect(bid1000).toHaveAttribute("aria-pressed", "true")
  // Far wider than the book column it opened from: all ten columns fit.
  const bookBox = (await book.boundingBox())!
  const dialogBox = (await dialog.boundingBox())!
  expect(dialogBox.width).toBeGreaterThan(bookBox.width * 2)
  expect(await scrollsSideways(table)).toBe(false)

  // Tab and Shift+Tab stay in the dialog.
  for (const key of ["Tab", "Shift+Tab"])
    for (let step = 0; step < 6; step++) {
      await page.keyboard.press(key)
      expect(await holdsFocus(dialog)).toBe(true)
    }

  // Refresh asks the relay again, a second on at least: the replay below
  // seeks between the two snapshots by whole seconds.
  await page.waitForTimeout(1_000)
  const fetchedBefore = relay.orderQueueRequests().length
  await dialog.getByRole("button", { name: "Refresh" }).click()
  await expect
    .poll(() => relay.orderQueueRequests().length)
    .toBeGreaterThan(fetchedBefore)
  await serve(
    fetchedBefore,
    1000,
    stockbitPage(code, 1000, [[2, 1200, 1200, "ORDER_STATUS_OPEN"]]),
    dialog.getByRole("row").nth(1).getByRole("cell", { name: "1,200" }).first()
  )
  await expect(dialog.getByRole("row")).toHaveCount(2)

  // Escape closes it, and focus is back on the clicked price.
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  await expect(bid1000).toBeFocused()
  await expect(bid1000).toHaveAttribute("aria-pressed", "false")

  // Another level's lots, opened from the keyboard.
  const lots995 = book.getByRole("button", {
    name: "Order queue, lots at bid 995",
  })
  const switchedBefore = relay.orderQueueRequests().length
  await lots995.focus()
  await page.keyboard.press("Enter")
  await expect(dialog.getByText("Bid 995")).toBeVisible()
  expect(await holdsFocus(dialog)).toBe(true)
  await expect(
    book.getByRole("button", { name: "Order queue at bid 995" })
  ).toHaveAttribute("aria-pressed", "true")
  await expect
    .poll(() => relay.orderQueueRequests().length)
    .toBeGreaterThan(switchedBefore)
  await serve(
    switchedBefore,
    995,
    stockbitPage(code, 995, []),
    dialog.getByText("No orders at 995.")
  )

  // An edited price takes the header and the ladder's mark to its level,
  // on the side of the book that holds it, or to neither off the book. Left
  // unanswered, so nothing is recorded at either.
  const priceField = dialog.getByLabel("Price")
  for (const [typed, header, pressed] of [
    ["1005", "Offer 1,005", "Order queue at offer 1,005"],
    ["990", "990", undefined],
  ] as const) {
    const editedBefore = relay.orderQueueRequests().length
    await priceField.fill(typed)
    await priceField.press("Enter")
    await expect(dialog.locator("header [data-level]")).toHaveText(header)
    await expect(book.locator('tbody [aria-pressed="true"]')).toHaveCount(
      pressed === undefined ? 0 : 2
    )
    if (pressed !== undefined)
      await expect(book.getByRole("button", { name: pressed })).toHaveAttribute(
        "aria-pressed",
        "true"
      )
    await expect
      .poll(() => relay.orderQueueRequests().length)
      .toBeGreaterThan(editedBefore)
  }

  // Its Close button closes it, and focus is back on the lots.
  await dialog.getByRole("button", { name: "Close Order queue" }).click()
  await expect(dialog).toBeHidden()
  await expect(lots995).toBeFocused()

  // On a phone the table scrolls sideways inside the dialog, never the page,
  // and a long queue scrolls down inside it to its last order. At bid 995,
  // so bid 1,000 keeps two snapshots for the replay below.
  await page.setViewportSize({ width: 390, height: 844 })
  const phoneBefore = relay.orderQueueRequests().length
  const bid995 = book.getByRole("button", { name: "Order queue at bid 995" })
  await bid995.click()
  await expect
    .poll(() => relay.orderQueueRequests().length)
    .toBeGreaterThan(phoneBefore)
  await serve(
    phoneBefore,
    995,
    stockbitPage(
      code,
      995,
      Array.from(
        { length: 40 },
        (_, index) => [index + 1, 10, 10, "ORDER_STATUS_OPEN"] as const
      )
    ),
    table
  )
  const last = dialog.getByRole("row").last()
  // Taller than the dialog, which scrolls down to its last order.
  expect(
    await dialog.evaluate(
      (element) => element.scrollHeight > element.clientHeight
    )
  ).toBe(true)
  await expect(last.getByRole("cell").first()).toHaveText("40")
  await last.scrollIntoViewIfNeeded()
  await expect(last).toBeInViewport()
  const phoneBox = (await dialog.boundingBox())!
  expect(phoneBox.x).toBeGreaterThanOrEqual(0)
  expect(phoneBox.x + phoneBox.width).toBeLessThanOrEqual(390)
  expect(phoneBox.y + phoneBox.height).toBeLessThanOrEqual(844)
  expect(await scrollsSideways(table)).toBe(true)
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(390)
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  await expect(bid995).toBeFocused()
  relay.close()
  await page.setViewportSize({ width: 1920, height: 1080 })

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
    dialog.getByText(
      /^Recorded · fetched \d\d:\d\d:\d\d, (under 1|[\d,]+) min before the replay time$/
    )
  ).toBeVisible()
  await expect(dialog.getByRole("row")).toHaveCount(2)
  await expect(dialog.getByRole("row").nth(1).getByRole("cell")).toHaveText([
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
  await expect(dialog.getByRole("button", { name: "Refresh" })).toHaveCount(0)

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
  // The dialog is modal: the replay moves with it closed, and the level
  // opens again at the new time.
  const recordedBid1000 = book.getByRole("button", {
    name: "Order queue at bid 1,000",
  })
  const seek = async (at: number) => {
    await page.keyboard.press("Escape")
    await expect(dialog).toBeHidden()
    await scrubber.fill(String(at))
    await expect(conditions).toContainText(`at ${wibTime(at)}`)
    await recordedBid1000.click()
  }
  await seek(Math.ceil(first / 1000) * 1000)
  await expect(dialog.getByRole("row")).toHaveCount(3)
  await expect(
    dialog.getByText(
      /^Recorded · fetched .*, under 1 min before the replay time$/
    )
  ).toBeVisible()
  await seek(Math.ceil(refreshed / 1000) * 1000)
  await expect(dialog.getByRole("row")).toHaveCount(2)
  // A level nobody fetched today.
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  await book.getByRole("button", { name: "Order queue at offer 1,005" }).click()
  await expect(dialog.getByText("Not recorded")).toBeVisible()
  expect(relay.orderQueueRequests()).toHaveLength(askedLive)
})
