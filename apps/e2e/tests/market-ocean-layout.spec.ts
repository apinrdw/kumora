// Market Ocean at each width (apinrdw/kumora#915, spec apinrdw/kumora#908,
// "Layout", and spec apinrdw/kumora#983): two tab groups that hold the same
// panes at every width, Market (Map · Sonar · Events; from 2560 px Map ·
// Sonar, the events under the Sonar's halves) and Code (Sweeps · Watchlist
// sweeps · All codes), the readout right under the book at
// every width (spec apinrdw/kumora#996), and a Watchlist · Book bar below
// 1280 px. A hidden pane stays mounted, a resize remounts none, and each
// bar's tab is in the URL.
import type { Locator, Page } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow, wibTime } from "../support/clock"
import { freshCode, freshTradeNumbers, openIngest } from "../support/ingest"
import { stockbitTradeToday } from "../support/stockbit"
import { bookOf, eaten, withFigures } from "../support/ocean-sonar"
import { expect, test } from "../support/test"
import { resizeTo } from "../support/viewport"
import { WATCHLIST_KEY } from "../support/watchlist"

const PAGE = "/market-ocean"

test.use({ storageState: MEMBER.storageState })

// Each pane, shown or in a hidden tab panel.
const region = (page: Page, name: string) =>
  page.getByRole("region", { name, exact: true, includeHidden: true })
const panes = (page: Page) => ({
  Map: region(page, "Market map"),
  Sonar: region(page, "Sonar"),
  // The Sonar's feed, not the readout's list of the selected code's.
  Events: page.locator(
    'section[aria-label="Events"]:not([aria-label="Book readout"] *)'
  ),
  Sweeps: region(page, "Sweep log"),
  Readout: region(page, "Book readout"),
  "All codes": region(page, "All codes"),
  "Watchlist sweeps": region(page, "Watchlist sweeps"),
  Watchlist: region(page, "Watchlist"),
  Book: region(page, "Order book"),
})
type Name = keyof ReturnType<typeof panes>

const bars = (page: Page) => ({
  market: page.getByRole("tablist", { name: "Market", exact: true }),
  code: page.getByRole("tablist", { name: "Code", exact: true }),
  column: page.getByRole("tablist", {
    name: "Watchlist and Book",
    exact: true,
  }),
})

const boxOf = async (target: Locator) => {
  const found = await target.boundingBox()
  if (found === null) throw new Error(`${String(target)} is not laid out`)
  return found
}

const area = (page: Page, name: string) => page.locator(`[data-area="${name}"]`)

// Marks `target`'s element, to tell later whether it is the same one: a
// remounted pane comes back unmarked.
const mark = (target: Locator) =>
  target.evaluate((el) => {
    ;(el as HTMLElement & { kept?: boolean }).kept = true
  })
const isMarked = (target: Locator) =>
  target.evaluate((el) => (el as HTMLElement & { kept?: boolean }).kept)

// The tab `bar` shows is `name`, and of `names` only its pane shows.
async function shows(
  page: Page,
  bar: Locator,
  name: string,
  names: Record<string, Name>
) {
  await expect(bar.getByRole("tab", { name, exact: true })).toHaveAttribute(
    "aria-selected",
    "true"
  )
  const all = panes(page)
  for (const [tab, pane] of Object.entries(names))
    if (tab === name) await expect(all[pane]).toBeVisible()
    else await expect(all[pane]).toBeHidden()
  // The shown pane sits under its bar.
  const [shown, under] = await Promise.all([all[names[name]!], bar].map(boxOf))
  expect(shown!.y).toBeGreaterThanOrEqual(under!.y + under!.height)
  expect(Math.abs(shown!.x - under!.x)).toBeLessThan(2)
}

// The arrow keys, Home and End move along `bar`'s `tabs`, selecting each.
async function keysMove(page: Page, bar: Locator, tabs: ReadonlyArray<string>) {
  const selected = (name: string) =>
    expect(bar.getByRole("tab", { name, exact: true })).toHaveAttribute(
      "aria-selected",
      "true"
    )
  await bar.getByRole("tab", { name: tabs[0]!, exact: true }).click()
  await selected(tabs[0]!)
  for (const name of tabs.slice(1)) {
    await page.keyboard.press("ArrowRight")
    await selected(name)
  }
  await page.keyboard.press("ArrowLeft")
  await selected(tabs.at(-2)!)
  await page.keyboard.press("Home")
  await selected(tabs[0]!)
  await page.keyboard.press("End")
  await selected(tabs.at(-1)!)
  await page.keyboard.press("Home")
  await selected(tabs[0]!)
}

// No visible area's content runs past its edges.
async function nothingOverflows(page: Page) {
  const over = await page.locator("[data-area]").evaluateAll((areas) =>
    areas
      .filter((el) => el.getClientRects().length > 0)
      .filter(
        (el) =>
          el.scrollWidth > el.clientWidth + 1 ||
          el.scrollHeight > el.clientHeight + 1
      )
      .map(
        (el) =>
          `${el.getAttribute("data-area")}: ${el.scrollWidth}x${el.scrollHeight} in ${el.clientWidth}x${el.clientHeight}`
      )
  )
  expect(over).toEqual([])
}

