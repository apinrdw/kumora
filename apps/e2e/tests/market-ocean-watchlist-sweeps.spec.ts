// Market Ocean's Watchlist sweeps tab (spec apinrdw/kumora#996, tickets
// apinrdw/kumora#999 and apinrdw/kumora#1000): every sweep of the
// watchlist's stock codes, newest first, its day so far loaded when the page
// opens and the rest live from the deltas, or a recorded day's, or live the
// standouts at or under a picked level alone (apinrdw/kumora#1032); a row's
// click selects its code.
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
  wibToday,
} from "../support/ingest"
import { stockbitTradeToday } from "../support/stockbit"
import { untilRecorded } from "../support/recorded-day"
import { standingOut } from "../support/standouts"
import { expect, test } from "../support/test"
import { WATCHLIST_KEY } from "../support/watchlist"

test.use({
  storageState: MEMBER.storageState,
  viewport: { width: 1920, height: 1080 },
})

// Market Ocean on `code` with `watchlist` in this browser, hydrated, its
// Watchlist sweeps tab picked.
const openWatchlistSweeps = async (
  page: Page,
  code: string,
  watchlist: ReadonlyArray<string>
) => {
  await page.addInitScript(
    ([key, seeded]) => window.localStorage.setItem(key, JSON.stringify(seeded)),
    [WATCHLIST_KEY, watchlist] as const
  )
  // Hydrated once its viewer socket opens, from an effect.
  const live = page.waitForEvent("websocket", (socket) =>
    socket.url().endsWith("/market-live/live")
  )
  await page.goto(`${DASHBOARD}/market-ocean?code=${code}`)
  await live
  const tabs = page.getByRole("tablist", { name: "Code", exact: true })
  await tabs.getByRole("tab", { name: "Watchlist sweeps" }).click()
  await expect(page).toHaveURL(/[?&]pane=watchlistSweeps(&|$)/)
  return { tabs, list: page.getByRole("region", { name: "Watchlist sweeps" }) }
}

test("Watchlist sweeps lists a watched code's day so far and its live sweeps, newest first, marks a Big trade, and a row's click selects its code", async ({
  page,
}) => {
  const relay = await openIngest()
  const base = freshTradeNumbers()
  const watched = freshCode("WS")
  // Selected, never watched: its sweeps list nowhere here.
  const other = freshCode("WO")
  const now = marketNow()
  const trade = (
    seq: number,
    ticker: string,
    at: number,
    lot: number,
    type: "BUY" | "SELL"
  ) =>
    stockbitTradeToday({
      seq: base + seq,
      time: wibTime(at),
      ticker,
      price: 500,
      lot,
      type,
    })
  // Before the page opens: the day so far.
  await relay.sendStockbit([
    trade(1, watched, now - 4_000, 3, "BUY"),
    trade(2, other, now - 4_000, 7, "BUY"),
  ])
  const { tabs, list } = await openWatchlistSweeps(page, other, [watched])
  const rows = list.locator("button[data-code]")
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toHaveAttribute("data-code", watched)
  await expect(rows.first()).toContainText("3 @ 500")

  // Live: a sell, then a Big trade buy (20,000 lots at 500 is Rp1 B).
  await relay.sendStockbit([
    trade(3, watched, now - 2_000, 4, "SELL"),
    trade(4, other, now - 2_000, 9, "SELL"),
    trade(5, watched, now - 1_000, 20_000, "BUY"),
  ])
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toContainText("20,000 @ 500")
  await expect(rows.nth(0)).toHaveAttribute("data-big", "true")
  await expect(rows.nth(0)).toContainText("Big trade")
  await expect(rows.nth(1)).toContainText("Sell")
  await expect(rows.nth(1)).toContainText("4 @ 500")
  await expect(rows.nth(2)).toContainText("3 @ 500")
  await expect(list.getByLabel("Big sweeps shown")).toHaveText("Big 1")
  await expect(list.locator(`button[data-code="${other}"]`)).toHaveCount(0)

  // Clicking a row selects its code; the tab stays.
  await rows.nth(1).click()
  await expect(page).toHaveURL(new RegExp(`[?&]code=${watched}(&|$)`))
  await expect(tabs.getByRole("tab", { selected: true })).toHaveText(
    "Watchlist sweeps"
  )
  await tabs.getByRole("tab", { name: "Sweeps", exact: true }).click()
  await expect(
    page.getByRole("region", { name: "Sweep log" }).getByRole("heading")
  ).toHaveText(`Buy/Sell sweeps · ${watched}`)
  // An open relay keeps a later test's close from flushing (trading-day.ts).
  relay.close()
})

