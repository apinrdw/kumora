// Seam 1 of spec apinrdw/kumora#908, the watchlist books pane
// (apinrdw/kumora#914): each watchlist code on /market-ocean is a small order
// watched book, its best 5 levels a side with Freq, prices coloured against the
// previous close, live from the one viewer socket; dashes until its book
// comes. The header's picker adds a code to the next Select, × removes it,
// a click on a watched book selects its code, and a pin keeps its code at the
// front. The watchlist goes down the relay's ingest socket as the Ajaib
// on-demand set, whose PRICE frames stand in while Stockbit is lost, as on
// Market Live Waves (seam (b) of spec apinrdw/kumora#138).
import type { Locator, Page } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow } from "../support/clock"
import {
  freshCode,
  openIngest,
  storeRecordedCodeList,
  wibToday,
} from "../support/ingest"
import {
  stockbitIndexFrameNow,
  stockbitLivePriceFrameNow,
  stockbitOrderBookFrame,
} from "../support/stockbit"
import { expect, test } from "../support/test"
import {
  lastOnDemandCodes,
  openMarketOcean,
  WATCHLIST_KEY,
} from "../support/watchlist"

const PAGE = "/market-ocean"

const DASH = "—"

// The page's viewer socket, passed through Playwright so the test reads each
// Select the page sends.
async function recordSelects(page: Page) {
  const selects: Array<{ selected: string; watchlist: Array<string> }> = []
  await page.routeWebSocket(/\/market-live\/live$/, (socket) => {
    const server = socket.connectToServer()
    socket.onMessage((message) => {
      selects.push(JSON.parse(String(message)))
      server.send(message)
    })
  })
  return { last: () => selects.at(-1) }
}

test.use({ storageState: MEMBER.storageState })

test.beforeEach(({ request }) => storeRecordedCodeList(request))

test("a watched book shows dashes, then its best 5 levels a side with Freq coloured against the previous close, and follows its book", async ({
  page,
}) => {
  const relay = await openIngest()
  // A code of its own: today's object keeps every code's last book.
  const code = freshCode("WB")
  await page.addInitScript(
    ([key, seeded]) => window.localStorage.setItem(key, JSON.stringify(seeded)),
    [WATCHLIST_KEY, [code]] as const
  )
  await openMarketOcean(page)
  const shown = page
    .getByRole("region", { name: "Watchlist" })
    .locator(`[data-code="${code}"]`)
  const rows = shown.locator("tbody tr")
  await expect(rows).toHaveCount(5)
  for (let index = 0; index < 5; index++)
    await expect(rows.nth(index).getByRole("cell")).toHaveText(
      Array.from({ length: 8 }, () => DASH)
    )

  // A previous close of 1,000, then 5 levels a side: bids from the close
  // down, offers from a tick above it up; level n has n orders and 10·n lots.
  const levels = (prices: ReadonlyArray<number>) =>
    prices.map((price, index) => [price, index + 1, (index + 1) * 10] as const)
  await relay.sendStockbit([
    stockbitLivePriceFrameNow(code, 1_000, 1_000),
    stockbitOrderBookFrame(code, "BID", levels([1_000, 995, 990, 985, 980])),
    stockbitOrderBookFrame(
      code,
      "OFFER",
      levels([1_005, 1_010, 1_015, 1_020, 1_025])
    ),
  ])
  // Each side's outer cell is its lots per order: 10·n lots over n orders.
  await expect(rows.nth(0).getByRole("cell")).toHaveText([
    "10",
    "1",
    "10",
    "1,000",
    "1,005",
    "10",
    "1",
    "10",
  ])
  await expect(rows.nth(4).getByRole("cell")).toHaveText([
    "10",
    "5",
    "50",
    "980",
    "1,025",
    "50",
    "5",
    "10",
  ])
  // At the close Amber, above it green, below it red.
  await expect(rows.nth(0).getByRole("cell").nth(3)).toHaveClass(
    /\btext-warning\b/
  )
  await expect(rows.nth(0).getByRole("cell").nth(4)).toHaveClass(/\btext-up\b/)
  await expect(rows.nth(1).getByRole("cell").nth(3)).toHaveClass(
    /\btext-down\b/
  )
  await expect(shown.getByLabel("Last price")).toHaveText("1,000")
  await expect(shown.getByRole("meter", { name: "Imbalance" })).toBeVisible()

  // The book moves: the watched book follows.
  await relay.sendStockbit([
    stockbitOrderBookFrame(code, "BID", [[1_000, 9, 77]]),
  ])
  // 77 lots over 9 orders.
  await expect(rows.nth(0).getByRole("cell")).toHaveText([
    "9",
    "9",
    "77",
    "1,000",
    "1,005",
    "10",
    "1",
    "10",
  ])
  await expect(rows.nth(1).getByRole("cell").nth(0)).toHaveText(DASH)
  relay.close()
})