// No visible area holds content that runs out of its box, in either
// direction (text-right spills to the left), or parts of a grid or flex
// row laid over each other. A pane may scroll; what is inside it may not
// spill past its neighbours.
async function nothingSpills(page: Page) {
  const spills = await page.locator("[data-area]").evaluateAll((areas) => {
    // Each helper is small on its own: the page runs them, so they live
    // inside the callback Playwright sends it.
    const shown = (el: Element) => {
      const style = getComputedStyle(el)
      return (
        el.getClientRects().length > 0 &&
        !["absolute", "fixed"].includes(style.position) &&
        style.visibility !== "hidden" &&
        style.display !== "contents"
      )
    }
    const named = (el: Element) => {
      const label = el.closest("[aria-label]")?.getAttribute("aria-label")
      const text = (el.textContent ?? "").trim().slice(0, 24)
      return `${el.closest("[data-area]")?.getAttribute("data-area")} · ${label} · <${el.tagName.toLowerCase()}> "${text}"`
    }
    const over = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
    // A child's boxes: an element's own, or a text node's lines.
    const rectsOf = (child: ChildNode): Array<DOMRect> => {
      if (child instanceof HTMLElement)
        return shown(child) ? [child.getBoundingClientRect()] : []
      if (child.nodeType !== Node.TEXT_NODE) return []
      if ((child.textContent ?? "").trim() === "") return []
      const range = document.createRange()
      range.selectNodeContents(child)
      return [...range.getClientRects()]
    }
    const outside = (rect: DOMRect, box: DOMRect) =>
      rect.width > 0 && (rect.left < box.left - 1 || rect.right > box.right + 1)
    // The children of `el` that run past its sides, when nothing clips them.
    const pastItsBox = (el: HTMLElement, style: CSSStyleDeclaration) => {
      if (style.overflowX !== "visible" || style.display === "inline") return []
      const box = el.getBoundingClientRect()
      return [...el.childNodes]
        .filter((child) => rectsOf(child).some((rect) => outside(rect, box)))
        .map(
          (child) =>
            `past its box: ${named(child instanceof Element ? child : el)}`
        )
    }
    // The parts of a grid or flex `el` laid over each other.
    const overEachOther = (el: HTMLElement, style: CSSStyleDeclaration) => {
      if (!/grid|flex/.test(style.display)) return []
      const parts = [...el.children]
        .filter(shown)
        .map((part) => [part, part.getBoundingClientRect()] as const)
        .filter(([, rect]) => rect.width > 0 && rect.height > 0)
      return parts.flatMap(([part, rect], i) =>
        parts
          .slice(i + 1)
          .filter(([, otherRect]) => over(rect, otherRect))
          .map(
            ([other]) => `over each other: ${named(part)} and ${named(other)}`
          )
      )
    }
    const found = areas
      .filter((pane) => pane.getClientRects().length > 0)
      .flatMap((pane) => [...pane.querySelectorAll("*")])
      .filter((el): el is HTMLElement => el instanceof HTMLElement && shown(el))
      .flatMap((el) => {
        const style = getComputedStyle(el)
        return [...pastItsBox(el, style), ...overEachOther(el, style)]
      })
    return [...new Set(found)]
  })
  expect(spills).toEqual([])
}

// A code of its own, watched in this browser, so Watchlist sweeps lists
// its sweeps.
const watchFresh = async (page: Page) => {
  const code = freshCode("OL")
  await page.addInitScript(
    ([key, watched]) =>
      window.localStorage.setItem(key, JSON.stringify(watched)),
    [WATCHLIST_KEY, [code]] as const
  )
  return code
}

// A trade of `code`, on the page at once.
const tradeOf = async (code: string) => {
  const relay = await openIngest()
  await relay.sendStockbit([
    stockbitTradeToday({
      seq: freshTradeNumbers() + 1,
      time: wibTime(marketNow()),
      ticker: code,
      price: 500,
      lot: 1,
    }),
  ])
  relay.close()
}

const MARKET: Record<string, Name> = { Map: "Map", Sonar: "Sonar" }
const WITH_EVENTS: Record<string, Name> = { ...MARKET, Events: "Events" }
const CODE: Record<string, Name> = {
  Sweeps: "Sweeps",
  "Watchlist sweeps": "Watchlist sweeps",
  "All codes": "All codes",
}

// The readout sits right under the book, the Code bar under the readout.
// Measured together until they agree: a book that grows as its levels
// arrive moves the readout down after it.
const readoutUnderBook = (page: Page) =>
  expect(async () => {
    const all = panes(page)
    const [book, readout, codeBar] = await Promise.all(
      [all.Book, all.Readout, bars(page).code].map(boxOf)
    )
    expect(Math.abs(readout!.x - book!.x)).toBeLessThan(2)
    expect(Math.abs(readout!.width - book!.width)).toBeLessThan(2)
    expect(readout!.y).toBeGreaterThanOrEqual(book!.y + book!.height)
    // Only the layout's 10 px gap between them.
    expect(readout!.y - (book!.y + book!.height)).toBeLessThan(12)
    expect(codeBar!.y).toBeGreaterThanOrEqual(readout!.y + readout!.height)
  }).toPass()

