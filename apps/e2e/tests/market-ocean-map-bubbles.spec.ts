// Market Ocean's market map, bubble by bubble (spec apinrdw/kumora#908, "Map
// bubbles"): the filters and their URL, hovering, dragging, search, the
// keyboard, the snapshot, reduced motion and the phone's Filters drawer. A
// click on a bubble selects its code in place.
import type { Page } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow, wibTime } from "../support/clock"
import { seedStockSectors } from "../support/holdings"
import { freshCode, freshTradeNumbers, openIngest } from "../support/ingest"
import { stockbitTradeToday } from "../support/stockbit"
import { bubbleOf, mapOf, settledAt, tipOf } from "../support/market-map"
import { expect, test } from "../support/test"

const PAGE = "/market-ocean"

test.use({ storageState: MEMBER.storageState })

// From 2560 px the map has an area of its own, beside nothing it shares a
// tab with.
const WIDE = { width: 2560, height: 1440 }

// The page on BBCA with `search` beside it, so no remembered code joins the
// URL.
const pageAt = (search = "") =>
  `${DASHBOARD}${PAGE}?code=BBCA${search === "" ? "" : `&${search}`}`

// The page's search params, whatever order the router writes them in.
const searchOf = (page: Page) =>
  Object.fromEntries(new URL(page.url()).searchParams)

// The map's pane: its filters, its freshness pill and the map.
const paneOf = (page: Page) => page.getByRole("region", { name: "Market map" })

// The socket's snapshot came: what follows reaches the map as deltas.
const mapLive = (page: Page) =>
  expect(paneOf(page)).toHaveAttribute("data-flow", "live")

const canvasOf = (page: Page) => mapOf(page).locator("canvas")

// Lets the test stop the market on its page: the specs share one day, and
// another test's codes joining the whole market would move the test's own from
// under the pointer. Before the page loads.
async function stoppableMarket(page: Page) {
  let stopped = false
  await page.routeWebSocket(/\/market-live\/live$/, (socket) => {
    const server = socket.connectToServer()
    server.onMessage((message) => {
      if (!stopped) socket.send(message)
    })
  })
  await page.route(/\/bubbles(\?|$)/, (route) =>
    stopped ? route.abort() : route.continue()
  )
  return () => {
    stopped = true
  }
}

// The largest bubble's code.
const largest = (page: Page) =>
  mapOf(page)
    .getByRole("link")
    .evaluateAll(
      (links) =>
        links
          .map((link) => ({
            code: link.getAttribute("data-node"),
            width: link.getBoundingClientRect().width,
          }))
          .sort((a, b) => b.width - a.width)[0]?.code
    )

// A PNG's width and height, from its IHDR chunk.
const pngSize = (png: Buffer) => ({
  width: png.readUInt32BE(16),
  height: png.readUInt32BE(20),
})

// A 1 × 1 PNG, answered for every logo.
const LOGO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
)

const sectorLabel = (page: Page, sector: string) =>
  mapOf(page).getByRole("button", { name: sector, exact: true })

const sectorLabels = (page: Page) =>
  mapOf(page)
    .getByRole("button")
    .evaluateAll((labels) =>
      labels.map((label) => label.getAttribute("data-node"))
    )

const windowOption = (page: Page, name: string) =>
  paneOf(page)
    .getByRole("radiogroup", { name: "Window" })
    .getByRole("radio", { name, exact: true })

const topOption = (page: Page, name: string) =>
  paneOf(page)
    .getByRole("radiogroup", { name: "Codes shown" })
    .getByRole("radio", { name })

