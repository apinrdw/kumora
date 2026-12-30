// Seam 1 of spec apinrdw/kumora#908, its tracer bullet (apinrdw/kumora#911):
// /market-ocean shows the selected code in depth on Market Live Waves' one
// viewer socket. A click on All codes, Watchlist sweeps or the watchlist, or
// the Ctrl+K palette, selects in place; a recorded day replays; a sweep alert
// plays from one tab only.
import type { Page } from "@playwright/test"
import { WibDate } from "@workspace/relay"

import { DASHBOARD, MEMBER } from "../support/accounts"
import {
  MERGE_WINDOW,
  marketNow,
  untilMarketTime,
  wibTime,
} from "../support/clock"
import {
  freshCode,
  freshTradeNumbers,
  openIngest,
  storeRecordedCodeList,
  wibToday,
} from "../support/ingest"
import { stockbitTradeToday } from "../support/stockbit"
import { untilRecorded } from "../support/recorded-day"
import { BUY_FIRST_NOTE, recordNotes } from "../support/sweep-sound"
import { expect, test } from "../support/test"
import { WATCHLIST_KEY } from "../support/watchlist"

const PAGE = "/market-ocean"
// The sweeps a side holds before it stands out or alerts, as `WARM_UP` in
// apps/dashboard/src/server/market-live/sweep-alerts.ts.
const WARM_UP = 100

// `code`'s trades: WARM_UP buy sweeps of 1 to 100 lots, each between two-lot
// sells, so every trade is a sweep of its own; a second later a buy sweep of
// 150 lots, over every earlier one, so in its top 1%: it stands out and
// alerts; and a trade the second after, which closes its second.
const standingOut = (code: string, base: number) => {
  const now = marketNow()
  const [warmAt, standoutAt, laterAt] = [now - 2_000, now - 1_000, now].map(
    wibTime
  )
  const trade = (
    seq: number,
    time: string,
    lot: number,
    type: "BUY" | "SELL"
  ) =>
    stockbitTradeToday({
      seq: base + seq,
      time,
      ticker: code,
      price: 500,
      lot,
      type,
    })
  const warm = Array.from({ length: WARM_UP }, (_, index) => [
    trade(index * 2 + 1, warmAt!, index + 1, "BUY"),
    trade(index * 2 + 2, warmAt!, 2, "SELL"),
  ]).flat()
  return [
    ...warm,
    trade(1_000, standoutAt!, 1, "SELL"),
    trade(1_001, standoutAt!, 150, "BUY"),
    trade(1_100, laterAt!, 1, "SELL"),
  ]
}

// The sweep log, shown or behind another Code tab.
const sweepLog = (page: Page) =>
  page.getByRole("region", { name: "Sweep log", includeHidden: true })

// Every pane that shows the selected code shows `code`.
async function showsCode(page: Page, code: string) {
  await expect(
    page.getByRole("region", { name: "Chart" }).getByRole("heading", {
      name: code,
      exact: true,
    })
  ).toBeVisible()
  for (const pane of ["Order book", "Book readout"])
    await expect(
      page.getByRole("region", { name: pane, exact: true }).locator("header")
    ).toContainText(code)
  await expect(
    sweepLog(page).getByRole("heading", { includeHidden: true })
  ).toHaveText(`Buy/Sell sweeps · ${code}`)
}

// The page's viewer sockets, passed through Playwright so the test counts
// those open at once and reads each Select the page sends. A socket closed
// before it sends anything (React's development double mount) still counts
// while it is open.
async function recordSelects(page: Page) {
  const selects: Array<{ selected: string; watchlist: Array<string> }> = []
  let open = 0
  let most = 0
  await page.routeWebSocket(/\/market-live\/live$/, (socket) => {
    open += 1
    most = Math.max(most, open)
    const server = socket.connectToServer()
    socket.onMessage((message) => {
      selects.push(JSON.parse(String(message)))
      server.send(message)
    })
    socket.onClose(() => {
      open -= 1
    })
  })
  return {
    selected: () => selects.map((select) => select.selected),
    last: () => selects.at(-1),
    // The sockets open now, and the most ever open at once.
    open: () => open,
    most: () => most,
  }
}

