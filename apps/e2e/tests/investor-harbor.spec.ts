import type { Locator, Page } from "@playwright/test"

import { expect, newClientContext, test } from "../support/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { seedCloses } from "../support/broker-totals"

const INVESTOR_HARBOR = `${DASHBOARD}/investor-harbor`

const search = (page: Page) => page.getByRole("combobox", { name: "Focus" })

const band = (page: Page, name: "5% and above" | "1% to 5%") =>
  page.getByRole("list", { name, exact: true }).getByRole("listitem")

// The side panel's tile of a band.
const tile = (page: Page, name: "5% and above" | "1% to 5%" | "Value held") =>
  page.locator("dl > div").filter({ hasText: name })

// The map, named by its focus and how many holders and Off list
// holders it draws; never its pixels. Off list left out matches any, and
// the hop beyond any unless named.
const mapOf = (
  page: Page,
  code: string,
  holders?: number,
  offList?: number,
  beyond?: string
) =>
  page.getByRole("group", {
    name:
      holders === undefined
        ? new RegExp(`^Investor Harbor of ${code}: `)
        : offList === undefined
          ? new RegExp(
              `^Investor Harbor of ${code}: ${holders} holders( and \\d+ Off list)?(, [^.]* a hop beyond)?\\. `
            )
          : `Investor Harbor of ${code}: ${holders} holders${offList === 0 ? "" : ` and ${offList} Off list`}${beyond === undefined ? "" : `, ${beyond} a hop beyond`}. The side panel lists each.`,
  })

// The side panel's tab of `name`, which lists it below 2400 px.
const tab = (page: Page, name: string) =>
  page.getByRole("tab", { name: new RegExp(`^${name}\\b`) })

// Opens the tab of `name`, retried as a click before hydration does nothing.
async function openTab(page: Page, name: string) {
  await until(
    () => tab(page, name).click(),
    () =>
      expect(tab(page, name)).toHaveAttribute("aria-selected", "true", {
        timeout: 1000,
      })
  )
}

// A row's name in the side panel, which selects its node.
const rowOf = (page: Page, name: string) =>
  page
    .locator("[data-scroll-restoration-id]")
    .getByRole("button", { name, exact: true })

// The details of the node selected, by its heading.
const details = (page: Page) => page.locator("#investor-harbor-node")

// Refocuses on the node selected, by its details' button.
const centerOn = (page: Page) =>
  page.getByRole("button", { name: /^Center on / }).click()

// A node of the map, named by its tooltip's lines.
const nodeOf = (map: Locator, name: string | RegExp) =>
  map.getByRole("button", { name })

// Once the map has grown in, or morphed: nothing of it still fades.
// A node drawn only round the node emphasised stays at none.
const atRest = (map: Locator) =>
  expect(
    map.locator('[data-node][opacity]:not([opacity="0"]), [data-leaving] > *')
  ).toHaveCount(0)

// The map's one tab stop.
const tabStop = (map: Locator) => map.locator('[role="button"][tabindex="0"]')

const BPJS = "DJS KETENAGAKERJAAN PROGRAM JAMINAN HARI TUA"
// Its holder key in the URL, spaces encoded either way.
const BPJS_PARAM = /holder=DJS(%20|\+)HARI(%20|\+)JAMINAN/

// Retried until `then` holds, since input before hydration does nothing.
async function until(act: () => Promise<void>, then: () => Promise<void>) {
  await expect(async () => {
    await act()
    await then()
  }).toPass()
}

const entry = (page: Page, name: string) =>
  page.getByRole("checkbox", { name, exact: true })

// The dots shown, not those drawn only round the node emphasised.
const DOTS = '[data-node]:not([opacity="0"]) :is(polygon, circle)'

// How many of `dots` the legend lies over.
async function underLegend(page: Page, dots: Locator) {
  const over = await page
    .getByRole("button", { name: "Legend" })
    .evaluate((el) => {
      let box: Element = el
      while (getComputedStyle(box).position !== "absolute")
        box = box.parentElement!
      const { right, top } = box.getBoundingClientRect()
      return { right, top }
    })
  return dots.evaluateAll(
    (all, { right, top }) =>
      all
        .map((dot) => dot.getBoundingClientRect())
        .filter((dot) => dot.left < right && dot.bottom > top).length,
    over
  )
}

async function pick(page: Page, typed: string, option: Locator) {
  await until(
    async () => {
      // The list opens on focus, so a focus before hydration needs another.
      await search(page).blur()
      await search(page).fill(typed)
    },
    () => expect(option).toBeVisible({ timeout: 1000 })
  )
  await option.click()
}

