// Market Ocean's Sonar (apinrdw/kumora#913, of spec
// apinrdw/kumora#908): the scanner's toolbar, halves and events feed, fed
// from the page's one viewer socket. A row or an event selects its code for
// the whole page instead of unfolding or leaving it.
//
// Books go through the relay to the Test stage's trading-day object; the
// page's socket goes through Playwright, which writes each snapshot's
// scanner figures for this spec's codes, as market-ocean-sonar-scanner.spec.ts
// does.
// Search keeps each test to its own prefix.
import type { Locator, Page, WebSocketRoute } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow } from "../support/clock"
import { freshCode, openIngest } from "../support/ingest"
import { bookOf, eaten, withFigures } from "../support/ocean-sonar"
import { expect, test } from "../support/test"

test.use({ storageState: MEMBER.storageState })

const PAGE = "/market-ocean"

const sonar = (page: Page) =>
  page.getByRole("region", { name: "Sonar", exact: true })

// The Market group's bar, and the Watchlist · Book bar below 1280 px.
const marketBar = (page: Page) =>
  page.getByRole("tablist", { name: "Market", exact: true })
const columnBar = (page: Page) =>
  page.getByRole("tablist", { name: "Watchlist and Book", exact: true })

// The Sonar's feed in the Events tab, below 2560 px.
const eventsTab = async (page: Page) => {
  await marketBar(page).getByRole("tab", { name: "Events" }).click()
  return page
    .getByRole("tabpanel", { name: "Events" })
    .getByRole("region", { name: "Events" })
}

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
    ...bookOf(strong, 900, 100),
    ...bookOf(weak, 300, 100),
    ...bookOf(offer, 100, 300),
  ])
  await withFigures(page, [strong, weak, offer])
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&market=sonar`)
  await search(page, "OB")
  // As the Sonar ranks them: by imbalance, high to low.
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

test("an event's click selects its code and the book readout's list, under the book, lands on it, the Code tab kept", async ({
  page,
}) => {
  const code = freshCode("OE")
  const relay = await openIngest()
  await relay.sendStockbit(bookOf(code, 300, 100))
  // One event, 5 s before the first snapshot: each later snapshot lists the
  // same.
  let first: number | undefined
  await withFigures(page, [code], (sentAt) => [
    eaten(code, (first ??= sentAt), 5_000),
  ])
  // From 2560 px the Sonar holds the events under its halves.
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&market=sonar&pane=allCodes`)
  await search(page, "OE")
  const item = sonar(page)
    .getByRole("region", { name: "Events" })
    .getByRole("button", { name: new RegExp(code) })
  await expect(item).toContainText("Eaten")
  await item.click()
  await expect(page).toHaveURL(new RegExp(`[?&]code=${code}&.*event=`))
  await chartShows(page, code)
  // The readout sits under the book: the Code bar keeps its tab.
  const codeBar = page.getByRole("tablist", { name: "Code", exact: true })
  await expect(codeBar.getByRole("tab", { name: "All codes" })).toHaveAttribute(
    "aria-selected",
    "true"
  )
  await expect(page).toHaveURL(/[?&]pane=allCodes(&|$)/)
  const picked = page
    .getByRole("region", { name: "Book readout" })
    .getByRole("region", { name: "Events" })
    .getByRole("button", { name: /Eaten/ })
  await expect(picked).toHaveAttribute("aria-pressed", "true")
  await expect(picked).toBeInViewport()

  // Another Code tab keeps the event: the readout isn't behind it.
  await codeBar.getByRole("tab", { name: "Sweeps", exact: true }).click()
  await expect(
    codeBar.getByRole("tab", { name: "Sweeps", exact: true })
  ).toHaveAttribute("aria-selected", "true")
  await expect(page).toHaveURL(/[?&]pane=sweeps(&|$)/)
  await expect(page).toHaveURL(/[?&]event=/)
  await expect(picked).toHaveAttribute("aria-pressed", "true")
  relay.close()
})