test("the header picker adds a watched book and sends it in the next Select, × removes it, the list survives a reload, and a click on a watched book selects its code", async ({
  page,
}) => {
  const socket = await recordSelects(page)
  await openMarketOcean(page)
  const watchlist = page.getByRole("region", { name: "Watchlist" })
  await expect(watchlist).toContainText("No codes yet. Add one above.")

  const add = watchlist.getByRole("combobox", { name: "Add code…" })
  for (const code of ["BREN", "AMAG"]) {
    await add.fill(code.toLowerCase())
    await watchlist
      .getByRole("option", { name: new RegExp(`^${code}`) })
      .first()
      .click()
  }
  const books = watchlist.locator("article[data-code]")
  await expect(books).toHaveCount(2)
  // In code order, though BREN was added first.
  await expect(books.nth(0)).toHaveAttribute("data-code", "AMAG")
  await expect(books.nth(1)).toHaveAttribute("data-code", "BREN")
  await expect
    .poll(() => socket.last()?.watchlist)
    .toEqual(expect.arrayContaining(["BREN", "AMAG"]))

  // Escape closes the list, which may lie over the watched books in a narrow column.
  await add.press("Escape")
  await watchlist.getByRole("button", { name: "Remove BREN" }).click()
  await expect(books).toHaveCount(1)
  await expect.poll(() => socket.last()?.watchlist).not.toContain("BREN")
  // Removing selects nothing.
  await expect(page).toHaveURL(new RegExp(`[?&]code=BBCA(&|$)`))

  await page.reload()
  await expect(books).toHaveCount(1)
  await expect(books.nth(0)).toHaveAttribute("data-code", "AMAG")

  // A click on the watched book's levels, away from its code, selects it: the
  // watched book's code button is stretched over the whole of it.
  const box = await books.nth(0).boundingBox()
  const level = await books.nth(0).locator("tbody tr").nth(2).boundingBox()
  await books.nth(0).click({
    position: { x: box!.width / 2, y: level!.y - box!.y + level!.height / 2 },
  })
  await expect(page).toHaveURL(new RegExp(`[?&]code=AMAG(&|$)`))
  await expect(
    page.getByRole("region", { name: "Chart" }).getByRole("heading", {
      name: "AMAG",
      exact: true,
    })
  ).toBeVisible()
})

test("at 5120 px the watched books flow side by side, about 330 px each, and wrap at the pane's edge", async ({
  page,
}) => {
  await page.setViewportSize({ width: 5120, height: 1440 })
  const codes = ["BBCA", "BBRI", "BMRI", "TLKM", "ASII", "BREN", "AMAG"]
  await page.addInitScript(
    ([key, seeded]) => window.localStorage.setItem(key, JSON.stringify(seeded)),
    [WATCHLIST_KEY, codes] as const
  )
  await openMarketOcean(page)
  const books = page
    .getByRole("region", { name: "Watchlist" })
    .locator("article[data-code]")
  await expect(books).toHaveCount(codes.length)
  const pane = (await page
    .locator('[data-area="watchlistBooks"]')
    .boundingBox())!
  const boxes = await Promise.all(
    codes.map(async (_, index) => (await books.nth(index).boundingBox())!)
  )
  const perRow = boxes.filter((box) => box.y === boxes[0]!.y).length
  // As many as fit: one more would not.
  expect(perRow).toBeGreaterThan(1)
  expect(perRow).toBe(
    Math.min(codes.length, Math.floor((pane.width + 8) / (320 + 8)))
  )
  for (const box of boxes) {
    expect(box.width).toBeGreaterThanOrEqual(320)
    expect(box.x + box.width).toBeLessThanOrEqual(pane.x + pane.width + 1)
  }
})

