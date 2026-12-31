import type { Locator, Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { ADMIN, DASHBOARD, MEMBER } from "../support/accounts"
import { seedListedDisclosures } from "../support/disclosures"
import {
  seedOwnershipChangeReads,
  seedKseiLines,
  seedOwnershipChanges,
  type SeededInsiderChange,
  type SeededKseiLine,
} from "../support/holdings"
import {
  serverCalls,
  INSIDER_TABLE_VIEWPORT,
  insiderTable,
  insiderRow,
} from "../support/stocks"
import { expectTooltipReady } from "../support/tooltip"

// E2IN's two ownership changes: a director's trades through two parties,
// and a holder that states no role whose figures don't add up.
const INSIDER_CHANGES: ReadonlyArray<SeededInsiderChange> = [
  {
    key: "20261110093000-00001/E2E/INSIDER",
    stock: "E2IN",
    publishedAt: "2026-11-10T02:30:00.000Z",
    path: "/StaticData/NewsAndAnnouncement/E2IN/insider.pdf",
    holders: [
      {
        holder: "Budi Santoso",
        director: 1,
        sharesBefore: 10_000,
        sharesAfter: 12_554,
        percentBefore: 3.44,
        percentAfter: 4.3,
        addsUp: true,
        transactions: [
          {
            kind: "buy",
            ownership: "direct",
            shares: 1000,
            price: 9000,
            date: "2026-11-05",
            purpose: "Investasi",
          },
          {
            kind: "buy",
            ownership: "indirect",
            shares: 3000,
            price: 9400,
            date: "2026-11-03",
            purpose: "Investasi",
          },
          {
            kind: "sell",
            ownership: "direct",
            shares: 2000,
            price: 9600,
            date: "2026-11-04",
            purpose:
              "Repo dengan PT Sekuritas Contoh untuk kebutuhan pendanaan",
          },
          {
            kind: "other",
            ownership: null,
            shares: 554,
            price: null,
            date: "2026-11-06",
            purpose: "Hibah",
          },
        ],
      },
    ],
  },
  {
    key: "20261102090000-00002/E2E/INSIDER",
    stock: "E2IN",
    publishedAt: "2026-11-02T02:00:00.000Z",
    path: "/StaticData/NewsAndAnnouncement/E2IN/lestari.pdf",
    holders: [
      {
        holder: "PT Dana Lestari",
        director: null,
        sharesBefore: 5_000_000,
        sharesAfter: 4_000_000,
        percentBefore: 6.1,
        percentAfter: 4.9,
        addsUp: false,
        transactions: [
          {
            kind: "sell",
            ownership: "direct",
            shares: 900_000,
            price: 8800,
            date: "2026-10-30",
            purpose: "Divestasi",
          },
        ],
      },
    ],
  },
]

// E2PG's 55 ownership changes, one a day from 1 Sep 2026, a holder each:
// "Holder 55" the newest.
const PAGED_CHANGES: ReadonlyArray<SeededInsiderChange> = Array.from(
  { length: 55 },
  (_, index) => {
    const day = new Date(Date.UTC(2026, 8, 1 + index)).toISOString()
    const ymd = day.slice(0, 10).replaceAll("-", "")
    return {
      key: `${ymd}090000-${String(index + 1).padStart(5, "0")}/E2E/PAGED`,
      stock: "E2PG",
      publishedAt: `${day.slice(0, 10)}T02:00:00.000Z`,
      path: `/StaticData/E2PG/${index + 1}.pdf`,
      holders: [
        {
          holder: `Holder ${index + 1}`,
          // All but the oldest are directors, so the role filter pages too.
          director: index === 0 ? 0 : 1,
          sharesBefore: 100,
          sharesAfter: 200,
          percentBefore: 1,
          percentAfter: 2,
          addsUp: true,
          transactions: [],
        },
      ],
    }
  }
)

// The Brokers cell of trades no run matched, by whether another test has built
// their days in the broker totals.
const NO_BROKER = /^(No broker data|Not matched yet|None named)$/

// An ownership change indexed on a day before any read, so the tab is still
// catching up.
const UNREAD_CHANGE = {
  key: "20261102090000-00001/E2E/UNREAD",
  stockCode: "E2UN",
  title: "Laporan Kepemilikan Saham",
  category: "ownership-change",
}

// The Insider tab's ownership changes: no KSEI line is seeded for their stocks,
// nor any of the other tabs' data.
test.describe("the Insider tab", () => {
  test.beforeAll(() => {
    seedOwnershipChanges([...INSIDER_CHANGES, ...PAGED_CHANGES])
    // The suite's reads under the current parser version, on 10 November
    // 2026: the tab is read back to that day.
    seedOwnershipChangeReads()
  })

  test.use({
    storageState: MEMBER.storageState,
    viewport: INSIDER_TABLE_VIEWPORT,
  })

  test("opens from its tab at ?tab=ownership-changes, reading neither other tab, a row for each holder with its transactions summed and its tags", async ({
    page,
  }) => {
    const calls = serverCalls(page)
    await page.goto(`${DASHBOARD}/stocks/E2IN`)
    const views = page.getByRole("tablist", { name: "Stock views" })
    await expect(views.getByRole("tab")).toHaveText([
      "Broker inventory",
      "Holdings",
      "Insider",
    ])
    calls.length = 0
    await expect(async () => {
      await views.getByRole("tab", { name: "Insider" }).click()
      await expect(page).toHaveURL(/\/stocks\/E2IN\?tab=ownership-changes$/, {
        timeout: 1000,
      })
    }).toPass()
    await expect(insiderTable(page).getByRole("row")).toHaveCount(3)
    expect(calls).toContain("ownershipChangesFn")
    expect(calls).not.toContain("stockPageFn")
    expect(calls).not.toContain("brokerInventoryFn")

    const budi = insiderRow(page, "Budi Santoso")
    await expect(budi.getByRole("cell")).toHaveText([
      "10 Nov 20263 Nov 2026 – 6 Nov 2026",
      "Budi SantosoDirector/commissionerIndirectSome not counted Repo, other transaction",
      "3.44% → 4.30%100 → 125.54 lots▲ 25.54 lots",
      "2 · 1 · 1",
      "9,3009,600",
      NO_BROKER,
      "Investasi; Repo dengan PT Sekuritas Contoh untuk kebutuhan pendanaan; Hibah",
      "IDX",
    ])
    await expect(budi).toContainText("Director/commissioner")
    await expect(budi).toContainText("Indirect")
    await expect(budi).not.toContainText("Not adding up")
    // Newest published first.
    await expect(insiderTable(page).getByRole("row").nth(1)).toContainText(
      "Budi Santoso"
    )

    const lestari = insiderRow(page, "PT Dana Lestari")
    await expect(lestari).toContainText("Role not stated")
    await expect(lestari).toContainText("▼ 10,000 lots")
    await expect(lestari).not.toContainText("Indirect")
    await lestari.getByRole("button", { name: "Not adding up" }).hover()
    await expect(page.getByRole("tooltip")).toHaveText(
      "The ownership change's shares don't reconcile. Its figures are shown as filed.\nIts shares don't count toward net buying."
    )
    await expect(page.getByText("Lots and prices as filed")).toBeVisible()

    // Kept on reload.
    await page.reload()
    await expect(views.getByRole("tab", { name: "Insider" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    await expect(insiderTable(page).getByRole("row")).toHaveCount(3)
  })

  test("a purpose cut to its cell shows whole on hover, and the Source link opens IDX's file in a new tab", async ({
    page,
  }) => {
    await page.goto(`${DASHBOARD}/stocks/E2IN?tab=ownership-changes`)
    const budi = insiderRow(page, "Budi Santoso")
    const purpose = budi.getByRole("button", { name: /^Investasi/ })
    await expectTooltipReady(purpose)
    await purpose.hover()
    await expect(page.getByRole("tooltip")).toHaveText(
      "Investasi\nRepo dengan PT Sekuritas Contoh untuk kebutuhan pendanaan\nHibah"
    )
    const source = budi.getByRole("link", { name: /^IDX file of Budi Santoso/ })
    await expect(source).toHaveText("IDX")
    await expect(source).toHaveAttribute(
      "href",
      "https://www.idx.id/StaticData/NewsAndAnnouncement/E2IN/insider.pdf"
    )
    await expect(source).toHaveAttribute("target", "_blank")
  })

  test("a row's lots, its purpose and its Not adding up badge are plain text and a plain badge, in the table and on a card, with a focus ring by keyboard, and the lots show the shares as filed on hover and on focus", async ({
    page,
  }) => {
    for (const { width, rowOf } of [
      { width: 1440, rowOf: insiderRow },
      {
        width: 390,
        rowOf: (on: Page, name: string) =>
          on
            .getByRole("list", { name: "ownership changes and KSEI moves" })
            .getByRole("listitem", { name }),
      },
    ]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`${DASHBOARD}/stocks/E2IN?tab=ownership-changes`)
      const row = rowOf(page, "PT Dana Lestari")
      const badge = row.getByRole("button", { name: "Not adding up" })
      const purpose = row.getByRole("button", { name: "Divestasi" })
      const lots = row.getByRole("button", { name: /50,000 → 40,000 lots/ })
      const shares = page.getByRole("tooltip").filter({
        hasText: "5,000,000 → 4,000,000 shares as filed",
      })
      for (const trigger of [purpose, lots, badge]) {
        await expectTooltipReady(trigger)
        await expect(trigger).toHaveCSS("border-top-width", "0px")
        await expect(trigger).toHaveCSS("padding-left", "0px")
        await expect(trigger).toHaveCSS("background-color", "rgba(0, 0, 0, 0)")
      }
      await lots.hover()
      await expect(shares).toHaveText(
        "5,000,000 → 4,000,000 shares as filed\nNet change ▼ 1,000,000 shares"
      )
      await page.mouse.move(0, 0)
      await expect(shares).toBeHidden()
      // The Tab key goes from the holder's name to the badge, to the lots,
      // one stop for all three figures, and on to the purpose.
      await row
        .getByRole("link", { name: "PT Dana Lestari", exact: true })
        .focus()
      await page.keyboard.press("Tab")
      await expect(badge).toBeFocused()
      await expect(badge).toHaveCSS("outline-style", "solid")
      await expect(badge).toHaveCSS("outline-width", "2px")
      await expect(page.getByRole("tooltip")).toBeVisible()
      await page.keyboard.press("Tab")
      await expect(lots).toBeFocused()
      await expect(lots).toHaveCSS("outline-style", "solid")
      await expect(lots).toHaveCSS("outline-width", "2px")
      await expect(shares).toBeVisible()
      await expect(async () => {
        await page.keyboard.press("Tab")
        await expect(purpose).toBeFocused({ timeout: 100 })
      }).toPass()
      await expect(purpose).toHaveCSS("outline-style", "solid")
      await expect(purpose).toHaveCSS("outline-width", "2px")
    }
  })

  test("pages 50 changes at a time, Older and Newer in the URL and kept on reload", async ({
    page,
  }) => {
    await page.goto(`${DASHBOARD}/stocks/E2PG?tab=ownership-changes`)
    const rows = insiderTable(page).getByRole("row")
    // The header row and 50.
    await expect(rows).toHaveCount(51)
    await expect(rows.nth(1)).toContainText("Holder 55")
    await expect(rows.nth(50)).toContainText("Holder 6")
    const pages = page.getByRole("navigation", {
      name: "Pages of ownership changes and KSEI moves",
    })
    await expect(pages.getByRole("link", { name: "Newer" })).toHaveCount(0)
    await expect(async () => {
      await pages.getByRole("link", { name: "Older" }).click()
      await expect(page).toHaveURL(/[?&]older=/, { timeout: 1000 })
    }).toPass()
    await expect(page).toHaveURL(/\?tab=ownership-changes&older=/)
    await expect(rows).toHaveCount(6)
    await expect(rows.nth(1)).toContainText("Holder 5")
    await expect(rows.nth(5)).toContainText("Holder 1")
    await expect(pages.getByRole("link", { name: "Older" })).toHaveCount(0)
    await page.reload()
    await expect(rows).toHaveCount(6)
    await pages.getByRole("link", { name: "Newer" }).click()
    await expect(page).toHaveURL(/[?&]newer=/)
    await expect(rows).toHaveCount(51)
    await expect(rows.nth(1)).toContainText("Holder 55")
    await expect(pages.getByRole("link", { name: "Newer" })).toHaveCount(0)
    // Back returns to the older page.
    await page.goBack()
    await expect(rows).toHaveCount(6)
  })

  test("filters to directors and commissioners, a buy or a sell, each in the URL and kept on reload", async ({
    page,
  }) => {
    await page.goto(`${DASHBOARD}/stocks/E2IN?tab=ownership-changes`)
    const rows = insiderTable(page).getByRole("row")
    await expect(rows).toHaveCount(3)
    const filters = page.getByRole("group", {
      name: "Filter ownership changes and KSEI moves",
    })
    const toggle = (name: string) => filters.getByRole("button", { name })
    await expect(async () => {
      await toggle("Directors and commissioners").click()
      await expect(page).toHaveURL(/[?&]role=director-or-commissioner/, {
        timeout: 1000,
      })
    }).toPass()
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(1)).toContainText("Budi Santoso")
    await expect(toggle("Directors and commissioners")).toHaveAttribute(
      "aria-pressed",
      "true"
    )

    await toggle("Directors and commissioners").click()
    await toggle("Has sell").click()
    await expect(page).toHaveURL(/\?tab=ownership-changes&hasSell=true$/)
    await expect(rows).toHaveCount(3)
    await toggle("Has buy").click()
    await expect(page).toHaveURL(/[?&]hasBuy=true/)
    await expect(page).toHaveURL(/[?&]hasSell=true/)
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(1)).toContainText("Budi Santoso")

    await page.reload()
    await expect(rows).toHaveCount(2)
    await expect(toggle("Has buy")).toHaveAttribute("aria-pressed", "true")
    await expect(toggle("Has sell")).toHaveAttribute("aria-pressed", "true")
  })

  test("a holder's name filters to its holder key, shown as a chip that clears it", async ({
    page,
  }) => {
    await page.goto(`${DASHBOARD}/stocks/E2IN?tab=ownership-changes`)
    const rows = insiderTable(page).getByRole("row")
    await expect(rows).toHaveCount(3)
    await insiderRow(page, "PT Dana Lestari")
      .getByRole("link", { name: "PT Dana Lestari", exact: true })
      .click()
    await expect(page).toHaveURL(/[?&]holder=pt\+dana\+lestari/)
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(1)).toContainText("PT Dana Lestari")
    await expect(page.getByText("Holder: PT Dana Lestari")).toBeVisible()
    await page.getByRole("button", { name: "Clear holder filter" }).click()
    await expect(page).toHaveURL(/\/stocks\/E2IN\?tab=ownership-changes$/)
    await expect(rows).toHaveCount(3)
    await expect(page.getByText("Holder: PT Dana Lestari")).toHaveCount(0)
  })

  test("says how far back it is read, and why it is empty: nothing read back to that day, or no ownership change matching the filters, which Clear filters clears", async ({
    page,
  }) => {
    const NOTE =
      "Read back to 10 November 2026; older ownership changes are still being read."
    // Seeded and opened until it shows: disclosures-admin.spec.ts empties
    // the disclosure index once, at any moment.
    const openCatchingUp = (code: string, shown: string) =>
      expect(async () => {
        seedListedDisclosures([UNREAD_CHANGE])
        await page.goto(`${DASHBOARD}/stocks/${code}?tab=ownership-changes`)
        await expect(page.getByText(shown)).toBeVisible({ timeout: 2000 })
      }).toPass()
    await openCatchingUp("E2IN", NOTE)
    const rows = insiderTable(page).getByRole("row")
    await expect(rows).toHaveCount(3)

    await page.goto(
      `${DASHBOARD}/stocks/E2IN?tab=ownership-changes&hasBuy=true&holder=nobody`
    )
    await expect(
      page.getByText("No ownership change or KSEI move matches these filters")
    ).toBeVisible()
    await expect(insiderTable(page)).toHaveCount(0)
    await page.getByRole("button", { name: "Clear filters" }).click()
    await expect(page).toHaveURL(/\/stocks\/E2IN\?tab=ownership-changes$/)
    await expect(rows).toHaveCount(3)
    await expect(
      page
        .getByRole("group", { name: "Filter ownership changes and KSEI moves" })
        .getByRole("button", { name: "Has buy" })
    ).toHaveAttribute("aria-pressed", "false")

    // A stock with none, while older ones are still being read.
    await openCatchingUp(
      "E2NO",
      "No ownership changes read for E2NO back to 10 November 2026"
    )
    await expect(page.getByText(NOTE)).toHaveCount(0)
  })

  test("pages keep the filters, and a filter opens the newest page", async ({
    page,
  }) => {
    await page.goto(
      `${DASHBOARD}/stocks/E2PG?tab=ownership-changes&role=director-or-commissioner`
    )
    const rows = insiderTable(page).getByRole("row")
    await expect(rows).toHaveCount(51)
    const pages = page.getByRole("navigation", {
      name: "Pages of ownership changes and KSEI moves",
    })
    await expect(async () => {
      await pages.getByRole("link", { name: "Older" }).click()
      await expect(page).toHaveURL(/[?&]older=/, { timeout: 1000 })
    }).toPass()
    await expect(page).toHaveURL(/[?&]role=director-or-commissioner/)
    // Holder 1 is not a director.
    await expect(rows).toHaveCount(5)
    await expect(rows.nth(4)).toContainText("Holder 2")

    await page
      .getByRole("group", { name: "Filter ownership changes and KSEI moves" })
      .getByRole("button", { name: "Directors and commissioners" })
      .click()
    await expect(page).toHaveURL(/\/stocks\/E2PG\?tab=ownership-changes$/)
    await expect(rows).toHaveCount(51)
    await expect(rows.nth(1)).toContainText("Holder 55")
  })

  test("on a phone and at 1280 px each row is a card; from 1440 px the table shows every column with no scrolling", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${DASHBOARD}/stocks/E2IN?tab=ownership-changes`)
    await expect(insiderTable(page)).toBeHidden()
    const card = page
      .getByRole("list", { name: "ownership changes and KSEI moves" })
      .getByRole("listitem", { name: "Budi Santoso, 10 Nov 2026" })
    await expect(card).toBeVisible()
    await expect(card).toContainText("Director/commissioner")
    await expect(card).toContainText("3.44% → 4.30%")
    await expect(card).toContainText("100 → 125.54 lots")
    await expect(card).toContainText("▲ 25.54 lots")
    await expect(card).toContainText("Buys · Sells · Other2 · 1 · 1")
    await expect(card.getByRole("link", { name: /^IDX file/ })).toBeVisible()
    // Nothing scrolls sideways, and the filters end where the cards do.
    const filters = page.getByRole("group", {
      name: "Filter ownership changes and KSEI moves",
    })
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 })
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth
        )
      ).toBe(true)
      const right = async (locator: Locator) => {
        const box = (await locator.boundingBox())!
        return box.x + box.width
      }
      expect(await right(filters)).toBeLessThanOrEqual(await right(card))
    }

    // Beside the Shell's sidebar a 1280 px screen has room for cards alone.
    await page.setViewportSize({ width: 1280, height: 900 })
    await expect(card).toBeVisible()
    await expect(insiderTable(page)).toBeHidden()
    for (const width of [1440, 5120]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(insiderTable(page)).toBeVisible()
      await expect(
        page.getByRole("list", { name: "ownership changes and KSEI moves" })
      ).toBeHidden()
      for (const header of [
        "Published or KSEI day Transactions",
        "Holder",
        "Stake before → after Net change",
        "Buys · Sells · Other",
        "Avg buy Avg sell",
        "Brokers",
        "Purpose",
        "Source",
      ])
        await expect(
          insiderTable(page).getByRole("columnheader", {
            name: header,
            exact: true,
          })
        ).toBeVisible()
      // The table fits the page: nothing scrolls sideways.
      expect(
        await insiderTable(page).evaluate(
          (table) =>
            table.parentElement!.scrollWidth <= table.parentElement!.clientWidth
        )
      ).toBe(true)
    }
  })
})

// E2CR's ownership changes, one a day from 3 Nov 2026, each titled in
// ArchiveDb: an original, its correction, a company's own two kinds of
// correction, and IDX's (Publish), which marks none. The newest first.
const CORRECTED = [
  ["Sari Wijaya", "Laporan Kepemilikan Saham"],
  ["Sari Wijaya", "Laporan Kepemilikan Saham (KOREKSI)"],
  ["Agus Pratama", "Ralat Laporan Perubahan Kepemilikan Saham"],
  ["Dewi Lestiani", "Koreksi atas Laporan Kepemilikan Saham"],
  ["PT Investama Contoh", "Laporan Kepemilikan Saham (Publish)"],
].map(([name = "", title = ""], index) => ({
  key: `202611${String(3 + index).padStart(2, "0")}090000-0000${index + 1}/E2E/CORRECTED`,
  name,
  title,
}))

// E2KS's one ownership change, whose two days of buying KSEI's record shows
// on 9 and 10 November 2026.
const KSEI_CHANGE: SeededInsiderChange = {
  key: "20261111090000-00001/E2E/KSEI",
  stock: "E2KS",
  publishedAt: "2026-11-11T02:00:00.000Z",
  path: "/StaticData/E2KS/1.pdf",
  holders: [
    {
      holder: "PT Dana Lestari",
      holderKey: "DANA LESTARI",
      director: 0,
      sharesBefore: 60_000_000,
      sharesAfter: 65_000_000,
      percentBefore: 6,
      percentAfter: 6.5,
      addsUp: true,
      transactions: [
        { shares: 2_000_000, date: "2026-11-05" },
        { shares: 3_000_000, date: "2026-11-06" },
      ].map((each) => ({
        ...each,
        kind: "buy",
        ownership: "direct",
        price: 500,
        purpose: "Investasi",
      })),
    },
  ],
}
const KSEI_LINES = [
  {
    day: "2026-11-09",
    change: 1_900_000,
    stake: [600, 619],
    custodians: ["PT BANK CONTOH"],
  },
  {
    day: "2026-11-10",
    change: 3_100_000,
    stake: [619, 650],
    custodians: ["MANDIRI SEKURITAS", "PT BANK CONTOH"],
  },
] as const

test.describe("the Insider tab's KSEI links", () => {
  test.use({
    storageState: MEMBER.storageState,
    viewport: INSIDER_TABLE_VIEWPORT,
  })

  test("a filed row KSEI's record agrees with names its brokers and links to Daily holders on that day, in the table and on a card", async ({
    page,
  }) => {
    seedOwnershipChanges([KSEI_CHANGE])
    const row = insiderRow(page, "PT Dana Lestari")
    // Seeded and opened until it shows: the Daily holders tests drop every
    // line of KSEI's record as they seed theirs, at any moment.
    const open = () =>
      expect(async () => {
        seedKseiLines(
          KSEI_LINES.map((line) => ({
            ...line,
            stock: "E2KS",
            name: "DANA LESTARI PT",
            holderKey: "DANA LESTARI",
            move: "up",
          }))
        )
        await page.goto(`${DASHBOARD}/stocks/E2KS?tab=ownership-changes`)
        await expect(row.getByRole("link", { name: /^KSEI/ })).toBeVisible({
          timeout: 2000,
        })
      }).toPass()
    await open()
    await expect(row.getByRole("cell").nth(5)).toHaveText("CCCustodian")
    await expect(row.getByRole("cell").last()).toHaveText("IDXKSEI")
    // What was filed stays as filed.
    await expect(row).toContainText("600,000 → 650,000 lots")

    await page.setViewportSize({ width: 390, height: 844 })
    const card = page
      .getByRole("list", { name: "ownership changes and KSEI moves" })
      .getByRole("listitem")
    await expect(card).toContainText("BrokersCCCustodian")
    await expect(card).toContainText("SourceIDXKSEI")
    await card
      .getByRole("link", {
        name: "KSEI's record of PT Dana Lestari, 10 Nov 2026",
      })
      .click()
    await expect(page).toHaveURL(
      `${DASHBOARD}/stocks/E2KS?tab=holdings&holdersDay=2026-11-10#daily-holders`
    )
  })
})