test("from 1280 px, an event's click in the Events tab lands the readout, fixed under the book, on it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  const code = freshCode("OM")
  const relay = await openIngest()
  await relay.sendStockbit(bookOf(code, 300, 100))
  let first: number | undefined
  await withFigures(page, [code], (sentAt) => [
    eaten(code, (first ??= sentAt), 5_000),
  ])
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&market=sonar`)
  await expect(sonar(page)).toHaveAttribute("data-feed", "live")
  await search(page, "OM")
  const item = (await eventsTab(page)).getByRole("button", {
    name: new RegExp(code),
  })
  await expect(item).toContainText("Eaten")
  await item.click()
  await expect(page).toHaveURL(new RegExp(`[?&]code=${code}&.*event=`))
  await chartShows(page, code)
  const picked = page
    .getByRole("region", { name: "Book readout" })
    .getByRole("region", { name: "Events" })
    .getByRole("button", { name: /Eaten/ })
  await expect(picked).toHaveAttribute("aria-pressed", "true")
  await expect(picked).toBeInViewport()
  // The Events tab stays.
  await expect(
    marketBar(page).getByRole("tab", { name: "Events" })
  ).toHaveAttribute("aria-selected", "true")
  relay.close()
})

// What a `row`'s imbalance reads the moment its hidden pane shows again,
// before the browser paints it: a mutation observer runs right after React's
// commit, where a later effect would not have run yet.
const watchFirstShown = (row: Locator) =>
  row.evaluate((el) => {
    const seen: Array<string> = []
    Object.assign(window, { firstShown: seen })
    const watch = new MutationObserver(() => {
      if (el.getClientRects().length === 0) return
      seen.push(el.querySelector('[aria-label="Imbalance"]')!.textContent)
      watch.disconnect()
    })
    watch.observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    })
  })
const firstShown = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { firstShown: Array<string> }).firstShown
  )

test("the Sonar shown again after a rest behind the map never shows an old figure", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  const code = freshCode("OR")
  const relay = await openIngest()
  await relay.sendStockbit(bookOf(code, 300, 100))
  await withFigures(page, [code])
  await page.goto(`${DASHBOARD}${PAGE}?code=${code}&market=sonar`)
  // Hydrated: the Sonar's feed is live.
  await expect(sonar(page)).toHaveAttribute("data-feed", "live")
  await search(page, "OR")
  const row = half(page, "Bid-heavy").locator(`[data-code="${code}"]`)
  await expect(row.getByLabel("Imbalance")).toHaveText("+50%")
  await marketBar(page).getByRole("tab", { name: "Map" }).click()
  await expect(sonar(page)).toBeHidden()
  // The order book, never hidden, tells when the new book is in.
  await relay.sendStockbit(bookOf(code, 1_900, 100))
  await expect(
    page.getByRole("region", { name: "Order book", exact: true })
  ).toContainText("1,900")
  await watchFirstShown(
    page.locator(`[data-area="sonar"] [data-code="${code}"]`)
  )
  await marketBar(page).getByRole("tab", { name: "Sonar" }).click()
  await expect(row).toBeVisible()
  expect(await firstShown(page)).toEqual(["+90%"])
  relay.close()
})

test("the events feed keeps its scroll after a visit to the map, in the Events tab and under the Sonar", async ({
  page,
}) => {
  const code = freshCode("OS")
  const relay = await openIngest()
  await relay.sendStockbit(bookOf(code, 300, 100))
  let first: number | undefined
  await withFigures(page, [code], (sentAt) => {
    const at = (first ??= sentAt)
    return Array.from({ length: 60 }, (_, index) =>
      eaten(code, at, 1_000 * (index + 1))
    )
  })
  for (const [width, tab] of [
    [1920, "Events"],
    [5120, "Sonar"],
  ] as const) {
    await page.setViewportSize({ width, height: 1080 })
    await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&market=sonar`)
    // Hydrated: the Sonar's feed is live.
    await expect(sonar(page)).toHaveAttribute("data-feed", "live")
    await search(page, "OS")
    await marketBar(page).getByRole("tab", { name: tab }).click()
    const feed = page
      .getByRole("tabpanel", { name: tab })
      .getByRole("region", { name: "Events" })
    await expect(feed.getByRole("listitem")).toHaveCount(60)
    const scrolled = () => feed.evaluate((el) => el.scrollTop)
    await feed.evaluate((el) => {
      el.scrollTop = 200
    })
    expect(await scrolled()).toBe(200)
    await marketBar(page).getByRole("tab", { name: "Map" }).click()
    await expect(feed).toBeHidden()
    await marketBar(page).getByRole("tab", { name: tab }).click()
    await expect(feed).toBeVisible()
    expect(await scrolled(), `at ${width} px`).toBe(200)
  }
  relay.close()
})

