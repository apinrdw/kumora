import type { Locator, Page } from "@playwright/test"

import { expect, newClientContext, test } from "../support/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { seedCloses } from "../support/broker-totals"
import { seedCorporateActions } from "../support/corporate-actions"

const INVESTOR_HARBOR = `${DASHBOARD}/investor-harbor`

const search = (page: Page) => page.getByRole("combobox", { name: "Focus" })

// The header's chips of the bands' as-of day and month.
const asOf = (page: Page) =>
  page.getByRole("list", { name: "As of" }).getByRole("listitem")

// The Holders section's rows (a holder's "Stocks it holds"), ranked by
// stake, a stock's Under 1% last. Its own rows, not their account lines.
const holderRows = (page: Page) =>
  page
    .getByRole("list", { name: /^(Holders|Stocks it holds)$/ })
    .locator(":scope > li")

// Those of a band, in their rank: the above-5% holders' carry its tag, the
// 1% to 5% band's none.
const band = (page: Page, name: "5% and above" | "1% to 5%") =>
  name === "5% and above"
    ? holderRows(page).filter({ hasText: "5% and above" })
    : holderRows(page).filter({
        hasNotText:
          /5% and above|Under 1%|Not broken down below 5%|Rest not known/,
      })

// A figure of the Holdings summary that leads the side panel.
const summaryFigure = (page: Page, name: "Value held" | "Stocks") =>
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

// A chip of the map's chip bar, by its label, whatever count follows it.
const entry = (page: Page, name: string) =>
  page
    .getByRole("list", { name: "Filters" })
    .getByRole("button", { name: new RegExp(`^${name}( \\d+)?$`) })

// The dots shown, not those drawn only round the node emphasised.
const DOTS = '[data-node]:not([opacity="0"]) :is(polygon, circle)'