test("a pinned code's watched book moves to the front, pinned codes A to Z before the rest, and its pin survives a reload but not its removal", async ({
  page,
}) => {
  await page.addInitScript(
    ([key, seeded]) => {
      // Seeded once: a reload keeps what the page stored since.
      if (window.localStorage.getItem(key) === null)
        window.localStorage.setItem(key, JSON.stringify(seeded))
    },
    [WATCHLIST_KEY, ["BBCA", "TLKM", "ASII", "BREN"]] as const
  )
  await openMarketOcean(page)
  const watchlist = page.getByRole("region", { name: "Watchlist" })
  const books = watchlist.locator("article[data-code]")
  const order = () =>
    books.evaluateAll((all) => all.map((book) => book.dataset["code"]))
  await expect.poll(order).toEqual(["ASII", "BBCA", "BREN", "TLKM"])

  const pin = (code: string) =>
    watchlist.getByRole("button", { name: `Pin ${code}`, exact: true })
  await pin("TLKM").click()
  await pin("BREN").click()
  await expect(pin("TLKM")).toHaveAttribute("aria-pressed", "true")
  await expect.poll(order).toEqual(["BREN", "TLKM", "ASII", "BBCA"])
  // Pinning selects nothing.
  await expect(page).toHaveURL(new RegExp(`[?&]code=BBCA(&|$)`))

  await page.reload()
  await expect.poll(order).toEqual(["BREN", "TLKM", "ASII", "BBCA"])

  // Removed and added back, BREN starts unpinned.
  await watchlist.getByRole("button", { name: "Remove BREN" }).click()
  const add = watchlist.getByRole("combobox", { name: "Add code…" })
  await add.fill("bren")
  await watchlist.getByRole("option", { name: /^BREN/ }).first().click()
  await add.press("Escape")
  await expect(pin("BREN")).toHaveAttribute("aria-pressed", "false")
  await expect.poll(order).toEqual(["TLKM", "ASII", "BBCA", "BREN"])

  await pin("TLKM").click()
  await expect(pin("TLKM")).toHaveAttribute("aria-pressed", "false")
  await expect.poll(order).toEqual(["ASII", "BBCA", "BREN", "TLKM"])
})

// The Watchlist filter (spec apinrdw/kumora#1019): text above the watched
// books narrows them by stock code or company name, and Enter on a single
// match selects its code.
test("the Watchlist filter narrows the watched books by company name, counts them, keeps its text across 1280 px, and Enter selects the one match", async ({
  page,
}) => {
  await page.addInitScript(
    ([key, seeded]) => window.localStorage.setItem(key, JSON.stringify(seeded)),
    [WATCHLIST_KEY, ["BBCA", "BBRI", "BREN", "GOTO", "AMAG"]] as const
  )
  await openMarketOcean(page)
  const watchlist = page.getByRole("region", { name: "Watchlist" })
  const books = watchlist.locator("article[data-code]")
  const order = () =>
    books.evaluateAll((all) => all.map((book) => book.dataset["code"]))
  await expect.poll(order).toEqual(["AMAG", "BBCA", "BBRI", "BREN", "GOTO"])

  const field = watchlist.getByRole("searchbox", { name: "Filter watchlist" })
  await field.fill("bank")
  // Tells a text that never landed from books that don't follow it.
  await expect(field).toHaveValue("bank")
  await expect.poll(order).toEqual(["BBCA", "BBRI"])
  await expect(watchlist.getByText("2 of 5")).toBeVisible()

  // Below 1280 px the Watchlist moves into its tab and keeps its text.
  const width = page.viewportSize()!.width
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.getByRole("tab", { name: "Watchlist", exact: true }).click()
  await expect(field).toHaveValue("bank")
  await expect.poll(order).toEqual(["BBCA", "BBRI"])
  await page.setViewportSize({ width, height: 800 })
  await expect(field).toHaveValue("bank")

  await field.fill("rakyat")
  await expect.poll(order).toEqual(["BBRI"])
  await expect(watchlist.getByText("1 of 5")).toBeVisible()
  await field.press("Enter")
  await expect(page).toHaveURL(new RegExp(`[?&]code=BBRI(&|$)`))
  await expect(
    page.getByRole("region", { name: "Chart" }).getByRole("heading", {
      name: "BBRI",
      exact: true,
    })
  ).toBeVisible()

  // Esc brings every watched book back.
  await field.press("Escape")
  await expect(field).toHaveValue("")
  await expect.poll(order).toEqual(["AMAG", "BBCA", "BBRI", "BREN", "GOTO"])
})