// E2TX's one ownership change of 60 transactions: one KSEI's record shows on
// 9 November 2026, one that states nothing, and buys of a month before it.
const LONG_CHANGE: SeededInsiderChange = {
  key: "20261111090000-00001/E2E/LONG",
  stock: "E2TX",
  publishedAt: "2026-11-11T02:00:00.000Z",
  path: "/StaticData/E2TX/1.pdf",
  holders: [
    {
      holder: "PT Dana Lestari",
      holderKey: "DANA LESTARI",
      director: 0,
      sharesBefore: 60_000_000,
      sharesAfter: 65_000_000,
      percentBefore: 6,
      percentAfter: 6.5,
      addsUp: true,
      transactions: [
        {
          kind: "sell",
          ownership: "direct",
          shares: 1_234_567_854,
          price: 12_350,
          date: "2026-11-05",
          purpose:
            "Repo dengan PT Sekuritas Contoh untuk kebutuhan pendanaan operasional grup",
        },
        {
          kind: "other",
          ownership: null,
          shares: null,
          price: null,
          date: null,
          purpose: null,
        },
        ...Array.from({ length: 58 }, (_, index) => ({
          kind: "buy" as const,
          ownership: "direct" as const,
          shares: 100_000 + index,
          price: 500 + index,
          date: `2026-10-${String(1 + Math.floor(index / 3)).padStart(2, "0")}`,
          purpose: "Investasi",
        })),
      ],
    },
  ],
}

