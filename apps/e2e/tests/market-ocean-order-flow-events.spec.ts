// Order flow events on Market Ocean, spec apinrdw/kumora#605 ("Order flow
// events: on the page"): an Exhaustion's row in the Sonar pane's Events
// feed with its ▲E mark, the scanner row's last-event chip, and the row
// selecting its code in place with `?code=&event=`, whose Book readout lists
// it picked and whose candle and footprint charts mark it, ringed, with its
// tooltip on hover. An earlier event picked in the readout's list brings
// both charts to its minute.
//
// The code's book goes through the relay to the Test stage's trading-day
// object, so the scanner has its row. An Exhaustion needs six minutes of
// trades, so Playwright adds one to each snapshot instead, as the Sonar's
// spec adds scanner figures (market-ocean-sonar-scanner.spec.ts).
import type { Locator, Page } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow, wibDate, wibInstant, wibTime } from "../support/clock"
import { stripOf } from "../support/day-profiles"
import { freshCode, freshTradeNumbers, openIngest } from "../support/ingest"
import { stockbitTradeToday, stockbitOrderBookFrame } from "../support/stockbit"
import { expect, test } from "../support/test"

test.use({ storageState: MEMBER.storageState })

type WireEvent = Record<string, unknown> & { code: string; at: number }

// Every snapshot's scanner figures with `code` above the value floor, and
// its order flow events with `code`'s Exhaustion on `minute`, in the
// market's and, when selected, the code's. The code's own also hold a
// selling one at 09:10: a minute of the relay gap before the run's first
// frame, which both charts draw, some 50 bars before `minute`'s.
const withExhaustion = (page: Page, code: string, minute: number) =>
  page.routeWebSocket(/\/market-live\/live$/, (socket) => {
    const server = socket.connectToServer()
    server.onMessage((message) => {
      if (typeof message !== "string") return socket.send(message)
      const parsed = JSON.parse(message) as {
        _tag: string
        at: number
        selected?: string
        scannerFigures?: Array<[string, ...Array<number | null>]>
        orderFlowEvents?: Array<WireEvent>
        selectedOrderFlowEvents?: Array<WireEvent>
      }
      if (parsed._tag === "Snapshot") {
        const event: WireEvent = {
          kind: "exhaustion",
          code,
          at: minute,
          side: "buy",
          price: 1250,
          lots: 900,
          peakLots: 2400,
          ticks: 1,
          widestTicks: 5,
        }
        parsed.orderFlowEvents = [...(parsed.orderFlowEvents ?? []), event]
        if (parsed.selected === code)
          parsed.selectedOrderFlowEvents = [
            ...(parsed.selectedOrderFlowEvents ?? []),
            {
              ...event,
              at: wibInstant(`${wibDate(minute)}T09:10:00`),
              side: "sell",
            },
            event,
          ]
        parsed.scannerFigures = [
          ...(parsed.scannerFigures ?? []).filter(([each]) => each !== code),
          [code, null, null, 2e9, 0],
        ]
      }
      socket.send(JSON.stringify(parsed))
    })
  })

// The picked mark's centre on `chart`, in viewport pixels, once the chart
// shows it: its place is in the pane's pixels, from the chart's top left.
const pickedMark = async (chart: Locator) => {
  let centre = { x: 0, y: 0 }
  await expect(async () => {
    const [x, y] = (
      (await chart.getAttribute("data-picked-order-flow-at")) ?? ""
    )
      .split(",")
      .map(Number)
    const box = (await chart.boundingBox())!
    expect(x).toBeGreaterThanOrEqual(0)
    expect(x).toBeLessThanOrEqual(box.width)
    centre = { x: box.x + x!, y: box.y + y! }
  }).toPass({ timeout: 5_000 })
  return centre
}

