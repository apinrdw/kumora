// Market Ocean's market map (apinrdw/kumora#912, spec apinrdw/kumora#908):
// Market Ocean Bubbles' map, fed from the page's one viewer socket, its
// view in the URL; a click on a bubble selects its code in place, and the
// strip counts the market as Market Ocean Bubbles' strip does.
import type { Locator, Page } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow, wibTime } from "../support/clock"
import { seedStockSectors } from "../support/holdings"
import {
  ajaibTradeToday,
  freshCode,
  freshTradeNumbers,
  openIngest,
} from "../support/ingest"
import { expect, test } from "../support/test"

const PAGE = "/market-ocean"

test.use({ storageState: MEMBER.storageState })

const mapOf = (page: Page) =>
  page.getByRole("group", { name: /^Market Ocean Bubbles:/ })

const bubbleOf = (page: Page, code: string) =>
  mapOf(page).getByRole("link", { name: new RegExp(`^${code} `) })

// A node's centre once two recomputes a second apart placed it within 8 px,
// as market-bubbles.spec.ts reads it.
const settledAt = (node: Locator) =>
  node.evaluate(
    (el) =>
      new Promise<{ x: number; y: number }>((resolve, reject) => {
        let last: { x: number; y: number; at: number } | undefined
        const observer = new MutationObserver(() => {
          const box = el.getBoundingClientRect()
          const now = {
            x: box.x + box.width / 2,
            y: box.y + box.height / 2,
            at: performance.now(),
          }
          if (last !== undefined && now.at - last.at < 500) return
          const moved =
            last && box.width > 0
              ? Math.hypot(now.x - last.x, now.y - last.y)
              : Infinity
          last = now
          if (moved > 8) return
          observer.disconnect()
          resolve({ x: now.x, y: now.y })
        })
        observer.observe(el, {
          attributes: true,
          attributeFilter: ["points"],
          subtree: true,
        })
        setTimeout(() => reject(new Error("The node never settled.")), 15_000)
      })
  )

// A strip's market figures, joined: value, frequency and the counts.
const figuresOf = async (strip: Locator) =>
  (
    await Promise.all(
      ["Value", "Freq", "Up", "Down", "Unchanged"].map((figure) =>
        strip.getByLabel(figure).innerText()
      )
    )
  ).join("|")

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
  // The strip's market phase, as Market Ocean Bubbles' strip shows it.
  await expect(
    page.locator('[data-area="strip"]').getByLabel("Market phase")
  ).toBeVisible()

  // Market Ocean Bubbles beside it, open before the trade, so both hear it
  // live rather than one from its backfill.
  const bubblesPage = await page.context().newPage()
  await bubblesPage.goto(`${DASHBOARD}/market-bubbles`)
  const bubblesStrip = bubblesPage.getByRole("group", {
    name: "Market figures",
  })
  await expect(bubblesStrip).toBeVisible()

  const relay = await openIngest()
  await relay.sendAjaib([
    ajaibTradeToday({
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

  // The strip counts the day so far, as Market Ocean Bubbles' does: the
  // same figures, read until both pages have taken the same trades.
  const strip = page.getByRole("group", { name: "Market figures" })
  await expect(strip.getByLabel("Value")).toContainText("Rp")
  await expect(bubblesStrip.getByLabel("Value")).toContainText("Rp")
  await expect
    .poll(
      async () => {
        const [ocean, bubbles] = await Promise.all(
          [strip, bubblesStrip].map((group) => figuresOf(group))
        )
        return ocean === bubbles ? ocean : `${ocean} ≠ ${bubbles}`
      },
      { timeout: 10_000 }
    )
    .toMatch(/^Value Rp.*\|Freq \d/)
  await bubblesPage.close()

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