test.describe("the Insider tab's transactions", () => {
  test.use({
    storageState: MEMBER.storageState,
    viewport: INSIDER_TABLE_VIEWPORT,
  })

  // Seeded and opened until KSEI's record shows, as the KSEI links' test.
  const open = (page: Page) =>
    expect(async () => {
      seedKseiLines([
        {
          day: "2026-11-09",
          stock: "E2TX",
          name: "DANA LESTARI PT",
          holderKey: "DANA LESTARI",
          move: "down",
          change: -1_234_567_854,
          stake: [650, 600],
          custodians: ["MANDIRI SEKURITAS"],
        },
      ])
      await page.goto(`${DASHBOARD}/stocks/E2TX?tab=ownership-changes`)
      await expect(
        page.getByRole("link", { name: /^KSEI's record/ })
      ).toBeVisible({ timeout: 2000 })
    }).toPass()

  const button = (within: Locator) =>
    within.getByRole("button", {
      name: "60 transactions of PT Dana Lestari, 11 Nov 2026",
    })
  const list = (within: Locator) =>
    within.getByRole("group", {
      name: "Transactions of PT Dana Lestari, 11 Nov 2026",
    })
  // Neither the page nor anything in `inside` scrolls or spills sideways.
  const expectNoSpill = async (page: Page, inside: Locator) => {
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true)
    expect(
      await inside.evaluate((root) =>
        [root, ...root.querySelectorAll("*")]
          .filter((each) => each.scrollWidth > each.clientWidth + 1)
          .filter((each) => getComputedStyle(each).display !== "inline")
          .map((each) => each.outerHTML.slice(0, 200))
      )
    ).toEqual([])
  }

  test.beforeAll(() => {
    seedOwnershipChanges([LONG_CHANGE])
  })

  test("a row opens by keyboard to every transaction as filed, with its broker where KSEI's record shows one, and leaves the row as it was", async ({
    page,
  }) => {
    await open(page)
    const table = insiderTable(page)
    const heads = () =>
      table
        .getByRole("columnheader", {
          name: /^(Holder|Brokers|Purpose|Source)$/,
        })
        .evaluateAll((each) =>
          each
            .filter((head) => head.closest('[role="group"]') === null)
            .map((head) => head.getBoundingClientRect().width)
        )
    const toggle = button(table)
    await expect(toggle).toBeEnabled()
    await expect(toggle).toHaveAttribute("aria-expanded", "false")
    const before = await heads()
    expect(before).toHaveLength(4)
    await toggle.focus()
    await page.keyboard.press("Enter")
    await expect(toggle).toHaveAttribute("aria-expanded", "true")
    const rows = list(table)
      .getByRole("row")
      .filter({ has: page.locator("td") })
    await expect(rows).toHaveCount(60)
    await expect(rows.nth(0).getByRole("cell")).toHaveText([
      "5 Nov 2026",
      "Sell",
      "12,345,678.54",
      "12,350",
      "CC",
      "Repo dengan PT Sekuritas Contoh untuk kebutuhan pendanaan operasional grup",
    ])
    await expect(rows.nth(1).getByRole("cell")).toHaveText([
      "—",
      "Other",
      "—",
      "—",
      "—",
      "—",
    ])
    await expect(rows.nth(59).getByRole("cell")).toHaveText([
      "20 Oct 2026",
      "Buy",
      "1,000.57",
      "557",
      NO_BROKER,
      "Investasi",
    ])
    expect(await heads()).toEqual(before)

    // The Tab key goes from the purpose and the sources on to the first lots.
    const lots = rows.nth(0).getByRole("button", { name: "12,345,678.54" })
    await expect(async () => {
      await page.keyboard.press("Tab")
      await expect(lots).toBeFocused({ timeout: 100 })
    }).toPass()
    await expect(
      page.getByRole("tooltip").filter({ hasText: "shares as filed" })
    ).toHaveText("1,234,567,854 shares as filed")

    await toggle.focus()
    await page.keyboard.press("Space")
    await expect(toggle).toHaveAttribute("aria-expanded", "false")
    await expect(list(table)).toHaveCount(0)
  })

  test("60 transactions fit a phone, 1280 px, 1366 px and 5120 px with nothing scrolling sideways, side by side where wide", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page)
    const card = page
      .getByRole("list", { name: "Ownership changes" })
      .getByRole("listitem")
    await expect(button(card)).toHaveText("60 transactions")
    await button(card).click()
    const first = list(card).getByRole("table").first()
    for (const width of [360, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 })
      await expect(list(card)).toBeVisible()
      await expect(first).toContainText("12,345,678.54")
      await expectNoSpill(page, list(card))
    }
    // The table's row is open too.
    const table = insiderTable(page)
    for (const [width, abreast] of [
      [1366, 1],
      [5120, 3],
    ] as const) {
      await page.setViewportSize({ width, height: 900 })
      await expect(list(table)).toBeVisible()
      await expectNoSpill(page, list(table))
      const tops = await list(table)
        .getByRole("table")
        .evaluateAll((each) => each.map((one) => one.getBoundingClientRect().y))
      expect(tops.filter((top) => top === tops[0])).toHaveLength(abreast)
    }
  })
})