test("from 2560 px, the Market group fills the right column and the readout and the Code group sit under the book, each tab keeping its pane's state", async ({
  page,
}) => {
  await page.setViewportSize({ width: 5120, height: 1440 })
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
  await expect(
    page.getByRole("region", { name: "Chart" }).getByRole("heading", {
      name: "BBCA",
    })
  ).toBeVisible()
  const all = panes(page)
  const { market, code, column } = bars(page)
  // Hydrated: the map's feed is live.
  await expect(all.Map).toHaveAttribute("data-flow", "live")
  await expect(market.getByRole("tab")).toHaveText(["Map", "Sonar", "Breadth"])
  await expect(code.getByRole("tab")).toHaveText([
    "Sweeps",
    "Watchlist sweeps",
    "All codes",
  ])
  await expect(column).toHaveCount(0)
  const [strip, watchlist, charts, book, marketBar, codeBar, map] =
    await Promise.all(
      [
        area(page, "strip"),
        all.Watchlist,
        area(page, "charts"),
        all.Book,
        market,
        code,
        all.Map,
      ].map(boxOf)
    )
  // The strip spans the columns over them.
  for (const pane of [watchlist!, charts!, book!, marketBar!])
    expect(pane.y).toBeGreaterThanOrEqual(strip!.y + strip!.height)
  // Left to right: the watchlist books, the charts, the book, the Market
  // group.
  const columns = [watchlist!, charts!, book!, marketBar!].map((pane) => pane.x)
  expect(columns).toEqual([...columns].sort((a, b) => a - b))
  // The readout, then the Code bar, under the book.
  expect(Math.abs(codeBar!.x - book!.x)).toBeLessThan(2)
  await readoutUnderBook(page)
  // The watchlist books are the widest column, then the charts.
  expect(watchlist!.width).toBeGreaterThan(charts!.width)
  expect(charts!.width).toBeGreaterThan(book!.width)

  // The map fills the right column, down to the foot of the Code group's
  // pane.
  await shows(page, market, "Map", MARKET)
  await shows(page, code, "Sweeps", CODE)
  const sweeps = await boxOf(all.Sweeps)
  expect(
    Math.abs(map!.y + map!.height - (sweeps.y + sweeps.height))
  ).toBeLessThan(2)
  for (const always of ["Watchlist", "Book", "Readout"] as const)
    await expect(all[always]).toBeVisible()
  await nothingOverflows(page)

  // The Sonar fills it too, its events under its halves, sharing its height.
  await mark(all.Sweeps)
  await mark(all.Map)
  await market.getByRole("tab", { name: "Sonar" }).click()
  await expect(page).toHaveURL(/[?&]market=sonar(&|$)/)
  await shows(page, market, "Sonar", MARKET)
  const [sonar, halves, events] = await Promise.all(
    [
      all.Sonar,
      all.Sonar.getByRole("region", { name: "Bid-heavy" }),
      all.Events,
    ].map(boxOf)
  )
  expect(events!.y).toBeGreaterThan(halves!.y + halves!.height - 1)
  expect(events!.y + events!.height).toBeLessThanOrEqual(
    sonar!.y + sonar!.height + 1
  )
  await nothingOverflows(page)

  for (const name of ["All codes", "Watchlist sweeps"]) {
    await code.getByRole("tab", { name }).click()
    await shows(page, code, name, CODE)
    await expect(all.Readout).toBeVisible()
    await nothingOverflows(page)
  }
  await expect(page).toHaveURL(/[?&]pane=watchlistSweeps(&|$)/)
  await code.getByRole("tab", { name: "Sweeps", exact: true }).click()
  await shows(page, code, "Sweeps", CODE)
  expect(await isMarked(all.Sweeps)).toBe(true)
  await market.getByRole("tab", { name: "Map" }).click()
  expect(await isMarked(all.Map)).toBe(true)

  // The arrow keys, Home and End move along each bar.
  await keysMove(page, market, ["Map", "Sonar", "Breadth"])
  await keysMove(page, code, ["Sweeps", "Watchlist sweeps", "All codes"])

  // A reload opens the tabs the URL names.
  await code.getByRole("tab", { name: "All codes" }).click()
  await market.getByRole("tab", { name: "Sonar" }).click()
  await page.reload()
  await shows(page, code, "All codes", CODE)
  await shows(page, market, "Sonar", MARKET)
})