test("the map draws the market's trades, keeps its view in the URL, and a click selects its code in place", async ({
  page,
}) => {
  await page.setViewportSize(WIDE)
  const stopMarket = await stoppableMarket(page)
  await page.goto(pageAt())
  await mapLive(page)

  // A code of its own, far larger than any other test's, so it leads the
  // map: today's object keeps every spec's trades.
  const relay = await openIngest()
  const base = freshTradeNumbers()
  const code = freshCode("BU")
  const time = wibTime(marketNow())
  await relay.sendStockbit([
    stockbitTradeToday({
      seq: base + 1,
      time,
      ticker: code,
      price: 50_000,
      lot: 300_000,
      board: "RG",
    }),
    stockbitTradeToday({
      seq: base + 2,
      time,
      ticker: code,
      price: 50_000,
      lot: 100_000,
      board: "RG",
      type: "SELL",
    }),
  ])
  relay.close()

  await expect.poll(() => largest(page)).toBe(code)
  await expect(windowOption(page, "5m")).toBeChecked()

  // Each window keeps it, and lands in the URL; the default leaves it.
  for (const window of ["1m", "30s", "D"]) {
    await windowOption(page, window).click()
    await expect.poll(() => searchOf(page)).toEqual({ code: "BBCA", window })
    await expect.poll(() => largest(page)).toBe(code)
  }
  await topOption(page, "Top 50").click()
  await expect
    .poll(() => searchOf(page))
    .toEqual({ code: "BBCA", window: "D", top: "50" })
  await windowOption(page, "5m").click()
  await expect.poll(() => searchOf(page)).toEqual({ code: "BBCA", top: "50" })

  // The keyboard picks too: one tab stop in, the arrows move and pick.
  await expect(windowOption(page, "5m")).toBeChecked()
  await paneOf(page).getByRole("combobox", { name: "Colour" }).focus()
  await page.keyboard.press("Tab")
  await expect(windowOption(page, "5m")).toBeFocused()
  await page.keyboard.press("ArrowRight")
  await expect(windowOption(page, "15m")).toBeFocused()
  await expect(windowOption(page, "15m")).toBeChecked()
  await expect
    .poll(() => searchOf(page))
    .toEqual({ code: "BBCA", window: "15m", top: "50" })
  await page.keyboard.press("ArrowLeft")
  await expect.poll(() => searchOf(page)).toEqual({ code: "BBCA", top: "50" })
  await expect(windowOption(page, "5m")).toBeChecked()
  await page.keyboard.press("Tab")
  await expect(topOption(page, "Top 50")).toBeFocused()

  // Hovering shows its figures: Rp2.00 T of value, half of it bought over the
  // sold, so a delta of +50.00%.
  stopMarket()
  const bubble = bubbleOf(page, code)
  const centre = await settledAt(bubble)
  await page.mouse.move(centre.x, centre.y)
  const tip = tipOf(page, code)
  await expect(tip).toContainText("Rp2.00 T")
  await expect(tip).toContainText("+50.00%")

  // Ctrl and the middle button open Market Ocean on it in a new tab.
  for (const press of [
    async () => {
      await page.keyboard.down("Control")
      await page.mouse.click(centre.x, centre.y)
      await page.keyboard.up("Control")
    },
    () => page.mouse.click(centre.x, centre.y, { button: "middle" }),
  ]) {
    const opened = page.context().waitForEvent("page")
    await press()
    const tab = await opened
    await expect(tab).toHaveURL(`${DASHBOARD}${PAGE}?code=${code}`)
    await tab.close()
  }
  await expect.poll(() => searchOf(page)).toEqual({ code: "BBCA", top: "50" })

  // A plain click selects it in place, the map's view kept.
  await page.mouse.click(centre.x, centre.y)
  await expect.poll(() => searchOf(page)).toEqual({ code, top: "50" })
  await expect(bubble).toHaveAttribute("aria-current", "true")
})

test("the page loads to a live map with no console errors", async ({
  page,
}) => {
  await page.setViewportSize(WIDE)
  const errors: string[] = []
  page.on("console", (message) => {
    // A 404 is an answer, not a page error: today's code list before a relay
    // sends one, a code with no logo.
    if (message.text().startsWith("Failed to load resource")) return
    if (message.type() === "error") errors.push(message.text())
  })
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto(pageAt())
  await mapLive(page)
  // The map's first recomputes are out.
  await page.waitForTimeout(2_000)
  expect(errors).toEqual([])
})

test("a link's Top N leaves the URL when it is the device's default, and stays when not", async ({
  page,
}) => {
  await page.setViewportSize(WIDE)
  await page.goto(pageAt("top=100&window=1m"))
  await expect
    .poll(() => searchOf(page))
    .toEqual({ code: "BBCA", window: "1m" })
  await expect(topOption(page, "Top 100")).toBeChecked()
  await page.goto(pageAt("top=50"))
  await expect(topOption(page, "Top 50")).toBeChecked()
  await expect.poll(() => searchOf(page)).toEqual({ code: "BBCA", top: "50" })
})

test("a large bubble draws its logo from the dashboard's own origin, and the map still exports", async ({
  page,
}) => {
  // No logo is synced outside Production: a code without one answers 404.
  const missing = await page.request.get(`${DASHBOARD}/logos/BBCA`)
  expect(missing.status()).toBe(404)

  const requested: Array<string> = []
  await page.route(`${DASHBOARD}/logos/*`, (route) => {
    requested.push(new URL(route.request().url()).pathname)
    return route.fulfill({ contentType: "image/png", body: LOGO })
  })
  await page.setViewportSize(WIDE)
  await page.goto(pageAt())
  await mapLive(page)

  // Four letters, as the market's codes are: a logo shows only when the code,
  // its metric and its size figure fit beside it, and a fresh code's ten
  // characters fit only past a radius the map's cap never reaches. No other
  // test trades it, and a run that finds it traded before only draws it larger.
  const code = "BLGO"
  const served = page.waitForResponse((response) =>
    response.url().endsWith(`/logos/${code}`)
  )
  const relay = await openIngest()
  await relay.sendStockbit([
    stockbitTradeToday({
      seq: freshTradeNumbers() + 1,
      time: wibTime(marketNow()),
      ticker: code,
      price: 50_000,
      lot: 300_000,
      board: "RG",
    }),
  ])
  relay.close()

  // Big enough for a logo, beside the other test's, which leads the map.
  await served
  const canvas = canvasOf(page)
  expect(requested).toContain(`/logos/${code}`)
  // A tainted canvas throws here. Two frames, so the logo has been drawn.
  const exported = await canvas.evaluate(
    (surface: HTMLCanvasElement) =>
      new Promise<string>((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => resolve(surface.toDataURL("image/png")))
        )
      )
  )
  expect(exported).toMatch(/^data:image\/png;base64,/)
})