test.use({ storageState: MEMBER.storageState })

// The palette's code list, BBRI in it.
test.beforeEach(({ request }) => storeRecordedCodeList(request))

test("Market Ocean is first in the Market group and opens on BBCA over one socket that also watches IHSG", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const socket = await recordSelects(page)
  await page.goto(`${DASHBOARD}/account`)
  const sidebar = page.getByRole("navigation", { name: "Main navigation" })
  // The nav's page links carry their label as a title; the logo's doesn't.
  await expect(sidebar.locator("a[title]").first()).toHaveAttribute(
    "title",
    "Market Ocean"
  )
  // The pages it took the place of are gone from the nav.
  for (const old of [
    "Market Live Waves",
    "Market Ocean Bubbles",
    "Order Book Sonar",
  ])
    await expect(sidebar.getByRole("link", { name: old })).toHaveCount(0)

  await sidebar.getByRole("link", { name: "Market Ocean", exact: true }).click()
  await expect(page).toHaveURL(`${DASHBOARD}${PAGE}?code=BBCA`)
  await expect(page).toHaveTitle("Market Ocean · KUMORA Terminal")
  await expect(
    page.getByRole("heading", { name: "Market Ocean", level: 1 })
  ).toBeVisible()
  const chart = page.getByRole("region", { name: "Chart" })
  await expect(chart.getByRole("heading", { name: "BBCA" })).toBeVisible()
  await expect.poll(socket.selected).toEqual(["BBCA"])
  expect(socket.last()?.watchlist).toContain("IHSG")
  for (const pane of ["Order book", "Book readout", "Sweep log", "Footprint"])
    await expect(
      page.getByRole("region", { name: pane, exact: true })
    ).toBeVisible()
  expect(socket.open()).toBe(1)
})

test("a click on All codes, Watchlist sweeps or the watchlist, or the Ctrl+K palette, selects in place with a history entry, and the sweep log follows Show top with no Big only", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  const relay = await openIngest()
  const base = freshTradeNumbers()
  // Codes of their own: today's object keeps every code's sweeps all day.
  const standout = freshCode("OA")
  const traded = freshCode("OT")
  const watched = freshCode("OW")
  await page.addInitScript(
    ([key, codes]) => window.localStorage.setItem(key, codes),
    [WATCHLIST_KEY, JSON.stringify([watched, traded])] as const
  )
  const socket = await recordSelects(page)
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
  await showsCode(page, "BBCA")
  await expect.poll(socket.selected).toEqual(["BBCA"])

  await relay.sendStockbit([
    ...standingOut(standout, base),
    stockbitTradeToday({
      seq: base + 5_000,
      time: wibTime(marketNow()),
      ticker: traded,
      price: 500,
      lot: 1,
    }),
  ])

  // All codes, in the Code group's tabs.
  const flow = page.getByRole("tablist", { name: "Code", exact: true })
  await flow.getByRole("tab", { name: "All codes" }).click()
  await expect(page).toHaveURL(new RegExp(`[?&]pane=allCodes(&|$)`))
  await page
    .getByRole("region", { name: "All codes" })
    .locator(`button[data-code="${standout}"]`)
    .first()
    .click()
  await expect(page).toHaveURL(
    `${DASHBOARD}${PAGE}?code=${standout}&pane=allCodes`
  )
  await showsCode(page, standout)

  // The log has no Big only, and Show top cuts it.
  const log = sweepLog(page)
  await expect(log.getByRole("button", { name: "Big only" })).toHaveCount(0)
  const top = page.getByRole("group", { name: "Top sweeps" })
  const shownRows = async () =>
    Number(
      (await log.getByLabel("Rows shown").textContent())?.match(/\d+/)?.[0]
    )
  await top.getByRole("button", { name: "All", exact: true }).click()
  await expect.poll(shownRows).toBeGreaterThan(WARM_UP)
  const all = await shownRows()
  await top.getByRole("button", { name: "1%", exact: true }).click()
  await expect.poll(shownRows).toBeLessThan(all)
  await expect.poll(shownRows).toBeGreaterThan(0)

  // Watchlist sweeps: its tab replaces the history entry, its row adds one.
  await flow.getByRole("tab", { name: "Watchlist sweeps" }).click()
  await expect(page).toHaveURL(new RegExp(`[?&]pane=watchlistSweeps(&|$)`))
  await page
    .getByRole("region", { name: "Watchlist sweeps" })
    .locator(`button[data-code="${traded}"]`)
    .click()
  await expect(page).toHaveURL(new RegExp(`[?&]code=${traded}(&|$)`))
  await showsCode(page, traded)

  // The watchlist.
  await page
    .getByRole("region", { name: "Watchlist" })
    .getByRole("button", { name: watched, exact: true })
    .click()
  await expect(page).toHaveURL(new RegExp(`[?&]code=${watched}(&|$)`))
  await showsCode(page, watched)

  // Ctrl+K opens the page's Go to code palette, not the Shell's.
  await page.keyboard.press("Control+k")
  const palette = page.getByRole("dialog", { name: "Go to code" })
  await expect(palette).toBeVisible()
  await expect(
    page.getByRole("dialog", { name: "Command palette" })
  ).toHaveCount(0)
  await page.keyboard.type("bbri")
  await page.keyboard.press("Enter")
  await expect(palette).toBeHidden()
  await expect(page).toHaveURL(new RegExp(`[?&]code=BBRI(&|$)`))
  await showsCode(page, "BBRI")

  // Back returns to the code before.
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`[?&]code=${watched}(&|$)`))
  await showsCode(page, watched)
  await expect
    .poll(socket.selected)
    .toEqual(["BBCA", standout, traded, watched, "BBRI", watched])
  expect(socket.open()).toBe(1)

  // The next visit opens on the code viewed last.
  await page.goto(`${DASHBOARD}${PAGE}`)
  await expect(page).toHaveURL(`${DASHBOARD}${PAGE}?code=${watched}`)
  relay.close()
})