for (const [what, watchlist] of [
  ["an empty watchlist", []],
  ["a watchlist of an index alone", ["IHSG"]],
] as const)
  test(`Watchlist sweeps notes ${what} has no stock codes`, async ({
    page,
  }) => {
    const { list } = await openWatchlistSweeps(page, "BBCA", watchlist)
    await expect(list).toContainText(
      "The watchlist has no stock codes. Add one to list its sweeps."
    )
    await expect(list.locator("button[data-code]")).toHaveCount(0)
  })

test("a recorded day's Watchlist sweeps lists the watched codes' sweeps of that day, and a watchlist change adds or drops a code's rows", async ({
  page,
}) => {
  const relay = await openIngest()
  const base = freshTradeNumbers()
  const first = freshCode("WR")
  const added = freshCode("WA")
  // Selected, never watched.
  const other = freshCode("WN")
  const now = marketNow()
  const trade = (seq: number, ticker: string, at: number, lot: number) =>
    stockbitTradeToday({
      seq: base + seq,
      time: wibTime(at),
      ticker,
      price: 500,
      lot,
      type: "BUY",
    })
  await relay.sendStockbit([
    trade(1, first, now - 3_000, 3),
    trade(2, added, now - 2_000, 5),
    trade(3, other, now - 1_000, 7),
  ])
  // Closed once the last trade has arrived and left the merge window, and
  // recorded once the close's flush has run, as
  // market-ocean-recorded-day.spec.ts does.
  await page.goto(`${DASHBOARD}/market-ocean?code=${other}`)
  await expect(
    page
      .getByRole("region", { name: "Sweep log" })
      .locator(`[data-sweep-id="${base + 3}"]`)
  ).toBeVisible()
  await page.waitForTimeout(untilMarketTime(marketNow() + MERGE_WINDOW))
  relay.close()
  // Today, played as a recorded day, from what its object flushed.
  const day = WibDate.make(wibToday())
  for (const [code, lots] of [
    [first, 3],
    [added, 5],
    [other, 7],
  ] as const)
    await untilRecorded(page, day, code, lots)

  await page.addInitScript(
    ([key, seeded]) => window.localStorage.setItem(key, JSON.stringify(seeded)),
    [WATCHLIST_KEY, [first]] as const
  )
  await page.goto(
    `${DASHBOARD}/market-ocean?code=${other}&day=${day}&pane=watchlistSweeps`
  )
  const list = page.getByRole("region", { name: "Watchlist sweeps" })
  const rows = list.locator("button[data-code]")
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toHaveAttribute("data-code", first)
  await expect(rows.first()).toContainText("3 @ 500")
  // A recorded day keeps no standout levels.
  await expect(rows.first()).not.toHaveAttribute("data-level")

  // The picker offers listed codes only, never a fresh one: another tab
  // adds it, and the page hears its `storage` event.
  const otherTab = await page.context().newPage()
  await otherTab.goto(`${DASHBOARD}/market-ocean`)
  await otherTab.evaluate(
    ([key, seeded]) => window.localStorage.setItem(key, JSON.stringify(seeded)),
    [WATCHLIST_KEY, [first, added]] as const
  )
  await otherTab.close()
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toHaveAttribute("data-code", added)
  await expect(rows.nth(0)).toContainText("5 @ 500")

  await page
    .getByRole("region", { name: "Watchlist" })
    .getByRole("button", { name: `Remove ${first}` })
    .click()
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toHaveAttribute("data-code", added)
  await expect(list.locator(`button[data-code="${other}"]`)).toHaveCount(0)
})

