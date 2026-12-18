// Market Ocean's All codes pane, Market Live Waves' All codes tab until Dec
// 2026 (apinrdw/kumora#703): the standout sweeps of
// every stock code, decided live by today's trading-day object, at or under
// the level the picker keeps for the browser, and refilled from the
// object's backlog on open and reconnect (apinrdw/kumora#704).
import type { Page } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow, wibTime } from "../support/clock"
import {
  ajaibTradeToday,
  freshCode,
  freshTradeNumbers,
  openIngest,
} from "../support/ingest"
import { expect, test } from "../support/test"
import { WATCHLIST_KEY } from "../support/watchlist"

const PAGE = "/market-ocean"

test.use({
  storageState: MEMBER.storageState,
  viewport: { width: 1920, height: 1080 },
})

// The sweeps a side holds before it stands out, as `WARM_UP` in
// apps/dashboard/src/server/market-live/sweep-alerts.ts.
const WARM_UP = 100

// `code`'s trades: a warm-up of WARM_UP buy sweeps of 1 to 100 lots, each
// between two-lot sells, so every trade is a sweep of its own; then, a second
// later and each after a one-lot sell, buy sweeps of 95, 97 and 99 lots,
// which reach its top 10%, 5% and 1%; and a trade the second after, which
// closes theirs. No sell stands out: the one-lot sells are under the two
// lots of every earlier sell.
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
    ajaibTradeToday({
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
  const standoutLots = [95, 97, 99] as const
  const standouts = standoutLots.flatMap((lot, index) => [
    trade(1_000 + index * 2, standoutAt!, 1, "SELL"),
    trade(1_001 + index * 2, standoutAt!, lot, "BUY"),
  ])
  return [...warm, ...standouts, trade(1_100, laterAt!, 1, "SELL")]
}

// The All codes list's rows of `code`, by their lots text.
const rowsOf = (page: Page, code: string) =>
  page
    .getByRole("region", { name: "All codes" })
    .locator(`button[data-code="${code}"]`)

test("the All codes pane fills live with a code's standout sweeps at the picked level, the 1% ones the sweeps that alert, and its picker survives a reload", async ({
  page,
}) => {
  const relay = await openIngest()
  const base = freshTradeNumbers()
  const code = freshCode("AC")
  // Another code is selected: the list is every code's.
  const other = freshCode("AO")
  await relay.sendAjaib([
    ajaibTradeToday({
      seq: base + 5_000,
      time: wibTime(marketNow()),
      ticker: other,
      price: 500,
      lot: 1,
    }),
  ])
  // The code is watched, so its Watchlist sweeps rows show the alert marks.
  await page.addInitScript(
    ([key, seeded]) => window.localStorage.setItem(key, JSON.stringify(seeded)),
    [WATCHLIST_KEY, [code]] as const
  )
  await page.goto(`${DASHBOARD}${PAGE}?code=${other}`)
  // The page is live once the other code's trade is in its sweep log.
  await expect(
    page
      .getByRole("region", { name: "Sweep log" })
      .locator(`[data-sweep-id="${base + 5_000}"]`)
  ).toBeVisible()
  // The Code group's tabs.
  const tabs = page.getByRole("tablist", { name: "Code", exact: true })
  await tabs.getByRole("tab", { name: "All codes" }).click()
  await expect(page).toHaveURL(/[?&]pane=allCodes(&|$)/)
  const list = page.getByRole("region", { name: "All codes" })
  await expect(list).toBeVisible()
  const picker = list.getByRole("radiogroup", { name: "Standout level" })
  // 1% until picked.
  await expect(picker.getByRole("radio", { checked: true })).toHaveText("1%")

  await relay.sendAjaib(standingOut(code, base))
  const rows = rowsOf(page, code)
  // At 1%, the one sweep that alerts.
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText("99 @ 500")
  await expect(rows.first()).toContainText("Buy")

  await picker.getByRole("radio", { name: "5%" }).click()
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText("99 @ 500")
  await expect(rows.nth(1)).toContainText("97 @ 500")

  await picker.getByRole("radio", { name: "10%" }).click()
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(2)).toContainText("95 @ 500")

  // Only the 1% sweep is marked in Watchlist sweeps, whatever the picker
  // says.
  await tabs.getByRole("tab", { name: "Watchlist sweeps" }).click()
  const marked = page
    .getByRole("region", { name: "Watchlist sweeps" })
    .locator(`button[data-code="${code}"][data-sweep-alert]`)
  await expect(marked).toHaveCount(1)
  await expect(marked).toHaveAttribute("data-sweep-alert", "buy")
  await expect(marked).toContainText("99 @ 500")

  // Clicking a row selects its code, and the All codes pane stays open.
  await tabs.getByRole("tab", { name: "All codes" }).click()
  await rows.first().click()
  await expect(page).toHaveURL(new RegExp(`[?&]code=${code}(&|$)`))
  await expect(tabs.getByRole("tab", { selected: true })).toHaveText(
    "All codes"
  )
  await expect(list).toBeVisible()
  // The sweep log, a tab of the same group, is on the picked code.
  await tabs.getByRole("tab", { name: "Sweeps", exact: true }).click()
  await expect(
    page.getByRole("region", { name: "Sweep log" }).getByRole("heading")
  ).toHaveText(`Buy/Sell sweeps · ${code}`)
  await tabs.getByRole("tab", { name: "All codes" }).click()

  // A reload keeps the picker's level.
  await page.reload()
  await expect(picker.getByRole("radio", { checked: true })).toHaveText("10%")
  relay.close()
})

