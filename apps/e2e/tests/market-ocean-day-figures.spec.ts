// Ticket apinrdw/kumora#976 of spec #974, layout A's day figures: every
// watched book and the selected code's Order book show the code's Day state
// as a grid of label/value pairs above their levels, Open, High, Low and
// Last tinted against the previous close. The Order book's grid adds Last; a
// watched book keeps it in its header. 3 columns in a 20rem watched book, 2
// in Market Ocean's 217 px book column.
//
// Ticket apinrdw/kumora#977: both books add VWAP to the grid, equal to the
// footprint chart's, and Net flow over a meter of the buy share.
//
// Ticket apinrdw/kumora#978: both books add RVOL over a meter from 0 to 3x.
import type { Locator, Page } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow, wibTime } from "../support/clock"
import {
  ajaibTradeToday,
  freshCode,
  freshTradeNumbers,
  openIngest,
  storeRecordedCodeList,
} from "../support/ingest"
import {
  stockbitIndexFrameNow,
  stockbitLivePriceFrameNow,
} from "../support/stockbit"
import { expect, test } from "../support/test"
import { WATCHLIST_KEY } from "../support/watchlist"

test.use({ storageState: MEMBER.storageState })

test.beforeEach(({ request }) => storeRecordedCodeList(request))

// Watches `codes` and opens the page on `selected`, hydrated: its viewer
// socket opens from an effect.
async function open(page: Page, selected: string, codes: Array<string>) {
  await page.addInitScript(
    ([key, seeded]) => window.localStorage.setItem(key, JSON.stringify(seeded)),
    [WATCHLIST_KEY, codes] as const
  )
  const live = page.waitForEvent("websocket", (socket) =>
    socket.url().endsWith("/market-live/live")
  )
  await page.goto(`${DASHBOARD}/market-ocean?code=${selected}`)
  await live
}

const watched = (page: Page, code: string) =>
  page
    .getByRole("region", { name: "Watchlist" })
    .locator(`article[data-code="${code}"]`)

const figuresOf = (scope: Locator) => scope.getByLabel("Day figures")

// The grid's labels and texts, in reading order.
const pairs = (figures: Locator) =>
  figures.evaluate((list) =>
    [...list.querySelectorAll("dt")].map((term) => [
      term.textContent,
      term.nextElementSibling?.textContent,
    ])
  )

// How many label/value columns the grid lays out.
const columns = (figures: Locator) =>
  figures.evaluate(
    (list) => getComputedStyle(list).gridTemplateColumns.split(" ").length / 2
  )

// The figures that run past their own box or the grid's.
const clipped = (figures: Locator) =>
  figures.evaluate((list) => {
    const box = list.getBoundingClientRect()
    return [...list.querySelectorAll("dt, dd")]
      .filter((cell) => {
        const rect = cell.getBoundingClientRect()
        return (
          cell.scrollWidth > cell.clientWidth + 1 ||
          rect.left < box.left - 1 ||
          rect.right > box.right + 1
        )
      })
      .map((cell) => cell.textContent)
  })

const DASHES = (labels: ReadonlyArray<string>) =>
  labels.map((label) => [label, "—"])

const WATCHED_LABELS = [
  "Open",
  "High",
  "Low",
  "Prev",
  "VWAP",
  "Val",
  "Vol",
  "Freq",
]

