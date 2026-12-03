// Market Ocean's Order Book Sonar (apinrdw/kumora#913, of spec
// apinrdw/kumora#908): the scanner's toolbar, halves and events feed, fed
// from the page's one viewer socket. A row or an event selects its code for
// the whole page instead of unfolding or leaving it.
//
// Books go through the relay to the Test stage's trading-day object; the
// page's socket goes through Playwright, which writes each snapshot's
// scanner figures for this spec's codes, as order-book-radar.spec.ts does.
// Search keeps each test to its own prefix.
import type { Page, WebSocketRoute } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow } from "../support/clock"
import { freshCode, openIngest } from "../support/ingest"
import { stockbitOrderBookFrame } from "../support/stockbit"
import { expect, test } from "../support/test"

test.use({ storageState: MEMBER.storageState })

const PAGE = "/market-ocean"

// A book event as the wire carries it, `at` in epoch ms.
type WireEvent = Record<string, unknown> & { code: string; at: number }

// Every snapshot's scanner figures: a Rp2 B previous day for `codes`, so
// they clear the default floor; and its book events with `events`.
const withFigures = (
  page: Page,
  codes: ReadonlyArray<string>,
  events: (sentAt: number) => ReadonlyArray<WireEvent> = () => []
) =>
  page.routeWebSocket(/\/market-live\/live$/, (socket) => {
    const server = socket.connectToServer()
    server.onMessage((message) => {
      if (typeof message !== "string") return socket.send(message)
      const parsed = JSON.parse(message) as {
        _tag: string
        at: number
        selected: string
        scannerFigures?: Array<[string, ...Array<number | null>]>
        bookEvents?: Array<WireEvent>
        selectedBookEvents?: Array<WireEvent>
      }
      if (parsed._tag === "Snapshot") {
        const made = events(parsed.at)
        parsed.bookEvents = [...(parsed.bookEvents ?? []), ...made].sort(
          (a, b) => a.at - b.at
        )
        // The selected code's, as its book readout lists them.
        parsed.selectedBookEvents = [
          ...(parsed.selectedBookEvents ?? []),
          ...made.filter((event) => event.code === parsed.selected),
        ].sort((a, b) => a.at - b.at)
        const rows = (parsed.scannerFigures ?? []).filter(
          ([code]) => !codes.includes(code)
        )
        for (const code of codes) rows.push([code, null, null, 2e9, 0])
        parsed.scannerFigures = rows
      }
      socket.send(JSON.stringify(parsed))
    })
  })

// `code`'s book: one bid level and one offer level of `bid` and `offer`
// lots, at 1,000 and 1,005.
const book = (code: string, bid: number, offer: number) => [
  stockbitOrderBookFrame(code, "BID", [[1000, 2, bid]]),
  stockbitOrderBookFrame(code, "OFFER", [[1005, 2, offer]]),
]

const sonar = (page: Page) =>
  page.getByRole("region", { name: "Order Book Sonar", exact: true })

const half = (page: Page, name: "Bid-heavy" | "Offer-heavy") =>
  sonar(page).getByRole("region", { name })

// A half's codes, in order.
const codesOf = (page: Page, name: "Bid-heavy" | "Offer-heavy") =>
  half(page, name)
    .locator("li[data-code]")
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-code")))

const search = (page: Page, prefix: string) =>
  sonar(page).getByRole("searchbox", { name: "Search" }).fill(prefix)

// The chart's heading names the selected code.
const chartShows = (page: Page, code: string) =>
  expect(
    page.getByRole("region", { name: "Chart" }).getByRole("heading", {
      name: code,
      exact: true,
    })
  ).toBeVisible()

test.beforeEach(({ page }) =>
  page.setViewportSize({ width: 5120, height: 1440 })
)

test("the halves rank the scanner's codes, and a row's click selects its code for the page without unfolding", async ({
  page,
}) => {
  const strong = freshCode("OB")
  const weak = freshCode("OB")
  const offer = freshCode("OB")
  const relay = await openIngest()
  await relay.sendStockbit([
    ...book(strong, 900, 100),
    ...book(weak, 300, 100),
    ...book(offer, 100, 300),
  ])
  await withFigures(page, [strong, weak, offer])
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
  await search(page, "OB")
  // As the Order Book Sonar ranks them: by imbalance, high to low.
  await expect.poll(() => codesOf(page, "Bid-heavy")).toEqual([strong, weak])
  await expect.poll(() => codesOf(page, "Offer-heavy")).toEqual([offer])
  // Side by side in the map's column, which is far narrower than the window.
  const [bid, ask, pane] = await Promise.all([
    half(page, "Bid-heavy").boundingBox(),
    half(page, "Offer-heavy").boundingBox(),
    page.locator('[data-area="sonar"]').boundingBox(),
  ])
  expect(pane!.width).toBeLessThan(1440)
  expect(ask!.x).toBeGreaterThan(bid!.x + bid!.width - 1)
  expect(ask!.y).toBeCloseTo(bid!.y, 0)
  const row = half(page, "Bid-heavy").locator(`[data-code="${weak}"]`)
  const pick = row.getByRole("button").first()
  await expect(pick).toHaveAttribute("aria-pressed", "false")
  await pick.click()
  await expect(page).toHaveURL(new RegExp(`[?&]code=${weak}(&|$)`))
  await chartShows(page, weak)
  await expect(pick).toHaveAttribute("aria-pressed", "true")
  await expect(
    half(page, "Bid-heavy")
      .locator(`[data-code="${strong}"]`)
      .getByRole("button")
      .first()
  ).toHaveAttribute("aria-pressed", "false")
  // No unfolded book: the order book pane shows it.
  await expect(
    row.getByRole("list", { name: `${weak} best bids` })
  ).toHaveCount(0)
  // Back returns to the code before.
  await page.goBack()
  await chartShows(page, "BBCA")
  relay.close()
})

