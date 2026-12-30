// Ticket apinrdw/kumora#1025 of spec #1022: Market Ocean's Breadth tab, in
// the Market group at every width, lists today's Up, Down and Unchanged
// codes under sub-tabs whose counts are the header's. A row click selects
// its code; on a recorded day the tab says it shows the live day only.
// Ticket #1026: on the live day each header count is a button opening its
// group's list in a popover; on a recorded day there are no such buttons.
// Ticket #1027: a column header sorts every list, remembered across a reload,
// and one code search narrows them.
// Each row shows its RVOL beside its volume: a dash without a Volume baseline,
// amber from 2x, and sorting by it puts the codes without one last.
import type { Locator, Page } from "@playwright/test"
import { encodeRecordedBubbles, type StockCode } from "@workspace/relay"
import { Effect } from "effect"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow, wibTime } from "../support/clock"
import {
  freshCode,
  freshTradeNumbers,
  openIngest,
  wibToday,
} from "../support/ingest"
import {
  stockbitTradeToday,
  stockbitLivePriceFrameNow,
} from "../support/stockbit"
import { expect, test } from "../support/test"

const PAGE = "/market-ocean"

test.use({ storageState: MEMBER.storageState })

const marketBar = (page: Page) =>
  page.getByRole("tablist", { name: "Market", exact: true })

const breadth = (page: Page) => page.getByRole("region", { name: "Breadth" })

const subTab = (page: Page, group: string) =>
  breadth(page)
    .getByRole("tablist", { name: "Breadth groups" })
    .getByRole("tab", { name: new RegExp(`^${group} \\d+$`) })

// The header's count of `group` as a button, named "Up 12".
const countButton = (page: Page, group: string) =>
  page
    .getByRole("group", { name: "Market figures" })
    .getByRole("button", { name: new RegExp(`^${group} \\d+$`) })

// The header's count of `group`.
const headerCount = async (page: Page, group: string) =>
  Number((await countButton(page, group).textContent())?.replace(/\D/g, ""))

interface Quote {
  readonly ticker: StockCode
  readonly previousClose: number
  readonly price: number
  readonly lot: number
}

// Answers the page's bubbles GET with the quotes' previous closes. The Worker
// builds that answer once a minute, and the page asks again only then, so
// without this a test waits up to a minute for its codes' groups. The first
// test does, on the real answer. The trades still reach the page over its
// socket; once `settle` is called, the answer holds them too, for a page that
// reloads.
async function answerBubbles(page: Page, quotes: ReadonlyArray<Quote>) {
  // The minute the trades settled in, none before.
  let settled: number | undefined
  await page.route(/\/bubbles(\?|$)/, async (route) => {
    const body = await Effect.runPromise(
      encodeRecordedBubbles({
        settledBefore: marketNow(),
        codes: quotes.map(({ ticker, previousClose, price, lot }) => {
          const value = price * lot * 100
          return {
            code: ticker,
            previousClose,
            day:
              settled === undefined
                ? [0, 0, 0, 0, 0]
                : [value, lot, 1, value, 0],
            minutes:
              settled === undefined
                ? []
                : [[settled, value, lot, 1, value, 0, price]],
          }
        }),
      })
    )
    await route.fulfill({ contentType: "application/json", body })
  })
  return {
    settle: () => {
      const now = marketNow()
      settled = now - (now % 60_000)
    },
  }
}

// Sends each quote's trade to today's object, now.
async function sendTrades(quotes: ReadonlyArray<Quote>) {
  const base = freshTradeNumbers()
  const time = wibTime(marketNow())
  const relay = await openIngest()
  await relay.sendStockbit(
    quotes.map(({ ticker, price, lot }, at) =>
      stockbitTradeToday({ seq: base + at + 1, time, ticker, price, lot })
    )
  )
  relay.close()
}