test("an Exhaustion lists in the Sonar's feed and chip, and opens on Market Ocean's readout and charts", async ({
  page,
}) => {
  const code = freshCode("OF")
  const relay = await openIngest()
  await relay.sendStockbit([
    stockbitOrderBookFrame(code, "BID", [[1245, 2, 300]]),
    stockbitOrderBookFrame(code, "OFFER", [[1250, 2, 100]]),
  ])
  // One trade, so the charts have a price scale to mark on.
  const tradedAt = marketNow() - 5_000
  await relay.sendStockbit([
    stockbitTradeToday({
      seq: freshTradeNumbers() + 1,
      time: wibTime(tradedAt),
      ticker: code,
      price: 1250,
      lot: 1,
    }),
  ])
  // The Exhaustion fires on the trade's minute, so its mark sits on the
  // code's one candle, in a minute the relay gap before it shades too.
  await withExhaustion(page, code, Math.floor(tradedAt / 60_000) * 60_000)
  await page.goto(`${DASHBOARD}/market-ocean?market=sonar`)
  const sonar = page.getByRole("region", {
    name: "Sonar",
    exact: true,
  })
  await expect(sonar).toHaveAttribute("data-feed", "live")
  await sonar.getByRole("searchbox", { name: "Search" }).fill("OF")
  const chip = sonar
    .getByRole("region", { name: "Bid-heavy" })
    .locator(`[data-code="${code}"]`)
    .getByLabel("Last event")
  await expect(chip.locator("abbr")).toHaveText("▲E")

  // The feed, the Market group's Events tab at this width.
  await page
    .getByRole("tablist", { name: "Market", exact: true })
    .getByRole("tab", { name: "Events" })
    .click()
  const item = page
    .getByRole("tabpanel", { name: "Events" })
    .getByRole("region", { name: "Events" })
    .getByRole("button", { name: new RegExp(code) })
  await expect(item).toContainText("▲E")
  await expect(item).toContainText("Buying exhaustion at the day's high")
  await expect(item).toContainText(
    "buy-aggressor lots 2,400 → 900 a minute · range 5 → 1 ticks"
  )

  // In place: Market Ocean selects the code, landed on the event.
  await item.click()
  await expect(page).toHaveURL(
    new RegExp(`/market-ocean\\?.*code=${code}&.*event=${code}`)
  )
  const listed = page
    .getByRole("region", { name: "Book readout" })
    .getByRole("region", { name: "Events" })
  const picked = listed.getByRole("button", { name: /Buying exhaustion/ })
  await expect(picked).toHaveAttribute("aria-pressed", "true")
  await expect(picked).toContainText("▲E")

  const footprint = page.locator('[data-chart="footprint"]')
  await expect(footprint).toHaveAttribute("data-order-flow-marks", "2")
  await pickedMark(footprint)
  const candles = page.locator('[data-chart="candles"]')
  await expect(candles).toHaveAttribute("data-order-flow-marks", "2")
  await candles.scrollIntoViewIfNeeded()
  const landed = await pickedMark(candles)
  await page.mouse.move(landed.x, landed.y)
  const tip = page.getByRole("tooltip", { name: "Order flow event" })
  await expect(tip).toContainText("Buying exhaustion at the day's high")
  await expect(tip).toContainText(
    "buy-aggressor lots 2,400 → 900 a minute · range 5 → 1 ticks"
  )

  // The morning's event, off the left of both charts until it is picked.
  const before = await candles.getAttribute("data-picked-order-flow-at")
  const earlier = listed.getByRole("button", { name: /Selling exhaustion/ })
  await earlier.click()
  await expect(earlier).toHaveAttribute("aria-pressed", "true")
  await expect(candles).not.toHaveAttribute(
    "data-picked-order-flow-at",
    before ?? ""
  )
  await pickedMark(footprint)
  await candles.scrollIntoViewIfNeeded()
  const morning = await pickedMark(candles)
  await page.mouse.move(morning.x, morning.y)
  await expect(tip).toContainText("Selling exhaustion at the day's low")

  // On a screen wide enough for the day profiles' three columns, a picked event
  // lands in the middle of the plot left of them.
  await page.setViewportSize({ width: 1920, height: 1080 })
  await expect(candles).toHaveAttribute(
    "data-strip-columns",
    "Volume Delta TPO"
  )
  await picked.click()
  await expect(picked).toHaveAttribute("aria-pressed", "true")
  await expect
    .poll(async () => {
      const { plot, strip } = await stripOf(candles)
      const at = await candles.getAttribute("data-picked-order-flow-at")
      return Math.abs(Number(at?.split(",")[0]) - (plot - strip) / 2)
    })
    .toBeLessThan(4)
  relay.close()
})