// An eaten offer at 1,000 on `code`, `ago` ms before `sentAt`.
const eaten = (code: string, sentAt: number, ago: number): WireEvent => ({
  kind: "eaten",
  code,
  at: sentAt - ago,
  side: "offer",
  price: 1000,
  lots: 500,
  orders: 3,
  share: 0.9,
})

test("an event's click selects its code and the book readout's list lands on it", async ({
  page,
}) => {
  const code = freshCode("OE")
  const relay = await openIngest()
  await relay.sendStockbit(book(code, 300, 100))
  // One event, 5 s before the first snapshot: each later snapshot lists the
  // same.
  let first: number | undefined
  await withFigures(page, [code], (sentAt) => [
    eaten(code, (first ??= sentAt), 5_000),
  ])
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
  await search(page, "OE")
  const item = sonar(page)
    .getByRole("region", { name: "Events" })
    .getByRole("button", { name: new RegExp(code) })
  await expect(item).toContainText("Eaten")
  await item.click()
  await expect(page).toHaveURL(new RegExp(`[?&]code=${code}&event=`))
  await chartShows(page, code)
  const picked = page
    .getByRole("region", { name: "Book readout" })
    .getByRole("region", { name: "Events" })
    .getByRole("button", { name: /Eaten/ })
  await expect(picked).toHaveAttribute("aria-pressed", "true")
  await expect(picked).toBeInViewport()
  relay.close()
})

// The page's socket, through Playwright: `send` hands the open one a delta
// of a wall of 10 K lots at 9,000 pulled from `code`'s bid now.
const pulledFeed = async (page: Page) => {
  let open: WebSocketRoute | undefined
  await page.routeWebSocket(/\/market-live\/live$/, (socket) => {
    open = socket
    socket.connectToServer()
  })
  return {
    open: () => open !== undefined,
    send: (code: string, at: number) =>
      open?.send(
        JSON.stringify({
          _tag: "Delta",
          at,
          tape: [],
          candles: [],
          bookEvents: [
            {
              kind: "pulled",
              code,
              at,
              side: "bid",
              price: 9_000,
              lots: 10_000,
              orders: 3,
              ticks: 4,
              approached: false,
            },
          ],
        })
      ),
  }
}

test("with the Order Book Sonar open in another tab, a book alert is told once", async ({
  context,
}) => {
  const code = freshCode("OA")
  // A notification, from a tab in the background, is kept to count.
  await context.addInitScript(() => {
    const shown: Array<string> = []
    Object.assign(window, { shownNotifications: shown })
    class Recorded extends EventTarget {
      static permission = "granted"
      static requestPermission = () => Promise.resolve("granted")
      constructor(title: string) {
        super()
        shown.push(title)
      }
      close() {}
    }
    Object.assign(window, { Notification: Recorded })
  })
  const ocean = await context.newPage()
  // Wide enough for every pane at once, as the other tests here.
  await ocean.setViewportSize({ width: 5120, height: 1440 })
  const oceanFeed = await pulledFeed(ocean)
  await ocean.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
  await expect(sonar(ocean)).toHaveAttribute("data-feed", "live")
  await ocean.getByRole("button", { name: "Alert rules" }).click()
  const sheet = ocean.getByRole("dialog", { name: "Alert rules" })
  const rule = sheet.getByRole("region", { name: "New rule" })
  await rule.getByRole("button", { name: "Wall pulled" }).click()
  await rule.getByRole("radio", { name: "Named codes" }).click()
  await rule.getByLabel("Codes").fill(code)
  await rule.getByRole("button", { name: "Save rule" }).click()
  await expect(sheet.getByRole("list", { name: "Rules" })).toContainText(
    "Wall pulled ·"
  )
  await ocean.keyboard.press("Escape")
  const radar = await context.newPage()
  const radarFeed = await pulledFeed(radar)
  await radar.goto(`${DASHBOARD}/order-book-radar`)
  await expect(radar.locator("[data-feed]")).toHaveAttribute(
    "data-feed",
    "live"
  )
  // The one event, down both pages' sockets.
  const at = marketNow()
  oceanFeed.send(code, at)
  radarFeed.send(code, at)
  const told = async () => {
    let count = 0
    for (const page of [ocean, radar]) {
      count += await page
        .locator("[data-sonner-toast]")
        .filter({ hasText: `${code} · Wall pulled on the bid` })
        .count()
      count += await page.evaluate(
        (title) =>
          (
            window as unknown as { shownNotifications: Array<string> }
          ).shownNotifications.filter((shown) => shown === title).length,
        `${code} · Wall pulled on the bid`
      )
    }
    return count
  }
  await expect.poll(told).toBe(1)
  // And no second one follows.
  await ocean.waitForTimeout(1_000)
  expect(await told()).toBe(1)
})