// What surrounds a KInput's field: ui-sdk's default input-group look (its own
// height, padding, border, background and focus outline) would draw a second
// box around the field's own (apinrdw/kumora#1024).
const fieldFrame = (field: Locator) =>
  field.evaluate((input) => {
    const frame = input.parentElement!
    const style = getComputedStyle(frame)
    return {
      height: frame.getBoundingClientRect().height,
      fieldHeight: input.getBoundingClientRect().height,
      border: style.borderTopWidth,
      padding: `${style.paddingLeft} ${style.paddingRight}`,
      background: style.backgroundColor,
      outline: style.outlineStyle,
    }
  })

test("the Watchlist filter and the Add code picker each draw one 36 px field, and the filter's clear button empties it", async ({
  page,
}) => {
  await page.addInitScript(
    ([key, seeded]) => window.localStorage.setItem(key, JSON.stringify(seeded)),
    [WATCHLIST_KEY, ["BBCA", "BBRI"]] as const
  )
  await openMarketOcean(page)
  const watchlist = page.getByRole("region", { name: "Watchlist" })
  const filter = watchlist.getByRole("searchbox", { name: "Filter watchlist" })
  const add = watchlist.getByRole("combobox", { name: "Add code…" })
  const bare = {
    height: 36,
    fieldHeight: 36,
    border: "0px",
    padding: "0px 0px",
    background: "rgba(0, 0, 0, 0)",
    outline: "none",
  }
  for (const field of [add, filter]) {
    await field.focus()
    expect(await fieldFrame(field)).toEqual(bare)
  }
  await add.press("Escape")

  await filter.fill("bank")
  const clear = watchlist.getByRole("button", { name: "Clear filter" })
  await expect(clear).toBeVisible()
  expect(await fieldFrame(filter)).toEqual(bare)
  await clear.click()
  await expect(filter).toHaveValue("")
  await expect(filter).toBeFocused()
  await expect(clear).toBeHidden()
})

// Keeps back every task the page's React asks the browser for, as a busy page
// does, until `draw`: React asks for each through a MessageChannel.
const holdDrawing = (page: Page) =>
  page.evaluate(() => {
    const port: {
      postMessage: (this: MessagePort, message: unknown) => void
    } = MessagePort.prototype
    const { postMessage } = port
    const asked: Array<() => void> = []
    port.postMessage = function (message) {
      asked.push(() => postMessage.call(this, message))
    }
    Object.assign(window, {
      draw: () => {
        port.postMessage = postMessage
        for (const ask of asked) ask()
      },
    })
  })
const draw = (page: Page) =>
  page.evaluate(() => (Reflect.get(window, "draw") as () => void)())

// The browser hands the page a key press before its waiting tasks, and React
// then draws the press and a waiting update at once. ui-sdk's input group heard
// the press before the field did, so React drew in between and put the field's
// old text back (apinrdw/kumora#1229).
//
// Decision: ui-sdk's fix for a lost first letter is carried in the patch
// (docs/adr/0030-ui-sdk-s-fix-for-a-lost-first-letter-is-carried-in-the-patch.md)
test("the first letter typed into the Watchlist filter stays when the page has an update to draw", async ({
  page,
}) => {
  await page.addInitScript(
    ([key, seeded]) => window.localStorage.setItem(key, JSON.stringify(seeded)),
    [WATCHLIST_KEY, ["BBCA", "BBRI", "GOTO"]] as const
  )
  // The day's code list, which updates the whole page, waits for the test.
  const list = `${DASHBOARD}/market-live/days/${wibToday()}/codes`
  let answer = () => {}
  const answered = new Promise<void>((resolve) => {
    answer = resolve
  })
  await page.route(list, async (route) => {
    await answered
    await route.continue()
  })
  await openMarketOcean(page)
  const watchlist = page.getByRole("region", { name: "Watchlist" })
  const filter = watchlist.getByRole("searchbox", { name: "Filter watchlist" })
  await filter.focus()

  await holdDrawing(page)
  const landing = page.waitForResponse(list)
  answer()
  await (await landing).finished()
  // The page reads the list and hands it to React, which waits.
  await page.waitForTimeout(300)
  await filter.pressSequentially("bank")
  await expect(filter).toHaveValue("bank")

  await draw(page)
  await expect(watchlist.getByText("2 of 3")).toBeVisible()
  await expect(filter).toHaveValue("bank")
})