test("from 2560 px, a link to the Events tab shows the Sonar, which holds the events", async ({
  page,
}) => {
  await page.setViewportSize({ width: 5120, height: 1440 })
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&market=events`)
  const all = panes(page)
  await expect(all.Map).toHaveAttribute("data-flow", "live")
  await shows(page, bars(page).market, "Sonar", MARKET)
  await expect(all.Events).toBeVisible()
})

// The strip's text in CSS px: IHSG, a Breadth count, and each trading day's
// date.
const stripTextSizes = async (page: Page) => {
  const days = page.getByRole("combobox", { name: "Trading day" })
  const ihsg = page
    .getByLabel("IHSG", { exact: true })
    .evaluate((node) => parseFloat(getComputedStyle(node).fontSize))
  const count = page
    .getByRole("group", { name: "Market figures" })
    .getByRole("button")
    .first()
    .evaluate((node) => parseFloat(getComputedStyle(node).fontSize))
  const trigger = days.evaluate((node) =>
    parseFloat(getComputedStyle(node).fontSize)
  )
  await days.click()
  const option = page
    .getByRole("listbox")
    .getByRole("option")
    .first()
    .evaluate((node) => parseFloat(getComputedStyle(node).fontSize))
  return Promise.all([ihsg, count, trigger, option])
}

test("from 2560 px, the strip's IHSG, its Breadth counts and its trading-day dropdown, open or shut, read at 16 px or more", async ({
  page,
}) => {
  await page.setViewportSize({ width: 5120, height: 1440 })
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
  // Hydrated: the map's feed is live, so the dropdown opens.
  await expect(panes(page).Map).toHaveAttribute("data-flow", "live")
  await expect(
    page.getByRole("combobox", { name: "Trading day" })
  ).toContainText("Today · live")
  for (const size of await stripTextSizes(page))
    expect(size).toBeGreaterThanOrEqual(16)
})

test("from 1280 px, the Market group fills the right column with an Events tab, and the readout and the Code group sit under the book", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  const watched = await watchFresh(page)
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
  const all = panes(page)
  const { market, code, column } = bars(page)
  await expect(all.Book).toBeVisible()
  // Hydrated: the map's feed is live.
  await expect(all.Map).toHaveAttribute("data-flow", "live")
  await expect(market.getByRole("tab")).toHaveText([
    "Map",
    "Sonar",
    "Events",
    "Breadth",
  ])
  await expect(code.getByRole("tab")).toHaveText([
    "Sweeps",
    "Watchlist sweeps",
    "All codes",
  ])
  await expect(column).toHaveCount(0)
  // The watchlist books, the book over the readout over the Code group, the
  // charts, then the Market group, left to right.
  const [watchlist, book, codeBar, sweeps, charts, marketBar] =
    await Promise.all(
      [
        all.Watchlist,
        all.Book,
        code,
        all.Sweeps,
        area(page, "charts"),
        market,
      ].map(boxOf)
    )
  const columns = [watchlist!, book!, charts!, marketBar!].map((pane) => pane.x)
  expect(columns).toEqual([...columns].sort((a, b) => a - b))
  expect(Math.abs(codeBar!.x - book!.x)).toBeLessThan(2)
  await readoutUnderBook(page)
  expect(sweeps!.y).toBeGreaterThanOrEqual(codeBar!.y + codeBar!.height)

  await shows(page, market, "Map", WITH_EVENTS)
  await shows(page, code, "Sweeps", CODE)
  await nothingOverflows(page)
  await mark(all.Map)
  await mark(all["Watchlist sweeps"])
  await code.getByRole("tab", { name: "Watchlist sweeps" }).click()
  await expect(page).toHaveURL(/[?&]pane=watchlistSweeps(&|$)/)
  await shows(page, code, "Watchlist sweeps", CODE)

  // A watched code's trade arrives while Watchlist sweeps is hidden, and
  // shows once it is back.
  await code.getByRole("tab", { name: "All codes" }).click()
  await shows(page, code, "All codes", CODE)
  await tradeOf(watched)
  await code.getByRole("tab", { name: "Watchlist sweeps" }).click()
  await expect(
    all["Watchlist sweeps"].locator(`button[data-code="${watched}"]`)
  ).toBeVisible()
  expect(await isMarked(all["Watchlist sweeps"])).toBe(true)

  // Events is the Sonar's feed in a tab of its own, with the Sonar's pill.
  await market.getByRole("tab", { name: "Events" }).click()
  await expect(page).toHaveURL(/[?&]market=events(&|$)/)
  await shows(page, market, "Events", WITH_EVENTS)
  await expect(page.getByRole("tabpanel", { name: "Events" })).toContainText(
    /LIVE|STALE/
  )
  await nothingOverflows(page)
  await market.getByRole("tab", { name: "Sonar" }).click()
  await shows(page, market, "Sonar", WITH_EVENTS)
  await nothingOverflows(page)
  await market.getByRole("tab", { name: "Map" }).click()
  await shows(page, market, "Map", WITH_EVENTS)
  expect(await isMarked(all.Map)).toBe(true)
  for (const always of ["Watchlist", "Book", "Readout"] as const)
    await expect(all[always]).toBeVisible()

  await keysMove(page, market, ["Map", "Sonar", "Events", "Breadth"])
  await keysMove(page, code, ["Sweeps", "Watchlist sweeps", "All codes"])

  // A reload opens the tabs the URL names. Hydrated first: before, the
  // Sonar's feed shows in each place it may be.
  await page.reload()
  await expect(all.Map).toHaveAttribute("data-flow", "live")
  await shows(page, market, "Map", WITH_EVENTS)
  await shows(page, code, "Sweeps", CODE)
})

// The scroller of the sweep log, which draws only the rows in view.
const logScroller = (page: Page) =>
  panes(page)
    .Sweeps.getByRole("list", {
      name: "Sweeps, newest first",
      includeHidden: true,
    })
    .locator("xpath=../..")

// A code with 100 trades, each a sweep of its own: a sweep log long enough
// to scroll.
const busyCode = async () => {
  const relay = await openIngest()
  const base = freshTradeNumbers()
  const code = freshCode("SC")
  const time = wibTime(marketNow())
  await relay.sendStockbit(
    Array.from({ length: 100 }, (_, i) =>
      stockbitTradeToday({
        seq: base + 1 + i,
        time,
        ticker: code,
        price: 100,
        lot: 1,
        type: i % 2 === 0 ? "BUY" : "SELL",
      })
    )
  )
  relay.close()
  return { code, last: base + 100 }
}

test("a tab switch keeps the map's find text, the Sonar's settings and the sweep log's scroll", async ({
  page,
}) => {
  const { code: busy, last } = await busyCode()
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto(`${DASHBOARD}${PAGE}?code=${busy}`)
  const all = panes(page)
  const { market, code } = bars(page)
  await expect(all.Map).toHaveAttribute("data-flow", "live")
  await expect(all.Sweeps.locator(`[data-sweep-id="${last}"]`)).toBeVisible()
  const find = all.Map.getByRole("searchbox", {
    name: "Find a stock code",
    includeHidden: true,
  })
  await find.fill("BB")
  await market.getByRole("tab", { name: "Sonar" }).click()
  const search = all.Sonar.getByRole("searchbox", {
    name: "Search",
    includeHidden: true,
  })
  await search.fill("XY")
  await logScroller(page).evaluate((el) => {
    el.scrollTop = 400
  })
  for (const tab of ["Events", "Map", "Sonar"])
    await market.getByRole("tab", { name: tab }).click()
  await code.getByRole("tab", { name: "All codes" }).click()
  await code.getByRole("tab", { name: "Sweeps", exact: true }).click()
  await expect(search).toHaveValue("XY")
  await expect
    .poll(() => logScroller(page).evaluate((el) => el.scrollTop))
    .toBe(400)
  await market.getByRole("tab", { name: "Map" }).click()
  await expect(find).toHaveValue("BB")
})

// The panes the resize test marks, each kept through every resize.
const KEPT: ReadonlyArray<Name> = [
  "Map",
  "Sonar",
  "Events",
  "Readout",
  "Sweeps",
  "Watchlist",
  "Book",
]

// Each kept pane is the one marked, with the state the resize test gave
// it: the map's find text, the Sonar's search and the sweep log's scroll.
async function keepsState(page: Page) {
  const all = panes(page)
  for (const name of KEPT) expect(await isMarked(all[name])).toBe(true)
  await expect(
    all.Map.getByRole("searchbox", {
      name: "Find a stock code",
      includeHidden: true,
    })
  ).toHaveValue("BB")
  await expect(
    all.Sonar.getByRole("searchbox", { name: "Search", includeHidden: true })
  ).toHaveValue("XY")
  await expect(all.Sweeps).toBeVisible()
  await expect
    .poll(() => logScroller(page).evaluate((el) => el.scrollTop))
    .toBe(400)
}

// The panes that move by width are in their place at `width`: the
// watchlist books and the book in the Watchlist · Book bar below 1280 px
// (its Book tab shown), fixed from there; the readout right under the book
// at every width; the events under the Sonar from 2560 px.
async function inPlace(page: Page, width: number) {
  const all = panes(page)
  const { market, column } = bars(page)
  await expect(column).toHaveCount(width < 1280 ? 1 : 0)
  if (width < 1280)
    await shows(page, column, "Book", { Watchlist: "Watchlist", Book: "Book" })
  else
    for (const always of ["Watchlist", "Book"] as const)
      await expect(all[always]).toBeVisible()
  const wide = width >= 2560
  await expect(all.Readout).toBeVisible()
  await readoutUnderBook(page)
  await market.getByRole("tab", { name: "Sonar" }).click()
  await expect(all.Events).toBeVisible({ visible: wide })
}

test("a resize across 1280 and 2560 px remounts no pane and keeps each one's state", async ({
  page,
}) => {
  const { code: busy, last } = await busyCode()
  await page.setViewportSize({ width: 5120, height: 1440 })
  await page.goto(`${DASHBOARD}${PAGE}?code=${busy}`)
  const all = panes(page)
  const { market, code } = bars(page)
  await expect(all.Map).toHaveAttribute("data-flow", "live")
  await expect(all.Sweeps.locator(`[data-sweep-id="${last}"]`)).toBeVisible()
  // From 2560 px the feed enters the page when the Sonar first shows.
  await market.getByRole("tab", { name: "Sonar" }).click()
  await expect(all.Events).toBeVisible()
  await market.getByRole("tab", { name: "Map" }).click()
  await expect(all.Map).toBeVisible()
  for (const name of KEPT) await mark(all[name])
  await all.Map.getByRole("searchbox", {
    name: "Find a stock code",
    includeHidden: true,
  }).fill("BB")
  await market.getByRole("tab", { name: "Sonar" }).click()
  await all.Sonar.getByRole("searchbox", {
    name: "Search",
    includeHidden: true,
  }).fill("XY")
  await logScroller(page).evaluate((el) => {
    el.scrollTop = 400
  })
  await keepsState(page)
  for (const [width, height] of [
    [1920, 1080],
    [390, 844],
    [1920, 1080],
    [5120, 1440],
    [390, 844],
    [5120, 1440],
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect(
      code.getByRole("tab", { name: "Sweeps", exact: true })
    ).toHaveAttribute("aria-selected", "true")
    await keepsState(page)
    await inPlace(page, width)
  }
})

// An index (IHSG) has no sweep log and no All codes: no bar offers either,
// and a bar showing one falls back to its first. Watchlist sweeps stays.
test("with an index selected, no bar offers Sweeps or All codes, and no area is left blank", async ({
  page,
}) => {
  await page.setViewportSize({ width: 5120, height: 1440 })
  await page.goto(`${DASHBOARD}${PAGE}?code=IHSG&pane=allCodes`)
  const all = panes(page)
  const { code } = bars(page)
  // Hydrated: the map's feed is live.
  await expect(all.Map).toHaveAttribute("data-flow", "live")
  await expect(code.getByRole("tab")).toHaveText(["Watchlist sweeps"])
  // Watchlist sweeps lists the watchlist's codes, whichever is selected.
  const offered: Record<string, Name> = {
    "Watchlist sweeps": "Watchlist sweeps",
  }
  await shows(page, code, "Watchlist sweeps", offered)
  await expect(all.Readout).toBeVisible()
  await expect(all["All codes"]).toHaveCount(0)
  await expect(all.Sweeps).toHaveCount(0)

  await page.setViewportSize({ width: 1920, height: 1080 })
  await expect(code.getByRole("tab")).toHaveText(["Watchlist sweeps"])
  await shows(page, code, "Watchlist sweeps", offered)
  await nothingOverflows(page)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${DASHBOARD}${PAGE}?code=IHSG&pane=sweeps`)
  await expect(all.Map).toHaveAttribute("data-flow", "live")
  await expect(code.getByRole("tab")).toHaveText(["Watchlist sweeps"])
  await shows(page, code, "Watchlist sweeps", offered)
})

