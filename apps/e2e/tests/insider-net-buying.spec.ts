// The Net buying table above the Insider tab's list (spec
// apinrdw/kumora#1165). Its counting rules are tested at the tab's read
// (apps/dashboard/tests/server/ownership-changes/net-buying.test.ts).
import type { Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow, wibDate } from "../support/clock"
import { seedListedDisclosures } from "../support/disclosures"
import {
  type SeededInsiderChange,
  type SeededInsiderTransaction,
  seedOwnershipChanges,
} from "../support/holdings"

const dayAgo = (days: number) => wibDate(marketNow() - days * 86_400_000)

// "12 Nov 2026", as the list names a day.
const dayName = (daysAgo: number) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
    .format(new Date(`${dayAgo(daysAgo)}T00:00:00Z`))
    .replace("Sept", "Sep")

let changes = 0

const key = (daysAgo: number, number: number) =>
  `${dayAgo(daysAgo).replaceAll("-", "")}090000-${String(number).padStart(5, "0")}/E2E/NETBUYING`

const trade = (
  kind: "buy" | "sell",
  shares: number,
  daysAgo: number,
  purpose = "Investasi"
): SeededInsiderTransaction => ({
  kind,
  shares,
  purpose,
  ownership: "direct",
  price: 100,
  date: dayAgo(daysAgo),
})

// One holder's ownership change published `daysAgo`.
const change = (
  stock: string,
  daysAgo: number,
  holder: Partial<SeededInsiderChange["holders"][number]>
): SeededInsiderChange => ({
  key: key(daysAgo, ++changes),
  stock,
  publishedAt: `${dayAgo(daysAgo)}T02:00:00.000Z`,
  path: `/StaticData/${stock}/${changes}.pdf`,
  holders: [
    {
      holder: "Budi Santoso",
      director: 1,
      sharesBefore: null,
      sharesAfter: null,
      percentBefore: null,
      percentAfter: null,
      addsUp: true,
      transactions: [],
      ...holder,
    },
  ],
})

const INDUK = {
  holder: "PT Induk Contoh",
  director: 0,
  sharesBefore: 900_000,
  sharesAfter: 600_000,
  transactions: [trade("sell", 300_000, 21)],
} as const

const CHANGES: ReadonlyArray<SeededInsiderChange> = [
  change("E2NB", 10, {
    transactions: [
      trade("buy", 100_000, 12),
      trade("buy", 500_000, 12, "Penempatan Repo"),
    ],
  }),
  change("E2NB", 200, { transactions: [trade("sell", 20_000, 201)] }),
  change("E2NB", 20, INDUK),
  // The same report filed again, and one whose shares don't add up.
  change("E2NB", 15, INDUK),
  change("E2NB", 14, {
    holder: "Agus Pratama",
    sharesBefore: 100,
    sharesAfter: 90_000,
    addsUp: false,
    transactions: [trade("buy", 300, 14)],
  }),
  // A second page of the list, with nothing to count.
  ...Array.from({ length: 50 }, (_, index) =>
    change("E2NB", 210, { holder: `Holder ${index + 1}`, director: 0 })
  ),
  change("E2NC", 10, { transactions: [trade("buy", 100, 12)] }),
  change("E2ND", 10, { transactions: [trade("sell", 100, 12, "Repo")] }),
]

const netBuying = (page: Page) =>
  page.getByRole("region", { name: "Net buying" })

const open = (page: Page, stock: string) =>
  page.goto(`${DASHBOARD}/stocks/${stock}?tab=ownership-changes`)

const DIRECTORS = [
  /^\+1,000 lots1,000 bought · 0 sold1 buyer$/,
  /^\+800 lots1,000 bought · 200 sold1 buyer · 1 seller$/,
]
const OTHERS = [
  /^[-−]3,000 lots0 bought · 3,000 sold1 seller$/,
  /^[-−]3,000 lots0 bought · 3,000 sold1 seller$/,
]
const LEFT_OUT =
  "Not counted in the last year: 1 report not adding up, 1 replaced by a later report, 1 with a repo."

const expectTable = async (page: Page) => {
  const table = netBuying(page).getByRole("table", { name: "Net buying" })
  await expect(table.getByRole("columnheader")).toHaveText([
    "Holders",
    "Last 3 months",
    "Last year",
  ])
  await expect(table.getByRole("row").nth(1).getByRole("cell")).toHaveText([
    "Directors and commissioners",
    ...DIRECTORS,
  ])
  await expect(table.getByRole("row").nth(2).getByRole("cell")).toHaveText([
    "Other holders",
    ...OTHERS,
  ])
}

const fitsAcross = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