test("a watched book and the Order book show dashes, then the code's day figures tinted against the previous close, and IHSG's with Prev a dash", async ({
  page,
}) => {
  await page.setViewportSize({ width: 2560, height: 1440 })
  const relay = await openIngest()
  // A code of its own: today's object keeps every code's figures.
  const code = freshCode("DF")
  await open(page, code, [code, "IHSG"])
  const card = watched(page, code)
  const book = page.getByRole("region", { name: "Order book" })
  await expect
    .poll(() => pairs(figuresOf(card)))
    .toEqual(DASHES(WATCHED_LABELS))
  await expect
    .poll(() => pairs(figuresOf(book)))
    .toEqual(DASHES([...WATCHED_LABELS, "Last"]))

  // Up from a previous close of 1,000: the open, high, low and last are all
  // 1,050, so green.
  await relay.sendStockbit([stockbitLivePriceFrameNow(code, 1_050, 1_000)])
  await expect(card.getByLabel("Last price")).toHaveText("1,050")
  const shown = await pairs(figuresOf(book))
  expect(shown.slice(0, 4)).toEqual([
    ["Open", "1,050"],
    ["High", "1,050"],
    ["Low", "1,050"],
    ["Prev", "1,000"],
  ])
  expect(shown.at(-1)).toEqual(["Last", "1,050"])
  for (const label of ["Open", "High", "Low", "Last"])
    await expect(
      figuresOf(book).locator("dt", { hasText: label }).locator("+ dd")
    ).toHaveClass(/\btext-up\b/)
  await expect(
    figuresOf(book).locator("dt", { hasText: "Prev" }).locator("+ dd")
  ).not.toHaveClass(/\btext-(up|down|warning|neutral)\b/)
  await expect
    .poll(() => pairs(figuresOf(card)))
    .toEqual(shown.slice(0, WATCHED_LABELS.length))

  // Down to the previous close: Amber.
  await relay.sendStockbit([stockbitLivePriceFrameNow(code, 1_000, 1_000)])
  await expect(
    figuresOf(card).locator("dt", { hasText: "Open" }).locator("+ dd")
  ).toHaveClass(/\btext-warning\b/)

  // An index has no previous close: its prices neutral, Prev a dash.
  await relay.sendStockbit([stockbitIndexFrameNow(7_243.18)])
  const ihsg = figuresOf(watched(page, "IHSG"))
  await expect(
    ihsg.locator("dt", { hasText: "Open" }).locator("+ dd")
  ).toHaveText("7,243.18")
  await expect(
    ihsg.locator("dt", { hasText: "Open" }).locator("+ dd")
  ).toHaveClass(/\btext-neutral\b/)
  await expect(
    ihsg.locator("dt", { hasText: "Prev" }).locator("+ dd")
  ).toHaveText("—")
  relay.close()
})

for (const width of [2560, 5120])
  test(`at ${width} px a watched book's grid has 3 columns and the Order book's 2 below 15rem, none clipping a figure`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1440 })
    const relay = await openIngest()
    const code = freshCode("DFW")
    await open(page, code, [code])
    // Wide figures: a five-digit price and value in the trillions.
    await relay.sendStockbit([stockbitLivePriceFrameNow(code, 48_975, 49_000)])
    const card = figuresOf(watched(page, code))
    const book = figuresOf(page.getByRole("region", { name: "Order book" }))
    await expect(
      card.locator("dt", { hasText: "Open" }).locator("+ dd")
    ).toHaveText("48,975")
    expect(await columns(card)).toBe(3)
    const bookWidth = await book.evaluate((list) => list.clientWidth)
    // Market Ocean's book column is 217 px at 2560 px.
    if (width === 2560) expect(bookWidth).toBeLessThan(240)
    expect(await columns(book)).toBe(bookWidth < 240 ? 2 : 3)
    expect(await clipped(card)).toEqual([])
    expect(await clipped(book)).toEqual([])
    relay.close()
  })

// A book's figure by its label in the grid.
const figure = (scope: Locator, label: string) =>
  figuresOf(scope).locator("dt", { hasText: label }).locator("+ dd")

