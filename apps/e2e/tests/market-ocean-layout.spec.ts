// Market Ocean at each width (apinrdw/kumora#915, spec apinrdw/kumora#908,
// "Layout"): from 2560 px four columns, the book's over one tab bar for its
// sweep log, its readout, All codes and Running trades; from 1280 px the map, the Sonar, All codes and Running trades share one
// tabbed column; narrower, the charts on top and one tab bar showing one
// pane at a time. A hidden pane stays mounted, and the tab is in the URL.
import type { Locator, Page } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow, wibTime } from "../support/clock"
import {
  ajaibTradeToday,
  freshCode,
  freshTradeNumbers,
  openIngest,
} from "../support/ingest"
import { bookOf, eaten, withFigures } from "../support/ocean-sonar"
import { expect, test } from "../support/test"

const PAGE = "/market-ocean"

test.use({ storageState: MEMBER.storageState })

const AREAS = [
  "strip",
  "watchlistBooks",
  "book",
  "sweeps",
  "readout",
  "charts",
  "flow",
  "map",
  "sonar",
] as const

const panes = (page: Page) => ({
  Map: page.getByRole("region", { name: "Market map", exact: true }),
  Sonar: page.getByRole("region", { name: "Sonar", exact: true }),
  Sweeps: page.getByRole("region", { name: "Sweep log", exact: true }),
  "All codes": page.getByRole("region", { name: "All codes", exact: true }),
  "Running trades": page.getByRole("region", {
    name: "Running trades",
    exact: true,
  }),
  Watchlist: page.getByRole("region", { name: "Watchlist", exact: true }),
  Book: page.getByRole("region", { name: "Order book", exact: true }),
})
type Name = keyof ReturnType<typeof panes>

const boxOf = async (target: Locator) => {
  const found = await target.boundingBox()
  if (found === null) throw new Error(`${String(target)} is not laid out`)
  return found
}

const area = (page: Page, name: (typeof AREAS)[number]) =>
  page.locator(`[data-area="${name}"]`)

// Marks `target`'s element, to tell later whether it is the same one: a
// remounted pane comes back unmarked.
const mark = (target: Locator) =>
  target.evaluate((el) => {
    ;(el as HTMLElement & { kept?: boolean }).kept = true
  })
const isMarked = (target: Locator) =>
  target.evaluate((el) => (el as HTMLElement & { kept?: boolean }).kept)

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

// A trade of a code of its own, on the tape at once.
const tradeOnTape = async (seq: number) => {
  const relay = await openIngest()
  await relay.sendAjaib([
    ajaibTradeToday({
      seq,
      time: wibTime(marketNow()),
      ticker: freshCode("OL"),
      price: 500,
      lot: 1,
    }),
  ])
  relay.close()
}