test("search rings a code without moving the map, a drag lets it go home, and the snapshot saves the map with its caption", async ({
  page,
}) => {
  await page.setViewportSize(WIDE)
  // A sector no other test seeds, shown alone: the specs share one day, and
  // another test's codes joining the map would move this one's bubble from
  // under the pointer. Seeded before the page reads the sector map.
  const code = freshCode("BS")
  seedStockSectors({ [code]: "Healthcare" })
  await page.goto(pageAt("sector=Healthcare"))
  await mapLive(page)
  const shown = { code: "BBCA", sector: "Healthcare" }

  // Big enough to hover and drag, yet smaller than the first test's code,
  // which leads the map: this test finds its code by search, not by size.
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
  relay.close()

  // The strip counts the day so far.
  const strip = page.getByRole("group", { name: "Market figures" })
  await expect(strip.getByLabel("Value")).toContainText("Rp")

  const canvas = canvasOf(page)
  const bubble = bubbleOf(page, code)
  await expect(canvas).toHaveAttribute("data-matches", "0")
  await settledAt(bubble)
  const count = await mapOf(page).getByRole("link").count()
  await paneOf(page)
    .getByRole("searchbox", { name: "Find a stock code" })
    .fill(code)
  await expect(canvas).toHaveAttribute("data-matches", "1")
  // Search only highlights: every bubble stays on the map.
  expect(await mapOf(page).getByRole("link").count()).toBe(count)
  const found = await settledAt(bubble)

  // Hovering shows its figures; its bubble grows without moving away from
  // under the pointer, so the tooltip stays.
  await page.mouse.move(found.x, found.y)
  const tip = tipOf(page, code)
  await expect(tip).toBeVisible()
  await page.waitForTimeout(1000)
  await expect(tip).toBeVisible()

  // A drag holds it under the pointer, selects nothing, and on release it
  // eases back toward the cluster. Toward the map's middle, so it stays on
  // the map.
  const map = (await canvas.boundingBox())!
  const to = {
    x: found.x + (found.x < map.x + map.width / 2 ? 120 : -120),
    y: found.y + (found.y < map.y + map.height / 2 ? 60 : -60),
  }
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 12 })
  await expect
    .poll(async () => {
      const box = (await bubble.boundingBox())!
      return Math.hypot(
        box.x + box.width / 2 - to.x,
        box.y + box.height / 2 - to.y
      )
    })
    .toBeLessThan(3)
  await expect(page.getByRole("tooltip")).toHaveCount(0)
  await page.mouse.up()
  const home = await settledAt(bubble)
  expect(Math.hypot(home.x - to.x, home.y - to.y)).toBeGreaterThan(60)

  // Escape lets a drag go, its button still down.
  await page.mouse.move(home.x, home.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 12 })
  await page.keyboard.press("Escape")
  const again = await settledAt(bubble)
  expect(Math.hypot(again.x - to.x, again.y - to.y)).toBeGreaterThan(60)
  await page.mouse.up()
  expect(searchOf(page)).toEqual(shown)

  // The snapshot: the canvas at its pixel ratio, with the caption strip
  // under it, named for the time in WIB.
  const ratio = await page.evaluate(() => Math.min(2, window.devicePixelRatio))
  const box = (await canvas.boundingBox())!
  const saved = page.waitForEvent("download")
  await paneOf(page).getByRole("button", { name: "Snapshot" }).click()
  const download = await saved
  expect(download.suggestedFilename()).toMatch(
    /^market-ocean-map-\d{8}-\d{6}\.png$/
  )
  const chunks: Array<Buffer> = []
  for await (const chunk of await download.createReadStream())
    chunks.push(chunk as Buffer)
  const png = Buffer.concat(chunks)
  expect(png.subarray(1, 4).toString()).toBe("PNG")
  const size = pngSize(png)
  expect(size.width).toBe(Math.round(box.width * ratio))
  // The caption strip: 8 px above and below its lines of 18 px, as many as
  // the pane's width wraps it to.
  const caption = (size.height - Math.round(box.height * ratio)) / ratio
  expect([1, 2, 3, 4].map((lines) => 16 + 18 * lines)).toContain(
    Math.round(caption)
  )
})