test("an old link's pane opens the matching tab, and a pick writes its bar's key", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  const { market, code, column } = bars(page)
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&pane=sonar`)
  await expect(panes(page).Map).toHaveAttribute("data-flow", "live")
  await shows(page, market, "Sonar", WITH_EVENTS)
  await market.getByRole("tab", { name: "Map" }).click()
  await expect(page).toHaveURL(/[?&]market=map(&|$)/)
  await expect(page).not.toHaveURL(/[?&]pane=/)
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&pane=map`)
  await expect(panes(page).Map).toHaveAttribute("data-flow", "live")
  await shows(page, market, "Map", WITH_EVENTS)
  // The Readout tab is gone (spec apinrdw/kumora#996): its link opens the
  // Code bar's first, the readout under the book as always.
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&pane=readout`)
  await expect(panes(page).Map).toHaveAttribute("data-flow", "live")
  await expect(code.getByRole("tab", { name: "Readout" })).toHaveCount(0)
  await shows(page, code, "Sweeps", CODE)
  await expect(panes(page).Readout).toBeVisible()

  await page.setViewportSize({ width: 390, height: 844 })
  const COLUMN: Record<string, Name> = { Watchlist: "Watchlist", Book: "Book" }
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&pane=watchlist`)
  await expect(panes(page).Map).toHaveAttribute("data-flow", "live")
  await shows(page, column, "Watchlist", COLUMN)
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&pane=book`)
  await expect(panes(page).Map).toHaveAttribute("data-flow", "live")
  await shows(page, column, "Book", COLUMN)
})

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test("the charts sit on top, then the Watchlist · Book, Market and Code bars, each over its pane", async ({
    page,
  }) => {
    const watched = await watchFresh(page)
    await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
    const all = panes(page)
    const { market, code, column } = bars(page)
    const chart = page.getByRole("region", { name: "Chart" })
    await expect(chart.getByRole("heading", { name: "BBCA" })).toBeVisible()
    // Hydrated: the map's feed is live.
    await expect(all.Map).toHaveAttribute("data-flow", "live")
    await expect(column.getByRole("tab")).toHaveText(["Watchlist", "Book"])
    await expect(market.getByRole("tab")).toHaveText([
      "Map",
      "Sonar",
      "Events",
      "Breadth",
    ])
    await expect(code.getByRole("tab")).toHaveText([
      "Sweeps",
      "Watchlist sweeps",
      "All codes",
    ])
    const COLUMN: Record<string, Name> = {
      Watchlist: "Watchlist",
      Book: "Book",
    }

    // The strip, the charts across the page, then each bar over its pane.
    await shows(page, column, "Book", COLUMN)
    await shows(page, market, "Map", WITH_EVENTS)
    await shows(page, code, "Sweeps", CODE)
    const [strip, charts, columnBar, readout, marketBar, map, codeBar] =
      await Promise.all(
        [
          area(page, "strip"),
          area(page, "charts"),
          column,
          all.Readout,
          market,
          all.Map,
          code,
        ].map(boxOf)
      )
    expect(charts!.y).toBeGreaterThanOrEqual(strip!.y + strip!.height)
    expect(columnBar!.y).toBeGreaterThanOrEqual(charts!.y + charts!.height)
    expect(charts!.width).toBeGreaterThan(340)
    // The readout under the book, in the Book tab.
    await readoutUnderBook(page)
    expect(marketBar!.y).toBeGreaterThanOrEqual(readout!.y + readout!.height)
    expect(codeBar!.y).toBeGreaterThanOrEqual(map!.y + map!.height)
    for (const bar of [columnBar!, marketBar!, codeBar!])
      expect(bar.x + bar.width).toBeLessThanOrEqual(391)

    await mark(all.Map)
    await mark(all["Watchlist sweeps"])
    await mark(all.Watchlist)
    await column.getByRole("tab", { name: "Watchlist" }).click()
    await expect(page).toHaveURL(/[?&]column=watchlist(&|$)/)
    await shows(page, column, "Watchlist", COLUMN)
    await expect(all.Readout).toBeHidden()
    await code.getByRole("tab", { name: "Watchlist sweeps" }).click()
    await shows(page, code, "Watchlist sweeps", CODE)
    for (const tab of ["Sonar", "Events"]) {
      await market.getByRole("tab", { name: tab }).click()
      await shows(page, market, tab, WITH_EVENTS)
    }
    await code.getByRole("tab", { name: "All codes" }).click()
    await tradeOf(watched)
    await code.getByRole("tab", { name: "Watchlist sweeps" }).click()
    await expect(
      all["Watchlist sweeps"].locator(`button[data-code="${watched}"]`)
    ).toBeVisible()
    for (const name of ["Map", "Watchlist sweeps", "Watchlist"] as const)
      expect(await isMarked(all[name])).toBe(true)
    for (const shown of [all.Events, all.Watchlist])
      expect((await boxOf(shown)).width).toBeLessThanOrEqual(391)

    await keysMove(page, column, ["Watchlist", "Book"])
    await keysMove(page, market, ["Map", "Sonar", "Events", "Breadth"])
    await keysMove(page, code, ["Sweeps", "Watchlist sweeps", "All codes"])
  })
})

// What the hand-built bars did that spec apinrdw/kumora#983 doesn't name,
// kept across its swap to ui-sdk's Tabs.
test("a tab pick keeps the page's scroll and replaces its history entry, and the phone's bar stays inside the page", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${DASHBOARD}${PAGE}?code=BBRI`)
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
  await expect(panes(page).Map).toHaveAttribute("data-flow", "live")
  const { market } = bars(page)
  const bar = await boxOf(market)
  expect(bar.x).toBeGreaterThanOrEqual(0)
  expect(bar.x + bar.width).toBeLessThanOrEqual(391)
  await market.scrollIntoViewIfNeeded()
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
  // Where the bar sits on screen, not the page's scrollY: a pane above it
  // that grows late under load moves scrollY by scroll anchoring, while
  // the bar stays where the reader left it.
  const before = (await boxOf(market)).y
  await market.getByRole("tab", { name: "Sonar" }).click()
  await expect(page).toHaveURL(/[?&]market=sonar(&|$)/)
  expect((await boxOf(market)).y).toBeCloseTo(before, 0)
  // Back goes to the code before, not to the tab before.
  await page.goBack()
  await expect(page).toHaveURL(/[?&]code=BBRI(&|$)/)
})

