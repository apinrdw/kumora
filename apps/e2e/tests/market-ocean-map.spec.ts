// Market Ocean's market map (apinrdw/kumora#912, spec apinrdw/kumora#908):
// the map Market Ocean Bubbles had, fed from the page's one viewer socket,
// its view in the URL; a click on a bubble selects its code in place, and
// the strip counts the market. Market Ocean Bubbles' old address lands here
// with its view.
import type { Page } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow, wibTime } from "../support/clock"
import { seedStockSectors } from "../support/holdings"
import { freshCode, freshTradeNumbers, openIngest } from "../support/ingest"
import { stockbitTradeToday } from "../support/stockbit"
import { bubbleOf, settledAt } from "../support/market-map"
import { expect, test } from "../support/test"

const PAGE = "/market-ocean"

test.use({ storageState: MEMBER.storageState })

// The page's viewer sockets open at once, the most ever: React's
// development double mount opens and closes one at once.
async function countSockets(page: Page) {
  let open = 0
  let most = 0
  await page.routeWebSocket(/\/market-live\/live$/, (socket) => {
    open += 1
    most = Math.max(most, open)
    const server = socket.connectToServer()
    socket.onMessage((message) => server.send(message))
    server.onMessage((message) => socket.send(message))
    socket.onClose(() => {
      open -= 1
    })
  })
  return { open: () => open, most: () => most }
}

test("the map draws the live day from the page's one socket, keeps its view in the URL, and a click on a bubble selects its code in place", async ({
  page,
}) => {
  await page.setViewportSize({ width: 2560, height: 1440 })
  // A sector no other spec seeds, shown alone, so no other test's code moves
  // this one's bubble from under the pointer.
  const code = freshCode("OM")
  const sector = "Transportation & Logistic"
  seedStockSectors({ [code]: sector })
  const sockets = await countSockets(page)
  await page.goto(
    `${DASHBOARD}${PAGE}?code=BBCA&sector=${encodeURIComponent(sector)}`
  )
  const map = page.getByRole("region", { name: "Market map" })
  await expect(map).toHaveAttribute("data-flow", "live")
  // The strip's market phase.
  await expect(
    page.locator('[data-area="strip"]').getByLabel("Market phase")
  ).toBeVisible()

  const relay = await openIngest()
  await relay.sendStockbit([
    stockbitTradeToday({
      seq: freshTradeNumbers() + 1,
      time: wibTime(marketNow()),
      ticker: code,
      price: 50_000,
      lot: 50_000,
    }),
  ])
  // A feed arriving: the map's freshness pill says Live.
  await expect(map).toContainText("LIVE")
  relay.close()

  const bubble = bubbleOf(page, code)
  await expect(bubble).toHaveAttribute(
    "href",
    new RegExp(`/market-ocean\\?code=${code}$`)
  )
  await expect(bubble).not.toHaveAttribute("aria-current", "true")

  // The strip counts the day so far.
  const strip = page.getByRole("group", { name: "Market figures" })
  await expect(strip.getByLabel("Value")).toContainText("Rp")
  await expect(strip.getByLabel("Freq")).toContainText(/\d/)

  // A filter changes the view and lands in the URL beside the code.
  await map
    .getByRole("radiogroup", { name: "Window" })
    .getByRole("radio", { name: "D", exact: true })
    .click()
  await expect(page).toHaveURL(/[?&]window=D(&|$)/)
  await expect(page).toHaveURL(/[?&]code=BBCA(&|$)/)
  await expect(bubble).toBeAttached()

  // A plain click selects in place: the charts follow, the map stays.
  const centre = await settledAt(bubble)
  await page.mouse.click(centre.x, centre.y)
  await expect(page).toHaveURL(new RegExp(`[?&]code=${code}(&|$)`))
  await expect(page).toHaveURL(/[?&]window=D(&|$)/)
  await expect(
    page.getByRole("region", { name: "Chart" }).getByRole("heading", {
      name: code,
      exact: true,
    })
  ).toBeVisible()
  await expect(bubble).toHaveAttribute("aria-current", "true")

  // Back returns to the code before.
  await page.goBack()
  await expect(page).toHaveURL(/[?&]code=BBCA(&|$)/)
  await expect(bubble).not.toHaveAttribute("aria-current", "true")

  // Still the page's one viewer socket.
  expect(sockets.open()).toBe(1)
})

test("a link to Market Ocean Bubbles opens Market Ocean's map with the view it names", async ({
  page,
}) => {
  // Wide enough for the map's filters in a row.
  await page.setViewportSize({ width: 2560, height: 1440 })
  await page.goto(`${DASHBOARD}/market-bubbles?window=D&sector=Energy`)
  await expect(page).toHaveURL(new RegExp(`${PAGE}\\?`))
  const search = new URL(page.url()).searchParams
  expect(search.get("window")).toBe("D")
  expect(search.get("sector")).toBe("Energy")
  const map = page.getByRole("region", { name: "Market map" })
  await expect(
    map
      .getByRole("radiogroup", { name: "Window" })
      .getByRole("radio", { name: "D", exact: true })
  ).toBeChecked()
})
