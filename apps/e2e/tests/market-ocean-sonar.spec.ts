// Market Ocean's Order Book Sonar (apinrdw/kumora#913, of spec
// apinrdw/kumora#908): the scanner's toolbar, halves and events feed, fed
// from the page's one viewer socket. A row or an event selects its code for
// the whole page instead of unfolding or leaving it.
//
// Books go through the relay to the Test stage's trading-day object; the
// page's socket goes through Playwright, which writes each snapshot's
// scanner figures for this spec's codes, as order-book-radar.spec.ts does.
// Search keeps each test to its own prefix.
import type { Page } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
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
        scannerFigures?: Array<[string, ...Array<number | null>]>
        bookEvents?: Array<WireEvent>
      }
      if (parsed._tag === "Snapshot") {
        parsed.bookEvents = [
          ...(parsed.bookEvents ?? []),
          ...events(parsed.at),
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