test("the Breadth tab lists today's Up and Down codes with the header's counts, and a row click selects its code", async ({
  page,
}) => {
  // A code's previous close reaches the map's flow in the backfill it asks
  // for each minute: up to a minute's wait.
  test.setTimeout(120_000)
  const up = freshCode("BU")
  const down = freshCode("BD")
  const base = freshTradeNumbers()
  await page.setViewportSize({ width: 2560, height: 1440 })
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&market=breadth`)
  await expect(
    page.getByRole("region", { name: "Market map", includeHidden: true })
  ).toHaveAttribute("data-flow", "live")
  await expect(
    marketBar(page).getByRole("tab", { name: "Breadth" })
  ).toHaveAttribute("aria-selected", "true")

  const time = wibTime(marketNow())
  const relay = await openIngest()
  // Each code's previous close, then a trade above or below it.
  await relay.sendStockbit([
    stockbitLivePriceFrameNow(up, 1_050, 1_000),
    stockbitLivePriceFrameNow(down, 950, 1_000),
  ])
  await relay.sendStockbit([
    stockbitTradeToday({
      seq: base + 1,
      time,
      ticker: up,
      price: 1_050,
      lot: 7,
    }),
    stockbitTradeToday({
      seq: base + 2,
      time,
      ticker: down,
      price: 950,
      lot: 4,
    }),
  ])
  relay.close()

  // Up first, in its default sort.
  const upList = breadth(page).getByRole("table", { name: "Up codes" })
  const upRow = upList.getByRole("row").filter({ hasText: up })
  await expect(upRow).toBeVisible({ timeout: 90_000 })
  await expect(upRow).toContainText("1,050")
  await expect(upRow).toContainText("5.00%")
  await expect(upList.getByRole("row").filter({ hasText: down })).toHaveCount(0)

  // Each sub-tab's count is the header's, and the Up list holds that many
  // rows.
  await expect(async () => {
    for (const group of ["Up", "Down", "Unchanged"])
      await expect(subTab(page, group)).toHaveText(
        `${group} ${await headerCount(page, group)}`
      )
    await expect(upList.locator("tbody tr")).toHaveCount(
      await headerCount(page, "Up")
    )
  }).toPass()

  // The group picked lands in the URL.
  await subTab(page, "Down").click()
  await expect(page).toHaveURL(/[?&]breadth=down(&|$)/)
  const downList = breadth(page).getByRole("table", { name: "Down codes" })
  const downRow = downList.getByRole("row").filter({ hasText: down })
  await expect(downRow).toContainText("5.00%")

  // A row click selects its code: the charts follow, the row is marked.
  await downRow.click()
  await expect(page).toHaveURL(new RegExp(`[?&]code=${down}(&|$)`))
  await expect(
    page.getByRole("region", { name: "Chart" }).getByRole("heading", {
      name: down,
      exact: true,
    })
  ).toBeVisible()
  await expect(downRow).toHaveAttribute("aria-selected", "true")
})

// The codes of `ours` in `list`, top to bottom.
const orderOf = async (list: Locator, ours: ReadonlyArray<string>) =>
  (await list.locator("tbody tr td:first-child").allTextContents()).filter(
    (code) => ours.includes(code)
  )

test("a Breadth column sorts from the keyboard, the sort is remembered, and a code search narrows the list", async ({
  page,
}) => {
  // Up by 1%, 5% and 3%; worth most, middling and least.
  const [a, b, c] = [freshCode("SA"), freshCode("SB"), freshCode("SC")]
  const ours = [a, b, c]
  const quotes = [
    { ticker: a, previousClose: 1_000, price: 1_010, lot: 50 },
    { ticker: b, previousClose: 1_000, price: 1_050, lot: 10 },
    { ticker: c, previousClose: 1_000, price: 1_030, lot: 1 },
  ]
  const bubbles = await answerBubbles(page, quotes)
  await page.setViewportSize({ width: 2560, height: 1440 })
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&market=breadth`)
  await expect(
    page.getByRole("region", { name: "Market map", includeHidden: true })
  ).toHaveAttribute("data-flow", "live")

  await sendTrades(quotes)
  bubbles.settle()

  const upList = breadth(page).getByRole("table", { name: "Up codes" })
  await expect(async () => {
    expect(await orderOf(upList, ours)).toEqual([b, c, a])
  }).toPass()

  // Enter on the Value header sorts by it, most first.
  const valueHeader = upList.getByRole("columnheader", { name: "Value" })
  await valueHeader.getByRole("button").focus()
  await page.keyboard.press("Enter")
  await expect(valueHeader).toHaveAttribute("aria-sort", "descending")
  await expect(async () => {
    expect(await orderOf(upList, ours)).toEqual([a, b, c])
  }).toPass()

  // The sort outlives a reload.
  await page.reload()
  await expect(valueHeader).toHaveAttribute("aria-sort", "descending", {
    timeout: 30_000,
  })
  await expect(async () => {
    expect(await orderOf(upList, ours)).toEqual([a, b, c])
  }).toPass()

  // Again reverses it.
  await valueHeader.getByRole("button").focus()
  await page.keyboard.press("Enter")
  await expect(valueHeader).toHaveAttribute("aria-sort", "ascending")
  await expect(async () => {
    expect(await orderOf(upList, ours)).toEqual([c, b, a])
  }).toPass()

  // Typing a code narrows the list to it; clearing the search lists all.
  const search = breadth(page).getByRole("searchbox", { name: "Find a code" })
  await search.focus()
  await page.keyboard.type(b.toLowerCase())
  await expect(upList.locator("tbody tr")).toHaveCount(1)
  await expect(upList.getByRole("row").filter({ hasText: b })).toBeVisible()
  await search.fill("")
  await expect(async () => {
    expect(await orderOf(upList, ours)).toEqual([c, b, a])
  }).toPass()
})