test("a recorded day replays the charts, the book and the sweeps at the cursor on no socket, and All codes, the map and the Sonar are live only", async ({
  page,
}) => {
  const base = freshTradeNumbers()
  const code = freshCode("OR")
  const day = WibDate.make(wibToday())
  const time = wibTime(marketNow())
  const relay = await openIngest()
  // Two buys in one second: one buy sweep of 5 lots.
  await relay.sendStockbit([
    stockbitTradeToday({
      seq: base + 1,
      time,
      ticker: code,
      price: 500,
      lot: 3,
    }),
    stockbitTradeToday({
      seq: base + 2,
      time,
      ticker: code,
      price: 505,
      lot: 2,
    }),
  ])
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
  const row = sweepLog(page).locator(`[data-sweep-id="${base + 1}"]`)
  await expect(row).toBeVisible()
  // Closed once the trades left the merge window, and recorded once the
  // close's flush has run, as market-ocean-recorded-day.spec.ts does.
  const arrivedBy = marketNow()
  await page.waitForTimeout(untilMarketTime(arrivedBy + MERGE_WINDOW))
  relay.close()
  await untilRecorded(page, day, code, 5)

  const socket = await recordSelects(page)
  await page.goto(`${DASHBOARD}${PAGE}?code=${code}&day=${day}`)
  const conditions = page.getByRole("group", { name: "Market conditions" })
  await expect(conditions).toContainText("RECORDED")
  await expect(conditions).toContainText("at the close")
  await showsCode(page, code)
  const footprint = page.getByRole("region", { name: "Footprint" })
  await expect(footprint).toContainText(
    `${time.slice(0, 5)}:00: Vol 5, Δ +5, CVD +5`
  )
  await expect(row).toBeVisible()
  // The book is the recorded day's, at the cursor. A fresh code is off the
  // day's stored code list, so the day never records its book (ADR 0095 in
  // apps/dashboard/docs/adr); market-ocean-recorded-day.spec.ts replays one.
  const book = page.getByRole("region", { name: "Order book" })
  await expect(book).toContainText("Not recorded")
  const sweeps = sweepLog(page)
  await expect(sweeps).toContainText("1 sweeps · Buy 1 · Sell 0")

  // Scrubbed back before the trades: the footprint, the book and the
  // sweeps follow.
  const scrubber = page.getByRole("slider", { name: "Replay cursor" })
  await scrubber.fill(String(Number(await scrubber.getAttribute("min"))))
  await expect(footprint).toContainText("Footprint minutes: 0")
  await expect(book).toContainText("Not recorded")
  await expect(sweeps).toContainText("0 sweeps · Buy 0 · Sell 0")
  await expect(row).toHaveCount(0)

  await page
    .getByRole("tablist", { name: "Code", exact: true })
    .getByRole("tab", { name: "All codes" })
    .click()
  await expect(page.getByRole("region", { name: "All codes" })).toContainText(
    "Live day only"
  )
  // The map, the Sonar and its events show today only, and have no feed of
  // it on a recorded day.
  for (const tab of ["Map", "Sonar", "Events"]) {
    await page
      .getByRole("tablist", { name: "Market", exact: true })
      .getByRole("tab", { name: tab })
      .click()
    await expect(page.getByRole("tabpanel", { name: tab })).toContainText(
      "Live day only"
    )
  }
  // A recorded day opens no viewer socket.
  expect(socket.most()).toBe(0)
})