test("a sector label's click shows that sector alone, and the Sector filter brings the rest back", async ({
  page,
}) => {
  await page.setViewportSize(WIDE)
  // Before the page loads: it reads the sector map once a visit.
  const code = freshCode("BS")
  seedStockSectors({ [code]: "Energy" })
  const stopMarket = await stoppableMarket(page)
  await page.goto(pageAt())
  await mapLive(page)

  // An Energy code, under the other test's Rp2.00 T so it never takes that
  // test's lead, and an Unclassified one.
  const relay = await openIngest()
  const base = freshTradeNumbers()
  const other = freshCode("BX")
  const time = wibTime(marketNow())
  await relay.sendStockbit([
    stockbitTradeToday({
      seq: base + 1,
      time,
      ticker: code,
      price: 50_000,
      lot: 100_000,
      board: "RG",
    }),
    stockbitTradeToday({
      seq: base + 2,
      time,
      ticker: other,
      price: 1_000,
      lot: 1_000,
    }),
  ])
  relay.close()

  await expect.poll(() => sectorLabels(page)).toContain("Energy")
  await expect.poll(() => sectorLabels(page)).toContain("Unclassified")
  await expect(bubbleOf(page, code)).toHaveCount(1)
  await expect(bubbleOf(page, other)).toHaveCount(1)

  stopMarket()
  const sector = paneOf(page).getByRole("combobox", { name: "Sector" })
  const label = await settledAt(sectorLabel(page, "Energy"))
  await page.mouse.click(label.x, label.y)
  await expect
    .poll(() => searchOf(page))
    .toEqual({ code: "BBCA", sector: "Energy" })
  await expect.poll(() => sectorLabels(page)).toEqual(["Energy"])
  await expect.poll(() => largest(page)).toBe(code)
  await expect(sector).toContainText("Energy")

  // Unclassified is a sector like any other.
  await sector.click()
  await page.getByRole("option", { name: "Unclassified" }).click()
  await expect
    .poll(() => searchOf(page))
    .toEqual({ code: "BBCA", sector: "Unclassified" })
  await expect.poll(() => sectorLabels(page)).toEqual(["Unclassified"])
  await expect(bubbleOf(page, code)).toHaveCount(0)

  await sector.click()
  await page.getByRole("option", { name: "All sectors" }).click()
  await expect.poll(() => searchOf(page)).toEqual({ code: "BBCA" })
  await expect.poll(() => sectorLabels(page)).toContain("Energy")
  await expect.poll(() => sectorLabels(page)).toContain("Unclassified")
})

test("the keyboard reaches each bubble and sector label, shows its figures and selects it", async ({
  page,
}) => {
  await page.setViewportSize(WIDE)
  // A sector no other test seeds, shown alone.
  const large = freshCode("BK")
  const small = freshCode("BK")
  seedStockSectors({ [large]: "Technology", [small]: "Technology" })
  const shown = { code: "BBCA", sector: "Technology" }
  await page.goto(pageAt())
  await mapLive(page)
  const relay = await openIngest()
  const base = freshTradeNumbers()
  const time = wibTime(marketNow())
  await relay.sendStockbit(
    [large, small].map((ticker, index) =>
      stockbitTradeToday({
        seq: base + index + 1,
        time,
        ticker,
        price: 50_000,
        lot: index === 0 ? 80_000 : 20_000,
        board: "RG",
      })
    )
  )
  relay.close()

  // A label's Enter shows its sector alone, the focus still on it.
  const label = sectorLabel(page, "Technology")
  await expect(label).toBeVisible()
  await label.focus()
  await page.keyboard.press("Enter")
  await expect.poll(() => searchOf(page)).toEqual(shown)
  await expect.poll(() => sectorLabels(page)).toEqual(["Technology"])
  await expect(label).toBeFocused()
  await settledAt(bubbleOf(page, large))
  await settledAt(bubbleOf(page, small))

  // One tab stop, between Snapshot and what follows the map: the node last
  // focused.
  await page.keyboard.press("Home")
  await paneOf(page).getByRole("button", { name: "Snapshot" }).focus()
  await page.keyboard.press("Tab")
  await expect(bubbleOf(page, large)).toBeFocused()
  await expect(tipOf(page, large)).toBeVisible()
  await expect(page.getByRole("tooltip")).toHaveCount(1)
  await page.keyboard.press("Tab")
  expect(
    await mapOf(page).evaluate((map) => map.contains(document.activeElement))
  ).toBe(false)
  await page.keyboard.press("Shift+Tab")

  await page.keyboard.press("End")
  await expect(bubbleOf(page, small)).toBeFocused()
  await expect(tipOf(page, small)).toBeVisible()
  // A few recomputes leave the focus where it is.
  await page.waitForTimeout(2_500)
  await expect(bubbleOf(page, small)).toBeFocused()
  await expect(tipOf(page, small)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("tooltip")).toHaveCount(0)
  await expect(bubbleOf(page, small)).toBeFocused()

  // The label is above its cluster; shown alone, it does nothing.
  for (let press = 0; press < 3; press++) await page.keyboard.press("ArrowUp")
  await expect(label).toBeFocused()
  await page.keyboard.press("Enter")
  expect(searchOf(page)).toEqual(shown)
  await page.keyboard.press("ArrowDown")
  await expect(label).not.toBeFocused()

  await page.keyboard.press("Home")
  await expect(bubbleOf(page, large)).toBeFocused()
  await page.keyboard.press("Enter")
  await expect
    .poll(() => searchOf(page))
    .toEqual({ code: large, sector: "Technology" })
  await expect(bubbleOf(page, large)).toHaveAttribute("aria-current", "true")
})

