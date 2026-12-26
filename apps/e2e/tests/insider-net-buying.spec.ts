// The Net buying table above the Insider tab's list (spec
// apinrdw/kumora#1165). Its counting rules are tested at the tab's read
// (apps/dashboard/tests/server/ownership-changes/net-buying.test.ts).
import type { Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { seedCloses, tradingDaysBeforeToday } from "../support/broker-totals"
import { marketNow, wibDate } from "../support/clock"
import { seedListedDisclosures } from "../support/disclosures"
import {
  type SeededInsiderChange,
  type SeededInsiderTransaction,
  seedListedShares,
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
  // One holder spelled two ways, a director in one report alone, its older
  // report on the list's second page.
  change("E2NH", 10, {
    transactions: [
      trade("buy", 100_000, 12),
      trade("buy", 500_000, 12, "Penempatan Repo"),
    ],
  }),
  ...Array.from({ length: 50 }, (_, index) =>
    change("E2NH", 50, {
      holder: `Holder ${index + 1}`,
      director: 0,
      transactions: [trade("sell", 1_000, 50)],
    })
  ),
  change("E2NH", 200, {
    holder: "BUDI SANTOSO",
    director: 0,
    transactions: [trade("sell", 20_000, 201)],
  }),
  change("E2NH", 200, {
    holder: "Rini Repo",
    transactions: [trade("sell", 100, 201, "Repo")],
  }),
  change("E2NC", 10, { transactions: [trade("buy", 100, 12)] }),
  change("E2ND", 10, { transactions: [trade("sell", 100, 12, "Repo")] }),
]

const netBuying = (page: Page) =>
  page.getByRole("region", { name: "Net buying" })

const open = (page: Page, stock: string) =>
  page.goto(`${DASHBOARD}/stocks/${stock}?tab=ownership-changes`)

// E2NB's one close, near enough its newer trades and not its oldest, and its
// listed shares. The stocks spec replaces both tables once, at any moment:
// seed again until the page reads them.
const openPriced = async (page: Page) => {
  const [day] = tradingDaysBeforeToday(10) as [string]
  await expect(async () => {
    seedCloses(day, { E2NB: 105 }, { keepBuilt: true })
    seedListedShares("E2NB", dayAgo(30), 100_000_000)
    await open(page, "E2NB")
    await expect(netBuying(page)).toContainText("+0.10% of listed · +Rp10 M", {
      timeout: 2000,
    })
  }).toPass()
}

interface Cells {
  readonly directors: ReadonlyArray<RegExp>
  readonly others: ReadonlyArray<RegExp>
}

const DIRECTORS = [
  /^\+1,000 lots\+0\.10% of listed · \+Rp10 M1,000 bought · 0 sold1 buyer$/,
  // No close is within 30 days of the sale's.
  /^\+800 lots\+0\.08% of listed · \+Rp10 M1 trade has no value1,000 bought · 200 sold1 buyer · 1 seller$/,
]
const OTHERS = [
  /^−3,000 lots−0\.30% of listed · −Rp30 M0 bought · 3,000 sold1 seller$/,
  /^−3,000 lots−0\.30% of listed · −Rp30 M0 bought · 3,000 sold1 seller$/,
]
const PRICED: Cells = { directors: DIRECTORS, others: OTHERS }
// The same cells whether their % and value are still seeded or not.
const LOTS: Cells = {
  directors: [
    /^\+1,000 lots.*1,000 bought · 0 sold1 buyer$/,
    /^\+800 lots.*1,000 bought · 200 sold1 buyer · 1 seller$/,
  ],
  others: [
    /^−3,000 lots.*0 bought · 3,000 sold1 seller$/,
    /^−3,000 lots.*0 bought · 3,000 sold1 seller$/,
  ],
}
const LEFT_OUT =
  "Not counted in the last year: 1 report not adding up, 1 replaced by a later report, 1 with a repo."

const expectTable = async (page: Page, { directors, others }: Cells) => {
  const table = netBuying(page).getByRole("table", { name: "Net buying" })
  await expect(table.getByRole("columnheader")).toHaveText([
    "Holders",
    "Last 3 months",
    "Last year",
  ])
  await expect(table.getByRole("row").nth(1).getByRole("cell")).toHaveText([
    "Directors and commissioners",
    ...directors,
  ])
  await expect(table.getByRole("row").nth(2).getByRole("cell")).toHaveText([
    "Other holders",
    ...others,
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
    test(`shows each group's net lots, their % of listed shares and value over 3 months and a year, and what is left out, at ${width} px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height })
      await openPriced(page)
      await expectTable(page, PRICED)
      await expect(netBuying(page)).toContainText(LEFT_OUT)
      expect(await fitsAcross(page)).toBe(true)
    })

  test("stacks its groups on a phone, with nothing to scroll sideways", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openPriced(page)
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
    await expectTable(page, LOTS)
    const filters = page.getByRole("group", {
      name: "Filter ownership changes and KSEI moves",
    })
    for (const [name, url] of [
      ["Has buy", /hasBuy/i],
      ["Directors and commissioners", /role/i],
    ] as const) {
      await expect(async () => {
        await filters.getByRole("button", { name }).click()
        await expect(page).toHaveURL(url, { timeout: 1000 })
      }).toPass()
      await expectTable(page, LOTS)
    }
    await open(page, "E2NB")
    const pages = page.getByRole("navigation", {
      name: "Pages of ownership changes and KSEI moves",
    })
    await expect(async () => {
      await pages.getByRole("link", { name: "Older" }).click()
      await expect(pages.getByRole("link", { name: "Newer" })).toBeVisible({
        timeout: 1000,
      })
    }).toPass()
    await expectTable(page, LOTS)
    await expect(netBuying(page)).toContainText(LEFT_OUT)
  })

  test("shows a filtered holder's own figures in one row under its chip's name, and both groups again once cleared", async ({
    page,
  }) => {
    const chip = (name: string) =>
      page.getByText(`Holder: ${name}`, { exact: true })
    const cells = (row: number) =>
      netBuying(page)
        .getByRole("table", { name: "Net buying" })
        .getByRole("row")
        .nth(row)
        .getByRole("cell")
    const groups = async () => {
      await expect(cells(1)).toHaveText([
        "Directors and commissioners",
        /1 buyer$/,
        /1 buyer$/,
      ])
      await expect(cells(2)).toHaveText([
        "Other holders",
        /50 sellers$/,
        /51 sellers$/,
      ])
      await expect(netBuying(page)).toContainText("2 reports with a repo.")
    }
    const one = async () => {
      await expect(cells(1)).toHaveText([
        "Budi Santoso",
        // The stock has no close to check a price against.
        "+1,000 lots1 trade has no value1,000 bought · 0 sold",
        "+800 lots2 trades have no value1,000 bought · 200 sold",
      ])
      await expect(cells(2)).toHaveCount(0)
      await expect(netBuying(page)).toContainText(
        "Not counted in the last year: 1 report with a repo."
      )
      await expect(chip("Budi Santoso")).toBeVisible()
    }
    // Past 1280 px, where the list is a table.
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, "E2NH")
    await groups()
    // From the older page, whose row spells the name another way.
    await page.getByRole("link", { name: "Older", exact: true }).click()
    await page
      .getByRole("table", { name: "ownership changes and KSEI moves" })
      .getByRole("link", { name: "BUDI SANTOSO", exact: true })
      .click()
    await expect(page).toHaveURL(/[?&]holder=/)
    await one()
    // Filters that keep none of its rows leave it.
    const filters = page.getByRole("group", {
      name: "Filter ownership changes and KSEI moves",
    })
    await filters.getByRole("button", { name: "Has sell" }).click()
    await filters
      .getByRole("button", { name: "Directors and commissioners" })
      .click()
    await expect(
      page.getByText("No ownership change or KSEI move matches these filters")
    ).toBeVisible()
    await one()
    for (const name of ["Has sell", "Directors and commissioners"])
      await filters.getByRole("button", { name }).click()
    await expect(page).not.toHaveURL(/hasSell|role=/)
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(
      netBuying(page).getByRole("list", { name: "Net buying" })
    ).toHaveText(/^Budi SantosoLast 3 months\+1,000 lots/)
    expect(await fitsAcross(page)).toBe(true)
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.getByRole("button", { name: "Clear holder filter" }).click()
    await expect(page).not.toHaveURL(/holder=/)
    await groups()

    // A holder with nothing counted, and one the stock has no report of.
    for (const [param, name, leftOut] of [
      ["rini+repo", "Rini Repo", 1],
      ["entah+siapa", "entah siapa", 0],
    ] as const) {
      await page.goto(
        `${DASHBOARD}/stocks/E2NH?tab=ownership-changes&holder=${param}`
      )
      await expect(chip(name)).toBeVisible()
      await expect(netBuying(page)).toContainText(
        "No insider trades in the last year"
      )
      await expect(netBuying(page).getByRole("table")).toHaveCount(0)
      await expect(netBuying(page).getByText("Not counted")).toHaveCount(
        leftOut
      )
    }
  })

  for (const [where, width] of [
    ["in the table", 1440],
    ["on a phone's cards", 390],
  ] as const)
    test(`tags the list's rows it left something out of with the reason, the detail on hover and on focus, ${where}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      await open(page, "E2NB")
      const rows = page
        .getByRole(width === 390 ? "list" : "table", {
          name: "ownership changes and KSEI moves",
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

      // ui-sdk marks its triggers once hydrated, which a browser's first
      // stock page took over 5 s to do: it loads 520 modules in dev.
      await expect(tags.last()).toHaveAttribute(
        "data-slot",
        "tooltip-trigger",
        { timeout: 20_000 }
      )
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
            "Insider trades: 1 of this report's 2 transactions. Not counted: repo.",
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