// Both in one task, so the page can't show the first before the second.
for (const [how, twice] of [
  [
    "click",
    (bar: Element) => {
      const [, sonar, events] = bar.querySelectorAll<HTMLElement>("[role=tab]")
      events!.click()
      sonar!.click()
    },
  ],
  [
    "arrow key",
    (bar: Element) => {
      bar.querySelectorAll<HTMLElement>("[role=tab]")[1]!.focus()
      for (const key of ["ArrowRight", "ArrowLeft"])
        document.activeElement!.dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
        )
    },
  ],
] as const)
  test(`a quick ${how} back to the tab before opens it`, async ({ page }) => {
    await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&market=sonar`)
    const { market } = bars(page)
    await expect(panes(page).Map).toHaveAttribute("data-flow", "live")
    await market.evaluate(twice)
    // The first pick would have opened by then.
    await page.waitForTimeout(1000)
    await expect(page).toHaveURL(/[?&]market=sonar(&|$)/)
    await shows(page, market, "Sonar", WITH_EVENTS)
  })

test("a tab a wider bar lacks shows its stand-in there, and shows again once narrower, the URL kept until a pick", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&market=events`)
  const { market } = bars(page)
  await expect(panes(page).Map).toHaveAttribute("data-flow", "live")
  await shows(page, market, "Events", WITH_EVENTS)
  await page.setViewportSize({ width: 5120, height: 1440 })
  await shows(page, market, "Sonar", MARKET)
  await expect(page).toHaveURL(/[?&]market=events(&|$)/)
  await page.setViewportSize({ width: 1920, height: 1080 })
  await shows(page, market, "Events", WITH_EVENTS)

  // A pick of the tab shown in its place writes it, so it stays once
  // narrower.
  await page.setViewportSize({ width: 5120, height: 1440 })
  await shows(page, market, "Sonar", MARKET)
  await market.getByRole("tab", { name: "Sonar" }).click()
  await expect(page).toHaveURL(/[?&]market=sonar(&|$)/)
  await page.setViewportSize({ width: 1920, height: 1080 })
  await shows(page, market, "Sonar", WITH_EVENTS)
})