// E2KM's KSEI moves nobody filed, on days no above-5% day is parsed for, and
// its one ownership change, published on a day with two of them.
const UNFILED_LINES: ReadonlyArray<SeededKseiLine> = (
  [
    ["2026-10-08", "SARI WIJAYA", "new", 52_000_054, [null, 520], 52_000_054],
    ["2026-10-07", "BUDI SANTOSO", "up", 1_054, [611, 612], 61_001_054],
    ["2026-10-07", "PT DANA LESTARI", "down", -300_000, [719, 716], 71_600_000],
    [
      "2026-10-06",
      "SARI WIJAYA",
      "off list",
      -50_300_000,
      [503, null],
      undefined,
    ],
  ] as const
).map(([day, name, move, change, stake, held]) => ({
  day,
  stock: "E2KM",
  name,
  holderKey: name.replace("PT ", ""),
  move,
  change,
  stake,
  custodians: ["MANDIRI SEKURITAS", "PT BANK CONTOH"],
  ...(held !== undefined && { held }),
}))
const BESIDE_MOVES: SeededInsiderChange = {
  key: "20261007090000-00001/E2E/MOVES",
  stock: "E2KM",
  publishedAt: "2026-10-07T02:00:00.000Z",
  path: "/StaticData/E2KM/1.pdf",
  holders: [
    {
      holder: "PT Dana Lestari",
      holderKey: "DANA LESTARI",
      director: 0,
      sharesBefore: 72_000_000,
      sharesAfter: 71_900_000,
      percentBefore: 7.2,
      percentAfter: 7.19,
      addsUp: true,
      transactions: [
        {
          kind: "sell",
          ownership: "direct",
          shares: 100_000,
          price: 500,
          date: "2026-10-01",
          purpose: "Divestasi",
        },
      ],
    },
  ],
}
// E2KR's moves of a director, of one its newest ownership change no longer
// calls a director, and of a holder that never filed.
const ROLE_LINES: ReadonlyArray<SeededKseiLine> = [
  "SARI WIJAYA",
  "BUDI SANTOSO",
  "DEWI LESTIANI",
].map((name) => ({
  day: "2026-10-07",
  stock: "E2KR",
  name,
  holderKey: name,
  move: "up",
  change: 1_000_000,
  stake: [600, 610],
  custodians: ["MANDIRI SEKURITAS"],
  held: 61_000_000,
}))
const ROLE_CHANGES: ReadonlyArray<SeededInsiderChange> = (
  [
    ["20260901090000-00001/E2E/ROLES", "SARI WIJAYA", 0],
    ["20260902090000-00001/E2E/ROLES", "SARI WIJAYA", 1],
    ["20260901090000-00002/E2E/ROLES", "BUDI SANTOSO", 1],
    ["20260902090000-00002/E2E/ROLES", "BUDI SANTOSO", 0],
  ] as const
).map(([key, name, director]) => ({
  key,
  stock: "E2KR",
  publishedAt: `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}T02:00:00.000Z`,
  path: `/StaticData/E2KR/${key.slice(0, 20)}.pdf`,
  holders: [
    {
      holder: name,
      holderKey: name,
      director,
      sharesBefore: 60_000_000,
      sharesAfter: 60_000_000,
      percentBefore: 6,
      percentAfter: 6,
      addsUp: true,
      transactions: [],
    },
  ],
}))
// E2KP's 55 moves, one a day from 1 August 2026.
const PAGED_LINES: ReadonlyArray<SeededKseiLine> = Array.from(
  { length: 55 },
  (_, index) => ({
    day: new Date(Date.UTC(2026, 7, 1 + index)).toISOString().slice(0, 10),
    stock: "E2KP",
    name: `MOVER ${index + 1}`,
    holderKey: `${index + 1} MOVER`,
    move: "up",
    change: 100,
    stake: [600, 601],
    custodians: [],
  })
)