test("a reload refills the All codes list from the object's backlog, and a reconnect neither duplicates nor drops its rows", async ({
  page,
}) => {
  // The page's socket goes through Playwright: the test counts its
  // snapshots, drops it, and can strip a snapshot's standout sweeps, as an
  // object restarted with an empty backlog sends.
  let snapshots = 0
  let emptyBacklog = false
  let dropPage: (() => void) | undefined
  await page.routeWebSocket(/\/market-live\/live$/, (socket) => {
    const server = socket.connectToServer()
    server.onMessage((message) => {
      if (typeof message !== "string") return socket.send(message)
      const parsed = JSON.parse(message) as {
        _tag: string
        standoutSweeps?: unknown
      }
      if (parsed._tag !== "Snapshot") return socket.send(message)
      snapshots += 1
      if (emptyBacklog) delete parsed.standoutSweeps
      socket.send(JSON.stringify(parsed))
    })
    dropPage = () => void socket.close({ code: 1012, reason: "Restart" })
  })

  const relay = await openIngest()
  const base = freshTradeNumbers()
  const code = freshCode("AB")
  const trades = standingOut(code, base)
  await relay.sendAjaib(trades)
  await page.goto(`${DASHBOARD}${PAGE}?code=${code}&pane=allCodes`)
  const rows = rowsOf(page, code)
  // The 1% sweep listed: the page is live before the picker is clicked.
  await expect(rows).toHaveCount(1)
  await page
    .getByRole("region", { name: "All codes" })
    .getByRole("radiogroup", { name: "Standout level" })
    .getByRole("radio", { name: "10%" })
    .click()
  const held = async () => {
    await expect(rows).toHaveCount(3)
    await expect(rows.nth(0)).toContainText("99 @ 500")
    await expect(rows.nth(1)).toContainText("97 @ 500")
    await expect(rows.nth(2)).toContainText("95 @ 500")
  }
  await held()

  // No delta brings them again: the reload's snapshot does.
  await page.reload()
  await held()

  // A reconnect's snapshot carries the rows the page holds: each once.
  const reconnected = async () => {
    const before = snapshots
    await expect.poll(() => dropPage !== undefined).toBe(true)
    dropPage!()
    await expect.poll(() => snapshots, { timeout: 15_000 }).toBe(before + 1)
  }
  await reconnected()
  await held()

  // A restarted object's snapshot carries none of them: the page keeps them.
  emptyBacklog = true
  await reconnected()
  await held()
  relay.close()
})

test("a standout sweep worth Rp1 B or more is marked big in All codes and the sweep log, and each row names the ticks its sweep walked", async ({
  page,
}) => {
  const relay = await openIngest()
  const base = freshTradeNumbers()
  const code = freshCode("AG")
  const now = marketNow()
  const [warmAt, standoutAt, laterAt] = [now - 2_000, now - 1_000, now].map(
    wibTime
  )
  const trade = (
    seq: number,
    time: string,
    lot: number,
    type: "BUY" | "SELL",
    price = 5_000
  ) =>
    ajaibTradeToday({ seq: base + seq, time, ticker: code, price, lot, type })
  // A warm-up of WARM_UP buy sweeps of 1 to 100 lots at Rp5,000, as
  // `standingOut`; then two buy sweeps above all of them, so both reach 1%:
  // 101 lots at one price, Rp50.5 M, and 3,000 lots walked from Rp5,000 to
  // Rp5,050, 2 ticks of Rp25, Rp1.51 B.
  await relay.sendAjaib([
    ...Array.from({ length: WARM_UP }, (_, index) => [
      trade(index * 2 + 1, warmAt!, index + 1, "BUY"),
      trade(index * 2 + 2, warmAt!, 2, "SELL"),
    ]).flat(),
    trade(1_000, standoutAt!, 1, "SELL"),
    trade(1_001, standoutAt!, 101, "BUY"),
    trade(1_002, standoutAt!, 1, "SELL"),
    trade(1_003, standoutAt!, 1_500, "BUY"),
    trade(1_004, standoutAt!, 1_500, "BUY", 5_050),
    trade(1_100, laterAt!, 1, "SELL"),
  ])
  await page.goto(`${DASHBOARD}${PAGE}?code=${code}&pane=allCodes`)
  const list = page.getByRole("region", { name: "All codes" })
  const rows = rowsOf(page, code)
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText("3,000 @ 5,000→5,050 (2 ticks)")
  await expect(rows.nth(0)).toHaveAttribute("data-big", "true")
  await expect(rows.nth(0)).toContainText("Big trade")
  await expect(rows.nth(1)).toContainText("101 @ 5,000")
  await expect(rows.nth(1)).not.toContainText("tick")
  await expect(rows.nth(1)).not.toHaveAttribute("data-big")
  await expect(list.getByLabel("Big sweeps shown")).toHaveText("Big 1")

  // The selected code's sweep log marks and names it the same.
  await page
    .getByRole("tablist", { name: "Code", exact: true })
    .getByRole("tab", { name: "Sweeps", exact: true })
    .click()
  const log = page.getByRole("region", { name: "Sweep log" })
  const big = log.locator("button[data-big]")
  await expect(big).toHaveCount(1)
  await expect(big).toContainText("3,000 @ 5,000→5,050 (2 ticks)")
  await expect(
    log.locator("button", { hasText: "101 @ 5,000" })
  ).not.toHaveAttribute("data-big")
  relay.close()
})