// The panes Market Ocean shares with the old pages, each in a column as
// narrow as its pane: the selected code's book readout, with its readings,
// fill estimate and an event, and a Sonar row with its last event's chip and
// minute. Nothing in them spills (apinrdw/kumora#908's second review round).
// The code is of the widest letters, 14 of the 16 a code may hold: a fresh
// code's claimed number varies, and the readout header held a wide one past
// its 217 px column at 2560 px only on some runs.
for (const width of [1920, 2560, 5120])
  test(`at ${width} px, nothing in the book readout or a Sonar row spills out of its place`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1440 })
    const code = freshCode("OSWMWM")
    const relay = await openIngest()
    await relay.sendStockbit(bookOf(code, 300, 100))
    let first: number | undefined
    await withFigures(page, [code], (sentAt) => [
      eaten(code, (first ??= sentAt), 5_000),
    ])
    await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
    const all = panes(page)
    await expect(all.Map).toHaveAttribute("data-flow", "live")
    await page
      .getByRole("tablist", { name: "Market", exact: true })
      .getByRole("tab", { name: "Sonar" })
      .click()
    await all.Sonar.getByRole("searchbox", { name: "Search" }).fill("OS")
    const row = all.Sonar.locator(`li[data-code="${code}"]`)
    await expect(row.getByLabel("Last event")).toContainText(/\d\d:\d\d/)
    const readout = page.getByRole("region", { name: "Book readout" })
    await expect(readout.getByText("Lots per order")).toBeVisible()
    await expect(
      readout.getByRole("region", { name: "Events" }).getByRole("button", {
        name: /Eaten/,
      })
    ).toBeVisible()
    await nothingSpills(page)
    relay.close()
  })