// Ticket apinrdw/kumora#1001: Big only keeps the Big trades (Rp1 B or more)
// alone, off until turned on, and this browser keeps it across a reload.
test("Watchlist sweeps' Big only switch lists the Big trades alone and survives a reload", async ({
  page,
}) => {
  const relay = await openIngest()
  const base = freshTradeNumbers()
  const watched = freshCode("WB")
  const now = marketNow()
  const trade = (seq: number, at: number, lot: number) =>
    stockbitTradeToday({
      seq: base + seq,
      time: wibTime(at),
      ticker: watched,
      price: 500,
      lot,
      type: "BUY",
    })
  // The day so far: a Big trade (20,000 lots at 500 is Rp1 B), then one not.
  await relay.sendStockbit([trade(1, now - 6_000, 20_000)])
  await relay.sendStockbit([trade(2, now - 4_000, 5)])
  const { list } = await openWatchlistSweeps(page, watched, [watched])
  const rows = list.locator("button[data-code]")
  const bigOnly = list.getByRole("switch", { name: "Big only" })
  await expect(bigOnly).toHaveAttribute("aria-checked", "false")
  await expect(rows).toHaveCount(2)

  await bigOnly.click()
  await expect(bigOnly).toHaveAttribute("aria-checked", "true")
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText("20,000 @ 500")
  await expect(list.getByLabel("Big sweeps shown")).toHaveText("Big 1")
  await expect(list.getByLabel("Rows shown")).toHaveText("showing 1")

  // Live: a sweep under Rp1 B stays hidden, a Big trade lists.
  await relay.sendStockbit([trade(3, now - 2_000, 7)])
  await relay.sendStockbit([trade(4, now - 1_000, 30_000)])
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText("30,000 @ 500")
  await expect(list.getByLabel("Big sweeps shown")).toHaveText("Big 2")
  await expect(list.getByLabel("Rows shown")).toHaveText("showing 2")

  await page.reload()
  await expect(bigOnly).toHaveAttribute("aria-checked", "true")
  await expect(rows).toHaveCount(2)
  await bigOnly.click()
  await expect(rows).toHaveCount(4)
  // An open relay keeps a later test's close from flushing (trading-day.ts).
  relay.close()
})

// Ticket apinrdw/kumora#1032: live, a standout level picker, All until
// picked, lists the standout sweeps at or under its level alone; this
// browser keeps it across a reload, apart from All codes' level.
test("Watchlist sweeps' standout level lists the standouts at or under it alone and survives a reload, apart from All codes' level", async ({
  page,
}) => {
  const relay = await openIngest()
  const base = freshTradeNumbers()
  const watched = freshCode("WL")
  const { tabs, list } = await openWatchlistSweeps(page, watched, [watched])
  const picker = list.getByRole("radiogroup", { name: "Standout level" })
  await expect(picker.getByRole("radio", { checked: true })).toHaveText("All")

  // Live: the warm-up's sweeps, then buys of 95, 97 and 99 lots that reach
  // the top 10%, 5% and 1%.
  await relay.sendStockbit(standingOut(watched, base))
  const rows = list.locator("button[data-code]")
  // All lists the standouts and the sweeps that stand out at no level.
  await expect(list.locator('button[data-level="1"]')).toContainText("99 @ 500")
  await expect(rows.filter({ hasText: "50 @ 500" })).not.toHaveAttribute(
    "data-level"
  )

  await picker.getByRole("radio", { name: "5%" }).click()
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText("99 @ 500")
  await expect(rows.nth(0)).toHaveAttribute("data-level", "1")
  await expect(rows.nth(1)).toContainText("97 @ 500")
  await expect(rows.nth(1)).toHaveAttribute("data-level", "5")
  await expect(list.getByLabel("Rows shown")).toHaveText("showing 2")

  await picker.getByRole("radio", { name: "10%" }).click()
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(2)).toContainText("95 @ 500")

  // A row's click still selects its code.
  await rows.nth(2).click()
  await expect(tabs.getByRole("tab", { selected: true })).toHaveText(
    "Watchlist sweeps"
  )

  await page.reload()
  await expect(picker.getByRole("radio", { checked: true })).toHaveText("10%")
  await expect(rows).toHaveCount(3)
  await tabs.getByRole("tab", { name: "All codes" }).click()
  await expect(
    page
      .getByRole("region", { name: "All codes" })
      .getByRole("radiogroup", { name: "Standout level" })
      .getByRole("radio", { checked: true })
  ).toHaveText("1%")
  // An open relay keeps a later test's close from flushing (trading-day.ts).
  relay.close()
})