test("each Breadth row shows its RVOL, amber from 2x and a dash without a baseline, and an RVOL sort puts codes without one last", async ({
  page,
}) => {
  // 50 lots over 25 (2.0x), 10 over 100 (0.1x), 30 with no baseline.
  const [hot, quiet, none] = [freshCode("RH"), freshCode("RQ"), freshCode("RN")]
  const ours = [hot, quiet, none]
  const quotes = [
    { ticker: hot, previousClose: 1_000, price: 1_050, lot: 50 },
    { ticker: quiet, previousClose: 1_000, price: 1_030, lot: 10 },
    { ticker: none, previousClose: 1_000, price: 1_010, lot: 30 },
  ]
  await answerBubbles(page, quotes)
  // The Test stage records no earlier days, so the page's socket goes
  // through Playwright, which gives every message the baseline volumes
  // today's object would send from 20 recorded days.
  await page.routeWebSocket(/\/market-live\/live$/, (socket) => {
    const server = socket.connectToServer()
    server.onMessage((message) => {
      if (typeof message !== "string") return socket.send(message)
      const parsed = JSON.parse(message) as Record<string, unknown>
      parsed.baselineVolumes = { [hot]: 25, [quiet]: 100 }
      socket.send(JSON.stringify(parsed))
    })
  })
  await page.setViewportSize({ width: 2560, height: 1440 })
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&market=breadth`)
  await expect(
    page.getByRole("region", { name: "Market map", includeHidden: true })
  ).toHaveAttribute("data-flow", "live")

  await sendTrades(quotes)

  const upList = breadth(page).getByRole("table", { name: "Up codes" })
  await expect(async () => {
    expect(await orderOf(upList, ours)).toEqual([hot, quiet, none])
  }).toPass()
  await expect(upList.getByRole("columnheader").nth(6)).toHaveText("RVOL")
  // The RVOL cell's figure of `code`'s row.
  const rvol = (code: string) =>
    upList
      .getByRole("row")
      .filter({ hasText: code })
      .getByRole("cell")
      .nth(6)
      .locator("span")
  await expect(rvol(hot)).toHaveText("2.0x")
  await expect(rvol(hot)).toHaveClass(/\btext-warning\b/)
  await expect(rvol(quiet)).toHaveText("0.1x")
  await expect(rvol(quiet)).not.toHaveClass(/\btext-warning\b/)
  await expect(rvol(none)).toHaveText("—")

  // Sorted by RVOL, most first, then least first: no baseline last both ways.
  const rvolHeader = upList.getByRole("columnheader", { name: "RVOL" })
  await rvolHeader.getByRole("button").click()
  await expect(rvolHeader).toHaveAttribute("aria-sort", "descending")
  await expect(async () => {
    expect(await orderOf(upList, ours)).toEqual([hot, quiet, none])
  }).toPass()
  await rvolHeader.getByRole("button").click()
  await expect(rvolHeader).toHaveAttribute("aria-sort", "ascending")
  await expect(async () => {
    expect(await orderOf(upList, ours)).toEqual([quiet, hot, none])
  }).toPass()
})

test("the Breadth tab is in the Market group at every width", async ({
  page,
}) => {
  for (const width of [390, 1280, 2560]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
    // A click before the page hydrates does nothing: click until it takes.
    await expect(async () => {
      await marketBar(page).getByRole("tab", { name: "Breadth" }).click()
      await expect(page).toHaveURL(/[?&]market=breadth(&|$)/, {
        timeout: 1_000,
      })
    }).toPass()
    await expect(subTab(page, "Up")).toBeVisible()
  }
})

test("a link opens the Breadth group it names, and Up, the default, leaves the URL", async ({
  page,
}) => {
  await page.goto(
    `${DASHBOARD}${PAGE}?code=BBCA&market=breadth&breadth=unchanged`
  )
  await expect(subTab(page, "Unchanged")).toHaveAttribute(
    "aria-selected",
    "true"
  )
  // A click before the page hydrates does nothing: click until it takes.
  await expect(async () => {
    await subTab(page, "Down").click()
    await expect(page).toHaveURL(/[?&]breadth=down(&|$)/, { timeout: 1_000 })
  }).toPass()
  await subTab(page, "Up").click()
  await expect(page).not.toHaveURL(/[?&]breadth=/)
  await expect(page).toHaveURL(/[?&]market=breadth(&|$)/)
})

test("on a recorded day the Breadth tab says it shows the live day only", async ({
  page,
}) => {
  // Any day in the URL is a recorded day's mode.
  const yesterday = new Date(`${wibToday()}T00:00:00Z`)
  yesterday.setUTCDate(yesterday.getUTCDate() - 1)
  const day = yesterday.toISOString().slice(0, 10)
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&day=${day}&market=breadth`)
  await expect(page.getByRole("tabpanel", { name: "Breadth" })).toContainText(
    "Live day only"
  )
})