// How many different pictures the canvas shows while `act` runs and for a
// second and a half after, longer than a recompute.
async function picturesDuring(page: Page, act: () => Promise<unknown>) {
  const counted = canvasOf(page).evaluate(
    (surface: HTMLCanvasElement) =>
      new Promise<number>((resolve) => {
        // Small, so that reading it each frame holds nothing up.
        const small = document.createElement("canvas")
        small.width = 320
        small.height = 200
        const context = small.getContext("2d")!
        const pictures = new Set<string>()
        const until = performance.now() + 1_500
        const look = () => {
          context.clearRect(0, 0, 320, 200)
          context.drawImage(surface, 0, 0, 320, 200)
          pictures.add(small.toDataURL())
          if (performance.now() < until) requestAnimationFrame(look)
          else resolve(pictures.size)
        }
        look()
      })
  )
  await act()
  return counted
}

test("under reduced motion the map is still, a drag jumps home, and the setting takes effect on the open page", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.setViewportSize(WIDE)
  // A sector no other test seeds, shown alone, over the whole day: no trade
  // leaves it while the test runs. Small trades, so their bubbles barely move
  // the other tests' whole market.
  const large = freshCode("BR")
  const small = freshCode("BR")
  seedStockSectors({ [large]: "Financials", [small]: "Financials" })
  await page.goto(pageAt("sector=Financials&window=D"))
  await mapLive(page)
  const relay = await openIngest()
  const base = freshTradeNumbers()
  const time = wibTime(marketNow())
  const trade = (seq: number, ticker: string, lot: number) =>
    stockbitTradeToday({ seq: base + seq, time, ticker, price: 50_000, lot })
  await relay.sendStockbit([trade(1, large, 8_000), trade(2, small, 2_000)])
  const bubble = bubbleOf(page, large)
  await expect(bubble).toBeVisible()
  await expect(bubbleOf(page, small)).toBeVisible()
  const home = await settledAt(bubble)

  // The recompute that brings a trade draws one picture, a hover another; a
  // map that eased would draw dozens. Some room for the page's own.
  const joined = await picturesDuring(page, () =>
    relay.sendStockbit([trade(3, small, 4_000)])
  )
  relay.close()
  expect(joined).toBeLessThanOrEqual(5)
  const at = await settledAt(bubble)
  expect(Math.hypot(at.x - home.x, at.y - home.y)).toBeLessThan(400)
  const hovered = await picturesDuring(page, () => page.mouse.move(at.x, at.y))
  expect(hovered).toBeLessThanOrEqual(5)
  await expect(tipOf(page, large)).toBeVisible()

  const centre = async () => {
    const box = (await bubble.boundingBox())!
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  const offFrom = async (from: { x: number; y: number }) => {
    const now = await centre()
    return Math.hypot(now.x - from.x, now.y - from.y)
  }
  const other = await bubbleOf(page, small).boundingBox()
  // Toward the map's middle, so it stays on the map.
  const map = (await canvasOf(page).boundingBox())!
  const to = {
    x: at.x + (at.x < map.x + map.width / 2 ? 120 : -120),
    y: at.y + (at.y < map.y + map.height / 2 ? 60 : -60),
  }
  for (const release of [
    () => page.mouse.up(),
    () => page.keyboard.press("Escape"),
  ]) {
    await page.mouse.move(at.x, at.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 12 })
    await expect.poll(() => offFrom(to)).toBeLessThan(3)
    expect(await bubbleOf(page, small).boundingBox()).toEqual(other)
    await release()
    // At once, not eased: a live map's takes a second and more.
    await expect.poll(() => offFrom(at), { timeout: 500 }).toBeLessThan(3)
    await page.mouse.up()
  }
  await page.mouse.move(5, 5)

  await page.emulateMedia({ reducedMotion: "no-preference" })
  const eased = await picturesDuring(page, () => page.mouse.move(at.x, at.y))
  expect(eased).toBeGreaterThan(5)
})