// From 1280 to 2559 px the book and its readout are as tall as they need
// and set their rows, the Code group fills the rest of its column under
// them: the book's cell ran past its rows and the sweep log was drawn over
// the readout (apinrdw/kumora#947).
for (const [width, height] of [
  [1280, 720],
  [1920, 1080],
] as const)
  test(`at ${width} × ${height} px, the Code group sits under the book and its readout, over neither`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height })
    await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
    await expect(panes(page).Map).toHaveAttribute("data-flow", "live")
    await expect(
      page.getByRole("region", { name: "Book readout" })
    ).toBeVisible()
    const all = panes(page)
    const [book, bar, sweeps, readout] = await Promise.all(
      [all.Book, bars(page).code, all.Sweeps, all.Readout].map(boxOf)
    )
    expect(book!.y + book!.height).toBeLessThanOrEqual(readout!.y)
    expect(readout!.y + readout!.height).toBeLessThanOrEqual(bar!.y)
    expect(bar!.y + bar!.height).toBeLessThanOrEqual(sweeps!.y)
    // Not squeezed out by a tall book: its row's 12rem floor.
    expect(sweeps!.height).toBeGreaterThanOrEqual(192)
    // Each Code tab's pane fits that row.
    for (const name of ["All codes", "Watchlist sweeps"]) {
      await bars(page).code.getByRole("tab", { name }).click()
      await expect(bars(page).code.getByRole("tab", { name })).toHaveAttribute(
        "aria-selected",
        "true"
      )
      await nothingOverflows(page)
    }
  })

// Before the page hydrates (here, with no script at all), the server's
// arrangement leaves no pane out: the Sonar's event feed is in its place,
// and a phone shows the book and its readout.
test.describe("before the page hydrates", () => {
  test.use({ javaScriptEnabled: false })

  test("the Events tab holds the Sonar's feed below 2560 px, and the Sonar from there", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&market=events`)
    await expect(
      page
        .getByRole("tabpanel", { name: "Events" })
        .getByRole("region", { name: "Events" })
    ).toBeVisible()
    await page.setViewportSize({ width: 5120, height: 1440 })
    await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&market=sonar`)
    await expect(
      panes(page).Sonar.getByRole("region", { name: "Events" })
    ).toBeVisible()
  })

  test("a phone shows the book and its readout, inside the page", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
    const all = panes(page)
    for (const pane of [all.Book, all.Readout]) {
      await expect(pane).toBeVisible()
      const box = await boxOf(pane)
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(391)
    }
  })
})

// Where the browser has no Element.moveBefore (Firefox, Safari), a re-homed
// pane is reinserted, which resets what it scrolled: the page keeps it.
test("without moveBefore, a resize keeps a re-homed pane's scroll", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(Element.prototype, "moveBefore")
  })
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&column=watchlist`)
  const all = panes(page)
  await expect(all.Map).toHaveAttribute("data-flow", "live")
  // A scroller in the watchlist, scrolled 300 px down.
  await all.Watchlist.evaluate((pane) => {
    const scroller = document.createElement("div")
    scroller.dataset.scrolled = ""
    scroller.style.height = "100px"
    scroller.style.overflowY = "auto"
    const tall = document.createElement("div")
    tall.style.height = "2000px"
    scroller.append(tall)
    pane.append(scroller)
    // Its scroll event, which the page reads, comes on the next frame.
    const scrolledOnce = new Promise((done) =>
      scroller.addEventListener("scroll", done, { once: true })
    )
    scroller.scrollTop = 300
    return scrolledOnce
  })
  const scrolled = all.Watchlist.locator("[data-scrolled]")
  expect(await scrolled.evaluate((el) => el.scrollTop)).toBe(300)
  for (const [width, height] of [
    [390, 844],
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect(all.Watchlist).toBeVisible()
    await expect.poll(() => scrolled.evaluate((el) => el.scrollTop)).toBe(300)
  }
})

// The footprint chart and the candle chart, stacked, share their height
// evenly: the two plots are the same height at every width.
test("the footprint and candle plots are the same height at every width", async ({
  page,
}) => {
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
  await expect(panes(page).Map).toHaveAttribute("data-flow", "live")
  const footprint = page.locator('[data-chart="footprint"]')
  const candles = page.locator('[data-chart="candles"]')
  for (const [width, height] of [
    [390, 844],
    [1920, 1080],
    [1360, 1920],
    [5120, 1440],
  ] as const)
    await test.step(`at ${width} × ${height} px`, async () => {
      await resizeTo(page, width, height)
      await expect(footprint).toBeVisible()
      await expect(candles).toBeVisible()
      await expect
        .poll(async () => {
          const [a, b] = await Promise.all([
            footprint.boundingBox(),
            candles.boundingBox(),
          ])
          return Math.abs(a!.height - b!.height)
        })
        .toBeLessThanOrEqual(1)
      expect((await footprint.boundingBox())!.height).toBeGreaterThanOrEqual(
        420
      )
    })
})