test.describe("the Insider tab's KSEI moves", () => {
  test.use({
    storageState: MEMBER.storageState,
    viewport: INSIDER_TABLE_VIEWPORT,
  })

  const seed = () => {
    seedOwnershipChanges([BESIDE_MOVES, ...ROLE_CHANGES])
    seedKseiLines([...UNFILED_LINES, ...ROLE_LINES, ...PAGED_LINES])
  }
  // Seeds, opens `search` on `stock` and checks what `shown` does, until it
  // holds: the Daily holders tests drop every line of KSEI's record as they
  // seed theirs, at any moment.
  const opened = (
    page: Page,
    search: string,
    shown: () => Promise<void>,
    stock = "E2KM"
  ) =>
    expect(async () => {
      seed()
      await page.goto(
        `${DASHBOARD}/stocks/${stock}?tab=ownership-changes${search}`
      )
      await shown()
    }).toPass()
  const FAST = { timeout: 2000 }

  test("a move nobody filed is a row at its KSEI day, after the rows filed that day, with a dash for what KSEI doesn't state", async ({
    page,
  }) => {
    const rows = insiderTable(page).getByRole("row")
    await opened(page, "", () => expect(rows).toHaveCount(6, FAST))
    const cells = (row: number) => rows.nth(row).getByRole("cell")
    await expect(cells(1)).toHaveText([
      "8 Oct 2026—",
      "SARI WIJAYANew",
      "below 5% → 5.20%— → 520,000.54 lots—",
      "—",
      "——",
      "CCCustodian",
      "—",
      "KSEI",
    ])
    await expect(rows.nth(2)).toContainText("PT Dana Lestari")
    await expect(cells(2).last()).toHaveText("IDX")
    await expect(cells(3).nth(1)).toHaveText("BUDI SANTOSOUp")
    await expect(cells(3).nth(2)).toHaveText(
      "6.11% → 6.12%610,000 → 610,010.54 lots▲ 10.54 lots"
    )
    await expect(cells(4).nth(1)).toHaveText("PT DANA LESTARIDown")
    await expect(cells(5).nth(1)).toContainText("SARI WIJAYAOff list")
    await expect(cells(5).nth(2)).toHaveText(
      "5.03% → below 5%503,000 → — lots—"
    )
    await expect(
      page.getByText(
        "KSEI moves start on 6 December 2023 and cover only holders above 5%."
      )
    ).toBeVisible()

    // The exact shares, by hover and by the Tab key from the holder's name.
    const budi = insiderRow(page, "BUDI SANTOSO")
    const shares = page
      .getByRole("tooltip")
      .filter({ hasText: "61,000,000 → 61,001,054 shares in KSEI's record" })
    const lots = budi.getByRole("button", { name: /610,010.54 lots/ })
    await expectTooltipReady(lots)
    await lots.hover()
    await expect(shares).toContainText("Net change ▲ 1,054 shares")
    await page.mouse.move(0, 0)
    await expect(shares).toBeHidden()
    await budi.getByRole("link", { name: "BUDI SANTOSO", exact: true }).focus()
    await page.keyboard.press("Tab")
    await expect(lots).toBeFocused()
    await expect(shares).toBeVisible()

    await budi
      .getByRole("link", { name: "KSEI's record of BUDI SANTOSO, 7 Oct 2026" })
      .click()
    await expect(page).toHaveURL(
      `${DASHBOARD}/stocks/E2KM?tab=holdings&holdersDay=2026-10-07#daily-holders`
    )
  })

  test("the source filter shows All, Filed or KSEI, in the URL, alone and with the others", async ({
    page,
  }) => {
    const rows = insiderTable(page).getByRole("row")
    const source = page.getByRole("radiogroup", { name: "Source" })
    const pick = (name: string) =>
      source.getByRole("radio", { name, exact: true }).click(FAST)
    await opened(page, "", () => expect(rows).toHaveCount(6, FAST))
    // Disabled until the page hydrates, which a busy machine takes a while to.
    await expect(
      source.getByRole("radio", { name: "KSEI", exact: true })
    ).toBeEnabled({ timeout: 15_000 })
    // Each pick reads the list again, so the lines are seeded again, but the
    // page isn't loaded again.
    await expect(async () => {
      seed()
      await pick("KSEI")
      await expect(page).toHaveURL(/\?tab=ownership-changes&source=ksei$/, FAST)
      await expect(rows).toHaveCount(5, FAST)
      await expect(insiderTable(page)).not.toContainText("PT Dana Lestari")
      await pick("Filed")
      await expect(page).toHaveURL(
        /\?tab=ownership-changes&source=filed$/,
        FAST
      )
      await expect(rows).toHaveCount(2, FAST)
      await pick("All")
      await expect(page).toHaveURL(/\?tab=ownership-changes$/, FAST)
      await expect(rows).toHaveCount(6, FAST)
    }).toPass()

    // Opened from its URL, as on reload, a holder's rows of both sources.
    await opened(page, "&holder=DANA+LESTARI", () =>
      expect(rows).toHaveCount(3, FAST)
    )
    await opened(page, "&source=ksei&holder=BUDI+SANTOSO", async () => {
      await expect(rows).toHaveCount(2, FAST)
      await expect(page.getByText("Holder: BUDI SANTOSO")).toBeVisible(FAST)
    })
    await expect(source.getByRole("radio", { name: "KSEI" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    await opened(page, "&hasSell=true", () => expect(rows).toHaveCount(2, FAST))
    await opened(page, "&source=ksei&hasSell=true", () =>
      expect(page.getByText("No KSEI move matches these filters")).toBeVisible(
        FAST
      )
    )
    await page.getByRole("button", { name: "Clear filters" }).click()
    await expect(page).toHaveURL(/\/stocks\/E2KM\?tab=ownership-changes$/)
  })

  test("a link to a page left without a row says only that, and leads to the newest page with its filters", async ({
    page,
  }) => {
    const rows = insiderTable(page).getByRole("row")
    // Past the oldest move, as once a report accounted for a page's last.
    await opened(page, "&source=ksei&older=KSEI:2026-10-05:EKO%231", () =>
      expect(page.getByText("Nothing on this page")).toBeVisible(FAST)
    )
    await expect(page.getByText("There is no KSEI move since")).toBeHidden()
    await expect(page.getByText(/^No (KSEI|ownership)/)).toBeHidden()
    const newest = page.getByRole("button", { name: "Newest page" })
    await newest.click()
    await expect(page).toHaveURL(/\?tab=ownership-changes&source=ksei$/)
    await expect(rows).toHaveCount(5)
  })

  test("tags a director's KSEI moves by the newest report, says so on hover and focus, and keeps them under the role filter, in the table and on a card", async ({
    page,
  }) => {
    const rows = insiderTable(page).getByRole("row")
    const source = page
      .getByRole("tooltip")
      .filter({ hasText: "the holder's newest ownership change" })
    const said =
      "Role as stated in the holder's newest ownership change for this stock. KSEI's record states none."
    await opened(
      page,
      "&source=ksei",
      () => expect(rows).toHaveCount(4, FAST),
      "E2KR"
    )
    await expect(
      rows.filter({ hasText: "BUDI SANTOSO" }).getByRole("cell").nth(1)
    ).toHaveText("BUDI SANTOSOUp")
    await expect(
      rows.filter({ hasText: "DEWI LESTIANI" }).getByRole("cell").nth(1)
    ).toHaveText("DEWI LESTIANIUp")
    const sari = insiderRow(page, "SARI WIJAYA")
    await expect(sari.getByRole("cell").nth(1)).toHaveText(
      "SARI WIJAYAUpDirector/commissioner"
    )
    const tag = sari.getByRole("button", { name: "Director/commissioner" })
    await expectTooltipReady(tag)
    await tag.hover()
    await expect(source).toHaveText(said)
    await page.mouse.move(0, 0)
    await expect(source).toBeHidden()
    await sari.getByRole("link", { name: "SARI WIJAYA", exact: true }).focus()
    await page.keyboard.press("Tab")
    await expect(tag).toBeFocused()
    await expect(source).toHaveText(said)

    // The role filter alone: her move, and each report that calls its holder
    // a director.
    await opened(
      page,
      "&role=director-or-commissioner",
      async () => {
        await expect(rows).toHaveCount(4, FAST)
        await expect(rows.nth(1)).toContainText("7 Oct 2026", FAST)
      },
      "E2KR"
    )
    await expect(rows.nth(1).getByRole("cell").nth(1)).toHaveText(
      "SARI WIJAYAUpDirector/commissioner"
    )
    await expect(rows.nth(2)).toContainText("2 Sep 2026")
    await expect(rows.nth(3)).toContainText("BUDI SANTOSO")

    await page.setViewportSize({ width: 390, height: 844 })
    const card = page
      .getByRole("list", { name: "ownership changes and KSEI moves" })
      .getByRole("listitem", { name: "SARI WIJAYA, 7 Oct 2026, KSEI move" })
    const cardTag = card.getByRole("button", { name: "Director/commissioner" })
    await cardTag.hover()
    await expect(source).toHaveText(said)
    await page.mouse.move(0, 0)
    await expect(source).toBeHidden()
    await card.getByRole("link", { name: "SARI WIJAYA", exact: true }).focus()
    await page.keyboard.press("Tab")
    await expect(cardTag).toBeFocused()
    await expect(source).toHaveText(said)
    for (const width of [360, 390, 1280, 1366, 5120]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(
        page.getByRole("button", { name: "Director/commissioner" })
      ).toHaveCount(1)
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth
        )
      ).toBe(true)
    }
  })

  test("pages KSEI moves, Older and Newer, in the URL", async ({ page }) => {
    const rows = insiderTable(page).getByRole("row")
    const pages = page.getByRole("navigation", {
      name: "Pages of ownership changes and KSEI moves",
    })
    await opened(
      page,
      "",
      async () => {
        await expect(rows).toHaveCount(51, FAST)
        await expect(rows.nth(50)).toContainText("MOVER 6")
        await pages.getByRole("link", { name: "Older" }).click(FAST)
        await expect(page).toHaveURL(/[?&]older=KSEI/, FAST)
        await expect(rows).toHaveCount(6, FAST)
        await expect(rows.nth(1)).toContainText("MOVER 5")
        await pages.getByRole("link", { name: "Newer" }).click(FAST)
        await expect(page).toHaveURL(/[?&]newer=KSEI/, FAST)
        await expect(rows).toHaveCount(51, FAST)
        await expect(rows.nth(1)).toContainText("MOVER 55")
      },
      "E2KP"
    )
  })

  test("is a card with the same fields on a phone and at 1280 px, and from 1366 px a row of a table that fits", async ({
    page,
  }) => {
    const card = page
      .getByRole("list", { name: "ownership changes and KSEI moves" })
      .getByRole("listitem", { name: "BUDI SANTOSO, 7 Oct 2026, KSEI move" })
    await page.setViewportSize({ width: 390, height: 844 })
    await opened(page, "", () => expect(card).toBeVisible(FAST))
    await expect(card).toHaveText(
      "BUDI SANTOSOUp6.11% → 6.12%610,000 → 610,010.54 lots▲ 10.54 lots" +
        "KSEI day7 Oct 2026Buys · Sells · Other—Avg buy—Avg sell—" +
        "Transactions—BrokersCCCustodianSourceKSEIPurpose—"
    )
    for (const width of [360, 390, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(card).toBeVisible()
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth
        )
      ).toBe(true)
    }
    for (const width of [1366, 5120]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(insiderTable(page)).toBeVisible()
      await expect(card).toBeHidden()
      expect(
        await insiderTable(page).evaluate(
          (table) =>
            table.parentElement!.scrollWidth <= table.parentElement!.clientWidth
        )
      ).toBe(true)
    }
  })
})