test("with nothing trading the map comes to rest, and a hover leaves its bubbles still", async ({
  page,
}) => {
  test.setTimeout(90_000)
  await page.setViewportSize(WIDE)
  // As under reduced motion above: a sector shown alone, over the whole day.
  const sector = "Properties & Real Estate"
  const codes = Array.from({ length: 8 }, () => freshCode("BN"))
  seedStockSectors(Object.fromEntries(codes.map((code) => [code, sector])))
  await page.goto(pageAt(`sector=${encodeURIComponent(sector)}&window=D`))
  await mapLive(page)
  const relay = await openIngest()
  const base = freshTradeNumbers()
  const time = wibTime(marketNow())
  const trade = (seq: number, ticker: string, lot: number) =>
    stockbitTradeToday({ seq: base + seq, time, ticker, price: 50_000, lot })
  await relay.sendStockbit(
    codes.map((code, at) => trade(at + 1, code, 500 * (at + 1)))
  )
  relay.close()
  const bubble = bubbleOf(page, codes[0]!)
  await expect(bubble).toBeVisible()

  // 600 frames after the last change: ten seconds at 60 a second, but twenty
  // on CI's machines, which draw about 30.
  const still = () => picturesDuring(page, () => Promise.resolve())
  await expect.poll(still, { timeout: 60_000 }).toBe(1)
  const at = await settledAt(bubble)
  const places = () =>
    Promise.all(codes.map((code) => bubbleOf(page, code).boundingBox()))
  const before = await places()
  // The bubble grows, over some pictures, and that is all: one that moved the
  // map would have it paint for ten seconds more.
  const hovered = await picturesDuring(page, () => page.mouse.move(at.x, at.y))
  expect(hovered).toBeGreaterThan(5)
  await expect(tipOf(page, codes[0]!)).toBeVisible()
  await expect.poll(still, { timeout: 5_000 }).toBe(1)
  // Each second's recompute places the links where the bubbles are.
  expect(await places()).toEqual(before)
  await page.mouse.move(5, 5)
  await expect(tipOf(page, codes[0]!)).toBeHidden()
})

// Two codes with "BF", the second the larger, sent to the live map of `sector`,
// which no other test seeds, shown alone.
async function showTwo(page: Page, sector: string) {
  const small = freshCode("BF")
  const large = freshCode("BF")
  seedStockSectors({ [small]: sector, [large]: sector })
  await page.goto(pageAt(`sector=${sector}`))
  await mapLive(page)
  const relay = await openIngest()
  const base = freshTradeNumbers()
  const time = wibTime(marketNow())
  await relay.sendStockbit(
    [small, large].map((ticker, index) =>
      stockbitTradeToday({
        seq: base + index + 1,
        time,
        ticker,
        price: 50_000,
        lot: index === 0 ? 40_000 : 80_000,
        board: "RG",
      })
    )
  )
  relay.close()
  await expect(bubbleOf(page, small)).toHaveCount(1)
  await expect(bubbleOf(page, large)).toHaveCount(1)
  return { small, large, shown: { code: "BBCA", sector } }
}