// Serial: the last test seeds closes, and the maps before it show no values.
test.describe.serial("Investor Harbor", () => {
  test.use({ storageState: MEMBER.storageState })

  test("opens from its former path, search kept", async ({ page }) => {
    await page.goto(`${DASHBOARD}/holder-map?day=2026-11-20`)
    await expect(page).toHaveURL(`${INVESTOR_HARBOR}?day=2026-11-20`)
  })

  test("opens the map from the nav on the stocks most held", async ({
    page,
  }) => {
    await page.goto(`${DASHBOARD}/`)
    await page.getByRole("link", { name: "Investor Harbor" }).first().click()
    await expect(page).toHaveURL(INVESTOR_HARBOR)
    await expect(page).toHaveTitle("Investor Harbor · KUMORA Terminal")
    const mostHeld = page.getByRole("region", { name: "Most ≥1% holders" })
    await expect(mostHeld).toContainText("Oct 2026")
    await expect(
      mostHeld
        .getByRole("list", { name: "Most held stocks" })
        .getByRole("link")
        .filter({ hasText: /^FLMC/ })
    ).toContainText("13 holders")
  })

  test("starts with the day's holder moves, each opening its stock's map", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?day=2026-11-19`)
    await expect(
      page.getByText(
        "The 5% band is 19 Nov 2026's above-5% report; the 1% band is Oct 2026's above-1% report."
      )
    ).toBeVisible()
    // Investor Tides' 19 Nov: 13 holders above 5% across 5 stocks.
    const moves = page
      .getByRole("table", { name: "Day's holder moves" })
      .locator("tbody tr")
    await expect(moves).toHaveCount(13)
    // A change in value is a change: never signed (ADR 0168).
    await expect(moves.filter({ hasText: /[+−]Rp/ })).toHaveCount(0)
    // A change in % marked ▲ or ▼; a crossing of 5% shown by its move
    // alone, with no flag beside it.
    await expect(
      moves.filter({ hasText: "PT SAMUEL INTERNATIONAL" })
    ).toContainText(/Down\s*▼\s*0\.22%/)
    const left = moves.filter({ hasText: "PT SAMUEL TUMBUH BERSAMA" })
    await expect(left).toContainText(/^NSSS.*Off list/)
    await expect(moves.filter({ hasText: /Into 5%|Out of 5%/ })).toHaveCount(0)
    await expect(
      moves.filter({ hasText: "CGS INTERNATIONAL SECURITIES HONG KONG" })
    ).toContainText(/New\s*—.*7\.28%$/)

    await until(
      () => left.getByText("PT SAMUEL TUMBUH BERSAMA").click(),
      () => expect(page).toHaveURL(/stock=NSSS/, { timeout: 1000 })
    )
    await expect(page).toHaveURL(
      /\/investor-harbor\?(?=.*stock=NSSS)(?=.*day=2026-11-19)/
    )
    await expect(mapOf(page, "NSSS")).toBeVisible()
  })

  test("says so on a day no above-5% holder moved", async ({ page }) => {
    // 11 Jun, the first parsed day: nothing to move against.
    await page.goto(`${INVESTOR_HARBOR}?day=2026-06-11`)
    await expect(
      page.getByText("No above-5% holder moved on 11 Jun 2026.")
    ).toBeVisible()
    await expect(
      page.getByRole("table", { name: "Day's holder moves" })
    ).toHaveCount(0)
  })

  test("searches a stock and lists its two bands", async ({ page }) => {
    await page.goto(`${INVESTOR_HARBOR}?day=2026-11-20`)
    await pick(page, "triniti", page.getByRole("option", { name: /^TRUE/ }))
    await expect(page).toHaveURL(
      /\/investor-harbor\?(?=.*stock=TRUE)(?=.*day=2026-11-20)/
    )
    await expect(
      page.getByRole("heading", { name: /^TRUE TRINITI DINAMIK/ })
    ).toBeVisible()
    await expect(
      page.getByText(
        "5% band as of 20 Nov 2026 · 1% band from Oct 2026's report"
      )
    ).toBeVisible()

    // 20 Nov's above-5% holders, then Oct's other ≥1% holders: Perintis,
    // in both reports, shows once, in the 5% band.
    await expect(band(page, "5% and above")).toHaveCount(2)
    await expect(band(page, "5% and above").nth(0)).toContainText(
      /52\.83%\s*PT AGUNG PERKASA INVESTINDO.*Local · Corporate · in \d+ stocks? · [\d.]+\s[BM]\sshares/
    )
    await expect(band(page, "5% and above").nth(1)).toContainText(
      /6\.95%.*PT PERINTIS TRINITI PROPERTI TBK.*Local · Corporate/
    )
    await expect(band(page, "1% to 5%")).toHaveCount(2)
    await expect(band(page, "1% to 5%").nth(0)).toContainText(
      /2\.72%.*VALTOS GLOBALINDO PT.*Local · Type unknown/
    )
    await expect(band(page, "1% to 5%").nth(1)).toContainText(
      /1\.42%.*VINCENT YO.*Local · Individual/
    )
    await expect(
      page.getByRole("region", { name: "5% and above" })
    ).toContainText("20 Nov 2026")
    await expect(tile(page, "5% and above")).toContainText(
      /59\.78%\s*2 holders/
    )
    await expect(page.getByRole("region", { name: "1% to 5%" })).toContainText(
      "Oct 2026"
    )
    await expect(tile(page, "1% to 5%")).toContainText(/4\.14%\s*2 holders/)
  })

  test("draws the focus and its holders as a map with a legend", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-11-20`)
    // One node per holder the side panel lists.
    const map = mapOf(page, "TRUE", 4, 2)
    await expect(map).toBeVisible()
    await expect(
      page.getByRole("list", { name: "Legend" }).getByRole("listitem")
    ).toHaveText([
      "5% and above",
      "1% to 5%",
      // Mirae, the custodian of both its above-5% holders.
      "Broker",
      "Off list",
      "Local",
    ])
    // Each kind in its shape: the stock a rounded square, a holder a circle,
    // a custodian a diamond. Every holder is named under its dot, the stock's
    // code inside it, and Mirae, drawn round its holders alone, not at rest.
    const corners = async (name: RegExp, role: "button" | "img" = "button") =>
      (
        await map
          .getByRole(role, { name })
          .locator("svg > :first-child")
          .getAttribute("points")
      )?.split(" ").length
    expect(await corners(/^TRUE · /)).toBe(20)
    expect(await corners(/^PT PERINTIS/)).toBeUndefined()
    expect(await corners(/DJONI/)).toBeUndefined()
    expect(await corners(/^MIRAE/, "img")).toBe(4)
    await expect(
      map.locator("[data-label]").filter({ visible: true })
    ).toHaveCount(6)
    await expect(
      page.getByRole("button", { name: "Fit to view" })
    ).toBeEnabled()

    // One node for each drawn: the stock, its holders, the Off list and
    // Mirae, which opens nothing. One of them is the map's tab stop.
    await expect(map.getByRole("button")).toHaveCount(7)
    await expect(map.getByRole("img", { name: /^MIRAE/ })).toHaveCount(1)
    await expect(tabStop(map)).toHaveCount(1)
  })

  test("counts in its header what the search lists for the day", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-11-20`)
    await expect(page.getByText(/^\d+ holders · \d+ stocks?$/)).toBeVisible()
  })

  test("fits the map and its side panel to the screen, the panel scrolling on its own", async ({
    page,
  }) => {
    const overflow = () =>
      page.evaluate(() => {
        const { scrollWidth, clientWidth, scrollHeight, clientHeight } =
          document.documentElement
        return {
          across: scrollWidth - clientWidth,
          down: scrollHeight - clientHeight,
        }
      })
    const panel = page.getByRole("region", { name: /^FLMC / })
    const boxes = async () => {
      const [map, side] = [
        await mapOf(page, "FLMC").boundingBox(),
        await panel.boundingBox(),
      ]
      if (map === null || side === null) throw new Error("not drawn")
      return { map, side }
    }

    for (const width of [768, 1280, 1680]) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto(`${INVESTOR_HARBOR}?stock=FLMC`)
      await expect(mapOf(page, "FLMC")).toBeVisible()
      expect(await overflow()).toEqual({ across: 0, down: 0 })
      const { map, side } = await boxes()
      expect(map.x + map.width).toBeLessThanOrEqual(side.x)
      expect(Math.round(map.y + map.height)).toBe(800)
      expect(Math.round(side.x + side.width)).toBe(width)
    }

    // A phone's map lies above its panel, and neither ends behind the nav.
    await page.setViewportSize({ width: 360, height: 740 })
    await page.goto(`${INVESTOR_HARBOR}?stock=FLMC`)
    await expect(mapOf(page, "FLMC")).toBeVisible()
    expect((await overflow()).across).toBe(0)
    const { map, side } = await boxes()
    expect(map.y + map.height).toBeLessThanOrEqual(side.y)
    const nav = await page
      .getByRole("navigation", { name: "Main navigation" })
      .last()
      .boundingBox()
    await page.evaluate(() => window.scrollTo(0, 1e6))
    const end = (await boxes()).side
    expect(end.y + end.height).toBeLessThanOrEqual((nav?.y ?? NaN) + 1)
  })

  test("lays a wide screen's side panel in columns, not larger, its tabs as columns, under one bar, nothing scrolling the page", async ({
    page,
  }) => {
    const panel = page.locator("[data-scroll-restoration-id]")
    const sizeOf = (locator: Locator) =>
      locator.evaluate((el) => getComputedStyle(el).fontSize)
    const row = panel.locator("ol > li").first()
    const overflow = () =>
      page.evaluate(() => {
        const { scrollWidth, clientWidth, scrollHeight, clientHeight } =
          document.documentElement
        return [scrollWidth - clientWidth, scrollHeight - clientHeight]
      })
    // The left edges of the holder moves, the bands and the custodians.
    const lefts = async () =>
      Promise.all(
        [
          panel.getByRole("heading", { name: "Holder moves" }),
          panel.getByRole("heading", { name: "5% and above" }),
          panel.getByRole("heading", { name: "Custodians" }),
        ].map(async (heading) =>
          Math.round((await heading.boundingBox())?.x ?? NaN)
        )
      )

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(`${INVESTOR_HARBOR}?stock=FLMC`)
    await expect(mapOf(page, "FLMC")).toBeVisible()
    await expect(page.getByRole("tablist", { name: "Overview" })).toBeVisible()
    const size = await sizeOf(row)

    for (const [width, height, side, columns] of [
      [2400, 1350, 900, 2],
      [3600, 1440, 1340, 3],
      [5120, 2160, 1340, 3],
    ] as const) {
      await page.setViewportSize({ width, height })
      await page.goto(`${INVESTOR_HARBOR}?stock=FLMC`)
      const map = mapOf(page, "FLMC")
      await expect(map).toBeVisible()
      // No tabs: each is a column's.
      await expect(page.getByRole("tablist")).toHaveCount(0)
      const [drawn, box, field, title] = await Promise.all([
        map.boundingBox(),
        panel.boundingBox(),
        search(page).boundingBox(),
        page.getByRole("heading", { level: 1 }).boundingBox(),
      ])
      if (!drawn || !box || !field || !title) throw new Error("not drawn")
      expect(Math.round(box.width)).toBe(side)
      expect(Math.round(box.x + box.width)).toBe(width)
      expect(drawn.x + drawn.width).toBeLessThanOrEqual(box.x + 1)
      // The bar over both: the focus's title and the search.
      expect(field.y + field.height).toBeLessThanOrEqual(drawn.y)
      expect(title.y + title.height).toBeLessThanOrEqual(box.y)
      expect(Math.round(drawn.y + drawn.height)).toBe(height)
      const [moves, bands, custodians] = await lefts()
      expect(bands).toBeGreaterThan((moves ?? NaN) + 300)
      if (columns === 3)
        expect(custodians).toBeGreaterThan((bands ?? NaN) + 300)
      else expect(custodians).toBe(moves)
      expect(await sizeOf(row)).toBe(size)
      expect(await overflow()).toEqual([0, 0])
    }
  })

  test("keeps the side panel's place on the Off list toggle and starts it at the top on a refocus", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 600 })
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE&day=2026-11-20`)
    await expect(mapOf(page, "BSDE", 7, 4, "1 other stock")).toBeVisible()
    const panel = page.locator("[data-scroll-restoration-id]")
    const place = () => panel.evaluate((el) => el.scrollTop)
    // The legend's, as the panel's is in the Off list's tab. Clicked where
    // it is, so nothing scrolls it into view.
    const toggle = () =>
      entry(page, "Off list").evaluate((el) => (el as HTMLElement).click())
    await until(toggle, () =>
      expect(mapOf(page, "BSDE", 7, 0, "1 other stock")).toBeVisible({
        timeout: 1000,
      })
    )
    await panel.evaluate((el) => el.scrollTo(0, 150))
    const scrolled = await place()
    expect(scrolled).toBeGreaterThan(50)
    await toggle()
    await expect(mapOf(page, "BSDE", 7, 4, "1 other stock")).toBeVisible()
    expect(await place()).toBe(scrolled)
    await toggle()
    await expect(mapOf(page, "BSDE", 7, 0, "1 other stock")).toBeVisible()
    expect(await place()).toBe(scrolled)

    // The details start at the top, and the overview comes back where it was.
    await panel.evaluate((el) => el.scrollTo(0, 150))
    const left = await place()
    await rowOf(page, BPJS)
      .first()
      .evaluate((el) => (el as HTMLElement).click())
    await expect(details(page)).toHaveText(BPJS)
    expect(await place()).toBe(0)
    await panel.getByRole("button", { name: "Overview" }).click()
    await expect(details(page)).toHaveCount(0)
    expect(await place()).toBe(left)

    await rowOf(page, BPJS)
      .first()
      .evaluate((el) => (el as HTMLElement).click())
    await centerOn(page)
    await expect(
      page.getByRole("region", { name: `${BPJS} Holder` })
    ).toBeVisible()
    await expect
      .poll(() => panel.evaluate((el) => el.scrollHeight - el.clientHeight))
      .toBeGreaterThan(50)
    // Past the router's own restoring.
    await page.waitForTimeout(500)
    expect(await place()).toBe(0)
  })

  test("lists each holding in two lines, wrapped on a phone, what a row cuts off in its tooltip", async ({
    page,
  }) => {
    const rows = page.locator("section ol > li")
    const heights = () =>
      rows.evaluateAll((all) => all.map((row) => row.clientHeight))
    const cut = () =>
      rows
        .locator("[data-cut]")
        .evaluateAll((all) =>
          all.flatMap(({ scrollWidth, clientWidth, textContent }) =>
            scrollWidth > clientWidth ? [textContent] : []
          )
        )
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE&day=2026-11-20`)
    await expect(mapOf(page, "BSDE", 7, 4, "1 other stock")).toBeVisible()
    await expect(rows).toHaveCount(7)
    // Two lines of 20 and 18 px, and the row's padding.
    expect(Math.max(...(await heights()))).toBeLessThanOrEqual(52)
    const [first] = await cut()
    expect(first).toBeDefined()
    const row = rows.filter({ hasText: first ?? "" }).first()
    const tooltip = page.getByRole("tooltip")
    await until(
      async () => {
        await page.mouse.move(4, 4)
        await row.hover()
      },
      () => expect(tooltip).toContainText(first ?? "", { timeout: 1000 })
    )
    await page.mouse.move(4, 4)
    await expect(tooltip).toHaveCount(0)

    await page.setViewportSize({ width: 360, height: 740 })
    await expect(mapOf(page, "BSDE", 7, 4, "1 other stock")).toBeVisible()
    expect(await cut()).toEqual([])
    expect(
      await rows.evaluateAll((all) =>
        all.filter(({ scrollWidth, clientWidth }) => scrollWidth > clientWidth)
      )
    ).toEqual([])
  })

  test("emphasises a row's node, and marks a node's row, without scrolling the panel", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 480 })
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE&day=2026-11-20`)
    const map = mapOf(page, "BSDE", 7, 4, "1 other stock")
    await expect(map).toBeVisible()
    const ekacentra = nodeOf(map, /EKACENTRA/)
    const telkom = nodeOf(map, /^TLKM · /)
    const bpjs = nodeOf(map, new RegExp(BPJS))
    const row = (name: string) =>
      page.locator("section ol > li").filter({ hasText: name })
    const lowered = (node: Locator) =>
      expect(node).toHaveCSS("--lowered", "100%", { timeout: 1000 })
    const full = (node: Locator) => expect(node).toHaveCSS("--lowered", "")
    const panel = page.locator("[data-scroll-restoration-id]")
    const place = () => panel.evaluate((el) => el.scrollTop)

    await until(
      async () => {
        await page.mouse.move(4, 4)
        await row("EKACENTRA").hover()
      },
      () => lowered(telkom)
    )
    await full(ekacentra)
    // The row's own tooltip may show, not the map's.
    await expect(page.getByText("25.63% of BSDE")).toHaveCount(0)
    await page.mouse.move(4, 4)
    await full(telkom)

    // Focused from the keyboard.
    await page.getByRole("link", { name: "Open stock page" }).focus()
    await page.keyboard.press("Tab")
    await page.locator("section ol button").first().focus()
    await expect(page.locator("section ol button:focus")).toHaveCount(1)
    await lowered(telkom)
    await page.keyboard.press("Shift+Tab")
    await full(telkom)

    // The other way round, though the row is out of the panel's view.
    const before = await place()
    await bpjs.hover()
    await expect(row(BPJS)).toHaveAttribute("data-on", "")
    await lowered(ekacentra)
    expect(await place()).toBe(before)

    // A selected holder's other stock, TLKM, is its details' row.
    await bpjs.click()
    await expect(details(page)).toHaveText(BPJS)
    const other = page
      .getByRole("list", { name: "Its other stocks" })
      .getByRole("listitem")
    await telkom.hover()
    await expect(other).toHaveAttribute("data-on", "")
    await page.mouse.move(4, 4)
    await other.hover()
    await lowered(ekacentra)
    await full(telkom)
  })

  test("leads the overview with its figures and holder moves, then tabs", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-11-20`)
    await expect(mapOf(page, "TRUE", 4, 2)).toBeVisible()
    await expect(tile(page, "Value held")).toBeVisible()
    // Perintis is down on 19 Nov.
    const moves = page
      .getByRole("list", { name: "Holder moves" })
      .getByRole("listitem")
    await expect(moves.first()).toContainText(
      /Down\s*PT PERINTIS TRINITI PROPERTI TBK\s*—\s*▼\s*0\.77%.* lots · now 6\.95%/
    )
    const tabs = page.getByRole("tablist", { name: "Overview" })
    await expect(tabs.getByRole("tab")).toHaveText([
      /^Holders\s*4$/,
      /^Custodians\s*1$/,
      /^Off list\s*2$/,
      /^Owners\s*0$/,
    ])
    await expect(band(page, "5% and above")).toHaveCount(2)
    await until(
      () => tab(page, "Custodians").click(),
      () =>
        expect(page.getByRole("table", { name: "Custodians" })).toBeVisible({
          timeout: 1000,
        })
    )
    await expect(band(page, "5% and above")).toHaveCount(0)
    // The arrows step the tabs.
    await page.keyboard.press("ArrowRight")
    await expect(tab(page, "Off list")).toBeFocused()
    await expect(
      page.getByRole("list", { name: "Off list holders" })
    ).toBeVisible()
    await page.keyboard.press("ArrowRight")
    await expect(
      page.getByText(
        "No register report of TRUE is parsed on or before 20 Nov 2026"
      )
    ).toBeVisible()
    // A row selects its node, its details in the panel's place, and the
    // tab is kept for the overview.
    await openTab(page, "Holders")
    await rowOf(page, "PT PERINTIS TRINITI PROPERTI TBK").first().click()
    await expect(details(page)).toHaveText("PT PERINTIS TRINITI PROPERTI TBK")
    await expect(
      mapOf(page, "TRUE").getByRole("button", { name: /^PT PERINTIS/ })
    ).toHaveAttribute("aria-current", "true")
    await expect(
      page.getByRole("list", { name: "Securities accounts" })
    ).toContainText(/YP\s*MIRAE ASSET SEKURITAS INDONESIA/)
    await page.getByRole("button", { name: "Overview" }).click()
    await expect(tab(page, "Holders")).toHaveAttribute("aria-selected", "true")
  })

  test("focuses the search on /, which the shell's stock search keeps elsewhere", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-11-20`)
    await expect(mapOf(page, "TRUE", 4, 2)).toBeVisible()
    await until(
      async () => {
        await page.getByRole("heading", { level: 1 }).click()
        await page.keyboard.press("/")
      },
      () => expect(search(page)).toBeFocused({ timeout: 1000 })
    )
    await expect(search(page)).toHaveValue("")
  })

  test("goes from the search to the map to its side panel with Tab", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-11-20`)
    const map = mapOf(page, "TRUE", 4, 2)
    await expect(map).toBeVisible()
    await until(
      async () => {
        await search(page).focus()
        await page.keyboard.press("Tab")
      },
      () =>
        expect(page.getByRole("button", { name: "Zoom in" })).toBeFocused({
          timeout: 1000,
        })
    )
    await page.keyboard.press("Tab")
    await expect(tabStop(map)).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(page.getByRole("button", { name: "Legend" })).toBeFocused()
    for (const name of [
      "5% and above",
      "1% to 5%",
      "Broker",
      "Off list",
      "Local",
    ]) {
      await page.keyboard.press("Tab")
      await expect(entry(page, name)).toBeFocused()
    }
    await page.keyboard.press("Tab")
    await expect(
      page.getByRole("link", { name: "Open stock page" })
    ).toBeFocused()
  })

  test("picks a search match with Enter, and steps the view buttons with the arrows", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?day=2026-11-20`)
    const option = page.getByRole("option", { name: /^TRUE/ })
    await until(
      async () => {
        await search(page).blur()
        await search(page).fill("TRUE")
      },
      () => expect(option).toBeVisible({ timeout: 1000 })
    )
    await search(page).press("Enter")
    await expect(page).toHaveURL(/\/investor-harbor\?(?=.*stock=TRUE)/)
    await expect(search(page)).toHaveValue("")

    const view = page.getByRole("toolbar", { name: "Map view" })
    await expect(view.getByRole("button", { name: "Zoom in" })).toBeEnabled()
    await view.getByRole("button", { name: "Zoom in" }).focus()
    await page.keyboard.press("ArrowRight")
    await expect(view.getByRole("button", { name: "Zoom out" })).toBeFocused()
    await page.keyboard.press("End")
    await expect(
      view.getByRole("button", { name: "Fit to view" })
    ).toBeFocused()
  })

  test("refocuses from the stocks most held and the search, and back and forward restore each focus", async ({
    page,
  }) => {
    await page.goto(INVESTOR_HARBOR)
    await page
      .getByRole("list", { name: "Most held stocks" })
      .getByRole("link")
      .filter({ hasText: /^FLMC/ })
      .click()
    await expect(page).toHaveURL(/\/investor-harbor\?stock=FLMC$/)
    await expect(mapOf(page, "FLMC", 13)).toBeVisible()

    await pick(page, "TRUE", page.getByRole("option", { name: /^TRUE/ }))
    await expect(page).toHaveURL(/\/investor-harbor\?stock=TRUE$/)
    await expect(mapOf(page, "TRUE")).toBeVisible()

    await page.goBack()
    await expect(page).toHaveURL(/\/investor-harbor\?stock=FLMC$/)
    await expect(mapOf(page, "FLMC", 13)).toBeVisible()
    await page.goForward()
    await expect(page).toHaveURL(/\/investor-harbor\?stock=TRUE$/)
    await expect(mapOf(page, "TRUE")).toBeVisible()
  })

  test("shows each holder's move and hides the Off list on its toggle", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-11-20`)
    // Perintis is down on 19 Nov; Agung holds as it did.
    await expect(band(page, "5% and above").nth(0)).toContainText("Unchanged")
    await expect(band(page, "5% and above").nth(1)).toContainText(
      /▼ 0\.77% turun.*Down.* lots/
    )

    // Panca left Sep's ≥1% list and Djoni Aug's.
    await openTab(page, "Off list")
    const offList = page.getByRole("list", { name: "Off list holders" })
    await expect(offList.getByRole("listitem")).toHaveCount(2)
    await expect(offList.getByRole("listitem").nth(0)).toContainText(
      /PT PANCA AGUNG GEMILANG.*Off list since Sep 2026/
    )
    await expect(offList.getByRole("listitem").nth(1)).toContainText(
      /DJONI.*Off list since Aug 2026/
    )
    // The map draws them too, faded, until the toggle hides both.
    await expect(mapOf(page, "TRUE", 4, 2)).toBeVisible()
    const toggle = page.getByRole("button", { name: /^Show Off list/ })
    await expect(toggle).toHaveAttribute("aria-pressed", "true")
    await until(
      () => toggle.click(),
      () => expect(offList).toHaveCount(0, { timeout: 1000 })
    )
    await expect(mapOf(page, "TRUE", 4, 0)).toBeVisible()
    // A filter, kept in the URL, and across a refocus.
    await expect(page).toHaveURL(/offList=hide/)
    await toggle.click()
    await expect(offList.getByRole("listitem")).toHaveCount(2)
    await expect(mapOf(page, "TRUE", 4, 2)).toBeVisible()
    await expect(page).not.toHaveURL(/offList=/)
    await page.goBack()
    await expect(page).toHaveURL(/offList=hide/)
    await expect(offList).toHaveCount(0)

    // The URL alone hides it, and a refocus keeps it hidden.
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-11-20&offList=hide`)
    await expect(mapOf(page, "TRUE", 4, 0)).toBeVisible()
    await openTab(page, "Off list")
    await expect(toggle).toHaveAttribute("aria-pressed", "false")
    await openTab(page, "Holders")
    await until(
      () => rowOf(page, "PT AGUNG PERKASA INVESTINDO").click(),
      () => expect(details(page)).toBeVisible({ timeout: 1000 })
    )
    await centerOn(page)
    await expect(page).toHaveURL(/holder=/)
    await expect(page).toHaveURL(/offList=hide/)
  })

  test("fades the Off list on its toggle, and back from mid-fade, unless motion is reduced", async ({
    page,
  }) => {
    const DJONI = "holder:DJONI"
    // Frame by frame since `restart`: how far in Djoni was, whether as a
    // node of the map or only fading out, and the toggle clicked again once
    // it was under `undoAt`.
    await page.addInitScript((id) => {
      type Look = { opacity: number; node: boolean }
      let seen: Array<Look | undefined> = []
      let undoAt = -1
      Object.assign(window, {
        looks: () => seen,
        restart: (undo: number) => {
          seen = []
          undoAt = undo
        },
      })
      const look = () => {
        const node = document.querySelector(`[data-node="${id}"]`)
        const copy = document.querySelector('[data-leaving="node"] > *')
        const el = node ?? copy
        const opacity = Number(el?.getAttribute("opacity") ?? 1)
        seen.push(el ? { opacity, node: el === node } : undefined)
        if (el && opacity < undoAt) {
          undoAt = -1
          Array.from(document.querySelectorAll("button"))
            .find((button) => button.textContent.startsWith("Show Off list"))
            ?.click()
        }
        requestAnimationFrame(look)
      }
      requestAnimationFrame(look)
    }, DJONI)
    const toggled = async (undoAt = -1) => {
      await page.evaluate(
        (at) => (Reflect.get(window, "restart") as (at: number) => void)(at),
        undoAt
      )
      await toggle.click()
      await page.waitForTimeout(1_000)
      return page.evaluate(() =>
        (
          Reflect.get(window, "looks") as () => Array<
            { opacity: number; node: boolean } | undefined
          >
        )()
      )
    }
    const fading = (seen: Awaited<ReturnType<typeof toggled>>) =>
      seen.filter((look) => look && look.opacity > 0 && look.opacity < 1)

    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-11-20`)
    const toggle = page.getByRole("button", { name: /^Show Off list/ })
    await expect(mapOf(page, "TRUE", 4, 2)).toBeVisible()
    await openTab(page, "Off list")
    await until(
      () => toggle.click(),
      () => expect(mapOf(page, "TRUE", 4, 0)).toBeVisible({ timeout: 1_000 })
    )

    // Its fade over.
    await page.waitForTimeout(1_000)

    const shown = await toggled()
    expect(fading(shown).length).toBeGreaterThan(2)
    expect(fading(shown).every((look) => look?.node)).toBe(true)
    expect(shown.at(-1)).toEqual({ opacity: 1, node: true })
    await expect(mapOf(page, "TRUE", 4, 2)).toBeVisible()

    // Fading out, it is no node, only drawn.
    const hidden = await toggled()
    expect(fading(hidden).length).toBeGreaterThan(2)
    expect(fading(hidden).some((look) => look?.node)).toBe(false)
    expect(hidden.at(-1)).toBeUndefined()
    await expect(mapOf(page, "TRUE", 4, 0)).toBeVisible()

    // Hidden and shown again part of the way: never wholly gone.
    await toggled()
    const undone = await toggled(0.9)
    expect(undone).not.toContain(undefined)
    expect(fading(undone).some((look) => look?.node)).toBe(true)
    expect(fading(undone).some((look) => !look?.node)).toBe(true)
    expect(undone.every((look) => look && look.opacity > 0)).toBe(true)
    expect(undone.at(-1)).toEqual({ opacity: 1, node: true })

    await page.emulateMedia({ reducedMotion: "reduce" })
    expect(fading(await toggled())).toEqual([])
    await expect(mapOf(page, "TRUE", 4, 0)).toBeVisible()
    expect(fading(await toggled())).toEqual([])
    await expect(mapOf(page, "TRUE", 4, 2)).toBeVisible()
  })

  test("lists the hop beyond in its hub's details, each a link refocusing the map", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE&day=2026-11-20`)
    await expect(mapOf(page, "BSDE", 7, 4, "1 other stock")).toBeVisible()
    // BPJS's other stock, TLKM: the ring stock the map draws.
    await until(
      () => rowOf(page, BPJS).first().click(),
      () => expect(details(page)).toHaveText(BPJS, { timeout: 1000 })
    )
    await expect(page.getByText(`1% to 5% in BSDE`)).toBeVisible()
    const other = page
      .getByRole("list", { name: "Its other stocks" })
      .getByRole("listitem")
    await expect(other).toHaveCount(1)
    await expect(other).toContainText(/2\.40%\s*TLKM\s*TELKOM INDONESIA/)
    // A ≥1% holder: the report lists no securities account.
    await expect(
      page.getByText(
        "The reports list securities accounts for above-5% holders only."
      )
    ).toBeVisible()
    await other.getByRole("link", { name: "TLKM" }).click()
    await expect(page).toHaveURL(
      /\/investor-harbor\?(?=.*stock=TLKM)(?=.*day=2026-11-20)/
    )

    // A holder focus lists each stock's other holders: BSDE's six and
    // TLKM's four.
    await page.goto(
      `${INVESTOR_HARBOR}?holder=${encodeURIComponent("DJS HARI JAMINAN KETENAGAKERJAAN PROGRAM TUA")}&day=2026-11-20`
    )
    const others = page
      .getByRole("list", { name: "Its other holders" })
      .getByRole("listitem")
    for (const [code, count] of [
      ["BSDE", 6],
      ["TLKM", 4],
    ] as const) {
      await until(
        () => rowOf(page, code).click(),
        () => expect(details(page)).toContainText(code, { timeout: 1000 })
      )
      await expect(others).toHaveCount(count)
      await page.keyboard.press("Escape")
      await expect(details(page)).toHaveCount(0)
    }
  })

  test("labels a searched node the map draws in place, and refocuses on one it doesn't", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE&day=2026-11-20`)
    await expect(mapOf(page, "BSDE", 7, 4, "1 other stock")).toBeVisible()
    // TLKM rings the map: picking it labels it, and keeps the focus.
    await pick(page, "TLKM", page.getByRole("option", { name: /^TLKM/ }))
    const note = page.getByText("is labelled on the map.")
    await expect(note).toContainText("TLKM is labelled on the map.")
    await expect(page).toHaveURL(/stock=BSDE/)
    await page.getByRole("button", { name: "Clear" }).click()
    await expect(note).toHaveCount(0)

    await pick(page, "TLKM", page.getByRole("option", { name: /^TLKM/ }))
    await page.getByRole("button", { name: "Focus it" }).click()
    await expect(page).toHaveURL(
      /\/investor-harbor\?(?=.*stock=TLKM)(?=.*day=2026-11-20)/
    )
    // TRUE isn't on TLKM's map: picking it refocuses.
    await pick(page, "TRUE", page.getByRole("option", { name: /^TRUE/ }))
    await expect(page).toHaveURL(/stock=TRUE/)
  })

  test("marks a ≥1% holder at 5% or more missing from the day's above-5% list", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-06-25`)
    await expect(band(page, "1% to 5%").nth(0)).toContainText(
      /PT PERINTIS TRINITI PROPERTI TBK.*≥5% at month-end.*not on 25 Jun 2026's above-5% list/
    )
    await expect(band(page, "1% to 5%").nth(3)).not.toContainText(
      "≥5% at month-end"
    )
  })

  test("picks the as-of day, keeping the focus, and restores it on back", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
    const day = page.getByRole("combobox", { name: "Trading day" })
    await expect(day).toHaveValue("2026-11-20")
    await until(
      () => day.selectOption("2026-06-25").then(() => undefined),
      () => expect(page).toHaveURL(/day=2026-06-25/, { timeout: 1000 })
    )
    await expect(page).toHaveURL(
      /\/investor-harbor\?(?=.*stock=TRUE)(?=.*day=2026-06-25)/
    )
    await expect(
      page.getByText(
        "5% band as of 25 Jun 2026 · 1% band from Apr 2026's report"
      )
    ).toBeVisible()
    await expect(band(page, "5% and above")).toHaveCount(1)
    await expect(band(page, "5% and above").nth(0)).toContainText(
      "PT AGUNG PERKASA INVESTINDO"
    )

    await page.getByRole("button", { name: "Next trading day" }).click()
    await expect(page).toHaveURL(
      /\/investor-harbor\?(?=.*stock=TRUE)(?=.*day=2026-11-19)/
    )
    await expect(day).toHaveValue("2026-11-19")

    await page.goBack()
    await expect(page).toHaveURL(/day=2026-06-25/)
    await expect(day).toHaveValue("2026-06-25")
    await expect(
      page.getByRole("heading", { name: /^TRUE TRINITI DINAMIK/ })
    ).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(`${INVESTOR_HARBOR}?stock=TRUE`)
    await expect(day).toHaveValue("2026-11-20")
    await page.goForward()
    await expect(page).toHaveURL(/day=2026-06-25/)
    await expect(day).toHaveValue("2026-06-25")
  })

  test("keeps the picked day on the stocks most held", async ({ page }) => {
    await page.goto(`${INVESTOR_HARBOR}?day=2026-11-19`)
    const first = page
      .getByRole("list", { name: "Most held stocks" })
      .getByRole("link")
      .first()
    const code = (await first.innerText()).split(/\s/)[0] ?? ""
    await first.click()
    await expect(page).toHaveURL(
      new RegExp(`/investor-harbor\\?(?=.*stock=${code})(?=.*day=2026-11-19)`)
    )
    await expect(
      page.getByRole("combobox", { name: "Trading day" })
    ).toHaveValue("2026-11-19")
    await expect(mapOf(page, code)).toBeVisible()
  })

  test("refuses a day without an above-5% report", async ({ page }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-06-13`)
    await expect(
      page.getByText("No above-5% report on 13 Jun 2026")
    ).toBeVisible()
    await expect(page.getByRole("table")).toHaveCount(0)
    const day = page.getByRole("combobox", { name: "Trading day" })
    await expect(day).toHaveValue("2026-06-13")
    await until(
      () => day.selectOption("2026-06-12").then(() => undefined),
      () => expect(page).toHaveURL(/day=2026-06-12/, { timeout: 1000 })
    )
    await expect(page).toHaveURL(/stock=TRUE/)
    await expect(
      page.getByText("No above-5% report on 13 Jun 2026")
    ).toHaveCount(0)
    await expect(
      page.getByRole("heading", { name: /^TRUE TRINITI DINAMIK/ })
    ).toBeVisible()
  })

  test("opens from the stock page's Major holders and Daily holders", async ({
    page,
  }) => {
    for (const panel of ["Major holders", "Daily holders"]) {
      await page.goto(`${DASHBOARD}/stocks/TRUE`)
      await page
        .getByRole("region", { name: panel })
        .getByRole("link", { name: "Investor Harbor of TRUE" })
        .click()
      await expect(page).toHaveURL(/\/investor-harbor\?stock=TRUE$/)
      await expect(
        page.getByRole("heading", { name: /^TRUE TRINITI DINAMIK/ })
      ).toBeVisible()
    }
  })

  test("opens from an Investor Tides row, a Daily row as of its day", async ({
    page,
  }) => {
    const mapLink = (code: string) =>
      page
        .getByRole("table", { name: "Investor Tides" })
        .getByRole("link", { name: `Investor Harbor of ${code}` })
        .first()

    await page.goto(`${DASHBOARD}/investor-tides?day=2026-11-19`)
    await mapLink("ENRG").click()
    await expect(page).toHaveURL(
      /\/investor-harbor\?(?=.*stock=ENRG)(?=.*day=2026-11-19)/
    )
    await expect(page.getByText(/^5% band as of 19 Nov 2026 · /)).toBeVisible()

    // A Monthly row's month isn't a trading day: the newest.
    await page.goto(`${DASHBOARD}/investor-tides?kind=monthly&month=2026-09`)
    await mapLink("TLKM").click()
    await expect(page).toHaveURL(/\/investor-harbor\?stock=TLKM$/)
    await expect(page.getByRole("heading", { name: /^TLKM / })).toBeVisible()
  })

  test("focuses a holder through the search, its stocks and their other holders drawn", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?day=2026-11-20`)
    await pick(
      page,
      "jaminan hari",
      page.getByRole("option", { name: new RegExp(`^${BPJS}\\s*Holder`) })
    )
    await expect(page).toHaveURL(BPJS_PARAM)
    await expect(page).toHaveURL(/day=2026-11-20/)
    await expect(page).not.toHaveURL(/stock=/)
    await expect(
      page.getByRole("heading", { name: `${BPJS} Holder` })
    ).toBeVisible()
    // Its stocks in Oct's report, each with its issuer.
    await expect(band(page, "1% to 5%")).toHaveCount(2)
    await expect(band(page, "1% to 5%").nth(0)).toContainText(
      /2\.70%.*BSDE\s*BUMI SERPONG DAMAI Tbk/
    )
    await expect(band(page, "1% to 5%").nth(1)).toContainText(
      /2\.40%.*TLKM\s*TELKOM INDONESIA \(PERSERO\) Tbk/
    )
    await expect(page.getByRole("region", { name: "1% to 5%" })).toContainText(
      "Oct 2026"
    )
    await expect(tile(page, "1% to 5%")).toContainText(/2\s*stocks/)
    // BSDE's six other ≥1% holders and TLKM's four.
    await expect(
      page.getByRole("group", {
        name: `Investor Harbor of ${BPJS}: 2 stocks, 10 other holders a hop beyond. The side panel lists each.`,
      })
    ).toBeVisible()
  })

  test("refocuses from a holder to its stocks and back through the side panel and the URL", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE&day=2026-11-20`)
    // BPJS's other stock, TLKM, rings the map.
    await expect(mapOf(page, "BSDE", 7, 4, "1 other stock")).toBeVisible()
    await until(
      () => band(page, "1% to 5%").getByRole("button", { name: BPJS }).click(),
      () => expect(details(page)).toBeVisible({ timeout: 1000 })
    )
    await expect(page).toHaveURL(/stock=BSDE/)
    await centerOn(page)
    await expect(page).toHaveURL(BPJS_PARAM)
    await expect(page).toHaveURL(/day=2026-11-20/)
    await expect(page).not.toHaveURL(/stock=/)
    await expect(
      page.getByRole("heading", { name: `${BPJS} Holder` })
    ).toBeVisible()

    await band(page, "1% to 5%").getByRole("button", { name: "TLKM" }).click()
    await expect(details(page)).toContainText("TLKM")
    await page.getByRole("link", { name: "Stock page" }).focus()
    await centerOn(page)
    await expect(page).toHaveURL(
      /\/investor-harbor\?(?=.*stock=TLKM)(?=.*day=2026-11-20)/
    )
    await expect(page).not.toHaveURL(/holder=/)
    await expect(mapOf(page, "TLKM")).toBeVisible()
    await expect(
      page.getByRole("heading", { name: /^TLKM TELKOM/ })
    ).toBeVisible()

    // Back and forward restore each focus.
    await page.goBack()
    await expect(page).toHaveURL(BPJS_PARAM)
    await expect(
      page.getByRole("heading", { name: `${BPJS} Holder` })
    ).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(/stock=BSDE/)
    await page.goForward()
    await expect(page).toHaveURL(BPJS_PARAM)

    // The URL alone focuses a holder; naming a stock too names neither.
    await page.goto(
      `${INVESTOR_HARBOR}?holder=${encodeURIComponent("DJS HARI JAMINAN KETENAGAKERJAAN PROGRAM TUA")}`
    )
    await expect(
      page.getByRole("heading", { name: `${BPJS} Holder` })
    ).toBeVisible()
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&holder=DJONI`)
    await expect(
      page.getByRole("heading", { name: "Most ≥1% holders" })
    ).toBeVisible()
  })

  test("moves through the map by where its nodes are, and refocuses with Enter", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE&day=2026-11-20`)
    const map = mapOf(page, "BSDE", 7, 4, "1 other stock")
    await expect(map).toBeVisible()
    const tooltip = page.getByRole("tooltip")
    // One Tab from the view's buttons into the map, onto its focus.
    await page.getByRole("button", { name: "Fit to view" }).focus()
    await page.keyboard.press("Tab")
    await expect(nodeOf(map, /^BSDE · /)).toBeFocused()
    await expect(tooltip).toHaveText(/^BSDE · focus stock$/)
    // Right to EKACENTRA, down to TLKM, which circles BPJS below it and is
    // drawn as it is focused, down to the Off list's EUROTRADE, and back left
    // to TLKM.
    await page.keyboard.press("ArrowRight")
    await expect(nodeOf(map, /EKACENTRA/)).toBeFocused()
    await expect(tooltip).toContainText("of BSDE")
    await page.keyboard.press("ArrowDown")
    const telkom = nodeOf(map, /^TLKM · /)
    await expect(telkom).toBeFocused()
    await expect(telkom).not.toHaveAttribute("opacity", "0")
    await page.keyboard.press("ArrowDown")
    await expect(nodeOf(map, /EUROTRADE/)).toBeFocused()
    await page.keyboard.press("ArrowLeft")
    await expect(telkom).toBeFocused()
    await expect(tooltip).toHaveText(/^TLKM · TELKOM INDONESIA/)
    await page.keyboard.press("Escape")
    await expect(tooltip).toBeHidden()

    // Zoomed in from it, it leaves the view; focus brings it back.
    const inView = async () => {
      const [frame, box] = [await map.boundingBox(), await telkom.boundingBox()]
      if (frame === null || box === null) return false
      return (
        box.x >= frame.x &&
        box.y >= frame.y &&
        box.x + box.width <= frame.x + frame.width &&
        box.y + box.height <= frame.y + frame.height
      )
    }
    for (let zoom = 0; zoom < 8; zoom++) await page.keyboard.press("+")
    await expect.poll(inView).toBe(false)
    // To EUROTRADE, and back.
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("ArrowLeft")
    await expect(telkom).toBeFocused()
    await expect.poll(inView).toBe(true)

    // Tab leaves the map, and Shift+Tab comes back to the node left.
    await page.keyboard.press("Tab")
    await expect(telkom).not.toBeFocused()
    await expect(tooltip).toBeHidden()
    await page.keyboard.press("Shift+Tab")
    await expect(telkom).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(details(page)).toHaveText(/^TLKM TELKOM INDONESIA/)
    await expect(telkom).toHaveAttribute("aria-current", "true")
    await expect(telkom).toBeFocused()
    await expect(page).toHaveURL(/stock=BSDE/)
    // Esc selects none, the focus left on the map.
    await page.keyboard.press("Escape")
    await expect(details(page)).toHaveCount(0)
    await expect(telkom).toBeFocused()
    await page.keyboard.press("Enter")
    await page.getByRole("button", { name: "Center on TLKM" }).focus()
    await page.keyboard.press("Enter")
    await expect(page).toHaveURL(
      /\/investor-harbor\?(?=.*stock=TLKM)(?=.*day=2026-11-20)/
    )
  })

  test("selects a node clicked, refocuses on one double-clicked, and draws the same picture on a reload", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE&day=2026-11-20`)
    const map = mapOf(page, "BSDE", 7, 4, "1 other stock")
    await expect(map).toBeVisible()
    const picture = () =>
      map
        .locator("[viewBox], text, line, [data-circle]")
        .evaluateAll((parts) =>
          parts.map((part) =>
            ["viewBox", "x", "y", "x1", "y1", "x2", "y2", "r"].map((name) =>
              part.getAttribute(name)
            )
          )
        )
    await atRest(map)
    const before = await picture()
    await page.reload()
    await expect(map).toBeVisible()
    await atRest(map)
    expect(await picture()).toEqual(before)

    const telkom = nodeOf(map, /^TLKM · /)
    const bpjs = nodeOf(map, new RegExp(BPJS))
    // Drawn round BPJS, which it circles, as that is hovered.
    await bpjs.hover()
    await telkom.hover()
    const tooltip = page.getByRole("tooltip")
    await expect(tooltip).toHaveText(/^TLKM · TELKOM INDONESIA/)
    // Its edge is near enough, below it, clear of BPJS which it circles, and
    // the empty map above isn't.
    const box = await telkom.boundingBox()
    const frame = await map.boundingBox()
    if (box === null || frame === null) throw new Error("not drawn")
    await page.mouse.move(box.x + box.width / 2, box.y + box.height + 30)
    await expect(tooltip).toHaveText(/^TLKM · TELKOM INDONESIA/)
    await page.mouse.move(frame.x + 10, frame.y + 10)
    await expect(tooltip).toBeHidden()

    // A click selects, its satellites staying drawn; the focus's own node
    // and empty map select none, and refocus nothing.
    await bpjs.hover()
    await telkom.click()
    await expect(details(page)).toHaveText(/^TLKM TELKOM INDONESIA/)
    await page.mouse.move(frame.x + 10, frame.y + 10)
    await expect(telkom).not.toHaveAttribute("opacity", "0")
    await nodeOf(map, /^BSDE · /).click()
    await expect(details(page)).toHaveCount(0)
    await bpjs.click()
    await expect(details(page)).toHaveText(BPJS)
    await page.mouse.click(frame.x + 10, frame.y + frame.height / 2)
    await expect(details(page)).toHaveCount(0)
    await expect(page).toHaveURL(/\/investor-harbor\?(?=.*stock=BSDE)/)
    await nodeOf(map, /^BSDE · /).dblclick()
    await expect(page).toHaveURL(/\/investor-harbor\?(?=.*stock=BSDE)/)
    await bpjs.hover()
    await telkom.dblclick()
    await expect(page).toHaveURL(
      /\/investor-harbor\?(?=.*stock=TLKM)(?=.*day=2026-11-20)/
    )
  })

  test("refocuses on a node picked with the keyboard after the map was panned", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE&day=2026-11-20`)
    const map = mapOf(page, "BSDE", 7, 4, "1 other stock")
    await expect(map).toBeVisible()
    const box = await map.boundingBox()
    if (box === null) throw new Error("no map box")
    const x = box.x + box.width / 2
    const y = box.y + 20
    // A pan, released as a drag is.
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 60, y, { steps: 5 })
    await page.mouse.up()
    // A pan the browser cancels, so no click ends it.
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 60, y, { steps: 5 })
    await map.dispatchEvent("pointercancel")
    await page.mouse.up()
    await expect(page).toHaveURL(/\/investor-harbor\?(?=.*stock=BSDE)/)
    await tabStop(map).focus()
    // EKACENTRA, TLKM below it, which circles BPJS, and back to TLKM.
    for (const arrow of ["ArrowRight", "ArrowDown", "ArrowRight", "ArrowLeft"])
      await page.keyboard.press(arrow)
    await expect(nodeOf(map, /^TLKM · /)).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(details(page)).toHaveText(/^TLKM /)
    await centerOn(page)
    await expect(page).toHaveURL(
      /\/investor-harbor\?(?=.*stock=TLKM)(?=.*day=2026-11-20)/
    )
  })

  test("zooms by wheel, pinch and key, and drags from empty map, a press in place on a node selecting it", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE&day=2026-11-20`)
    const map = mapOf(page, "BSDE", 7, 4, "1 other stock")
    await expect(map).toBeVisible()
    await atRest(map)
    // A ring stock's code, printed inside its dot.
    const code = map
      .locator("text", { hasText: /^TLKM$/ })
      .filter({ visible: true })
    await code.scrollIntoViewIfNeeded()
    const boxOf = async (locator: Locator) => {
      const box = await locator.boundingBox()
      if (box === null) throw new Error("not drawn")
      return box
    }
    // The code's centre from the map's top left, which a click on a button
    // above may scroll.
    const at = async () => {
      const [frame, box] = [await boxOf(map), await boxOf(code)]
      return {
        x: box.x + box.width / 2 - frame.x,
        y: box.y + box.height / 2 - frame.y,
      }
    }
    type Point = Awaited<ReturnType<typeof at>>
    // On the page, a point from the map's top left.
    const onPage = async ({ x, y }: Point) => {
      const frame = await boxOf(map)
      return { x: frame.x + x, y: frame.y + y }
    }
    const away = (from: Point) => async () => {
      const to = await at()
      return Math.hypot(to.x - from.x, to.y - from.y)
    }
    const moved = (from: Point) => expect.poll(away(from)).toBeGreaterThan(5)
    // Within less than an ease's last frames, which one that interrupts it
    // would carry on from.
    const near = (to: Point, within = 1) =>
      expect.poll(away(to)).toBeLessThan(within)
    const point = async (to: Point) => {
      const { x, y } = await onPage(to)
      await page.mouse.move(x, y)
    }
    const fit = () => page.getByRole("button", { name: "Fit to view" }).click()

    // A wheel zooms round the pointer, and the page stays.
    const fitted = await at()
    const { width, height } = await boxOf(map)
    const centre = { x: width / 2, y: height / 2 }
    await point(centre)
    const top = await page.evaluate(() => window.scrollY)
    await page.mouse.wheel(0, -100)
    await moved(fitted)
    expect(await page.evaluate(() => window.scrollY)).toBe(top)
    await fit()
    await near(fitted)
    await point(fitted)
    await page.mouse.wheel(0, -100)
    await near(fitted)

    // + and - zoom round the centre, and 0 fits.
    await tabStop(map).focus()
    await page.keyboard.press("0")
    await near(fitted)
    await page.keyboard.press("+")
    await moved(fitted)
    await page.keyboard.press("-")
    await near(fitted)
    await page.keyboard.press("+")
    await moved(fitted)
    await page.keyboard.press("0")
    await near(fitted)

    // A pinch zooms: fingers 100 px apart spread to 200.
    const cdp = await page.context().newCDPSession(page)
    const middle = await onPage(centre)
    const touch = (
      type: "touchStart" | "touchMove" | "touchEnd",
      half?: number
    ) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          half === undefined
            ? []
            : [
                { x: middle.x - half, y: middle.y, id: 1 },
                { x: middle.x + half, y: middle.y, id: 2 },
              ],
      })
    await touch("touchStart", 50)
    await touch("touchMove", 75)
    await touch("touchMove", 100)
    await touch("touchEnd")
    // A code is drawn about 2 px off its dot, which no zoom scales.
    await near(
      {
        x: centre.x + (fitted.x - centre.x) * 2,
        y: centre.y + (fitted.y - centre.y) * 2,
      },
      4
    )
    await fit()
    await near(fitted)

    // A tap on the focus, which refocuses nothing, shows its tooltip, until
    // one on empty map.
    const tap = async (on: { x: number; y: number }) => {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ ...on, id: 1 }],
      })
      await touch("touchEnd")
    }
    const tooltip = page.getByRole("tooltip")
    const focusBox = await boxOf(nodeOf(map, /^BSDE · focus stock/))
    await page.mouse.move(1, 1)
    await tap({
      x: focusBox.x + focusBox.width / 2,
      y: focusBox.y + focusBox.height / 2,
    })
    await expect(tooltip).toHaveText(/^BSDE · focus stock$/)
    // Past the mouse events a browser sends after a tap.
    await page.waitForTimeout(500)
    await expect(tooltip).toBeVisible()
    await tap(await onPage({ x: 5, y: 5 }))
    await expect(tooltip).toBeHidden()
    await expect(page).toHaveURL(/stock=BSDE/)

    // A drag from empty map pans it.
    const dragged = { x: fitted.x + 40, y: fitted.y + 10 }
    const corner = { x: width - 60, y: height - 30 }
    await point(corner)
    await page.mouse.down()
    const to = await onPage({ x: corner.x + 40, y: corner.y + 10 })
    await page.mouse.move(to.x, to.y, { steps: 4 })
    await page.mouse.up()
    await near(dragged)
    await expect(page).toHaveURL(/stock=BSDE/)

    // A window's resize keeps the dragged map's centre, and its scale.
    const { width: wide, height: tall } = page.viewportSize() ?? {
      width: 1280,
      height: 720,
    }
    await page.setViewportSize({ width: wide - 350, height: tall })
    await expect
      .poll(async () => (await boxOf(map)).width)
      .toBeLessThan(width - 50)
    const narrower = await boxOf(map)
    await near({
      x: dragged.x - (width - narrower.width) / 2,
      y: dragged.y - (height - narrower.height) / 2,
    })
    await page.setViewportSize({ width: wide, height: tall })
    await near(dragged)

    // A press that moves within the click slop selects, and a double-click
    // refocuses.
    const end = await onPage(dragged)
    await point(dragged)
    await page.mouse.down()
    await page.mouse.move(end.x + 2, end.y + 1)
    await page.mouse.up()
    await expect(details(page)).toHaveText(/^TLKM /)
    await expect(page).toHaveURL(/stock=BSDE/)
    await page.mouse.dblclick(end.x + 2, end.y + 1)
    await expect(page).toHaveURL(
      /\/investor-harbor\?(?=.*stock=TLKM)(?=.*day=2026-11-20)/
    )
  })

  test("drags a node with its fan, keeps it through the Off list toggle, and fits it back", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE&day=2026-11-20`)
    const map = mapOf(page, "BSDE")
    await expect(map).toBeVisible()
    await atRest(map)
    const telkom = nodeOf(map, /^TLKM · /)
    // The holder TLKM circles: its one link's other end.
    const [link] = await map
      .locator('[data-link*="stock:TLKM"]')
      .evaluateAll((links) =>
        links.map((each) => each.getAttribute("data-link") ?? "")
      )
    const holder = map.locator(
      `[data-node="${link?.split("->").find((end) => end !== "stock:TLKM")}"]`
    )
    const centreOf = async (node: Locator) => {
      const box = await node.boundingBox()
      if (box === null) throw new Error("not drawn")
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }
    type Point = Awaited<ReturnType<typeof centreOf>>
    const isAt = (node: Locator, to: Point) =>
      expect
        .poll(async () => {
          const { x, y } = await centreOf(node)
          return Math.hypot(x - to.x, y - to.y)
        })
        .toBeLessThan(2)
    const by = ({ x, y }: Point, dx: number, dy: number) => ({
      x: x + dx,
      y: y + dy,
    })
    const homes = {
      holder: await centreOf(holder),
      telkom: await centreOf(telkom),
      focus: await centreOf(nodeOf(map, /^BSDE · /)),
    }

    // The holder is under the pointer, its stock after it.
    const to = by(homes.holder, -70, 50)
    await page.mouse.move(homes.holder.x, homes.holder.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 8 })
    await isAt(holder, to)
    await isAt(telkom, by(homes.telkom, -70, 50))
    await isAt(nodeOf(map, /^BSDE · /), homes.focus)
    // A wheel holds it there.
    await page.mouse.wheel(0, -100)
    await isAt(holder, to)
    await page.mouse.wheel(0, 100)
    await isAt(holder, to)
    await page.mouse.up()
    await isAt(holder, to)
    await expect(page).toHaveURL(/stock=BSDE/)
    await expect(page.getByRole("tooltip")).toBeVisible()
    // Its place takes a hover, and its old one none.
    await page.mouse.move(to.x + 2, to.y)
    await expect(page.getByRole("tooltip")).toBeVisible()

    // The Off list's toggle refits the map, and leaves it where it is.
    const placeOf = async () => {
      const viewBox = await holder.locator("svg").getAttribute("viewBox")
      const [x = NaN, y = NaN, size = NaN] = (viewBox ?? "")
        .split(" ")
        .map(Number)
      return [(x / size).toFixed(3), (y / size).toFixed(3)]
    }
    const place = await placeOf()
    await openTab(page, "Off list")
    const off = page.getByRole("button", { name: /^Show Off list/ })
    await off.click()
    await expect(off).toHaveAttribute("aria-pressed", "false")
    await atRest(map)
    expect(await placeOf()).toEqual(place)
    await off.click()
    await atRest(map)

    // Fit puts all back, and so does 0.
    const fit = page.getByRole("button", { name: "Fit to view" })
    await fit.click()
    await isAt(holder, homes.holder)
    await isAt(telkom, homes.telkom)
    await page.mouse.move(homes.telkom.x, homes.telkom.y)
    await page.mouse.down()
    await page.mouse.move(homes.telkom.x + 30, homes.telkom.y + 30, {
      steps: 4,
    })
    await page.mouse.up()
    await isAt(telkom, by(homes.telkom, 30, 30))
    await tabStop(map).focus()
    await page.keyboard.press("0")
    await isAt(telkom, homes.telkom)

    // A finger drags it too, and the page stays.
    const cdp = await page.context().newCDPSession(page)
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: Point) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: at === undefined ? [] : [{ ...at, id: 1 }],
      })
    await page.mouse.move(1, 1)
    const top = await page.evaluate(() => window.scrollY)
    await touch("touchStart", homes.telkom)
    for (const part of [0.25, 0.5, 0.75, 1])
      await touch("touchMove", by(homes.telkom, 20 * part, -60 * part))
    await isAt(telkom, by(homes.telkom, 20, -60))
    await touch("touchEnd")
    await isAt(telkom, by(homes.telkom, 20, -60))
    expect(await page.evaluate(() => window.scrollY)).toBe(top)
    await expect(page).toHaveURL(/stock=BSDE/)
  })

  test("starts fitted, then eases its fits, zooms and reveals, unless motion is reduced", async ({
    page,
  }) => {
    const world = '[data-slot="investor-harbor-canvas-world"]'
    // Every transform the map was drawn at, frame by frame.
    await page.addInitScript((selector) => {
      const seen: Array<string> = []
      Object.assign(window, { seen })
      const look = () => {
        const at = document.querySelector<SVGElement>(selector)?.style
        if (at?.transform && at.transform !== seen.at(-1))
          seen.push(at.transform)
        requestAnimationFrame(look)
      }
      requestAnimationFrame(look)
    }, world)
    const seen = () =>
      page.evaluate(() => Reflect.get(window, "seen") as Array<string>)
    const drawn = () =>
      page.locator(world).evaluate((el) => (el as SVGElement).style.transform)
    // The frames `act` took the map through, once it is at rest.
    const frames = async (act: () => Promise<void>) => {
      const before = (await seen()).length
      await act()
      let last = ""
      await expect
        .poll(async () => {
          const was = last
          last = await drawn()
          // Not at rest before its first frame, which a busy page is late
          // to run.
          return last === was && (await seen()).length > before
        })
        .toBe(true)
      return (await seen()).slice(before)
    }
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE&day=2026-11-20`)
    const map = mapOf(page, "BSDE", 7, 4, "1 other stock")
    await expect(map).toBeVisible()
    await page.waitForTimeout(500)
    expect(await seen()).toHaveLength(1)

    const fitted = await drawn()
    const button = (name: string) => () =>
      page.getByRole("button", { name }).click()
    expect((await frames(button("Zoom in"))).length).toBeGreaterThan(2)
    expect((await frames(button("Fit to view"))).length).toBeGreaterThan(2)
    expect(await drawn()).toBe(fitted)

    // A reveal brings the node in, its tooltip with it.
    await tabStop(map).focus()
    await frames(async () => {
      for (let zoom = 0; zoom < 4; zoom++) await page.keyboard.press("+")
    })
    await page.keyboard.press("ArrowUp")
    const revealed = await frames(() => page.keyboard.press("ArrowUp"))
    expect(revealed.length).toBeGreaterThan(2)
    const focused = await map.locator("[data-node]:focus").boundingBox()
    const tooltip = await page.getByRole("tooltip").boundingBox()
    if (focused === null || tooltip === null) throw new Error("not drawn")
    const middle = (box: typeof focused) => box.x + box.width / 2
    expect(Math.abs(middle(focused) - middle(tooltip))).toBeLessThan(3)

    await page.emulateMedia({ reducedMotion: "reduce" })
    expect(await frames(() => page.keyboard.press("0"))).toEqual([fitted])
  })

  test("morphs to a refocus and to another trading day, the focus kept on the map, unless motion is reduced", async ({
    page,
  }) => {
    // Frame by frame since `restart`: where each node of the map was, how
    // many copies of leavers it had, and whether it was up at all.
    await page.addInitScript(() => {
      type Look = { places: Record<string, string>; leaving: number }
      let seen: Array<Look | undefined> = []
      Object.assign(window, {
        looks: () => seen,
        restart: () => {
          seen = []
        },
      })
      const look = () => {
        const places: Record<string, string> = {}
        // Its dot's place in layout units, as the viewBox of its 100 by 100
        // SVG has it whatever the zoom.
        for (const el of document.querySelectorAll<SVGElement>("[data-node]")) {
          const [x = 0, y = 0, size = 1] = (
            el.firstElementChild?.getAttribute("viewBox") ?? ""
          )
            .split(" ")
            .map(Number)
          places[el.dataset["node"] ?? ""] = [x, y]
            .map((from) => Math.round((-from / size) * 1e5) / 1e3 + 0)
            .join(" ")
        }
        seen.push(
          Object.keys(places).length === 0
            ? undefined
            : {
                places,
                leaving: document.querySelectorAll('[data-leaving="node"] > *')
                  .length,
              }
        )
        requestAnimationFrame(look)
      }
      requestAnimationFrame(look)
    })
    const looks = () =>
      page.evaluate(() =>
        (
          Reflect.get(window, "looks") as () => Array<
            { places: Record<string, string>; leaving: number } | undefined
          >
        )()
      )
    const restart = () =>
      page.evaluate(() => (Reflect.get(window, "restart") as () => void)())
    // The places `id` was drawn at since, once at rest, and what left.
    const morph = async (id: string) => {
      await page.waitForTimeout(800)
      const seen = await looks()
      expect(seen).not.toContain(undefined)
      expect(seen.at(-1)?.leaving).toBe(0)
      const placesOf = (node: string) =>
        new Set(seen.flatMap((look) => look?.places[node] ?? []))
      return {
        places: placesOf(id),
        // The places of the node drawn at the most.
        most: Math.max(
          ...Array.from(
            new Set(seen.flatMap((look) => Object.keys(look?.places ?? {}))),
            (node) => placesOf(node).size
          )
        ),
        left: Math.max(...seen.map((look) => look?.leaving ?? 0)),
      }
    }
    const BPJS_NODE = "holder:DJS HARI JAMINAN KETENAGAKERJAAN PROGRAM TUA"
    const bpjsMap = page.getByRole("group", {
      name: new RegExp(`^Investor Harbor of ${BPJS}: `),
    })

    // Center on a node: it glides to the centre, the focus on it.
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE&day=2026-11-20`)
    const map = mapOf(page, "BSDE", 7, 4, "1 other stock")
    await expect(map).toBeVisible()
    // EKACENTRA, TLKM below it, and BPJS, which it circles, above that.
    await tabStop(map).focus()
    for (const arrow of ["ArrowRight", "ArrowDown", "ArrowUp"])
      await page.keyboard.press(arrow)
    await expect(nodeOf(map, new RegExp(BPJS))).toBeFocused()
    await page.keyboard.press("Enter")
    await page.getByRole("button", { name: /^Center on / }).focus()
    await restart()
    await page.keyboard.press("Enter")
    await expect(bpjsMap).toBeVisible()
    const refocus = await morph(BPJS_NODE)
    expect(refocus.places.size).toBeGreaterThan(4)
    expect([...refocus.places].at(-1)).toBe("0 0")
    expect(refocus.left).toBeGreaterThan(0)
    await expect(nodeOf(bpjsMap, new RegExp(`^${BPJS}`))).toBeFocused()
    await expect(page.getByRole("tooltip")).toContainText(BPJS)

    // Back: BSDE glides back to the centre.
    await restart()
    await page.goBack()
    await expect(map).toBeVisible()
    expect((await morph("stock:BSDE")).places.size).toBeGreaterThan(4)

    // ASRI's Maybank, on November's list and not June's, leaves with its
    // day: the focus it had stays on the map.
    await page.goto(`${INVESTOR_HARBOR}?stock=ASRI&day=2026-06-25`)
    const asri = mapOf(page, "ASRI")
    await expect(asri).toBeVisible()
    const day = page.getByRole("combobox", { name: "Trading day" })
    await until(
      () => day.selectOption("2026-11-20").then(() => undefined),
      () => expect(page).toHaveURL(/day=2026-11-20/, { timeout: 1000 })
    )
    const maybank = nodeOf(asri, /^MAYBANK SEKURITAS INDONESIA, /)
    await expect(maybank).toBeVisible()
    await page.waitForTimeout(800)
    await maybank.focus()
    await restart()
    await page.goBack()
    await expect(page).toHaveURL(/day=2026-06-25/)
    await expect(day).toHaveValue("2026-06-25")
    await expect(maybank).toHaveCount(0)
    const june = await morph("stock:ASRI")
    expect(june.left).toBeGreaterThan(0)
    expect(june.most).toBeGreaterThan(4)
    await expect(nodeOf(asri, /^ASRI · /)).toBeFocused()

    // Forward again, at once.
    await page.emulateMedia({ reducedMotion: "reduce" })
    await restart()
    await page.goForward()
    await expect(maybank).toBeVisible()
    const jumped = await morph("stock:ASRI")
    expect(jumped.left).toBe(0)
    // Where it was and where it is at the most: the rings may not have moved,
    // and what arrives is in its place from the first.
    expect(jumped.most).toBeLessThanOrEqual(2)
  })

  test("eases the hovered, focused and searched node up and the rest down, and back", async ({
    page,
  }) => {
    // How far each node was lowered, frame by frame.
    await page.addInitScript(() => {
      const seen: Array<string> = []
      Object.assign(window, { seen })
      const look = () => {
        const at = Array.from(
          document.querySelectorAll<SVGElement>("[data-node]"),
          (el) => el.style.getPropertyValue("--lowered") || "0%"
        ).join(" ")
        if (at !== "" && at !== seen.at(-1)) seen.push(at)
        requestAnimationFrame(look)
      }
      requestAnimationFrame(look)
    })
    const count = () =>
      page.evaluate(() => (Reflect.get(window, "seen") as Array<string>).length)
    // How many frames `act` took it through, `then` once it holds.
    const frames = async (
      act: () => Promise<void>,
      then: () => Promise<void>
    ) => {
      const before = await count()
      await act()
      await then()
      return (await count()) - before
    }
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-11-20`)
    const map = mapOf(page, "TRUE", 4, 2)
    await expect(map).toBeVisible()
    const perintis = nodeOf(map, /PERINTIS/)
    const agung = nodeOf(map, /AGUNG PERKASA/)
    const djoni = nodeOf(map, /DJONI/)
    const label = map.locator('[data-label="holder:DJONI"]')
    const lowered = (node: Locator) =>
      expect(node).toHaveCSS("--lowered", "100%")
    const full = (node: Locator) => expect(node).toHaveCSS("--lowered", "")
    // Off every node.
    const away = async () => {
      const frame = await map.boundingBox()
      if (frame === null) throw new Error("not drawn")
      await page.mouse.move(frame.x + 4, frame.y + 4)
    }

    // Hovered, and left.
    expect(
      await frames(
        () => perintis.hover(),
        () => lowered(agung)
      )
    ).toBeGreaterThan(2)
    await full(perintis)
    await page.waitForTimeout(400)
    expect(await frames(away, () => full(agung))).toBeGreaterThan(2)
    await full(agung)

    // An Off list holder, labelled as every node of so few.
    await expect(label).toBeVisible()
    await djoni.hover()
    await lowered(perintis)
    await expect(label).toBeVisible()
    await full(djoni)
    await page.waitForTimeout(400)
    await away()

    // Focused from the keyboard.
    await page.getByRole("button", { name: "Fit to view" }).focus()
    await page.keyboard.press("Tab")
    await page.keyboard.press("ArrowRight")
    await expect(map.locator("[data-node]:focus")).toHaveCount(1)
    await expect(
      map.locator('[data-node][style*="--lowered: 100%"]')
    ).not.toHaveCount(0)
    await full(map.locator("[data-node]:focus"))
    await page.keyboard.press("Shift+Tab")
    await expect(map.locator('[data-node][style*="--lowered"]')).toHaveCount(0)

    // Searched, its code printed, so labelled only so: it stays found under
    // a hover, until cleared.
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE&day=2026-11-20`)
    const hub = mapOf(page, "BSDE", 7, 4, "1 other stock")
    await expect(hub).toBeVisible()
    const telkom = nodeOf(hub, /^TLKM · /)
    const ekacentra = nodeOf(hub, /EKACENTRA/)
    const found = hub.locator('[data-label="stock:TLKM"]')
    const none = () =>
      expect(hub.locator('[data-node][style*="--lowered"]')).toHaveCount(0)
    await expect(found).toBeHidden()
    await pick(page, "TLKM", page.getByRole("option", { name: /^TLKM/ }))
    await lowered(ekacentra)
    await full(telkom)
    await expect(found).toBeVisible()
    await page.waitForTimeout(400)
    await ekacentra.hover()
    await full(ekacentra)
    await lowered(nodeOf(hub, new RegExp(BPJS)))
    await full(telkom)
    await expect(found).toBeVisible()
    await page.waitForTimeout(400)
    expect(
      await frames(
        () => page.getByRole("button", { name: "Clear" }).click(),
        none
      )
    ).toBeGreaterThan(2)
    await expect(found).toBeHidden()

    // The ease out's last frame seen too.
    await page.waitForTimeout(400)
    await page.emulateMedia({ reducedMotion: "reduce" })
    expect(
      await frames(
        () => ekacentra.hover(),
        () => lowered(telkom)
      )
    ).toBe(1)
  })

  test("hides and shows nodes by the legend, the Off list in the URL and the panel", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1680, height: 1050 })
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-11-20`)
    const map = mapOf(page, "TRUE", 4, 2)
    await expect(map).toBeVisible()
    // Open, and clear of every node.
    await expect(page.getByRole("button", { name: "Legend" })).toHaveAttribute(
      "aria-expanded",
      "true"
    )
    await atRest(map)
    expect(await underLegend(page, map.locator(DOTS))).toBe(0)

    const five = entry(page, "5% and above")
    const mirae = page.getByRole("img", { name: /^MIRAE/ })
    await expect(five).toBeChecked()
    await expect(mirae).toHaveCount(1)
    await until(
      () => five.click(),
      () => expect(five).not.toBeChecked({ timeout: 1000 })
    )
    // Mirae goes with the holders it is the custodian of.
    const fewer = mapOf(page, "TRUE", 2, 2)
    await expect(fewer).toBeVisible()
    await expect(mirae).toHaveCount(0)
    await atRest(fewer)
    expect(await underLegend(page, fewer.locator(DOTS))).toBe(0)
    await expect(band(page, "5% and above")).toHaveCount(2)

    // From the keyboard: the Off list is the panel's toggle and the URL's.
    const off = entry(page, "Off list")
    const toggle = page.getByRole("button", { name: /^Show Off list/ })
    await openTab(page, "Off list")
    await off.focus()
    await page.keyboard.press("Space")
    await expect(off).not.toBeChecked()
    await expect(off).toBeFocused()
    await expect(toggle).toHaveAttribute("aria-pressed", "false")
    await expect(page).toHaveURL(/offList=hide/)
    await expect(mapOf(page, "TRUE", 2, 0)).toBeVisible()
    await page.goBack()
    await expect(off).toBeChecked()
    await openTab(page, "Off list")
    await expect(toggle).toHaveAttribute("aria-pressed", "true")
    await page.goForward()
    await expect(off).not.toBeChecked()
    await toggle.click()
    await expect(off).toBeChecked()
    await toggle.click()
    await expect(off).not.toBeChecked()

    // All but the focus.
    await entry(page, "1% to 5%").click()
    await expect(
      page.getByText("The legend hides every node but TRUE")
    ).toBeVisible()
    await expect(mapOf(page, "TRUE", 0, 0).locator("[data-node]")).toHaveCount(
      1
    )
    await entry(page, "1% to 5%").click()
    await expect(
      page.getByText("The legend hides every node but TRUE")
    ).toHaveCount(0)

    // A search of what is hidden refocuses, and the filters stay.
    const agung = "PT AGUNG PERKASA INVESTINDO"
    await pick(
      page,
      agung,
      page.getByRole("option", { name: new RegExp(`^${agung}`) })
    )
    await expect(page).toHaveURL(/holder=/)
    await expect(
      page.getByRole("group", {
        name: new RegExp(`^Investor Harbor of ${agung}`),
      })
    ).toBeVisible()
    await expect(five).not.toBeChecked()
    // Until the page is left.
    await page.getByRole("link", { name: "Investor Tides" }).first().click()
    // The URL is another before the page is.
    await expect(
      page.getByRole("heading", { name: "Investor Tides", level: 1 })
    ).toBeVisible()
    await expect(five).toHaveCount(0)
    await page.goBack()
    await expect(five).toBeChecked()
    await expect(page).toHaveURL(/offList=hide/)
  })

  for (const [focus, width, height] of [
    ["TRUE", 1280, 720],
    ["BSDE", 1280, 720],
    ["BSDE", 1680, 1050],
    ["BSDE", 1440, 900],
    ["BSDE", 1024, 768],
    ["BSDE", 768, 1024],
  ] as const)
    test(`fits ${focus} clear of its legend at ${width} by ${height}, open as it starts and folded`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "reduce" })
      await page.setViewportSize({ width, height })
      await page.goto(`${INVESTOR_HARBOR}?stock=${focus}&day=2026-11-20`)
      const map = mapOf(page, focus)
      await expect(map).toBeVisible()
      const legend = page.getByRole("button", { name: "Legend" })
      await expect(legend).toHaveAttribute("aria-expanded", "true")
      for (const open of ["true", "false", "true"]) {
        await until(
          async () => {
            if ((await legend.getAttribute("aria-expanded")) !== open)
              await legend.click()
          },
          () =>
            expect(legend).toHaveAttribute("aria-expanded", open, {
              timeout: 1000,
            })
        )
        await expect.poll(() => underLegend(page, map.locator(DOTS))).toBe(0)
      }
    })

  test("reveals a node focused from the keyboard clear of its legend and its view's buttons", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" })
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE&day=2026-11-20`)
    const map = mapOf(page, "BSDE")
    await expect(map).toBeVisible()
    await atRest(map)
    await expect(page.getByRole("button", { name: "Legend" })).toHaveAttribute(
      "aria-expanded",
      "true"
    )
    // Into the map's bottom left, then its top left.
    await tabStop(map).focus()
    for (let zoom = 0; zoom < 6; zoom++) await page.keyboard.press("+")
    const seen = new Set<string | null>()
    for (const arrow of ["ArrowDown", "ArrowLeft", "ArrowUp"])
      for (let step = 0; step < 4; step++) {
        await page.keyboard.press(arrow)
        const focused = map.locator("[data-node]:focus")
        await expect(focused).toHaveCount(1)
        seen.add(await focused.getAttribute("data-node"))
        const dots = focused.locator("polygon, circle")
        expect(
          await underLegend(page, dots),
          `under the legend after ${arrow}`
        ).toBe(0)
        const [dot, over] = [
          await dots.first().boundingBox(),
          await page.getByRole("toolbar", { name: "Map view" }).boundingBox(),
        ]
        expect(
          dot?.y,
          `under the view's buttons after ${arrow}`
        ).toBeGreaterThan((over?.y ?? NaN) + (over?.height ?? NaN))
      }
    expect(seen.size).toBeGreaterThan(3)
  })

  test.describe("on a tablet", () => {
    test.use({ viewport: { width: 1366, height: 1024 }, hasTouch: true })

    test("wraps the ladder's rows, where no tooltip shows what is cut off", async ({
      page,
    }) => {
      await page.goto(`${INVESTOR_HARBOR}?stock=BSDE&day=2026-11-20`)
      await expect(mapOf(page, "BSDE", 7, 4, "1 other stock")).toBeVisible()
      const cut = page.locator("section ol > li [data-cut]")
      expect(await cut.count()).toBeGreaterThan(0)
      expect(
        await cut.evaluateAll((all) =>
          all.flatMap(({ scrollWidth, clientWidth, textContent }) =>
            scrollWidth > clientWidth ? [textContent] : []
          )
        )
      ).toEqual([])
    })
  })

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 360, height: 740 }, hasTouch: true })

    test("starts with its legend folded, and hides by a tap", async ({
      page,
    }) => {
      await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-11-20`)
      const map = mapOf(page, "TRUE", 4, 2)
      await expect(map).toBeVisible()
      const legend = page.getByRole("button", { name: "Legend" })
      await expect(legend).toHaveAttribute("aria-expanded", "false")
      await atRest(map)
      expect(await underLegend(page, map.locator(DOTS))).toBe(0)
      await expect(entry(page, "Local")).toHaveCount(0)
      await until(
        () => legend.tap(),
        () => expect(entry(page, "Local")).toBeVisible({ timeout: 1000 })
      )
      await entry(page, "1% to 5%").tap()
      await expect(entry(page, "1% to 5%")).not.toBeChecked()
      await expect(mapOf(page, "TRUE", 2, 2)).toBeVisible()
    })
  })

  test("opens no custodian from the map, its side panel or the search, and one from its URL", async ({
    page,
  }) => {
    const MIRAE = "MIRAE ASSET SEKURITAS INDONESIA"
    const heading = page.getByRole("heading", {
      name: `${MIRAE} Custodian · YP`,
    })
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-11-20`)
    // Both of TRUE's above-5% holders hold through Mirae, broker YP.
    await openTab(page, "Custodians")
    const custodians = page.getByRole("table", { name: "Custodians" })
    await expect(custodians.locator("tbody tr")).toHaveCount(1)
    await expect(custodians).toContainText(/YP\s*2\s*45,259,395\.84/)
    await expect(
      page.getByRole("list", { name: "Legend" }).getByText("Broker")
    ).toBeVisible()
    await expect(custodians.getByText(MIRAE)).toBeVisible()
    await expect(custodians.getByRole("link")).toHaveCount(0)
    // Its node shows its tooltip, and a click on it opens and selects
    // nothing.
    const node = mapOf(page, "TRUE").getByRole("img", {
      name: new RegExp(`^${MIRAE} · YP`),
    })
    // Drawn round a holder it holds for as that is hovered, or for all as
    // the legend shows its brokers.
    const broker = entry(page, "Broker")
    await expect(broker).not.toBeChecked()
    await expect(node).toHaveAttribute("opacity", "0")
    await broker.click()
    await expect(broker).toBeChecked()
    await expect(node).not.toHaveAttribute("opacity", "0")
    await node.hover()
    await expect(page.getByRole("tooltip")).toContainText(`${MIRAE} · YP`)
    await node.click()
    await node.dblclick()
    await expect(details(page)).toHaveCount(0)
    await expect(page).toHaveURL(/stock=TRUE/)
    await expect(page).not.toHaveURL(/custodian=/)
    await expect(
      mapOf(page, "TRUE").getByRole("button", { name: new RegExp(MIRAE) })
    ).toHaveCount(0)

    // A link to it still opens it.
    await page.goto(`${INVESTOR_HARBOR}?custodian=YP&day=2026-11-20`)
    await expect(heading).toBeVisible()
    // Its book: the two holders, and TRUE, with the lots held through it.
    await expect(
      page
        .getByRole("table", { name: "Holders through it" })
        .locator("tbody tr")
    ).toHaveCount(2)
    const stocks = page
      .getByRole("table", { name: "Stocks through it" })
      .locator("tbody tr")
    await expect(stocks).toHaveCount(1)
    await expect(stocks).toContainText(/TRUE.*2\s*45,259,395\.84/)
    await expect(
      page.getByRole("group", {
        name: `Investor Harbor of ${MIRAE}: 2 holders, in 1 stock. The side panel lists each.`,
      })
    ).toBeVisible()

    // Its stock refocuses the map; back and forward restore each focus.
    await stocks.getByRole("link", { name: "TRUE" }).click()
    await expect(page).toHaveURL(
      /\/investor-harbor\?(?=.*stock=TRUE)(?=.*day=2026-11-20)/
    )
    await expect(page).not.toHaveURL(/custodian=/)
    await page.goBack()
    await expect(page).toHaveURL(/custodian=YP/)
    await expect(heading).toBeVisible()
    await page.goForward()
    await expect(page).toHaveURL(/stock=TRUE/)

    // The search lists no custodian, by its broker code or its name.
    await page.goto(`${INVESTOR_HARBOR}?stock=ASRI`)
    await until(
      () => search(page).fill("bsde"),
      () =>
        expect(page.getByRole("option", { name: /^BSDE/ })).toBeVisible({
          timeout: 1000,
        })
    )
    for (const query of ["yp", MIRAE]) {
      await search(page).fill(query)
      await expect(page.getByRole("option", { name: /^BSDE/ })).toHaveCount(0)
      await expect(page.getByRole("option", { name: /Custodian/ })).toHaveCount(
        0
      )
    }

    // Naming a custodian and a stock names neither.
    await page.goto(`${INVESTOR_HARBOR}?custodian=YP&stock=TRUE`)
    await expect(
      page.getByRole("heading", { name: "Most ≥1% holders" })
    ).toBeVisible()
  })

  test("shows an empty state for a code no report lists", async ({ page }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=ZZZZ`)
    await expect(page.getByText(/^No holders of ZZZZ on /)).toBeVisible()
    await expect(page.getByRole("table")).toHaveCount(0)
  })

  // apinrdw/kumora#835. The register reports are support/parsed-holdings.ts's.
  const OWNERS = { name: "Ultimate beneficial owners", exact: true } as const
  const ownersList = (page: Page) => page.getByRole("list", OWNERS)
  const owners = (page: Page) => ownersList(page).getByRole("listitem")
  const onMap = (page: Page) =>
    page.getByRole("button", {
      name: /^Show on map ?: ultimate beneficial owners$/,
    })
  const AADI = `${INVESTOR_HARBOR}?stock=AADI&day=2026-11-20`
  const AADI_OWNED =
    "Investor Harbor of AADI: 10 holders, 1 other stock a hop beyond, 9 ultimate beneficial owners with no stake on it. The side panel lists each."
  const AADI_HIDDEN =
    "Investor Harbor of AADI: 10 holders. The side panel lists each."

  test("draws a stock's ultimate beneficial owners, and lists each in the side panel", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(AADI)
    const map = page.getByRole("group", { name: AADI_OWNED })
    await expect(map).toBeVisible()
    await expect(
      band(page, "1% to 5%").filter({ hasText: "EDWIN SOERYADJAYA" })
    ).toContainText(/3\.52%.*Ultimate beneficial owner/)
    await openTab(page, "Owners")
    const region = page.getByRole("region", OWNERS)
    await expect(region).toContainText(
      "Oct 2026's register report, published 10 Nov 2026"
    )
    await expect(
      region.getByRole("link", { name: "PDF on IDX's site" })
    ).toHaveAttribute(
      "href",
      "https://www.idx.id/StaticData/e2e/aadi-20261110101500.pdf"
    )
    await expect(owners(page)).toHaveCount(11)
    await expect(owners(page).nth(1)).toHaveText(
      /^Edna Thohir\s*Through PT Adaro Strategic Investments, which holds 41,096\s%\s*Through PT Alamtri Resources, which holds 15,372\s%\s*Through PT Trinugraha Thohir, which holds 1,156\s%$/
    )
    // No address of the PDFs.
    await expect(page.getByText("CONTOH")).toHaveCount(0)
    // No holder, a node of its own; a holder, its node with a mark.
    await expect(nodeOf(map, /^Meity Subianto, Ultimate/)).toHaveCount(1)
    await expect(map.locator("[data-mark]")).toHaveCount(2)
    // EMAS, by Edwin Soeryadjaya.
    await expect(
      page.getByRole("list", {
        name: "Other stocks of its ultimate beneficial owners",
      })
    ).toContainText(/EMAS.*Edwin Soeryadjaya.*which holds 64,868\s%/)
    await expect(
      page.getByRole("list", { name: "Legend" }).getByRole("listitem")
    ).toHaveText([
      "Stock",
      "1% to 5%",
      "Ultimate beneficial owner",
      "Local",
      "Foreign",
    ])
  })

  test("hides the ultimate beneficial owners on the map by the panel's toggle and the legend, kept in the URL", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(AADI)
    const shown = page.getByRole("group", { name: AADI_OWNED })
    const hidden = page.getByRole("group", { name: AADI_HIDDEN })
    await expect(shown).toBeVisible()
    await openTab(page, "Owners")
    await expect(onMap(page)).toHaveAttribute("aria-pressed", "true")
    await until(
      () => onMap(page).click(),
      () => expect(hidden).toBeVisible({ timeout: 1000 })
    )
    await expect(page).toHaveURL(/owners=hide/)
    await expect(onMap(page)).toHaveAttribute("aria-pressed", "false")
    const legend = entry(page, "Ultimate beneficial owner")
    await expect(legend).not.toBeChecked()
    await expect(hidden.locator("[data-mark]")).toHaveCount(0)
    await expect(nodeOf(hidden, /EDWIN SOERYADJAYA/)).toHaveCount(1)
    await expect(nodeOf(hidden, /ultimate beneficial owner/)).toHaveCount(0)
    // The panel lists each all the same.
    await expect(owners(page)).toHaveCount(11)
    await page.goBack()
    await expect(shown).toBeVisible()
    await expect(onMap(page)).toHaveAttribute("aria-pressed", "true")

    // From the keyboard, by the legend.
    await legend.focus()
    await page.keyboard.press("Space")
    await expect(legend).not.toBeChecked()
    await expect(legend).toBeFocused()
    await expect(hidden).toBeVisible()
    await page.keyboard.press("Space")
    await expect(shown).toBeVisible()
    await expect(page).not.toHaveURL(/owners=/)

    // The URL alone hides them, beside the Off list's, and a refocus and a day
    // keep it.
    await page.goto(`${AADI}&owners=hide&offList=hide`)
    await expect(hidden).toBeVisible()
    await openTab(page, "Owners")
    await until(
      () =>
        owners(page)
          .getByRole("link", { name: /^Edwin Soeryadjaya/ })
          .click(),
      () => expect(page).toHaveURL(/holder=EDWIN/, { timeout: 1000 })
    )
    await expect(page).toHaveURL(/(?=.*owners=hide)(?=.*offList=hide)/)
    const edwin = (reports: string) =>
      page.getByRole("group", {
        name: `Investor Harbor of EDWIN SOERYADJAYA: 1 stock, 9 other holders a hop beyond${reports}. The side panel lists each.`,
      })
    await expect(edwin("")).toBeVisible()
    // EMAS, which only reports them, with their mark.
    await expect(edwin("").locator("[data-mark]")).toHaveCount(0)
    await openTab(page, "Owners")
    await expect(
      page.getByRole("list", { name: "Ultimate beneficial owner of" })
    ).toContainText("EMAS")
    await onMap(page).click()
    await expect(
      edwin(", 1 stock that reports it as an ultimate beneficial owner")
    ).toBeVisible()
    await expect(page).not.toHaveURL(/owners=/)
  })

  test("leaves the map of an owner who holds nothing whole with the owners hidden", async ({
    page,
  }) => {
    await page.goto(
      `${INVESTOR_HARBOR}?holder=MEITY+SUBIANTO&day=2026-11-20&owners=hide`
    )
    await expect(
      page.getByRole("group", {
        name: "Investor Harbor of Meity Subianto: 0 stocks, 1 stock that reports it as an ultimate beneficial owner. The side panel lists each.",
      })
    ).toBeVisible()
    await expect(onMap(page)).toHaveCount(0)
  })

  test("hides the owners from the keyboard, and focuses one with Enter in the side panel", async ({
    page,
  }) => {
    await page.goto(`${AADI}&owners=hide`)
    await expect(page.getByRole("group", { name: AADI_HIDDEN })).toBeVisible()
    await openTab(page, "Owners")
    await until(
      async () => {
        await onMap(page).focus()
        await page.keyboard.press("Space")
      },
      () => expect(page).not.toHaveURL(/owners=/, { timeout: 1000 })
    )
    await expect(page.getByRole("group", { name: AADI_OWNED })).toBeVisible()
    await expect(onMap(page)).toBeFocused()
    // Past the PDF's link, each owner is the next tab stop.
    await page.keyboard.press("Tab")
    const links = ownersList(page).getByRole("link")
    await expect(links).toHaveCount(11)
    for (const link of await links.all()) {
      await page.keyboard.press("Tab")
      await expect(link).toBeFocused()
    }
    await page.keyboard.press("Shift+Tab")
    await page.keyboard.press("Enter")
    await expect(page).toHaveURL(/holder=ARMEILIA(%20|\+)SUBIANTO/)
    await expect(
      page.getByRole("heading", {
        name: "Armeilia Widayanti Subianto Ultimate beneficial owner",
      })
    ).toBeVisible()
  })

  test("searches ultimate beneficial owners, and focuses one and its stocks", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-11-20`)
    await pick(
      page,
      "meity",
      page.getByRole("option", {
        name: /^Meity Subianto\s*Ultimate beneficial owner$/,
      })
    )
    await expect(page).toHaveURL(/holder=MEITY(%20|\+)SUBIANTO/)
    await expect(page).toHaveURL(/day=2026-11-20/)
    await expect(
      page.getByRole("heading", {
        name: "Meity Subianto Ultimate beneficial owner",
      })
    ).toBeVisible()
    await expect(
      page.getByText("No stock held at 1% or more on 20 Nov 2026.")
    ).toBeVisible()
    await openTab(page, "Owners")
    const of = page.getByRole("list", { name: "Ultimate beneficial owner of" })
    await expect(of.getByRole("listitem")).toHaveCount(1)
    await of.getByRole("link", { name: "AADI", exact: true }).click()
    await expect(page).toHaveURL(/stock=AADI/)
    await expect(page.getByRole("group", { name: AADI_OWNED })).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(/holder=MEITY/)

    // One who is a holder too, apart from what they hold.
    await pick(
      page,
      "edwin",
      page.getByRole("option", {
        name: /^EDWIN SOERYADJAYA\s*Holder · ultimate beneficial owner$/,
      })
    )
    await expect(
      page.getByRole("heading", {
        name: "EDWIN SOERYADJAYA Holder · ultimate beneficial owner",
      })
    ).toBeVisible()
    await expect(band(page, "1% to 5%")).toHaveCount(1)
    await openTab(page, "Owners")
    await expect(of.getByRole("listitem")).toHaveCount(2)

    // A one-word name is its stock's alone.
    await pick(
      page,
      "rudy",
      page.getByRole("option", {
        name: /^Rudy\s*Ultimate beneficial owner of CPGT$/,
      })
    )
    await expect(page).toHaveURL(/(?=.*holder=RUDY)(?=.*of=CPGT)/)
    await expect(
      page.getByRole("heading", {
        name: "Rudy Ultimate beneficial owner of CPGT",
      })
    ).toBeVisible()
    await openTab(page, "Owners")
    await expect(of.getByRole("listitem")).toHaveCount(1)
    await expect(of).toContainText("CPGT")
  })

  test("picks the register report by the as-of day", async ({ page }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=NSSS&day=2026-11-19`)
    await openTab(page, "Owners")
    const region = page.getByRole("region", OWNERS)
    await expect(region).toContainText("published 10 Nov 2026")
    await expect(owners(page)).toHaveText([/^Rudy\s*Directly: 30,31\s%$/])
    // Its one-word owner's link names the stock.
    await expect(
      owners(page).getByRole("link", { name: "Rudy" })
    ).toHaveAttribute("href", /(?=.*holder=RUDY)(?=.*of=NSSS)/)
    // Its correction, from its own publish day on.
    await page.goto(`${INVESTOR_HARBOR}?stock=NSSS&day=2026-11-20`)
    await openTab(page, "Owners")
    await expect(region).toContainText("published 20 Nov 2026")
    await expect(owners(page)).toHaveText([
      /^Budi Contoh\s*Directly: 30,31\s%$/,
    ])

    await page.goto(`${INVESTOR_HARBOR}?stock=AADI&day=2026-06-25`)
    await openTab(page, "Owners")
    await expect(region).toContainText(
      "No register report of AADI is parsed on or before 25 Jun 2026"
    )
    await expect(owners(page)).toHaveCount(0)
    await expect(onMap(page)).toHaveCount(0)
  })

  test("says why a stock has no ultimate beneficial owner, and lists the rows not drawn", async ({
    page,
  }) => {
    const region = page.getByRole("region", OWNERS)
    for (const [stock, text] of [
      ["TRUE", "No register report of TRUE is parsed on or before 20 Nov 2026"],
      ["BTEL", "The register report's table is empty"],
      ["RALS", "register report, published 10 Nov 2026, couldn't be read"],
    ]) {
      await page.goto(`${INVESTOR_HARBOR}?stock=${stock}&day=2026-11-20`)
      await openTab(page, "Owners")
      await expect(region).toContainText(text ?? "")
      await expect(onMap(page)).toHaveCount(0)
    }
    await page.goto(`${INVESTOR_HARBOR}?stock=NRCA&day=2026-11-20`)
    await openTab(page, "Owners")
    await expect(
      page.getByRole("list", { name: "Rows not drawn" }).getByRole("listitem")
    ).toHaveText([
      /^Masyarakat \(Pemegang Saham dari PT Surya Semesta Internusa Tbk\)\s*Through a holder it doesn't name: no readable percentage$/,
    ])
    await page.goto(`${INVESTOR_HARBOR}?stock=AMMN&day=2026-11-20`)
    await openTab(page, "Owners")
    await expect(owners(page)).toHaveText([
      /^AGOES PROJOSASMITO\s*Directly: no readable percentage$/,
    ])
    await expect(page.getByText("289")).toHaveCount(0)
  })

  test("shows a signed-out visitor none of it, nor its server's reply", async ({
    page,
    browser,
  }) => {
    // What a member's refocus onto AADI asks the server.
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-11-20`)
    const answered = page.waitForResponse(
      async (response) =>
        response.request().resourceType() === "fetch" &&
        response.url().startsWith(DASHBOARD) &&
        (await response.text().catch(() => "")).includes("MEITY SUBIANTO") &&
        (await response.text()).includes("41,096")
    )
    await pick(page, "aadi", page.getByRole("option", { name: /^AADI/ }))
    const request = (await answered).request()
    const headers = { ...(await request.allHeaders()) }
    for (const name of Object.keys(headers))
      if (name.startsWith(":") || name === "cookie") delete headers[name]

    const context = await newClientContext(browser, {
      context: { storageState: { cookies: [], origins: [] } },
    })
    // The same request answers the member's own session.
    const member = await page.request.get(request.url(), { headers })
    expect(await member.text()).toMatch(/meity/i)
    const replayed = await context.request.get(request.url(), { headers })
    expect(await replayed.text()).not.toMatch(/meity|41,096/i)
    expect((await context.request.get(AADI)).url()).toContain("/sign-in")
    const visitor = await context.newPage()
    for (const url of [
      AADI,
      `${INVESTOR_HARBOR}?holder=MEITY+SUBIANTO`,
      `${INVESTOR_HARBOR}?holder=RUDY&of=CPGT`,
    ]) {
      await visitor.goto(url)
      await expect(visitor).toHaveURL(/\/sign-in/)
      await expect(visitor.getByText("Ultimate beneficial")).toHaveCount(0)
    }
  })

  test("values stakes at the as-of day's close, the day named once", async ({
    page,
  }) => {
    // A holder of several stocks, one of them untraded that day.
    seedCloses("2026-11-20", { TRUE: 150, BSDE: 1_000 })
    await page.setViewportSize({ width: 1280, height: 800 })
    const closeOf = page.getByText("Values are at the close of 20 Nov 2026.")
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-11-20`)
    const map = mapOf(page, "TRUE", 4, 2)
    await expect(map).toBeVisible()
    await expect(closeOf).toHaveCount(1)
    await expect(band(page, "5% and above").first()).toContainText(
      /4\sB\sshares · Rp600\sB/
    )
    // The month's shares at the same day's close.
    await expect(band(page, "1% to 5%").first()).toContainText(
      /205\.59\sM\sshares · Rp30\.84\sB/
    )
    await expect(
      nodeOf(map, /52\.83% of TRUE · Rp600 B, Local · Corporate/)
    ).toHaveCount(1)

    await page.goto(
      `${INVESTOR_HARBOR}?holder=${encodeURIComponent("DJS HARI JAMINAN KETENAGAKERJAAN PROGRAM TUA")}&day=2026-11-20`
    )
    await expect(closeOf).toHaveCount(1)
    await expect(tile(page, "1% to 5%")).toContainText(
      /Rp\S+ [BM]\s*2 stocks, 1 without a close/
    )
    await expect(band(page, "1% to 5%").nth(0)).toContainText(
      /BSDE.*shares · Rp/
    )
    await expect(band(page, "1% to 5%").nth(1)).toContainText(/TLKM.*shares$/)

    // A day not built: no values, and no other day's close. 25 Jun, since
    // the Investor Tides spec seeds 19 Nov's closes into the same database.
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-06-25`)
    await expect(mapOf(page, "TRUE")).toBeVisible()
    await expect(page.getByText(/at the close of/)).toHaveCount(0)
    await expect(page.getByText(/Rp\d/)).toHaveCount(0)
  })
})