// How many of `dots` reach up under the chip bar, which is above the map.
async function underChipBar(page: Page, dots: Locator) {
  const bottom = await page
    .getByRole("list", { name: "Filters" })
    .locator("..")
    .evaluate((el) => el.getBoundingClientRect().bottom)
  return dots.evaluateAll(
    (all, edge) =>
      all.filter((dot) => dot.getBoundingClientRect().top < edge).length,
    bottom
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

// In order, on the config's one worker for this spec: the last two tests
// seed closes, the last a split too, and the maps before them show no values.
// Not serial, so CI's shards can split it.
// Decision: tests, not files, run in parallel; a sequence is one group or has one worker
// (apps/e2e/docs/adr/0002-tests-not-files-are-the-unit-of-parallelism.md)
test.describe("Investor Harbor", () => {
  test.use({ storageState: MEMBER.storageState })

  test("opens from its former path, search kept but a day", async ({
    page,
  }) => {
    await page.goto(`${DASHBOARD}/holder-map?stock=TRUE&day=2026-11-20`)
    await expect(page).toHaveURL(`${INVESTOR_HARBOR}?stock=TRUE`)
    // The URL holds on an error page too.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("TRUE")
  })

  test("opens BBCA's map from the nav and from the bare URL", async ({
    page,
  }) => {
    await page.goto(`${DASHBOARD}/account`)
    await page.getByRole("link", { name: "Investor Harbor" }).first().click()
    await expect(page).toHaveURL(`${INVESTOR_HARBOR}?stock=BBCA`)
    await expect(page).toHaveTitle("Investor Harbor · KUMORA Terminal")
    // The parsed fixtures list no BBCA holder.
    await expect(page.getByText(/^No holders of BBCA on /)).toBeVisible()
    await expect(
      page.getByRole("heading", { name: "Most ≥1% holders" })
    ).toHaveCount(0)
    await page.goBack()
    await expect(page).toHaveURL(`${DASHBOARD}/account`)
    // The bare URL is replaced, not kept behind it.
    await page.goto(INVESTOR_HARBOR)
    await expect(page).toHaveURL(`${INVESTOR_HARBOR}?stock=BBCA`)
    await page.goBack()
    await expect(page).toHaveURL(`${DASHBOARD}/account`)
  })

  test("searches a stock and lists its two bands", async ({ page }) => {
    await page.goto(`${INVESTOR_HARBOR}`)
    await pick(page, "triniti", page.getByRole("option", { name: /^TRUE/ }))
    await expect(page).toHaveURL(/\/investor-harbor\?(?=.*stock=TRUE)/)
    await expect(
      page.getByRole("heading", { name: /^TRUE TRINITI DINAMIK/ })
    ).toBeVisible()
    // The header: its code at title size, its bands' as-of chips, and its
    // own page beside the search.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("TRUE")
    await expect(asOf(page)).toHaveText([
      "5% and above · 20 Nov 2026",
      "1% to 5% · Oct 2026",
    ])
    await expect(
      page.getByRole("link", { name: "Open stock page" })
    ).toHaveAttribute("href", /\/stocks\/TRUE$/)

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
    // The Control bar leads: both above-5% holders, the rest of the 1% to
    // 5% band, then Under 1%, summing to 100%.
    await expect(
      page.getByRole("list", { name: "Segments" }).getByRole("listitem")
    ).toHaveText([
      "PT AGUNG PERKASA INVESTINDO 52.83%",
      "PT PERINTIS TRINITI PROPERTI TBK 6.95%",
      "Rest of the 1% to 5% band, 2 holders 4.14%",
      "Under 1% 36.08%",
    ])
    await expect(
      page.getByText(
        "Largest holder PT AGUNG PERKASA INVESTINDO 52.83%. No register report by 20 Nov 2026 names its ultimate beneficial owner."
      )
    ).toBeVisible()
  })

  test("lists each above-5% holder's securities accounts under its row, and none under the others", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
    await expect(mapOf(page, "TRUE")).toBeVisible()
    // Both of TRUE's above-5% holders hold it through Mirae, broker YP: its
    // code in a chip, its name, its shares, and no word for its kind.
    const accounts = holderRows(page).getByRole("list", {
      name: "Securities accounts",
    })
    await expect(accounts).toHaveCount(2)
    for (const holder of [0, 1])
      await expect(
        band(page, "5% and above")
          .nth(holder)
          .getByRole("list", { name: "Securities accounts" })
          .getByRole("listitem")
      ).toHaveText([
        /^YP\s*MIRAE ASSET SEKURITAS INDONESIA\s*[\d.]+ [BMK] shares$/,
      ])
    await expect(
      band(page, "1% to 5%").getByRole("list", { name: "Securities accounts" })
    ).toHaveCount(0)
    await expect(
      page.getByRole("list", { name: "Holders", exact: true })
    ).not.toContainText(/Broker|Custodian bank/)
  })

  test("ranks a stock's holders in one list, tags only the above-5% ones, and ends in Under 1%", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
    await expect(mapOf(page, "TRUE", 4, 2)).toBeVisible()
    await expect(
      page
        .getByRole("region", { name: "Holders" })
        .getByText("4 holders at 1% or more")
    ).toBeVisible()
    await expect(holderRows(page)).toHaveText([
      /^52\.83%\s*PT AGUNG PERKASA INVESTINDO\s*5% and above.*Local · Corporate · in \d+ stocks? · [\d.]+\s[BM]\sshares ·\s*Unchanged\s*YP\s*MIRAE ASSET SEKURITAS INDONESIA\s*4 B shares$/,
      /^6\.95%\s*PT PERINTIS TRINITI PROPERTI TBK\s*5% and above.*Local · Corporate · .*Down/,
      /^2\.72%\s*VALTOS GLOBALINDO PT\s*Local · Type unknown · /,
      /^1\.42%\s*VINCENT YO\s*Local · Individual · /,
      /^36\.08%\s*Under 1%\s*What no ≥1% holder holds\. The reports list no one in it\.$/,
    ])
    // A row's name selects its holder, whose details take the panel.
    await until(
      () =>
        holderRows(page)
          .nth(2)
          .getByRole("button", { name: "VALTOS GLOBALINDO PT" })
          .click(),
      () => expect(details(page)).toBeVisible({ timeout: 1000 })
    )
  })

  test("ranks a holder's stocks in the same rows, with no Under 1%", async ({
    page,
  }) => {
    await page.goto(
      `${INVESTOR_HARBOR}?holder=${encodeURIComponent("DJS HARI JAMINAN KETENAGAKERJAAN PROGRAM TUA")}`
    )
    await expect(holderRows(page)).toHaveText([
      /^2\.70%\s*BSDE\s*BUMI SERPONG DAMAI Tbk\s*.*shares ·\s*\S/,
      /^2\.40%\s*TLKM\s*TELKOM INDONESIA \(PERSERO\) Tbk\s*.*shares ·\s*\S/,
    ])
  })

  test("draws the focus and its holders as a map under its chip bar", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
    // One node per holder the side panel lists.
    const map = mapOf(page, "TRUE", 4, 2)
    await expect(map).toBeVisible()
    await expect(
      page.getByRole("list", { name: "Filters" }).getByRole("listitem")
    ).toHaveText([
      "5% and above",
      "1% to 5%",
      // Mirae, the custodian of both its above-5% holders.
      "Broker",
      "Off list 2",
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
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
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

  test("lays the side panel in one column 480 to 720 px wide, and a second from 2560 px, under one bar, nothing scrolling the page", async ({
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
    // The left edges of the first column's holder moves and the Off list.
    const lefts = async () =>
      Promise.all(
        [
          panel.getByRole("heading", { name: "Holder moves" }),
          panel.getByRole("heading", { name: "Off list" }),
        ].map(async (heading) =>
          Math.round((await heading.boundingBox())?.x ?? NaN)
        )
      )

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(`${INVESTOR_HARBOR}?stock=FLMC`)
    await expect(mapOf(page, "FLMC")).toBeVisible()
    const size = await sizeOf(row)

    for (const [width, height, side, columns] of [
      [1440, 900, 480, 1],
      [1920, 1080, 634, 1],
      [2400, 1350, 720, 1],
      [2560, 1440, 1440, 2],
      [5120, 2160, 1440, 2],
    ] as const) {
      await page.setViewportSize({ width, height })
      await page.goto(`${INVESTOR_HARBOR}?stock=FLMC`)
      const map = mapOf(page, "FLMC")
      await expect(map).toBeVisible()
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
      const [moves, offList] = await lefts()
      if (columns === 2) expect(offList).toBeGreaterThan((moves ?? NaN) + 300)
      else expect(offList).toBe(moves)
      expect(await sizeOf(row)).toBe(size)
      expect(await overflow()).toEqual([0, 0])
    }
  })

  test("keeps the side panel's place on the Off list toggle and starts it at the top on a refocus", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 600 })
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
    await expect(mapOf(page, "BSDE", 7, 4, "1 other stock")).toBeVisible()
    const panel = page.locator("[data-scroll-restoration-id]")
    const place = () => panel.evaluate((el) => el.scrollTop)
    // The chip bar's, as the panel's is in the Off list's tab. Clicked where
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

  // A name cut off at a narrower panel shows whole in its tooltip: the side
  // panel's component tests ("show the name a row cuts off whole").
  test("lists each holding in a ranked row, every name whole beside the map and wrapped on a phone", async ({
    page,
  }) => {
    const rows = holderRows(page)
    const cut = () =>
      rows
        .locator("[data-cut]")
        .evaluateAll((all) =>
          all.flatMap(({ scrollWidth, clientWidth, textContent }) =>
            scrollWidth > clientWidth ? [textContent] : []
          )
        )
    const overflowing = () =>
      rows.evaluateAll((all) =>
        all.filter(({ scrollWidth, clientWidth }) => scrollWidth > clientWidth)
      )
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
    await expect(mapOf(page, "BSDE", 7, 4, "1 other stock")).toBeVisible()
    // Its 7 holders, then Under 1%.
    await expect(rows).toHaveCount(8)
    expect(await cut()).toEqual([])
    expect(await overflowing()).toEqual([])

    await page.setViewportSize({ width: 360, height: 740 })
    await expect(mapOf(page, "BSDE", 7, 4, "1 other stock")).toBeVisible()
    expect(await cut()).toEqual([])
    expect(await overflowing()).toEqual([])
  })

  test("emphasises a row's node, and marks a node's row, without scrolling the panel", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 480 })
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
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
    // Out of the panel, to the header's link: not back to the map, whose
    // tab stop is a node of its own to emphasise.
    await page.getByRole("link", { name: "Open stock page" }).focus()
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

  test("leads the overview with its figures, then its sections in order", async ({
    page,
  }) => {
    const panel = page.locator("[data-scroll-restoration-id]")
    const sections = panel.getByRole("heading", { level: 3 })
    const ORDER = [
      "Control bar",
      "Holders",
      "Ultimate beneficial owners",
      "Holder moves",
      "Off list",
    ]
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
    await expect(mapOf(page, "TRUE", 4, 2)).toBeVisible()
    await expect(sections).toHaveText(ORDER)
    await expect(page.getByRole("tablist")).toHaveCount(0)
    // Perintis is down on 19 Nov.
    const moves = page
      .getByRole("list", { name: "Holder moves" })
      .getByRole("listitem")
    await expect(moves.first()).toContainText(
      /Down\s*PT PERINTIS TRINITI PROPERTI TBK\s*—\s*▼\s*0\.77%.* lots · now 6\.95%/
    )
    await expect(
      page.getByRole("list", { name: "Off list holders" })
    ).toBeVisible()
    await expect(
      page.getByText(
        "No register report of TRUE is parsed on or before 20 Nov 2026"
      )
    ).toBeVisible()
    // A row selects its node, its details in the panel's place, and the
    // overview comes back with its sections.
    await until(
      () => rowOf(page, "PT PERINTIS TRINITI PROPERTI TBK").first().click(),
      () => expect(details(page)).toBeVisible({ timeout: 1000 })
    )
    await expect(details(page)).toHaveText("PT PERINTIS TRINITI PROPERTI TBK")
    await expect(
      mapOf(page, "TRUE").getByRole("button", { name: /^PT PERINTIS/ })
    ).toHaveAttribute("aria-current", "true")
    await expect(
      page.getByRole("list", { name: "Securities accounts" })
    ).toContainText(/YP\s*MIRAE ASSET SEKURITAS INDONESIA/)
    await page.keyboard.press("Escape")
    await expect(details(page)).toHaveCount(0)
    await expect(sections).toHaveText(ORDER)
  })

  test("focuses the search on /, which the shell's stock search keeps elsewhere", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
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
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
    const map = mapOf(page, "TRUE", 4, 2)
    await expect(map).toBeVisible()
    await until(
      async () => {
        await search(page).focus()
        await page.keyboard.press("Tab")
      },
      () =>
        expect(page.getByRole("link", { name: "Open stock page" })).toBeFocused(
          { timeout: 1000 }
        )
    )
    await page.keyboard.press("Tab")
    await expect(entry(page, "5% and above")).toBeFocused()
    for (const name of ["1% to 5%", "Broker", "Off list", "Local"]) {
      await page.keyboard.press("Tab")
      await expect(entry(page, name)).toBeFocused()
    }
    // The view's buttons, one tab stop at the chip bar's end.
    await page.keyboard.press("Tab")
    await expect(page.getByRole("button", { name: "Zoom out" })).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(tabStop(map)).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(
      page.locator("[data-scroll-restoration-id] :focus")
    ).toHaveCount(1)
  })

  test("picks a search match with Enter, and steps the view buttons with the arrows", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}`)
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
    await expect(view.getByRole("button", { name: "Zoom out" })).toBeEnabled()
    await view.getByRole("button", { name: "Zoom out" }).focus()
    await page.keyboard.press("ArrowRight")
    await expect(view.getByRole("button", { name: "Zoom in" })).toBeFocused()
    await page.keyboard.press("End")
    await expect(
      view.getByRole("button", { name: "Fit to view" })
    ).toBeFocused()
  })

  test("lists the search's matches right under it, and its message has room only when none matches", async ({
    page,
  }) => {
    await page.goto(INVESTOR_HARBOR)
    const first = page.getByRole("option").first()
    await until(
      async () => {
        await search(page).blur()
        await search(page).fill("TRUE")
      },
      () => expect(first).toHaveText(/^TRUE/, { timeout: 1000 })
    )
    const field = (await search(page).boundingBox())!
    expect(
      (await first.boundingBox())!.y - (field.y + field.height)
    ).toBeLessThan(12)

    await search(page).fill("no such holder")
    await expect(
      page.getByText("No stock, holder or ultimate beneficial owner matches.")
    ).toHaveCSS("padding", "6px 12px")
  })

  test("refocuses from the search, and back and forward restore each focus", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=FLMC`)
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
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
    // Perintis is down on 19 Nov; Agung holds as it did.
    await expect(band(page, "5% and above").nth(0)).toContainText("Unchanged")
    await expect(band(page, "5% and above").nth(1)).toContainText(
      /Down\s*▼ 0\.77% down\s*▼ [\d,]+ down lots/
    )

    // Panca left Sep's ≥1% list and Djoni Aug's.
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
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&offList=hide`)
    await expect(mapOf(page, "TRUE", 4, 0)).toBeVisible()
    await expect(toggle).toHaveAttribute("aria-pressed", "false")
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

    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
    const toggle = page.getByRole("button", { name: /^Show Off list/ })
    await expect(mapOf(page, "TRUE", 4, 2)).toBeVisible()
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
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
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
    await expect(page).toHaveURL(/\/investor-harbor\?(?=.*stock=TLKM)/)

    // A holder focus lists each stock's other holders: BSDE's six and
    // TLKM's four.
    await page.goto(
      `${INVESTOR_HARBOR}?holder=${encodeURIComponent("DJS HARI JAMINAN KETENAGAKERJAAN PROGRAM TUA")}`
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
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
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
    await expect(page).toHaveURL(/\/investor-harbor\?(?=.*stock=TLKM)/)
    // TRUE isn't on TLKM's map: picking it refocuses.
    await pick(page, "TRUE", page.getByRole("option", { name: /^TRUE/ }))
    await expect(page).toHaveURL(/stock=TRUE/)
  })

  test("opens a link naming another day on the latest, its focus and filters kept, in place", async ({
    page,
  }) => {
    await page.goto(`${DASHBOARD}/account`)
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE&day=2026-06-25&offList=hide`)
    await expect(page).toHaveURL(`${INVESTOR_HARBOR}?stock=TRUE&offList=hide`)
    await expect(asOf(page)).toHaveText([
      "5% and above · 20 Nov 2026",
      "1% to 5% · Oct 2026",
    ])
    await expect(band(page, "5% and above")).toHaveCount(2)
    // No date picker, nor its steps.
    await expect(
      page.getByRole("combobox", { name: "Trading day" })
    ).toHaveCount(0)
    await expect(
      page.getByRole("button", { name: /trading day$/ })
    ).toHaveCount(0)
    // The link's own entry is replaced, not kept behind the latest's.
    await page.goBack()
    await expect(page).toHaveURL(`${DASHBOARD}/account`)
  })

  test("opens from the stock page's Major holders and Daily holders", async ({
    page,
  }) => {
    for (const panel of ["Major holders", "Daily holders"]) {
      await page.goto(`${DASHBOARD}/stocks/TRUE?tab=holdings`)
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

  test("opens from an Investor Tides row on the latest day, a Daily row's too", async ({
    page,
  }) => {
    const mapLink = (code: string) =>
      page
        .getByRole("table", { name: "Investor Tides" })
        .getByRole("link", { name: `Investor Harbor of ${code}` })
        .first()

    await page.goto(`${DASHBOARD}/investor-tides?day=2026-11-19`)
    await mapLink("ENRG").click()
    await expect(page).toHaveURL(/\/investor-harbor\?stock=ENRG$/)
    await expect(asOf(page).first()).toHaveText("5% and above · 20 Nov 2026")

    // A Monthly row's month isn't a trading day: the newest.
    await page.goto(`${DASHBOARD}/investor-tides?kind=monthly&month=2026-09`)
    await mapLink("TLKM").click()
    await expect(page).toHaveURL(/\/investor-harbor\?stock=TLKM$/)
    await expect(page.getByRole("heading", { name: /^TLKM / })).toBeVisible()
  })

  test("focuses a holder through the search, its stocks and their other holders drawn", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}`)
    await pick(
      page,
      "jaminan hari",
      page.getByRole("option", { name: new RegExp(`^${BPJS}\\s*Holder`) })
    )
    await expect(page).toHaveURL(BPJS_PARAM)
    await expect(page).not.toHaveURL(/stock=/)
    await expect(
      page.getByRole("heading", { name: `${BPJS} Holder` })
    ).toBeVisible()
    // Its header: its name, both bands' chips, and no stock page.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(BPJS)
    await expect(asOf(page)).toHaveText([
      "5% and above · 20 Nov 2026",
      "1% to 5% · Oct 2026",
    ])
    await expect(
      page.getByRole("link", { name: "Open stock page" })
    ).toHaveCount(0)
    // Its stocks in Oct's report, each with its issuer.
    await expect(band(page, "1% to 5%")).toHaveCount(2)
    await expect(band(page, "1% to 5%").nth(0)).toContainText(
      /2\.70%.*BSDE\s*BUMI SERPONG DAMAI Tbk/
    )
    await expect(band(page, "1% to 5%").nth(1)).toContainText(
      /2\.40%.*TLKM\s*TELKOM INDONESIA \(PERSERO\) Tbk/
    )
    // Its Holdings summary leads the panel.
    await expect(summaryFigure(page, "Stocks")).toContainText(
      /2\s*0 at 5% or more/
    )
    // BSDE's six other ≥1% holders and TLKM's four.
    await expect(
      page.getByRole("group", {
        name: `Investor Harbor of ${BPJS}: 2 stocks, 10 other holders a hop beyond. The side panel lists each.`,
      })
    ).toBeVisible()
  })

  test("labels each holder in full with its stake, never under 12 px, and a satellite only round its holder selected", async ({
    page,
  }) => {
    // A shown label's lines, as a reader sees them.
    const linesOf = (label: Locator) => label.locator("tspan").allTextContents()
    const shown = (map: Locator) =>
      map.locator("[data-label]").filter({ visible: true })
    // The smallest type of the labels shown, in px.
    const smallest = (map: Locator) =>
      shown(map)
        .locator("tspan")
        .evaluateAll((all) =>
          Math.min(
            ...all.map((el) => parseFloat(getComputedStyle(el).fontSize))
          )
        )
    for (const width of [1920, 5120]) {
      await page.setViewportSize({ width, height: 1080 })
      await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
      const map = mapOf(page, "TRUE", 4)
      await expect(map).toBeVisible()
      await atRest(map)
      const perintis = shown(map).filter({ hasText: "PERINTIS" })
      await expect(perintis).toHaveCount(1)
      expect(await linesOf(perintis)).toEqual([
        "PT PERINTIS TRINITI",
        "PROPERTI TBK",
        "6.95%",
      ])
      expect(
        await linesOf(shown(map).filter({ hasText: "AGUNG PERKASA" }))
      ).toEqual(["PT AGUNG PERKASA", "INVESTINDO", "52.83%"])
      await expect(shown(map).filter({ hasText: "…" })).toHaveCount(0)
      expect(await smallest(map)).toBeGreaterThanOrEqual(12)
    }

    // Round a holder, its stocks by code and issuer, and the other holders
    // circling each named only while that stock is selected.
    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.goto(
      `${INVESTOR_HARBOR}?holder=${encodeURIComponent("DJS HARI JAMINAN KETENAGAKERJAAN PROGRAM TUA")}`
    )
    const map = page.getByRole("group", {
      name: new RegExp(`^Investor Harbor of ${BPJS}: `),
    })
    await expect(map).toBeVisible()
    await atRest(map)
    expect(await linesOf(shown(map).filter({ hasText: "SERPONG" }))).toEqual([
      "BSDE BUMI",
      "SERPONG DAMAI Tbk",
      "2.70%",
    ])
    const ekacentra = map
      .locator("[data-label]")
      .filter({ hasText: "EKACENTRA" })
    await expect(ekacentra).toBeHidden()
    const bsde = nodeOf(map, /^BSDE · /)
    await bsde.hover()
    await expect(nodeOf(map, /EKACENTRA/)).not.toHaveAttribute("opacity", "0")
    await expect(ekacentra).toBeHidden()
    await until(
      () => bsde.click(),
      () => expect(ekacentra).toBeVisible({ timeout: 1000 })
    )
    await page.mouse.move(1, 1)
    await expect(ekacentra).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(ekacentra).toBeHidden()
  })

  test("fits its drawing to the map's area: a sparse stock's rings fill a 5120 px screen, larger named, and a 1280 px one shows every node and name", async ({
    page,
  }) => {
    // Boxes on screen of the outermost band's disc, the dots and the names
    // shown.
    const boxesOf = (map: Locator) =>
      map.evaluate((svg) => {
        const box = (el: Element) => {
          const { left, right, top, bottom } = el.getBoundingClientRect()
          return { left, right, top, bottom }
        }
        const shown = (el: Element) =>
          el.getBoundingClientRect().width > 0 &&
          getComputedStyle(el).display !== "none" &&
          el.closest('[display="none"]') === null
        const discs = [...svg.querySelectorAll('[data-circle^="band "]')]
          .filter((el) => el.getAttribute("data-circle") !== "band hole")
          .map(box)
          .sort(
            (one, other) => other.right - other.left - (one.right - one.left)
          )
        return {
          frame: box(svg),
          disc: discs[0],
          dots: [...svg.querySelectorAll("[data-node]")].filter(shown).map(box),
          names: [...svg.querySelectorAll("[data-label] text")]
            .filter(shown)
            .map(box),
          // A name's type on screen: its size, times the scale its SVG's
          // `viewBox` draws it at (map-paint.ts).
          size: Math.max(
            ...[...svg.querySelectorAll<SVGTextElement>("[data-label] text")]
              .filter(shown)
              .map(
                (el) =>
                  parseFloat(getComputedStyle(el).fontSize) *
                  (el.getScreenCTM()?.a ?? 1)
              )
          ),
        }
      })
    type Box = { left: number; right: number; top: number; bottom: number }
    const outside = (boxes: ReadonlyArray<Box | undefined>, frame: Box) =>
      boxes.filter(
        (box) =>
          box === undefined ||
          box.left < frame.left - 1 ||
          box.right > frame.right + 1 ||
          box.top < frame.top - 1 ||
          box.bottom > frame.bottom + 1
      )

    await page.setViewportSize({ width: 5120, height: 1440 })
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
    const sparse = mapOf(page, "TRUE", 4)
    await expect(sparse).toBeVisible()
    await atRest(sparse)
    const wide = await boxesOf(sparse)
    expect(outside([wide.disc], wide.frame)).toEqual([])
    const { disc } = wide
    // Its height or its width, but the notes' room along the top.
    expect(
      Math.max(
        (disc.bottom - disc.top) / (wide.frame.bottom - wide.frame.top - 60),
        (disc.right - disc.left) / (wide.frame.right - wide.frame.left)
      )
    ).toBeGreaterThan(0.97)
    // Larger than a name's 13 px at a zoom of 1.
    expect(wide.size).toBeGreaterThan(13)

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
    const dense = mapOf(page, "BSDE", 7)
    await expect(dense).toBeVisible()
    await atRest(dense)
    const narrow = await boxesOf(dense)
    expect(narrow.dots.length).toBeGreaterThan(7)
    expect(narrow.names.length).toBeGreaterThan(0)
    expect(
      outside([narrow.disc, ...narrow.dots, ...narrow.names], narrow.frame)
    ).toEqual([])
    expect(narrow.size).toBeLessThan(14)
  })

  test("refocuses from a holder to its stocks and back through the side panel and the URL", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
    // BPJS's other stock, TLKM, rings the map.
    await expect(mapOf(page, "BSDE", 7, 4, "1 other stock")).toBeVisible()
    await until(
      () => band(page, "1% to 5%").getByRole("button", { name: BPJS }).click(),
      () => expect(details(page)).toBeVisible({ timeout: 1000 })
    )
    await expect(page).toHaveURL(/stock=BSDE/)
    await centerOn(page)
    await expect(page).toHaveURL(BPJS_PARAM)
    await expect(page).not.toHaveURL(/stock=/)
    await expect(
      page.getByRole("heading", { name: `${BPJS} Holder` })
    ).toBeVisible()

    await band(page, "1% to 5%").getByRole("button", { name: "TLKM" }).click()
    await expect(details(page)).toContainText("TLKM")
    await page.getByRole("link", { name: "Stock page" }).focus()
    await centerOn(page)
    await expect(page).toHaveURL(/\/investor-harbor\?(?=.*stock=TLKM)/)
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
    await expect(page).toHaveURL(`${INVESTOR_HARBOR}?stock=BBCA`)
  })

  test("moves through the map by where its nodes are, and refocuses with Enter", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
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
    await expect(page).toHaveURL(/\/investor-harbor\?(?=.*stock=TLKM)/)
  })

  test("selects a node clicked, refocuses on one double-clicked, and draws the same picture on a reload", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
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
    await expect(page).toHaveURL(/\/investor-harbor\?(?=.*stock=TLKM)/)
  })

  test("refocuses on a node picked with the keyboard after the map was panned", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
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
    await expect(page).toHaveURL(/\/investor-harbor\?(?=.*stock=TLKM)/)
  })

  test("zooms by wheel, pinch and key, and drags from empty map, a press in place on a node selecting it", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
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
    await expect(page).toHaveURL(/\/investor-harbor\?(?=.*stock=TLKM)/)
  })

  test("drags a node with its fan, keeps it through the Off list toggle, and fits it back", async ({
    page,
  }) => {
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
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
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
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

  test("morphs to a refocus and back, the focus kept on the map, unless motion is reduced", async ({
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
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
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

    // Forward again, at once.
    await page.emulateMedia({ reducedMotion: "reduce" })
    await restart()
    await page.goForward()
    await expect(bpjsMap).toBeVisible()
    const jumped = await morph(BPJS_NODE)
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
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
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
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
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

  test("hides and shows nodes by the chip bar, the Off list in the URL and the panel", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1680, height: 1050 })
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
    const map = mapOf(page, "TRUE", 4, 2)
    await expect(map).toBeVisible()
    // Over no node.
    await atRest(map)
    expect(await underChipBar(page, map.locator(DOTS))).toBe(0)

    const five = entry(page, "5% and above")
    const mirae = page.getByRole("img", { name: /^MIRAE/ })
    await expect(five).toHaveAttribute("aria-pressed", "true")
    await expect(mirae).toHaveCount(1)
    await until(
      () => five.click(),
      () =>
        expect(five).toHaveAttribute("aria-pressed", "false", { timeout: 1000 })
    )
    // Mirae goes with the holders it is the custodian of.
    const fewer = mapOf(page, "TRUE", 2, 2)
    await expect(fewer).toBeVisible()
    await expect(mirae).toHaveCount(0)
    await atRest(fewer)
    expect(await underChipBar(page, fewer.locator(DOTS))).toBe(0)
    await expect(band(page, "5% and above")).toHaveCount(2)

    // From the keyboard: the Off list is the panel's toggle and the URL's.
    const off = entry(page, "Off list")
    const toggle = page.getByRole("button", { name: /^Show Off list/ })
    await off.focus()
    await page.keyboard.press("Space")
    await expect(off).toHaveAttribute("aria-pressed", "false")
    await expect(off).toBeFocused()
    await expect(toggle).toHaveAttribute("aria-pressed", "false")
    await expect(page).toHaveURL(/offList=hide/)
    await expect(mapOf(page, "TRUE", 2, 0)).toBeVisible()
    await page.goBack()
    await expect(off).toHaveAttribute("aria-pressed", "true")
    await expect(toggle).toHaveAttribute("aria-pressed", "true")
    await page.goForward()
    await expect(off).toHaveAttribute("aria-pressed", "false")
    await toggle.click()
    await expect(off).toHaveAttribute("aria-pressed", "true")
    await toggle.click()
    await expect(off).toHaveAttribute("aria-pressed", "false")

    // All but the focus.
    await entry(page, "1% to 5%").click()
    await expect(
      page.getByText("The filters hide every node but TRUE")
    ).toBeVisible()
    await expect(mapOf(page, "TRUE", 0, 0).locator("[data-node]")).toHaveCount(
      1
    )
    await entry(page, "1% to 5%").click()
    await expect(
      page.getByText("The filters hide every node but TRUE")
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
    await expect(five).toHaveAttribute("aria-pressed", "false")
    // Until the page is left.
    await page.getByRole("link", { name: "Investor Tides" }).first().click()
    // The URL is another before the page is.
    await expect(
      page.getByRole("heading", { name: "Investor Tides", level: 1 })
    ).toBeVisible()
    await expect(five).toHaveCount(0)
    await page.goBack()
    await expect(five).toHaveAttribute("aria-pressed", "true")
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
    test(`fits ${focus} under its chip bar at ${width} by ${height}`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "reduce" })
      await page.setViewportSize({ width, height })
      await page.goto(`${INVESTOR_HARBOR}?stock=${focus}`)
      const map = mapOf(page, focus)
      await expect(map).toBeVisible()
      await atRest(map)
      await expect.poll(() => underChipBar(page, map.locator(DOTS))).toBe(0)
    })

  test("reveals a node focused from the keyboard under its chip bar", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" })
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
    const map = mapOf(page, "BSDE")
    await expect(map).toBeVisible()
    await atRest(map)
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
          await underChipBar(page, dots),
          `under the chip bar after ${arrow}`
        ).toBe(0)
        const [dot, frame] = [
          await dots.first().boundingBox(),
          await map.boundingBox(),
        ]
        expect(
          (dot?.x ?? NaN) >= (frame?.x ?? NaN) &&
            (dot?.y ?? NaN) + (dot?.height ?? NaN) <=
              (frame?.y ?? NaN) + (frame?.height ?? NaN),
          `inside the map after ${arrow}`
        ).toBe(true)
      }
    expect(seen.size).toBeGreaterThan(3)
  })

  test.describe("on a tablet", () => {
    test.use({ viewport: { width: 1366, height: 1024 }, hasTouch: true })

    test("wraps the holder rows' names, where no tooltip shows what is cut off", async ({
      page,
    }) => {
      await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
      await expect(mapOf(page, "BSDE", 7, 4, "1 other stock")).toBeVisible()
      const cut = holderRows(page).locator("[data-cut]")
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

    test("keeps its zoom in view beside chips that scroll, and hides by a tap", async ({
      page,
    }) => {
      await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
      const map = mapOf(page, "TRUE", 4, 2)
      await expect(map).toBeVisible()
      await atRest(map)
      expect(await underChipBar(page, map.locator(DOTS))).toBe(0)
      await expect(
        page.getByRole("button", { name: "Fit to view" })
      ).toBeInViewport({ ratio: 1 })
      // The last chip, scrolled to.
      await until(
        () => entry(page, "Local").tap(),
        () =>
          expect(entry(page, "Local")).toHaveAttribute(
            "aria-pressed",
            "false",
            {
              timeout: 1000,
            }
          )
      )
      await expect(
        page.getByRole("button", { name: "Fit to view" })
      ).toBeInViewport({ ratio: 1 })
      await entry(page, "Local").tap()
      await expect(entry(page, "Local")).toHaveAttribute("aria-pressed", "true")
      await entry(page, "1% to 5%").tap()
      await expect(entry(page, "1% to 5%")).toHaveAttribute(
        "aria-pressed",
        "false"
      )
      await expect(mapOf(page, "TRUE", 2, 2)).toBeVisible()
    })

    // What of a part ends past the screen's sides, the chip bar's chips,
    // which scroll, left to their list.
    const past = (part: Locator) =>
      part.evaluateAll((all) => {
        const width = document.documentElement.clientWidth
        return all.flatMap((root) =>
          [root, ...root.querySelectorAll("*")].flatMap((el) => {
            if (el.closest('[aria-label="Filters"]') !== null && el !== root)
              return []
            const { left, right } = el.getBoundingClientRect()
            return left < -0.5 || right > width + 0.5
              ? [`${el.tagName} ${el.textContent?.slice(0, 40)}`]
              : []
          })
        )
      })

    // Each control a finger can't hit along 44 px of its middle, on the
    // page, not the map's own nodes: hit-tested, so a neighbour drawn over it
    // counts too. Once the map is drawn, as till then its zoom takes no tap.
    const short = async (page: Page) => {
      await expect(
        page.getByRole("button", { name: "Fit to view" })
      ).toBeEnabled()
      return page.evaluate(() => {
        const controls = [
          ...document.querySelectorAll<HTMLElement>(
            "main :is(button, a[href], input, [role=button])"
          ),
        ].filter(
          (el) =>
            el.closest("svg") === null && el.getBoundingClientRect().width > 1
        )
        return controls.flatMap((el) => {
          el.scrollIntoView({ block: "center", inline: "center" })
          const { left, width, top, height } = el.getBoundingClientRect()
          const [x, y] = [left + width / 2, top + height / 2]
          // What a finger lands on above, at and below its middle, where
          // that isn't it.
          const over = [-21.5, 0, 21.5].flatMap((dy) => {
            const at = document.elementFromPoint(x, y + dy)
            return at !== null && (el === at || el.contains(at))
              ? []
              : [`${dy} ${at?.tagName} ${at?.textContent?.trim().slice(0, 20)}`]
          })
          return over.length === 0
            ? []
            : [
                `${el.tagName} ${Math.round(height)} ${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)} under ${over.join(", ")}`,
              ]
        })
      })
    }

    test("fits its chip bar, Control bar and holder rows on the screen, every control a finger's height", async ({
      page,
    }) => {
      for (const width of [390, 360]) {
        await page.setViewportSize({ width, height: 844 })
        await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
        const map = mapOf(page, "TRUE", 4, 2)
        await expect(map).toBeVisible()
        await atRest(map)
        await expect(
          page.getByRole("region", { name: "Control bar" })
        ).toContainText("Largest holder PT AGUNG PERKASA INVESTINDO 52.83%")
        await expect(holderRows(page)).toHaveCount(5)
        await expect(
          page.getByRole("list", { name: "Securities accounts" })
        ).toHaveCount(2)
        for (const part of [
          page.getByRole("list", { name: "Filters" }),
          page.getByRole("toolbar", { name: "Map view" }),
          page.getByRole("region", { name: "Control bar" }),
          page.getByRole("list", { name: "Holders", exact: true }),
        ])
          expect(await past(part)).toEqual([])
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth
          )
        ).toBe(0)
        // The stock page's link beside the search, on its row.
        const [field, link] = await Promise.all([
          search(page).boundingBox(),
          page.getByRole("link", { name: "Open stock page" }).boundingBox(),
        ])
        expect(link?.y).toBeGreaterThanOrEqual(field?.y ?? NaN)
        expect((link?.y ?? NaN) + (link?.height ?? NaN)).toBeLessThanOrEqual(
          (field?.y ?? NaN) + (field?.height ?? NaN) + 1
        )
        expect(await short(page)).toEqual([])

        // A holder's details, tapped from its row.
        await rowOf(page, "PT AGUNG PERKASA INVESTINDO").tap()
        await expect(details(page)).toHaveText("PT AGUNG PERKASA INVESTINDO")
        expect(await short(page)).toEqual([])

        // A holder, its long name whole, and a custodian.
        for (const query of [
          `holder=${encodeURIComponent("DJS HARI JAMINAN KETENAGAKERJAAN PROGRAM TUA")}`,
          "custodian=YP",
        ]) {
          await page.goto(`${INVESTOR_HARBOR}?${query}`)
          await expect(
            page.getByRole("group", { name: /^Investor Harbor of / })
          ).toBeVisible()
          await expect(page.getByRole("heading", { level: 1 })).toBeInViewport({
            ratio: 1,
          })
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth - innerWidth
            )
          ).toBe(0)
          expect(
            await past(page.getByRole("list", { name: "Filters" }))
          ).toEqual([])
          // Its Holdings summary's figures and notes whole, none cut.
          expect(
            await page
              .getByRole("region", { name: "Holdings summary" })
              .locator("dl *")
              .evaluateAll((all) =>
                all.flatMap((el) =>
                  el.scrollWidth > el.clientWidth ? [el.textContent] : []
                )
              )
          ).toEqual([])
          expect(await short(page)).toEqual([])
        }
      }
    })

    test("keeps every control a finger's height at each phone width, its rows one line or several", async ({
      page,
    }) => {
      test.slow()
      const found: string[] = []
      const check = async (at: string) => {
        for (const control of await short(page)) found.push(`${at}: ${control}`)
      }
      // From the narrowest phone to just under `md`, where the book's rows
      // keep one line and the zoom toolbar sits over the map.
      for (const width of [320, 520, 700, 767]) {
        await page.setViewportSize({ width, height: 844 })
        await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
        await atRest(mapOf(page, "TRUE", 4, 2))
        await expect(holderRows(page)).toHaveCount(5)
        await check(`${width} TRUE`)
        await until(
          () => rowOf(page, "PT AGUNG PERKASA INVESTINDO").tap(),
          () =>
            expect(details(page)).toHaveText("PT AGUNG PERKASA INVESTINDO", {
              timeout: 1000,
            })
        )
        await check(`${width} details`)
        // A long-named holder's details, its Center on action whole.
        await page.goto(`${INVESTOR_HARBOR}?stock=BSDE`)
        await until(
          () => rowOf(page, BPJS).tap(),
          () => expect(details(page)).toHaveText(BPJS, { timeout: 1000 })
        )
        const center = page.getByRole("button", { name: `Center on ${BPJS}` })
        for (const control of await past(center))
          found.push(`${width} BPJS details: past the screen: ${control}`)
        await check(`${width} BPJS details`)
        for (const query of [
          `holder=${encodeURIComponent("DJS HARI JAMINAN KETENAGAKERJAAN PROGRAM TUA")}`,
          "custodian=YP",
        ]) {
          await page.goto(`${INVESTOR_HARBOR}?${query}`)
          await expect(
            page.getByRole("group", { name: /^Investor Harbor of / })
          ).toBeVisible()
          await check(`${width} ${query}`)
        }
      }
      expect(found).toEqual([])
    })
  })

  test("opens no custodian from the map, its side panel or the search, and one from its URL", async ({
    page,
  }) => {
    const MIRAE = "MIRAE ASSET SEKURITAS INDONESIA"
    const heading = page.getByRole("heading", {
      name: `${MIRAE} Custodian · YP`,
    })
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
    // Both of TRUE's above-5% holders hold through Mirae, broker YP, which
    // the map draws, and the side panel lists under its holders alone.
    await expect(
      page.getByRole("list", { name: "Filters" }).getByText("Broker")
    ).toBeVisible()
    await expect(page.getByRole("heading", { name: /Custodians/ })).toHaveCount(
      0
    )
    // Its node shows its tooltip, and a click on it opens and selects
    // nothing.
    const node = mapOf(page, "TRUE").getByRole("img", {
      name: new RegExp(`^${MIRAE} · YP`),
    })
    // Drawn round a holder it holds for as that is hovered, or for all as
    // the chip bar shows its brokers.
    const broker = entry(page, "Broker")
    await expect(broker).toHaveAttribute("aria-pressed", "false")
    await expect(node).toHaveAttribute("opacity", "0")
    await broker.click()
    await expect(broker).toHaveAttribute("aria-pressed", "true")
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

    // A link to it still opens it, its header its name and its book's
    // 5% band's day alone.
    await page.goto(`${INVESTOR_HARBOR}?custodian=YP`)
    await expect(heading).toBeVisible()
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(MIRAE)
    await expect(asOf(page)).toHaveText(["5% and above · 20 Nov 2026"])
    await expect(
      page.getByRole("link", { name: "Open stock page" })
    ).toHaveCount(0)
    // Its own Custodians section: its holders keep no other account in view.
    await expect(
      page.getByRole("heading", { name: "Custodians", exact: true })
    ).toBeVisible()
    await expect(
      page.getByText(
        "No custodian on the above-5% holders' securities accounts."
      )
    ).toBeVisible()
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
    await expect(page).toHaveURL(/\/investor-harbor\?(?=.*stock=TRUE)/)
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
    await expect(page).toHaveURL(`${INVESTOR_HARBOR}?stock=BBCA`)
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
  const AADI = `${INVESTOR_HARBOR}?stock=AADI`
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
      page.getByRole("list", { name: "Filters" }).getByRole("listitem")
    ).toHaveText([
      "Stock",
      "1% to 5%",
      "Ultimate beneficial owner",
      "Local",
      "Foreign",
    ])
  })

  test("hides the ultimate beneficial owners on the map by the panel's toggle and the chip bar, kept in the URL", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(AADI)
    const shown = page.getByRole("group", { name: AADI_OWNED })
    const hidden = page.getByRole("group", { name: AADI_HIDDEN })
    await expect(shown).toBeVisible()
    await expect(onMap(page)).toHaveAttribute("aria-pressed", "true")
    await until(
      () => onMap(page).click(),
      () => expect(hidden).toBeVisible({ timeout: 1000 })
    )
    await expect(page).toHaveURL(/owners=hide/)
    await expect(onMap(page)).toHaveAttribute("aria-pressed", "false")
    const chip = entry(page, "Ultimate beneficial owner")
    await expect(chip).toHaveAttribute("aria-pressed", "false")
    await expect(hidden.locator("[data-mark]")).toHaveCount(0)
    await expect(nodeOf(hidden, /EDWIN SOERYADJAYA/)).toHaveCount(1)
    await expect(nodeOf(hidden, /ultimate beneficial owner/)).toHaveCount(0)
    // The panel lists each all the same.
    await expect(owners(page)).toHaveCount(11)
    await page.goBack()
    await expect(shown).toBeVisible()
    await expect(onMap(page)).toHaveAttribute("aria-pressed", "true")

    // From the keyboard, by the chip bar.
    await chip.focus()
    await page.keyboard.press("Space")
    await expect(chip).toHaveAttribute("aria-pressed", "false")
    await expect(chip).toBeFocused()
    await expect(hidden).toBeVisible()
    await page.keyboard.press("Space")
    await expect(shown).toBeVisible()
    await expect(page).not.toHaveURL(/owners=/)

    // The URL alone hides them, beside the Off list's, and a refocus keeps
    // it.
    await page.goto(`${AADI}&owners=hide&offList=hide`)
    await expect(hidden).toBeVisible()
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
    await page.goto(`${INVESTOR_HARBOR}?holder=MEITY+SUBIANTO&owners=hide`)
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
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
    await pick(
      page,
      "meity",
      page.getByRole("option", {
        name: /^Meity Subianto\s*Ultimate beneficial owner$/,
      })
    )
    await expect(page).toHaveURL(/holder=MEITY(%20|\+)SUBIANTO/)
    await expect(
      page.getByRole("heading", {
        name: "Meity Subianto Ultimate beneficial owner",
      })
    ).toBeVisible()
    await expect(
      page.getByText("No stock held at 1% or more on 20 Nov 2026.")
    ).toBeVisible()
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
    await expect(of.getByRole("listitem")).toHaveCount(1)
    await expect(of).toContainText("CPGT")
  })

  test("picks the latest register report, a correction over the report it corrects", async ({
    page,
  }) => {
    // NSSS's 10 Nov report names Rudy, its 20 Nov correction Budi Contoh.
    await page.goto(`${INVESTOR_HARBOR}?stock=NSSS`)
    const region = page.getByRole("region", OWNERS)
    await expect(region).toContainText("published 20 Nov 2026")
    await expect(owners(page)).toHaveText([
      /^Budi Contoh\s*Directly: 30,31\s%$/,
    ])
    // A one-word owner's link names the stock.
    await page.goto(`${INVESTOR_HARBOR}?stock=CPGT`)
    await expect(
      owners(page).getByRole("link", { name: "Rudy" })
    ).toHaveAttribute("href", /(?=.*holder=RUDY)(?=.*of=CPGT)/)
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
      await page.goto(`${INVESTOR_HARBOR}?stock=${stock}`)
      await expect(region).toContainText(text ?? "")
      await expect(onMap(page)).toHaveCount(0)
    }
    await page.goto(`${INVESTOR_HARBOR}?stock=NRCA`)
    await expect(
      page.getByRole("list", { name: "Rows not drawn" }).getByRole("listitem")
    ).toHaveText([
      /^Masyarakat \(Pemegang Saham dari PT Surya Semesta Internusa Tbk\)\s*Through a holder it doesn't name: no readable percentage$/,
    ])
    await page.goto(`${INVESTOR_HARBOR}?stock=AMMN`)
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
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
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
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
    const map = mapOf(page, "TRUE", 4, 2)
    await expect(map).toBeVisible()
    // A stock's Control bar names the close, and its largest holder's value.
    await expect(page.getByText(/at the close of 20 Nov 2026/i)).toHaveText([
      "Values at the close of 20 Nov 2026, Rp150.",
    ])
    await expect(
      page.getByText(
        /^Largest holder PT AGUNG PERKASA INVESTINDO 52\.83%, worth Rp600 B\./
      )
    ).toBeVisible()
    await expect(band(page, "5% and above").first()).toContainText(
      /Rp600\sB.*4\sB\sshares/
    )
    // The month's shares at the same day's close.
    await expect(band(page, "1% to 5%").first()).toContainText(
      /Rp30\.84\sB.*205\.59\sM\sshares/
    )
    await expect(
      nodeOf(map, /52\.83% of TRUE · Rp600 B, Local · Corporate/)
    ).toHaveCount(1)

    await page.goto(
      `${INVESTOR_HARBOR}?holder=${encodeURIComponent("DJS HARI JAMINAN KETENAGAKERJAAN PROGRAM TUA")}`
    )
    // Its Holdings summary sums the one with a close, and names the other.
    await expect(summaryFigure(page, "Value held")).toContainText(
      /Rp\S+ [BM]\s*At the close of 20 Nov 2026/
    )
    await expect(
      page.getByText(
        "1 of 2 holdings has no value: TLKM has no close on 20 Nov 2026."
      )
    ).toBeVisible()
    await expect(band(page, "1% to 5%").nth(0)).toContainText(
      /BSDE.*Rp.*shares/
    )
    await expect(band(page, "1% to 5%").nth(1)).toContainText(/TLKM.*shares/)
    await expect(band(page, "1% to 5%").nth(1)).not.toContainText("Rp")
  })

  test("values the old shares a list counts at their new ones after a split, and says when it is held", async ({
    page,
  }) => {
    // The new price of a 1:5 split whose ex-date is the map's own day.
    const split = {
      code: "TRUE",
      kind: "split",
      exDate: "2026-11-20",
      oldShares: 1,
      newShares: 5,
    } as const
    seedCloses("2026-11-20", { TRUE: 150 })
    seedCorporateActions([{ ...split, status: "applied", factor: 0.2 }])
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(`${INVESTOR_HARBOR}?stock=TRUE`)
    // Five times what the same close is worth with no split.
    await expect(band(page, "5% and above").first()).toContainText(
      /Rp3,000\sB.*4\sB\sshares/
    )
    await expect(band(page, "1% to 5%").first()).toContainText(
      /Rp154\.(19|2)\sB.*205\.59\sM\sshares/
    )
    // The shares shown times the close aren't the value, so it says why.
    await expect(
      page.getByText(
        "Values at the close of 20 Nov 2026, Rp150. KSEI's list doesn't count the new shares of 20 Nov 2026 yet."
      )
    ).toBeVisible()

    seedCorporateActions([{ ...split, status: "held" }])
    await page.reload()
    await expect(
      page.getByText(
        "No values: a split or bonus issue of TRUE is held, not yet applied, so the close of 20 Nov 2026 doesn't fit the shares listed."
      )
    ).toBeVisible()
    await expect(band(page, "5% and above").first()).not.toContainText("Rp")
    await expect(band(page, "1% to 5%").first()).not.toContainText("Rp")
  })
})