test("Enter in Find a code focuses the largest match, and Escape clears the search", async ({
  page,
}) => {
  await page.setViewportSize(WIDE)
  const { large, shown } = await showTwo(page, "Infrastructures")
  const canvas = canvasOf(page)
  const field = paneOf(page).getByRole("searchbox", {
    name: "Find a stock code",
  })

  // Nothing matches: the focus stays.
  await field.fill("QQQQQ")
  await field.press("Enter")
  await expect(field).toBeFocused()
  await expect(page.getByRole("tooltip")).toHaveCount(0)

  // Typing only rings.
  await field.fill("bf")
  await expect(canvas).toHaveAttribute("data-matches", "2")
  await expect(field).toBeFocused()
  await expect(page.getByRole("tooltip")).toHaveCount(0)

  await field.press("Enter")
  await expect(bubbleOf(page, large)).toBeFocused()
  await expect(tipOf(page, large)).toBeVisible()
  await expect(canvas).toHaveAttribute("data-matches", "2")

  await field.focus()
  await field.press("Escape")
  await expect(field).toHaveValue("")
  await expect(field).toBeFocused()
  await expect(canvas).toHaveAttribute("data-matches", "0")

  // With nothing to find, Enter stays too.
  await field.press("Enter")
  await expect(field).toBeFocused()

  await field.fill(large)
  await field.press("Enter")
  await expect(bubbleOf(page, large)).toBeFocused()
  expect(searchOf(page)).toEqual(shown)
  await page.keyboard.press("Enter")
  await expect.poll(() => searchOf(page)).toEqual({ ...shown, code: large })
})

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  // The map's pane, the narrow bar's first, scrolled into view under the
  // charts.
  const mapInView = (page: Page) => paneOf(page).scrollIntoViewIfNeeded()

  test("a link's Top 50 leaves the URL, and its Top 100 stays", async ({
    page,
  }) => {
    const checked = async (n: string) => {
      await paneOf(page).getByRole("button", { name: "Filters" }).tap()
      const drawer = page.getByRole("dialog", { name: "Filters" })
      await expect(
        drawer
          .getByRole("radiogroup", { name: "Codes shown" })
          .getByRole("radio", { name: n })
      ).toBeChecked()
      await drawer.getByRole("button", { name: "Close" }).tap()
      await expect(drawer).toHaveCount(0)
    }
    await page.goto(pageAt("top=50"))
    await mapLive(page)
    await expect.poll(() => searchOf(page)).toEqual({ code: "BBCA" })
    await checked("Top 50")
    await page.goto(pageAt("top=100"))
    await mapLive(page)
    await checked("Top 100")
    await expect
      .poll(() => searchOf(page))
      .toEqual({ code: "BBCA", top: "100" })
  })

  test("the Filters drawer closes by dragging, Escape, outside press and Close", async ({
    page,
  }) => {
    await page.goto(pageAt())
    await mapLive(page)
    const trigger = paneOf(page).getByRole("button", { name: "Filters" })
    const drawer = page.getByRole("dialog", { name: "Filters" })
    const open = async () => {
      await trigger.click()
      await expect(drawer).toBeInViewport({ ratio: 1 })
    }

    // It rests on the bottom edge, across the screen.
    await open()
    await expect
      .poll(async () => {
        const { x, y, width, height } = (await drawer.boundingBox())!
        return [x, width, Math.round(y + height)]
      })
      .toEqual([0, 390, 844])

    const { y } = (await drawer.boundingBox())!
    await page.mouse.move(195, y + 20)
    await page.mouse.down()
    await page.mouse.move(195, y + 300, { steps: 10 })
    await page.mouse.up()
    await expect(drawer).toHaveCount(0)

    // Escape closes an open select first, then the drawer.
    await open()
    await drawer.getByRole("combobox", { name: "Sector" }).click()
    await expect(page.getByRole("option", { name: "Energy" })).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByRole("option", { name: "Energy" })).toHaveCount(0)
    await expect(drawer).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(drawer).toHaveCount(0)
    await expect(trigger).toBeFocused()

    await open()
    await page.mouse.click(195, 60)
    await expect(drawer).toHaveCount(0)

    await open()
    await drawer.getByRole("button", { name: "Close" }).click()
    await expect(drawer).toHaveCount(0)
  })

  test("a finger's swipe down closes the Filters drawer, its choices kept", async ({
    page,
  }) => {
    await page.goto(pageAt())
    await mapLive(page)
    await paneOf(page).getByRole("button", { name: "Filters" }).tap()
    const drawer = page.getByRole("dialog", { name: "Filters" })
    await expect(drawer).toBeInViewport({ ratio: 1 })
    await drawer.getByRole("combobox", { name: "Sector" }).tap()
    await page.getByRole("option", { name: "Energy" }).tap()
    const chosen = { code: "BBCA", sector: "Energy" }
    await expect.poll(() => searchOf(page)).toEqual(chosen)
    const { y } = (await drawer.boundingBox())!
    const touch = await page.context().newCDPSession(page)
    const at = (by: number) => ({ x: 195, y: Math.round(y + 20 + by) })
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [at(0)],
    })
    for (let by = 25; by <= 250; by += 25)
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [at(by)],
      })
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    })
    await expect(drawer).toHaveCount(0)
    expect(searchOf(page)).toEqual(chosen)
  })

  test("the Filters drawer opens on Top 50, a tap shows a bubble's figures, a tap on another moves them, and a second tap selects its code", async ({
    page,
  }) => {
    // A sector no other test seeds, shown alone. The second is twice the
    // first's radius, so the first's grown bubble, drawn in from an edge, never
    // reaches the second's centre.
    const first = freshCode("BP")
    const second = freshCode("BQ")
    seedStockSectors({
      [first]: "Basic Materials",
      [second]: "Basic Materials",
    })
    const shown = { code: "BBCA", sector: "Basic Materials" }
    await page.goto(pageAt("sector=Basic+Materials"))
    await mapLive(page)

    // Big enough to tap, under the first test's Rp2.00 T.
    const relay = await openIngest()
    const base = freshTradeNumbers()
    const time = wibTime(marketNow())
    await relay.sendStockbit(
      [first, second].map((ticker, index) =>
        stockbitTradeToday({
          seq: base + index + 1,
          time,
          ticker,
          price: 50_000,
          lot: index === 0 ? 50_000 : 200_000,
          board: "RG",
        })
      )
    )
    relay.close()

    // Every control is in the drawer, so the map keeps the pane's width
    // inside its card's padding, and the phone's Top 50 stays out of the URL.
    const canvas = canvasOf(page)
    const pane = (await paneOf(page).boundingBox())!
    expect((await canvas.boundingBox())!.width).toBeGreaterThanOrEqual(
      pane.width - 20
    )
    const find = async (code: string) => {
      await paneOf(page).getByRole("button", { name: "Filters" }).tap()
      const drawer = page.getByRole("dialog", { name: "Filters" })
      await expect(
        drawer
          .getByRole("radiogroup", { name: "Codes shown" })
          .getByRole("radio", { name: "Top 50" })
      ).toBeChecked()
      await expect(
        drawer.getByRole("combobox", { name: "Sector" })
      ).toBeVisible()
      await drawer
        .getByRole("searchbox", { name: "Find a stock code" })
        .fill(code)
      await drawer.getByRole("button", { name: "Close" }).tap()
      await expect(drawer).toHaveCount(0)
      await expect(canvas).toHaveAttribute("data-matches", "1")
      await mapInView(page)
      return settledAt(bubbleOf(page, code))
    }
    expect(searchOf(page)).toEqual(shown)

    // Only the canvas takes the finger's drag; the page scrolls elsewhere.
    expect(
      await canvas.evaluate((surface) => getComputedStyle(surface).touchAction)
    ).toBe("none")
    expect(
      await page.evaluate(() => getComputedStyle(document.body).touchAction)
    ).toBe("auto")

    const at = await find(first)
    await page.touchscreen.tap(at.x, at.y)
    await expect(tipOf(page, first)).toBeVisible()

    const next = await find(second)
    await page.touchscreen.tap(next.x, next.y)
    await expect(tipOf(page, second)).toBeVisible()
    await expect(page.getByRole("tooltip")).toHaveCount(1)
    expect(searchOf(page)).toEqual(shown)

    await page.touchscreen.tap(next.x, next.y)
    await expect.poll(() => searchOf(page)).toEqual({ ...shown, code: second })
    await expect(bubbleOf(page, second)).toHaveAttribute("aria-current", "true")
  })

  test("each bubble of a crowd shows its figures whole", async ({ page }) => {
    // A sector no other test seeds, shown alone.
    const sector = "Properties & Real Estate"
    const codes = Array.from({ length: 12 }, () => freshCode("BT"))
    seedStockSectors(Object.fromEntries(codes.map((code) => [code, sector])))
    await page.goto(pageAt(`sector=${encodeURIComponent(sector)}`))
    await mapLive(page)
    const relay = await openIngest()
    const base = freshTradeNumbers()
    const time = wibTime(marketNow())
    await relay.sendStockbit(
      codes.map((ticker, index) =>
        stockbitTradeToday({
          seq: base + index + 1,
          time,
          ticker,
          price: 50_000,
          lot: 50_000,
        })
      )
    )
    relay.close()
    await mapInView(page)
    await Promise.all(codes.map((code) => settledAt(bubbleOf(page, code))))
    for (const code of codes) {
      await bubbleOf(page, code).focus()
      await expect(tipOf(page, code)).toBeInViewport({ ratio: 1 })
    }
  })

  test("Enter in the drawer's Find a code closes it and focuses the largest match, and a tap selects its code", async ({
    page,
  }) => {
    const { large, shown } = await showTwo(page, "Industrials")
    const canvas = canvasOf(page)
    const trigger = paneOf(page).getByRole("button", { name: "Filters" })
    const drawer = page.getByRole("dialog", { name: "Filters" })
    const field = drawer.getByRole("searchbox", { name: "Find a stock code" })
    await trigger.tap()
    await expect(drawer).toBeInViewport({ ratio: 1 })

    // Nothing matches: the drawer stays.
    await field.fill("QQQQQ")
    await field.press("Enter")
    await expect(field).toBeFocused()
    await expect(drawer).toBeInViewport({ ratio: 1 })

    // Escape clears the search, then closes the drawer.
    await field.press("Escape")
    await expect(field).toHaveValue("")
    await expect(drawer).toBeInViewport({ ratio: 1 })
    await field.press("Escape")
    await expect(drawer).toHaveCount(0)
    await expect(trigger).toBeFocused()

    await trigger.tap()
    await expect(drawer).toBeInViewport({ ratio: 1 })
    await field.fill("bf")
    await field.press("Enter")
    await expect(drawer).toHaveCount(0)
    await expect(bubbleOf(page, large)).toBeFocused()
    await expect(tipOf(page, large)).toBeVisible()
    await expect(canvas).toHaveAttribute("data-matches", "2")
    expect(searchOf(page)).toEqual(shown)

    await mapInView(page)
    const at = await settledAt(bubbleOf(page, large))
    await expect(bubbleOf(page, large)).toBeFocused()
    await page.touchscreen.tap(at.x, at.y)
    await expect.poll(() => searchOf(page)).toEqual({ ...shown, code: large })
  })
})