test.describe("on a phone", () => {
  test.use({ hasTouch: true })

  test("an event's tap opens the Book tab, its readout's list landed on the event", async ({
    page,
  }) => {
    // The file's 5120 px, set before each test, made a phone's.
    await page.setViewportSize({ width: 390, height: 844 })
    const code = freshCode("OP")
    const relay = await openIngest()
    await relay.sendStockbit(bookOf(code, 300, 100))
    let first: number | undefined
    await withFigures(page, [code], (sentAt) => [
      eaten(code, (first ??= sentAt), 5_000),
    ])
    await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&market=sonar`)
    // Hydrated: the Sonar's feed is live.
    await expect(sonar(page)).toHaveAttribute("data-feed", "live")
    await search(page, "OP")
    const item = (await eventsTab(page)).getByRole("button", {
      name: new RegExp(code),
    })
    await expect(item).toContainText("Eaten")
    // The Watchlist tab shown: the event shows the Book tab instead.
    await columnBar(page).getByRole("tab", { name: "Watchlist" }).click()
    await item.click()
    await expect(page).toHaveURL(new RegExp(`[?&]code=${code}(&|$)`))
    const tabs = columnBar(page)
    await expect(tabs.getByRole("tab", { name: "Book" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    const picked = page
      .getByRole("region", { name: "Book readout" })
      .getByRole("region", { name: "Events" })
      .getByRole("button", { name: /Eaten/ })
    await expect(picked).toHaveAttribute("aria-pressed", "true")
    await expect(picked).toBeInViewport()
    relay.close()
  })

  test("an event's link made on a wider screen, with its pane, opens the Book tab landed on the event", async ({
    page,
  }) => {
    const code = freshCode("OL")
    const relay = await openIngest()
    await relay.sendStockbit(bookOf(code, 300, 100))
    let first: number | undefined
    await withFigures(page, [code], (sentAt) => [
      eaten(code, (first ??= sentAt), 5_000),
    ])
    // The link, from an event's click at the file's 5120 px: it keeps the
    // Market tab the reader had, the Sonar, and the Code tab, All codes.
    await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&market=sonar&pane=allCodes`)
    await search(page, "OL")
    await sonar(page)
      .getByRole("region", { name: "Events" })
      .getByRole("button", { name: new RegExp(code) })
      .click()
    await expect(page).toHaveURL(new RegExp(`[?&]code=${code}&.*event=`))
    const link = new URL(page.url())
    expect(link.searchParams.get("market")).toBe("sonar")
    expect(link.searchParams.get("pane")).toBe("allCodes")

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(link.href)
    const tabs = columnBar(page)
    await expect(tabs.getByRole("tab", { name: "Book" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    const picked = page
      .getByRole("region", { name: "Book readout" })
      .getByRole("region", { name: "Events" })
      .getByRole("button", { name: /Eaten/ })
    await expect(picked).toHaveAttribute("aria-pressed", "true")
    await expect(picked).toBeInViewport()

    // A tab of another bar keeps the event; another tab of its bar leaves it.
    await marketBar(page).getByRole("tab", { name: "Map" }).click()
    await expect(
      marketBar(page).getByRole("tab", { name: "Map" })
    ).toHaveAttribute("aria-selected", "true")
    await expect(page).toHaveURL(/[?&]event=/)
    await tabs.getByRole("tab", { name: "Watchlist" }).click()
    await expect(tabs.getByRole("tab", { name: "Watchlist" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    await expect(page).not.toHaveURL(/[?&]event=/)
    await expect(
      page.getByRole("region", { name: "Watchlist", exact: true })
    ).toBeVisible()
    relay.close()
  })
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

test("the Order Book Sonar's old address opens Market Ocean's Sonar pane", async ({
  page,
}) => {
  await page.goto(`${DASHBOARD}/order-book-radar`)
  await expect(page).toHaveURL(/\/market-ocean\?market=sonar$/)
  await expect(sonar(page)).toBeVisible()
})

test("with Market Ocean open in another tab, a book alert is told once", async ({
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
  await ocean.goto(`${DASHBOARD}${PAGE}?code=BBCA&market=sonar`)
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
  // A second Market Ocean, on its Sonar pane at the default width.
  const other = await context.newPage()
  const otherFeed = await pulledFeed(other)
  await other.goto(`${DASHBOARD}${PAGE}?code=BBCA&pane=sonar`)
  await expect(sonar(other)).toHaveAttribute("data-feed", "live")
  // The one event, down both pages' sockets.
  const at = marketNow()
  oceanFeed.send(code, at)
  otherFeed.send(code, at)
  const told = async () => {
    let count = 0
    for (const page of [ocean, other]) {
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