test("with Market Ocean open in two tabs, a sweep alert plays once", async ({
  context,
}) => {
  await context.addInitScript(recordNotes)
  const relay = await openIngest()
  const base = freshTradeNumbers()
  const code = freshCode("OS")
  // Another watched code, whose trade says a page is live.
  const first = freshCode("OQ")
  await context.addInitScript(
    ([key, watched]) =>
      window.localStorage.setItem(key, JSON.stringify(watched)),
    [WATCHLIST_KEY, [code, first]] as const
  )
  const watchlistSweeps = (page: Page) =>
    page.getByRole("region", { name: "Watchlist sweeps" })
  const ocean = await context.newPage()
  await ocean.goto(`${DASHBOARD}${PAGE}?code=BBCA&pane=watchlistSweeps`)
  const other = await context.newPage()
  await other.goto(`${DASHBOARD}${PAGE}?code=BBCA&pane=watchlistSweeps`)
  // Both pages live: the other watched code's trade is on both.
  await relay.sendStockbit([
    stockbitTradeToday({
      seq: base + 5_000,
      time: wibTime(marketNow()),
      ticker: first,
      price: 500,
      lot: 1,
    }),
  ])
  for (const page of [ocean, other])
    await expect(
      watchlistSweeps(page).locator(`button[data-code="${first}"]`)
    ).toBeVisible()
  // The strip's Speaker toggle.
  const speaker = ocean.getByRole("button", { name: "Sweep alert sound" })
  await speaker.click()
  await expect(speaker).toHaveAttribute("aria-pressed", "true")
  // The other tab hears the toggle and is woken by a key press too, so
  // either tab could play.
  await expect(
    other.getByRole("button", { name: "Sweep alert sound" })
  ).toHaveAttribute("aria-pressed", "true")
  await other.keyboard.press("Shift")

  await relay.sendStockbit(standingOut(code, base))
  for (const page of [ocean, other]) {
    const alerted = watchlistSweeps(page).locator(
      `button[data-code="${code}"][data-sweep-alert="buy"]`
    )
    await expect(alerted).toHaveCount(1)
    await expect(alerted).toContainText("150 @ 500")
  }
  const buys = (page: Page) =>
    page.evaluate(
      (buy) => window.__notes?.filter((hz) => hz === buy).length ?? 0,
      BUY_FIRST_NOTE
    )
  await expect
    .poll(async () => (await buys(ocean)) + (await buys(other)))
    .toBe(1)
  // And no second sound follows.
  await ocean.waitForTimeout(1_000)
  expect((await buys(ocean)) + (await buys(other))).toBe(1)
  relay.close()
})