test("a watched book's last price fills from Ajaib's PRICE while Stockbit is lost, and the relay is asked for its code", async ({
  page,
}) => {
  const relay = await openIngest()
  // A code of its own, watched from the start: today's object keeps every
  // code's figures, so a listed code would have them from a repeat's run.
  const code = freshCode("WL")
  await page.addInitScript(
    ([key, seeded]) => window.localStorage.setItem(key, JSON.stringify(seeded)),
    [WATCHLIST_KEY, [code]] as const
  )
  await openMarketOcean(page)
  const book = page
    .getByRole("region", { name: "Watchlist" })
    .locator(`article[data-code="${code}"]`)
  await expect(book).toBeVisible()
  await expect(book.getByLabel("Last price")).toHaveCount(0)

  // The selected BBCA and the watched code.
  await expect
    .poll(() => lastOnDemandCodes(relay.received))
    .toEqual(expect.arrayContaining(["BBCA", code]))

  // Stockbit lost (another spec may have sent its frames moments ago), so
  // Ajaib's figures stand in: the 2026-11-06 BBCA PRICE frame's shape, as
  // the watched code's today.
  await relay.report("Stockbit", "closed")
  await relay.sendAjaib([
    JSON.stringify({
      ticker: code,
      updateTime: marketNow(),
      price: 4120,
      change: 70,
      pctChange: 0.017284,
      tradableVolume: 1234500,
      hi: 4150,
      lo: 4030,
      open: 4050,
      close: 4050,
      p: 0,
      co: 2795,
      s: 2798,
      eb: 3,
    }),
  ])
  await expect(book.getByLabel("Last price")).toHaveText("4,120")
  await expect(book).toContainText("1.73%")
  relay.close()
})

test("the chart header shows the selected code's last price and change, and an index can be chosen", async ({
  page,
}) => {
  const relay = await openIngest()
  const live = page.waitForEvent("websocket", (socket) =>
    socket.url().endsWith("/market-live/live")
  )
  await page.goto(`${DASHBOARD}${PAGE}?code=UNTR`)
  await live
  await relay.report("Stockbit", "closed")
  await relay.sendAjaib([
    JSON.stringify({
      ticker: "UNTR",
      updateTime: marketNow(),
      price: 26_150,
      change: -350,
      pctChange: -0.013208,
      tradableVolume: 2_000_000,
      hi: 26_600,
      lo: 26_000,
      open: 26_500,
      close: 26_500,
    }),
  ])
  const chart = page.getByRole("region", { name: "Chart" })
  await expect(chart.getByLabel("Last price")).toHaveText("26,150")
  await expect(chart.getByLabel("Change")).toHaveText("350 ▼ 1.32% turun")

  // Ajaib's list has no index; the day's list adds the three.
  await chart.getByRole("combobox", { name: "Search stock code" }).fill("ihsg")
  await chart.getByRole("option", { name: /^IHSG\b/ }).click()
  await expect(page).toHaveURL(`${DASHBOARD}${PAGE}?code=IHSG`)
  await expect(chart.getByRole("heading", { name: "IHSG" })).toBeVisible()
  // An index's frames carry no previous close: no change is shown.
  await relay.sendStockbit([stockbitIndexFrameNow(4_971.287)])
  await expect(chart.getByLabel("Last price")).toHaveText("4,971.29")
  await expect(chart.getByLabel("Change")).toHaveText("—")
  relay.close()
})