test("from 2560 px, four columns, the book's over a tab bar that switches its sweep log, its readout, All codes and Running trades, each keeping its state", async ({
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
  // Hydrated: the map's feed is live.
  await expect(all.Map).toHaveAttribute("data-flow", "live")
  const tabs = page.getByRole("tablist", { name: "Code panes", exact: true })
  await expect(tabs.getByRole("tab")).toHaveText([
    "Sweeps",
    "Readout",
    "All codes",
    "Running trades",
  ])
  for (const bar of ["Market panes", "Panes"])
    await expect(
      page.getByRole("tablist", { name: bar, exact: true })
    ).toBeHidden()
  const [strip, watchlistBooks, book, sweeps, charts, map, sonar, bar] =
    await Promise.all(
      [
        area(page, "strip"),
        area(page, "watchlistBooks"),
        area(page, "book"),
        area(page, "sweeps"),
        area(page, "charts"),
        area(page, "map"),
        area(page, "sonar"),
        tabs,
      ].map(boxOf)
    )
  // The strip spans the columns over them.
  for (const pane of [watchlistBooks!, charts!, book!, map!])
    expect(pane.y).toBeGreaterThanOrEqual(strip!.y + strip!.height)
  // Left to right: the watchlist books, the charts, the book, the map.
  const columns = [watchlistBooks!, charts!, book!, map!].map((pane) => pane.x)
  expect(columns).toEqual([...columns].sort((a, b) => a - b))
  // The tabs under the book, the sweep log under them; the Sonar under the
  // map.
  expect(bar!.x).toBe(book!.x)
  expect(bar!.y).toBeGreaterThanOrEqual(book!.y + book!.height)
  expect(sweeps!.x).toBe(book!.x)
  expect(sweeps!.y).toBeGreaterThanOrEqual(bar!.y + bar!.height)
  expect(sonar!.x).toBe(map!.x)
  expect(sonar!.y).toBeGreaterThan(map!.y)
  // The watchlist books are the widest column, then the charts.
  expect(watchlistBooks!.width).toBeGreaterThan(charts!.width)
  expect(charts!.width).toBeGreaterThan(book!.width)

  const tabbed = {
    Sweeps: all.Sweeps,
    Readout: page.getByRole("region", { name: "Book readout" }),
    "All codes": all["All codes"],
    "Running trades": all["Running trades"],
  }
  const shows = async (name: keyof typeof tabbed) => {
    await expect(tabs.getByRole("tab", { name })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    for (const [other, pane] of Object.entries(tabbed))
      if (other === name) await expect(pane).toBeVisible()
      else await expect(pane).toBeHidden()
    // The rest show at once.
    for (const always of ["Map", "Sonar", "Watchlist", "Book"] as const)
      await expect(all[always]).toBeVisible()
    // The shown pane sits in the column under the tabs.
    const [shown, under] = await Promise.all([tabbed[name], tabs].map(boxOf))
    expect(shown!.y).toBeGreaterThanOrEqual(under!.y + under!.height)
    expect(Math.abs(shown!.x - under!.x)).toBeLessThan(2)
    await nothingOverflows(page)
  }
  await shows("Sweeps")
  await mark(all.Sweeps)
  for (const name of ["Readout", "All codes", "Running trades"] as const) {
    await tabs.getByRole("tab", { name }).click()
    await shows(name)
  }
  await expect(page).toHaveURL(/[?&]pane=tape(&|$)/)
  await tabs.getByRole("tab", { name: "Sweeps" }).click()
  await shows("Sweeps")
  expect(await isMarked(all.Sweeps)).toBe(true)

  // A reload opens the tab the URL names.
  await tabs.getByRole("tab", { name: "Readout" }).click()
  await page.reload()
  await shows("Readout")
})

// The strip's text in CSS px: IHSG, and each trading day's date.
const stripTextSizes = async (page: Page) => {
  const days = page.getByRole("combobox", { name: "Trading day" })
  const ihsg = page
    .getByLabel("IHSG", { exact: true })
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
  return Promise.all([ihsg, trigger, option])
}

test("from 2560 px, the strip's IHSG and its trading-day dropdown, open or shut, read at 16 px or more", async ({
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

test("from 1280 px, the right column's tabs switch between the map, the Sonar, All codes and Running trades, which keep their state, and nothing overflows its pane", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
  const all = panes(page)
  await expect(all.Book).toBeVisible()
  // Hydrated: the map's feed is live.
  await expect(all.Map).toHaveAttribute("data-flow", "live")
  const tabs = page.getByRole("tablist", { name: "Market panes" })
  await expect(tabs.getByRole("tab")).toHaveText([
    "Map",
    "Sonar",
    "All codes",
    "Running trades",
  ])
  for (const bar of ["Code panes", "Panes"])
    await expect(
      page.getByRole("tablist", { name: bar, exact: true })
    ).toBeHidden()
  // The watchlist books, the book over the sweep log over the readout, the
  // charts, then the tabbed column, left to right.
  const [watchlistBooks, book, sweeps, readout, charts, bar] =
    await Promise.all(
      [
        area(page, "watchlistBooks"),
        area(page, "book"),
        area(page, "sweeps"),
        area(page, "readout"),
        area(page, "charts"),
        tabs,
      ].map(boxOf)
    )
  const columns = [watchlistBooks!, book!, charts!, bar!].map((pane) => pane.x)
  expect(columns).toEqual([...columns].sort((a, b) => a - b))
  expect(sweeps!.x).toBe(book!.x)
  expect(sweeps!.y).toBeGreaterThan(book!.y)
  expect(readout!.x).toBe(book!.x)
  expect(readout!.y).toBeGreaterThan(sweeps!.y)

  const side: ReadonlyArray<Name> = ["Map", "Sonar", "All codes"]
  const shows = async (name: Name) => {
    await expect(tabs.getByRole("tab", { name })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    for (const other of [...side, "Running trades"] as const)
      if (other === name) await expect(all[other]).toBeVisible()
      else await expect(all[other]).toBeHidden()
    for (const always of ["Sweeps", "Watchlist", "Book"] as const)
      await expect(all[always]).toBeVisible()
    // The shown pane sits in the column under the tabs.
    const [shown, under] = await Promise.all([all[name], tabs].map(boxOf))
    expect(shown!.y).toBeGreaterThanOrEqual(under!.y + under!.height)
    expect(Math.abs(shown!.x - under!.x)).toBeLessThan(2)
    await nothingOverflows(page)
  }
  // No tab in the URL: the map shows.
  await shows("Map")
  await mark(all.Map)
  await tabs.getByRole("tab", { name: "Running trades" }).click()
  await expect(page).toHaveURL(/[?&]pane=tape(&|$)/)
  await shows("Running trades")
  await mark(all["Running trades"])

  // A trade arrives while the tape is hidden, and shows once it is back.
  const seq = freshTradeNumbers() + 1
  for (const name of side) {
    await tabs.getByRole("tab", { name }).click()
    await shows(name)
  }
  await tradeOnTape(seq)
  await tabs.getByRole("tab", { name: "Running trades" }).click()
  await shows("Running trades")
  await expect(
    all["Running trades"].locator(`tr[data-trade-number="${seq}"]`)
  ).toBeVisible()
  // Neither the tape nor the map was mounted again.
  expect(await isMarked(all["Running trades"])).toBe(true)
  await tabs.getByRole("tab", { name: "Map" }).click()
  await shows("Map")
  expect(await isMarked(all.Map)).toBe(true)
  await tabs.getByRole("tab", { name: "Running trades" }).click()

  // A reload opens the tab the URL names.
  await page.reload()
  await shows("Running trades")
})

// An index (IHSG) has no sweep log and no All codes: no bar offers either,
// a bar showing one falls back to another, and the sweeps area, fixed from
// 1280 to 2559 px, says why it is empty.
test("with an index selected, no bar offers Sweeps or All codes, and no area is left blank", async ({
  page,
}) => {
  await page.setViewportSize({ width: 5120, height: 1440 })
  await page.goto(`${DASHBOARD}${PAGE}?code=IHSG&pane=allCodes`)
  const all = panes(page)
  // Hydrated: the map's feed is live.
  await expect(all.Map).toHaveAttribute("data-flow", "live")
  const under = page.getByRole("tablist", { name: "Code panes" })
  await expect(under.getByRole("tab")).toHaveText(["Readout", "Running trades"])
  await expect(under.getByRole("tab", { name: "Readout" })).toHaveAttribute(
    "aria-selected",
    "true"
  )
  await expect(page.getByRole("region", { name: "Book readout" })).toBeVisible()
  await expect(all["All codes"]).toHaveCount(0)
  await expect(all.Sweeps).toHaveCount(0)

  await page.setViewportSize({ width: 1920, height: 1080 })
  await expect(
    area(page, "sweeps").getByRole("region", { name: "Sweeps" })
  ).toContainText("No sweeps for an index")
  const side = page.getByRole("tablist", { name: "Market panes" })
  await expect(side.getByRole("tab")).toHaveText([
    "Map",
    "Sonar",
    "Running trades",
  ])
  await expect(side.getByRole("tab", { name: "Map" })).toHaveAttribute(
    "aria-selected",
    "true"
  )
  await expect(all.Map).toBeVisible()

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${DASHBOARD}${PAGE}?code=IHSG&pane=sweeps`)
  await expect(all.Map).toHaveAttribute("data-flow", "live")
  const tabs = page.getByRole("tablist", { name: "Panes", exact: true })
  await expect(tabs.getByRole("tab")).toHaveText([
    "Map",
    "Sonar",
    "Tape",
    "Watchlist",
    "Book",
  ])
  await expect(tabs.getByRole("tab", { name: "Map" })).toHaveAttribute(
    "aria-selected",
    "true"
  )
  await expect(all.Map).toBeVisible()
  await expect(area(page, "sweeps")).toBeHidden()
})

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test("the charts sit on top and the tab bar under them shows one pane at a time, each keeping its state", async ({
    page,
  }) => {
    await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
    const all = panes(page)
    const chart = page.getByRole("region", { name: "Chart" })
    await expect(chart.getByRole("heading", { name: "BBCA" })).toBeVisible()
    // Hydrated: the map's feed is live.
    await expect(all.Map).toHaveAttribute("data-flow", "live")
    const tabs = page.getByRole("tablist", { name: "Panes", exact: true })
    await expect(tabs.getByRole("tab")).toHaveText([
      "Map",
      "Sonar",
      "Sweeps",
      "All codes",
      "Tape",
      "Watchlist",
      "Book",
    ])
    for (const bar of ["Code panes", "Market panes"])
      await expect(
        page.getByRole("tablist", { name: bar, exact: true })
      ).toBeHidden()

    // The strip, then the charts across the page, then the tabs.
    const [strip, charts, bar] = await Promise.all(
      [area(page, "strip"), area(page, "charts"), tabs].map(boxOf)
    )
    expect(charts!.y).toBeGreaterThanOrEqual(strip!.y + strip!.height)
    expect(bar!.y).toBeGreaterThanOrEqual(charts!.y + charts!.height)
    expect(charts!.width).toBeGreaterThan(340)

    const names: Record<string, Name> = {
      Map: "Map",
      Sonar: "Sonar",
      Sweeps: "Sweeps",
      "All codes": "All codes",
      Tape: "Running trades",
      Watchlist: "Watchlist",
      Book: "Book",
    }
    const shows = async (tab: string) => {
      await expect(tabs.getByRole("tab", { name: tab })).toHaveAttribute(
        "aria-selected",
        "true"
      )
      for (const [other, name] of Object.entries(names))
        if (other === tab) await expect(all[name]).toBeVisible()
        else await expect(all[name]).toBeHidden()
      const [shown, under] = await Promise.all(
        [all[names[tab]!], tabs].map(boxOf)
      )
      expect(shown!.y).toBeGreaterThanOrEqual(under!.y + under!.height)
      // No wider than the page.
      expect(shown!.x + shown!.width).toBeLessThanOrEqual(391)
    }
    await shows("Map")
    await mark(all.Map)
    await tabs.getByRole("tab", { name: "Tape" }).click()
    await shows("Tape")
    await mark(all["Running trades"])
    const seq = freshTradeNumbers() + 1
    for (const tab of ["Sonar", "Sweeps", "All codes", "Watchlist", "Book"]) {
      await tabs.getByRole("tab", { name: tab }).click()
      await shows(tab)
    }
    await expect(page).toHaveURL(/[?&]pane=book(&|$)/)
    await tradeOnTape(seq)
    await tabs.getByRole("tab", { name: "Tape" }).click()
    await shows("Tape")
    await expect(
      all["Running trades"].locator(`tr[data-trade-number="${seq}"]`)
    ).toBeVisible()
    expect(await isMarked(all["Running trades"])).toBe(true)
    await tabs.getByRole("tab", { name: "Map" }).click()
    await shows("Map")
    expect(await isMarked(all.Map)).toBe(true)

    await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&pane=watchlist`)
    await shows("Watchlist")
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
  const tabs = page.getByRole("tablist", { name: "Panes", exact: true })
  const bar = await boxOf(tabs)
  expect(bar.x).toBeGreaterThanOrEqual(0)
  expect(bar.x + bar.width).toBeLessThanOrEqual(391)
  await tabs.scrollIntoViewIfNeeded()
  const before = await page.evaluate(() => window.scrollY)
  expect(before).toBeGreaterThan(0)
  await tabs.getByRole("tab", { name: "Sonar" }).click()
  await expect(page).toHaveURL(/[?&]pane=sonar(&|$)/)
  expect(await page.evaluate(() => window.scrollY)).toBe(before)
  // Back goes to the code before, not to the tab before.
  await page.goBack()
  await expect(page).toHaveURL(/[?&]code=BBRI(&|$)/)
})

test("a tab a narrower bar lacks shows its bar's first there, and shows again once wide, the URL kept", async ({
  page,
}) => {
  await page.setViewportSize({ width: 5120, height: 1440 })
  await page.goto(`${DASHBOARD}${PAGE}?code=BBCA&pane=readout`)
  await expect(panes(page).Map).toHaveAttribute("data-flow", "live")
  const readout = page.getByRole("region", { name: "Book readout" })
  await expect(readout).toBeVisible()
  await page.setViewportSize({ width: 1920, height: 1080 })
  await expect(
    page
      .getByRole("tablist", { name: "Market panes" })
      .getByRole("tab", { name: "Map" })
  ).toHaveAttribute("aria-selected", "true")
  await expect(page).toHaveURL(/[?&]pane=readout(&|$)/)
  await page.setViewportSize({ width: 5120, height: 1440 })
  await expect(
    page
      .getByRole("tablist", { name: "Code panes" })
      .getByRole("tab", { name: "Readout" })
  ).toHaveAttribute("aria-selected", "true")
  await expect(readout).toBeVisible()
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
    // From 2560 px the readout is behind the book column's tab.
    await page.goto(`${DASHBOARD}${PAGE}?code=${code}&pane=readout`)
    const all = panes(page)
    await expect(all.Map).toHaveAttribute("data-flow", "live")
    if (width < 2560)
      await page
        .getByRole("tablist", { name: "Market panes" })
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
// and set their rows, the sweep log fills the rest of its column between
// them: the book's cell ran past its rows and the sweep log was drawn over
// the readout (apinrdw/kumora#947).
for (const [width, height] of [
  [1280, 720],
  [1920, 1080],
] as const)
  test(`at ${width} × ${height} px, the sweep log sits between the book and its readout, over neither`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height })
    await page.goto(`${DASHBOARD}${PAGE}?code=BBCA`)
    await expect(panes(page).Map).toHaveAttribute("data-flow", "live")
    await expect(
      page.getByRole("region", { name: "Book readout" })
    ).toBeVisible()
    const [book, sweeps, readout] = await Promise.all(
      [area(page, "book"), area(page, "sweeps"), area(page, "readout")].map(
        boxOf
      )
    )
    expect(book!.y + book!.height).toBeLessThanOrEqual(sweeps!.y)
    expect(sweeps!.y + sweeps!.height).toBeLessThanOrEqual(readout!.y)
    // Not squeezed out by a tall book: its row's 12rem floor.
    expect(sweeps!.height).toBeGreaterThanOrEqual(192)
  })