test("both books show VWAP, equal to the footprint chart's, and Net flow over its meter; IHSG shows dashes", async ({
  page,
}) => {
  // Wide enough for the footprint chart's header.
  await page.setViewportSize({ width: 5120, height: 1440 })
  const relay = await openIngest()
  const base = freshTradeNumbers()
  const code = freshCode("VW")
  await open(page, code, [code, "IHSG"])
  const card = watched(page, code)
  const book = page.getByRole("region", { name: "Order book" })
  await relay.sendStockbit([stockbitLivePriceFrameNow(code, 505, 500)])
  for (const scope of [card, book]) {
    await expect(figure(scope, "VWAP")).toHaveText("—")
    await expect(scope.getByLabel("Net flow value")).toHaveText("—")
    await expect(
      scope.getByRole("meter", { name: "Net flow" })
    ).toHaveAttribute("aria-valuetext", "none")
  }

  // 10 lots sold at 500 and 40 bought at 505: Rp2.02 M bought, Rp0.5 M
  // sold, a VWAP of 25,200 / 50 = 504.
  const time = wibTime(marketNow())
  await relay.sendAjaib([
    ajaibTradeToday({
      seq: base + 1,
      time,
      ticker: code,
      price: 500,
      lot: 10,
      type: "SELL",
    }),
    ajaibTradeToday({ seq: base + 2, time, ticker: code, price: 505, lot: 40 }),
  ])
  for (const scope of [card, book]) {
    await expect(figure(scope, "VWAP")).toHaveText("504")
    await expect(figure(scope, "VWAP")).toHaveClass(/\btext-up\b/)
    await expect(scope.getByLabel("Net flow value")).toHaveText("+1.52 M")
    await expect(scope.getByLabel("Net flow value")).toHaveClass(/\btext-up\b/)
    await expect(
      scope.getByRole("meter", { name: "Net flow" })
    ).toHaveAttribute("aria-valuetext", "80% buy")
  }
  // The footprint chart's header reads the same VWAP, to a tenth.
  const header = page
    .getByRole("region", { name: "Footprint" })
    .getByRole("group", { name: "Footprint minute" })
  await expect(header).toContainText("VWAP 504.0")

  const ihsg = watched(page, "IHSG")
  await relay.sendStockbit([stockbitIndexFrameNow(7_243.18)])
  await expect(figure(ihsg, "Open")).toHaveText("7,243.18")
  await expect(figure(ihsg, "VWAP")).toHaveText("—")
  await expect(ihsg.getByLabel("Net flow value")).toHaveText("—")
  relay.close()
})

test("both books show RVOL over a 0–3x meter: a dash without a baseline, amber from 2x, the text past the meter's full end", async ({
  page,
}) => {
  await page.setViewportSize({ width: 2560, height: 1440 })
  const relay = await openIngest()
  const base = freshTradeNumbers()
  const code = freshCode("RV")
  // The Test stage records no earlier days, so the page's socket goes
  // through Playwright, which gives the code's book figures a baseline
  // volume, as today's object would from 20 recorded days.
  let baseline: number | undefined
  await page.routeWebSocket(/\/market-live\/live$/, (socket) => {
    const server = socket.connectToServer()
    server.onMessage((message) => {
      if (typeof message !== "string" || baseline === undefined)
        return socket.send(message)
      const parsed = JSON.parse(message) as {
        bookFigures?: Array<{ code: string; baselineVolume?: number }>
      }
      for (const figures of parsed.bookFigures ?? [])
        if (figures.code === code) figures.baselineVolume = baseline
      socket.send(JSON.stringify(parsed))
    })
  })
  await open(page, code, [code])
  await relay.sendStockbit([stockbitLivePriceFrameNow(code, 500, 500)])
  const books = [
    watched(page, code),
    page.getByRole("region", { name: "Order book" }),
  ]
  const trade = (seq: number, lot: number) =>
    relay.sendAjaib([
      ajaibTradeToday({
        seq: base + seq,
        time: wibTime(marketNow()),
        ticker: code,
        price: 500,
        lot,
      }),
    ])
  const shows = async (text: string, amber: boolean, now: string) => {
    for (const scope of books) {
      const value = scope.getByLabel("RVOL value")
      await expect(value).toHaveText(text)
      if (amber) await expect(value).toHaveClass(/\btext-warning\b/)
      else await expect(value).not.toHaveClass(/\btext-warning\b/)
      const meter = scope.getByRole("meter", { name: "RVOL" })
      await expect(meter).toHaveAttribute("aria-valuemax", "3")
      await expect(meter).toHaveAttribute("aria-valuenow", now)
      await expect(meter).toHaveAttribute(
        "aria-valuetext",
        text === "—" ? "none" : text
      )
    }
  }

  // 50 lots, but no baseline yet: fewer than 5 earlier days.
  await trade(1, 50)
  for (const scope of books)
    await expect(figure(scope, "VWAP")).toHaveText("500")
  await shows("—", false, "0")
  // A baseline of 50 lots by now: 1.2x with 10 lots more.
  baseline = 50
  await trade(2, 10)
  await shows("1.2x", false, "1.2")
  // 20 lots by now: 3.5x, amber, the meter full.
  baseline = 20
  await trade(3, 10)
  await shows("3.5x", true, "3")
  relay.close()
})