test("a header count opens its group's list, and a row click selects its code and closes it", async ({
  page,
}) => {
  const up = freshCode("PU")
  const quotes = [{ ticker: up, previousClose: 1_000, price: 1_050, lot: 7 }]
  await answerBubbles(page, quotes)
  await page.setViewportSize({ width: 1280, height: 1000 })
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
  await expect(
    page.getByRole("region", { name: "Market map", includeHidden: true })
  ).toHaveAttribute("data-flow", "live")

  await sendTrades(quotes)

  const popover = page.getByRole("dialog", { name: "Up codes" })
  // A click before the page hydrates does nothing: click until it takes.
  await expect(async () => {
    await countButton(page, "Up").click()
    await expect(popover).toBeVisible({ timeout: 1_000 })
  }).toPass()
  const upRow = popover.getByRole("row").filter({ hasText: up })
  await expect(upRow).toBeVisible()

  // The popover lists exactly as many codes as its count says.
  await expect(async () => {
    const count = Number(
      (await countButton(page, "Up").textContent())?.replace(/\D/g, "")
    )
    await expect(popover.locator("tbody tr")).toHaveCount(count, {
      timeout: 500,
    })
  }).toPass()

  await upRow.click()
  await expect(page).toHaveURL(new RegExp(`[?&]code=${up}(&|$)`))
  await expect(popover).toBeHidden()

  // Escape closes it, with focus back on the count.
  await countButton(page, "Down").click()
  await expect(page.getByRole("dialog", { name: "Down codes" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog", { name: "Down codes" })).toBeHidden()
  await expect(countButton(page, "Down")).toBeFocused()
})

test("on a phone a count's popover fits the screen and its table scrolls inside it", async ({
  page,
}) => {
  const flat = freshCode("PF")
  const quotes = [{ ticker: flat, previousClose: 1_000, price: 1_000, lot: 3 }]
  await answerBubbles(page, quotes)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
  await expect(
    page.getByRole("region", { name: "Market map", includeHidden: true })
  ).toHaveAttribute("data-flow", "live")

  // A code traded at its previous close: Unchanged.
  await sendTrades(quotes)

  const popover = page.getByRole("dialog", { name: "Unchanged codes" })
  await expect(async () => {
    await countButton(page, "Unchanged").click()
    await expect(popover).toBeVisible({ timeout: 1_000 })
  }).toPass()
  await expect(popover.getByRole("row").filter({ hasText: flat })).toBeVisible()

  const box = await popover.boundingBox()
  expect(box).not.toBeNull()
  expect((box?.x ?? -1) >= 0).toBe(true)
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390)

  // The table is wider than the popover, so it scrolls sideways inside it
  // while the page stays put, never wider than the screen.
  const scroller = popover.getByRole("table").locator("xpath=..")
  const sideways = () =>
    scroller.evaluate((el) => ({
      overflow: el.scrollWidth - el.clientWidth,
      left: el.scrollLeft,
    }))
  expect((await sideways()).overflow).toBeGreaterThan(0)
  await scroller.evaluate((el) => {
    el.scrollLeft = el.scrollWidth
  })
  expect((await sideways()).left).toBeGreaterThan(0)
  expect(
    await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      x: window.scrollX,
    }))
  ).toEqual({ width: 390, x: 0 })
})

test("on a recorded day the header shows no Breadth counts, plain or as buttons", async ({
  page,
}) => {
  // The live day's header holds the counts, as buttons: the locators below
  // find them when they are there.
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&market=breadth`)
  await expect(
    page.getByRole("region", { name: "Market map", includeHidden: true })
  ).toHaveAttribute("data-flow", "live")
  const figures = page.getByRole("group", { name: "Market figures" })
  await expect(figures).toBeVisible()
  for (const group of ["Up", "Down", "Unchanged"])
    await expect(countButton(page, group)).toBeVisible()

  // A recorded day's header has no market figures at all: the flow they
  // count is the live day's (spec apinrdw/kumora#1022 kept this).
  const yesterday = new Date(`${wibToday()}T00:00:00Z`)
  yesterday.setUTCDate(yesterday.getUTCDate() - 1)
  const day = yesterday.toISOString().slice(0, 10)
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&day=${day}&market=breadth`)
  await expect(page.getByRole("tabpanel", { name: "Breadth" })).toContainText(
    "Live day only"
  )
  await expect(figures).toHaveCount(0)
  await expect(
    page.getByRole("button", { name: /^(Up|Down|Unchanged) \d+$/ })
  ).toHaveCount(0)
})