test.describe("the Insider tab's Net buying table", () => {
  test.beforeAll(() => {
    seedOwnershipChanges(CHANGES)
  })

  test.use({ storageState: MEMBER.storageState })

  for (const [width, height] of [
    [1280, 800],
    [5120, 1440],
  ] as const)
    test(`shows each group's net lots over 3 months and a year, and what is left out, at ${width} px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height })
      await open(page, "E2NB")
      await expectTable(page)
      await expect(netBuying(page)).toContainText(LEFT_OUT)
      expect(await fitsAcross(page)).toBe(true)
    })

  test("stacks its groups on a phone, with nothing to scroll sideways", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, "E2NB")
    const groups = netBuying(page).getByRole("list", { name: "Net buying" })
    await expect(groups.getByRole("heading")).toHaveText([
      "Directors and commissioners",
      "Other holders",
    ])
    await expect(groups.getByRole("definition")).toHaveText([
      ...DIRECTORS,
      ...OTHERS,
    ])
    await expect(
      netBuying(page).getByRole("table", { name: "Net buying" })
    ).toBeHidden()
    expect(await fitsAcross(page)).toBe(true)
  })

  test("stays the same under the list's filters and on its next page", async ({
    page,
  }) => {
    await open(page, "E2NB")
    await expectTable(page)
    const filters = page.getByRole("group", {
      name: "Filter ownership changes",
    })
    for (const [name, url] of [
      ["Has buy", /hasBuy/i],
      ["Directors and commissioners", /role/i],
    ] as const) {
      await expect(async () => {
        await filters.getByRole("button", { name }).click()
        await expect(page).toHaveURL(url, { timeout: 1000 })
      }).toPass()
      await expectTable(page)
    }
    await open(page, "E2NB")
    const pages = page.getByRole("navigation", {
      name: "Ownership change pages",
    })
    await expect(async () => {
      await pages.getByRole("link", { name: "Older" }).click()
      await expect(pages.getByRole("link", { name: "Newer" })).toBeVisible({
        timeout: 1000,
      })
    }).toPass()
    await expectTable(page)
    await expect(netBuying(page)).toContainText(LEFT_OUT)
  })

  for (const [where, width] of [
    ["in the table", 1280],
    ["on a phone's cards", 390],
  ] as const)
    test(`tags the list's rows it left something out of with the reason, the detail on hover and on focus, ${where}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      await open(page, "E2NB")
      const rows = page
        .getByRole(width === 390 ? "list" : "table", {
          name: "Ownership changes",
        })
        .getByRole(width === 390 ? "listitem" : "row")
      const tags = rows.getByRole("button", { name: /not counted/i })

      // Budi's repo beside a trade; Agus's report has its Not adding up
      // badge alone; of Induk's two, the earlier.
      await expect(tags).toHaveText([
        "Some not counted Repo",
        `Not counted Replaced by the report of ${dayName(15)}`,
      ])
      await expect(
        rows.filter({ hasText: "Agus Pratama" }).getByRole("button", {
          name: "Not adding up",
        })
      ).toBeVisible()

      await expect(tags.last()).toHaveAttribute("data-slot", "tooltip-trigger")
      await tags.last().hover()
      const replaced = page.getByRole("tooltip").filter({
        hasText: `Net buying doesn't count this report: replaced by the report of ${dayName(15)}.`,
      })
      await expect(replaced).toBeVisible()
      await page.mouse.move(0, 0)
      await expect(replaced).toBeHidden()

      await rows
        .getByRole("link", { name: "Budi Santoso", exact: true })
        .first()
        .focus()
      await page.keyboard.press("Tab")
      await expect(tags.first()).toBeFocused()
      await expect(tags.first()).toHaveCSS("outline-style", "solid")
      await expect(
        page.getByRole("tooltip").filter({
          hasText:
            "Net buying counts 1 of this report's 2 transactions. Not counted: repo.",
        })
      ).toBeVisible()
      expect(await fitsAcross(page)).toBe(true)

      await open(page, "E2ND")
      await expect(tags).toHaveText(["Not counted Repo"])
    })

  test("counts the ownership changes not read yet, and says nothing when nothing is left out", async ({
    page,
  }) => {
    // Another spec empties the disclosure index once, at any moment.
    await expect(async () => {
      seedListedDisclosures(
        [1, 2].map((number) => ({
          key: key(5, 90_000 + number),
          stockCode: "E2ND",
          title: "Laporan Kepemilikan Saham",
          category: "ownership-change",
        }))
      )
      await open(page, "E2ND")
      await expect(netBuying(page)).toContainText(
        "Not counted in the last year: 1 report with a repo. 2 ownership changes not read yet.",
        { timeout: 2000 }
      )
    }).toPass()
    await expect(netBuying(page)).toContainText(
      "No insider trades in the last year"
    )
    await expect(netBuying(page).getByRole("table")).toHaveCount(0)

    await open(page, "E2NC")
    await expect(netBuying(page).getByRole("table")).toBeVisible()
    await expect(netBuying(page)).not.toContainText("Not counted")
    await expect(netBuying(page)).not.toContainText("not read yet")
  })

  test("isn't there for a stock with no report read, which shows the list's empty state alone", async ({
    page,
  }) => {
    await open(page, "E2NN")
    await expect(
      page.getByText(/^No ownership changes read for E2NN/)
    ).toBeVisible()
    await expect(netBuying(page)).toHaveCount(0)
  })
})