// Seeded and opened until a tag shows: disclosures-admin.spec.ts empties the
// disclosure index once, at any moment.
const openCorrected = (page: Page) =>
  expect(async () => {
    seedListedDisclosures(
      CORRECTED.map(({ key, title }) => ({
        key,
        stockCode: "E2CR",
        title,
        category: "ownership-change",
      }))
    )
    await page.goto(`${DASHBOARD}/stocks/E2CR?tab=ownership-changes`)
    await expect(insiderTable(page).getByRole("row").nth(4)).toContainText(
      "Correction",
      { timeout: 2000 }
    )
  }).toPass()

test.describe("the Insider tab's corrections and the admin's Disclosure link", () => {
  test.use({ viewport: INSIDER_TABLE_VIEWPORT })

  test.beforeAll(() => {
    seedOwnershipChanges(
      CORRECTED.map(({ key, name }) => ({
        key,
        stock: "E2CR",
        publishedAt: `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}T02:00:00.000Z`,
        path: `/StaticData/E2CR/${key.slice(15, 20)}.pdf`,
        holders: [
          {
            holder: name,
            director: 1,
            sharesBefore: 100,
            sharesAfter: 200,
            percentBefore: 1,
            percentAfter: 2,
            addsUp: true,
            transactions: [],
          },
        ],
      }))
    )
  })

  test.describe("for a member", () => {
    test.use({ storageState: MEMBER.storageState })

    test("tags each correction, the original still listed, and shows no admin link", async ({
      page,
    }) => {
      await openCorrected(page)
      const rows = insiderTable(page).getByRole("row")
      await expect(rows).toHaveCount(6)
      const tagged = [
        ["PT Investama Contoh", false],
        ["Dewi Lestiani", true],
        ["Agus Pratama", true],
        ["Sari Wijaya", true],
        ["Sari Wijaya", false],
      ] as const
      for (const [index, [name, correction]] of tagged.entries()) {
        const row = rows.nth(index + 1)
        await expect(row).toContainText(name)
        if (correction) await expect(row).toContainText("Correction")
        else await expect(row).not.toContainText("Correction")
      }
      await expect(
        insiderTable(page).getByRole("link", { name: /Disclosure list$/ })
      ).toHaveCount(0)
      await expect(rows.nth(1).getByRole("cell").last()).toHaveText("IDX")
    })
  })

  test.describe("for an admin", () => {
    test.use({ storageState: ADMIN.storageState })

    test("links each row to its disclosure in the Disclosure list", async ({
      page,
    }) => {
      await openCorrected(page)
      const corrected = insiderTable(page).getByRole("row").nth(4)
      await expect(corrected).toContainText("Correction")
      const link = corrected.getByRole("link", {
        name: "Disclosure of Sari Wijaya, 4 Nov 2026, in the Disclosure list",
      })
      await expect(link).toHaveText("Disclosure")
      await link.click()
      await expect(page).toHaveURL(
        /\/admin\/disclosures\/list\?(?=.*stockCode=E2CR)(?=.*category=ownership-change)(?=.*from=2026-11-04)(?=.*through=2026-11-04)/
      )
      const list = page.getByRole("table", { name: "Disclosures" })
      await expect(list).toContainText("Laporan Kepemilikan Saham (KOREKSI)")
      await expect(list).not.toContainText("Ralat")
    })
  })
})
