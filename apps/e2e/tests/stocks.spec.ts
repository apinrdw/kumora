import type { Locator, Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { ADMIN, DASHBOARD, MEMBER } from "../support/accounts"
import {
  type SeededDay,
  seedBrokerTotals,
  tradingDaysBeforeToday,
} from "../support/broker-totals"
import {
  seedClassificationMonths,
  seedAbove1Months,
  seedAbove5Days,
  seedInvestorTypeMonths,
  seedKseiMonths,
} from "../support/holdings"

const BBCA = "BANK CENTRAL ASIA Tbk"
const WBSA = "BSA LOGISTICS INDONESIA Tbk"
const BBRI = "BANK RAKYAT INDONESIA (PERSERO) Tbk"
// An issuer name with "bb" in it, under a code that doesn't start with BB.
const HOBI = "HOBBY NUSANTARA Tbk"

// Mar and May 2026 don't split local and foreign; Sep and Oct do. WBSA
// lists in May.
const MONTHS = {
  "2026-03-31": {
    BBCA: {
      issuer: BBCA,
      combined: {
        individual: 10e9,
        mutual_funds: 5e9,
        bank: 2e9,
        corporate: 1e9,
      },
    },
  },
  "2026-05-29": {
    BBCA: {
      issuer: BBCA,
      combined: {
        individual: 11e9,
        mutual_funds: 4e9,
        exchange_traded_funds: 5e8,
        bank: 2e9,
        corporate: 1e9,
      },
    },
    WBSA: { issuer: WBSA, combined: { individual: 12e8, corporate: 6e8 } },
  },
  "2026-09-30": {
    BBCA: {
      issuer: BBCA,
      local: { individual: 12e9, mutual_funds: 1e9 },
      foreign: { mutual_funds: 3e9, bank: 2e9, corporate: 1e9 },
    },
    WBSA: {
      issuer: WBSA,
      local: { individual: 11e8, corporate: 6e8 },
      foreign: { corporate: 1e8 },
    },
  },
  "2026-10-30": {
    BBCA: {
      issuer: BBCA,
      local: { individual: 12.5e9, mutual_funds: 1e9 },
      foreign: { mutual_funds: 2.5e9, bank: 2e9, corporate: 1e9 },
    },
    WBSA: {
      issuer: WBSA,
      local: { individual: 11e8, corporate: 6e8 },
      foreign: { corporate: 1e8 },
    },
    BBRI: { issuer: BBRI, local: { individual: 9e9 }, foreign: { bank: 3e9 } },
    HOBI: { issuer: HOBI, local: { individual: 5e8 }, foreign: {} },
  },
}

// BBCA's rows in KSEI's May, Sep and Oct 2026 reports: Jun to Aug is a gap.
// October's date matches the report's, so BBCA's 19 B scripless shares are
// 15.41% of its listed shares; KSEI has no March. Only KSEI has APOL.
const KSEI_MONTHS = {
  "2026-05-29": {
    BBCA: {
      listedShares: 123_275_050_000,
      price: 5700,
      local: {
        IS: 2_233_048_535,
        CP: 602_033_335,
        PF: 314_872_400,
        IB: 436_320_900,
        ID: 10_600_358_384,
        MF: 1_162_747_459,
        SC: 117_039_473,
        FD: 66_741_160,
        OT: 12_495_900,
      },
      foreign: {
        IS: 600_834_357,
        CP: 1_315_044_503,
        PF: 5_137_965_177,
        IB: 2_649_194_950,
        ID: 323_497_180,
        MF: 19_474_983_937,
        SC: 530_018_307,
        FD: 300_789_505,
        OT: 6_575_705_658,
      },
    },
  },
  "2026-09-30": {
    BBCA: {
      listedShares: 123_275_050_000,
      price: 6075,
      local: {
        IS: 2_443_936_090,
        CP: 671_347_885,
        PF: 325_321_300,
        IB: 437_363_600,
        ID: 11_035_044_652,
        MF: 1_210_601_063,
        SC: 106_939_090,
        FD: 73_781_960,
        OT: 14_333_700,
      },
      foreign: {
        IS: 649_668_050,
        CP: 623_633_631,
        PF: 5_028_638_519,
        IB: 2_276_862_272,
        ID: 328_344_780,
        MF: 20_806_195_113,
        SC: 409_080_321,
        FD: 325_704_405,
        OT: 5_686_894_689,
      },
    },
  },
  "2026-10-30": {
    BBCA: {
      listedShares: 123_275_050_000,
      price: 4980,
      local: {
        IS: 2_310_613_490,
        CP: 752_250_260,
        PF: 302_459_300,
        IB: 517_672_400,
        ID: 12_030_567_470,
        MF: 1_072_720_030,
        SC: 119_977_978,
        FD: 72_753_960,
        OT: 15_254_200,
      },
      foreign: {
        IS: 666_444_425,
        CP: 575_351_467,
        PF: 4_718_402_998,
        IB: 2_382_605_437,
        ID: 324_800_480,
        MF: 20_393_323_810,
        SC: 457_281_188,
        FD: 320_342_605,
        OT: 5_420_869_622,
      },
    },
    APOL: { listedShares: 16e9, price: 0, local: {}, foreign: {} },
  },
}

// AADI's Nov 2025 rows equal what the investor-type parse run stores from
// its fixture (investor-type-2025-11-28.xlsx). BBCA's months use 100 B
// shares outstanding and 50 B scripless, so scrip is 50%; from April to
// October its ≥5% falls 1 point and its <5% rises 1.
const INVESTOR_TYPE_MONTHS = {
  "2025-11-28": {
    AADI: {
      sharesOutstanding: 7_786_891_760,
      combined: {
        ID: [1_412_471_655, 454_011_607],
        CP: [701_501_094, 4_397_166_772],
        MF: [331_782_018, 0],
        IB: [196_305_490, 0],
        IS: [81_345_483, 0],
        SC: [66_776_429, 0],
        PF: [73_223_227, 0],
        FD: [4_069_998, 0],
        OT: [68_237_987, 0],
      },
    },
  },
  "2026-04-30": {
    BBCA: {
      sharesOutstanding: 100e9,
      local: { ID: [12e9, 0], CP: [1e9, 10e9] },
      foreign: { MF: [20e9, 0], CP: [0, 7e9] },
    },
  },
  "2026-10-30": {
    BBCA: {
      sharesOutstanding: 100e9,
      local: { ID: [13e9, 0], CP: [1e9, 10e9] },
      foreign: { MF: [20e9, 0], CP: [0, 6e9] },
    },
    AADI: {
      sharesOutstanding: 7_786_891_760,
      local: { ID: [1.4e9, 0.45e9], CP: [0.7e9, 4.4e9] },
      foreign: { MF: [0.3e9, 0] },
    },
    // No ≥5% holders.
    HOBI: { sharesOutstanding: 1e9, local: { ID: [5e8, 0] }, foreign: {} },
  },
} as const

// BBCA's ≥1% holders in Aug and Sep 2026; Jul 2026 has only BBRI's,
// and UNVR's, a stock no other report has (as when its above-1%
// parse lands first). Each holder key is as
// src/server/holdings/above-1.ts builds it. Against Aug,
// Sep has Dwimuria unchanged on a few more shares, Anthoni Salim up,
// BlackRock down, Gamma off list, and Salim Group new on two rows.
// Feb and Apr 2026 are left unseeded, since
// shareholding-admin.spec.ts's Parse now parses them into the same
// HoldingsDb, with no BBCA or BBRI rows.
const ABOVE_1_MONTHS = {
  "2026-07-31": {
    UNVR: {
      issuer: "UNILEVER INDONESIA Tbk",
      rows: [
        {
          investor: "UNILEVER INDONESIA HOLDING BV",
          holderKey: "BV HOLDING INDONESIA UNILEVER",
          classification: "corporate",
          type: "CP",
          origin: "foreign",
          domicile: "NETHERLANDS",
          total: 32_500_000_000,
          hundredths: 8499,
        },
      ],
    },
    BBRI: {
      issuer: BBRI,
      rows: [
        {
          investor: "NEGARA REPUBLIK INDONESIA",
          holderKey: "INDONESIA NEGARA REPUBLIK",
          classification: "government",
          type: "OT",
          origin: "local",
          domicile: "INDONESIA",
          total: 80_610_976_875,
          hundredths: 5350,
        },
      ],
    },
  },
  "2026-08-31": {
    BBCA: {
      issuer: BBCA,
      rows: [
        {
          investor: "PT DWIMURIA INVESTAMA ANDALAN",
          holderKey: "ANDALAN DWIMURIA INVESTAMA",
          classification: "corporate",
          type: "CP",
          origin: "local",
          domicile: "INDONESIA",
          total: 67_729_950_000,
          hundredths: 5494,
        },
        {
          investor: "ANTHONI SALIM",
          holderKey: "ANTHONI SALIM",
          classification: "individual",
          type: "ID",
          origin: "local",
          domicile: "INDONESIA",
          total: 1_849_125_750,
          hundredths: 150,
        },
        {
          investor: "BLACKROCK INC",
          holderKey: "BLACKROCK INC",
          classification: "investment_manager",
          type: "SC",
          origin: "foreign",
          domicile: "UNITED STATES",
          total: 1_602_575_650,
          hundredths: 130,
        },
        {
          investor: "GAMMA FUND LTD",
          holderKey: "FUND GAMMA LTD",
          classification: "corporate",
          type: "CP",
          origin: "foreign",
          domicile: "SINGAPORE",
          total: 1_479_300_600,
          hundredths: 120,
        },
      ],
    },
  },
  "2026-09-30": {
    BBCA: {
      issuer: BBCA,
      rows: [
        {
          investor: "PT DWIMURIA INVESTAMA ANDALAN",
          holderKey: "ANDALAN DWIMURIA INVESTAMA",
          classification: "corporate",
          type: "CP",
          origin: "local",
          domicile: "INDONESIA",
          controller: "controller",
          total: 67_729_950_100,
          hundredths: 5494,
        },
        {
          investor: "ANTHONI SALIM",
          holderKey: "ANTHONI SALIM",
          classification: "individual",
          type: "ID",
          origin: "local",
          domicile: "INDONESIA",
          controller: "affiliate",
          total: 1_972_400_800,
          hundredths: 160,
        },
        {
          investor: "PT. SALIM GROUP",
          holderKey: "GROUP SALIM",
          classification: "corporate",
          type: "CP",
          origin: "local",
          domicile: "INDONESIA",
          total: 1_356_025_550,
          hundredths: 110,
        },
        {
          investor: "BLACKROCK INC",
          holderKey: "BLACKROCK INC",
          classification: "investment_manager",
          type: "SC",
          origin: "foreign",
          domicile: "UNITED STATES",
          total: 1_356_025_550,
          hundredths: 110,
        },
        {
          investor: "SALIM GROUP, PT",
          holderKey: "GROUP SALIM",
          scrip: 493_100_200,
          total: 493_100_200,
          hundredths: 40,
        },
      ],
    },
  },
} as const

const panel = (page: Page) =>
  page.getByRole("region", { name: "Shareholders composition" })

const holder = (page: Page, label: string) =>
  panel(page)
    .getByRole("list", { name: "Holders" })
    .getByRole("listitem")
    .filter({ hasText: label })

// The Holdings tab's bar: the Holdings month and the origin every monthly
// panel shows.
const holdingsBar = (page: Page) =>
  page.getByRole("group", { name: "Holdings month and origin" })

const holdingsMonth = (page: Page) =>
  holdingsBar(page).getByRole("combobox", { name: "Holdings month" })

// Picks the Holdings month from the bar's menu, retried since a click
// before hydration opens nothing.
const pickMonth = async (page: Page, label: string) => {
  await expect(async () => {
    await holdingsMonth(page).click()
    await expect(page.getByRole("option", { name: label })).toBeVisible({
      timeout: 1000,
    })
  }).toPass()
  await page.getByRole("option", { name: label }).click()
  await expect(holdingsMonth(page)).toHaveText(label)
}

const origin = (page: Page, label: string) =>
  holdingsBar(page).getByRole("radio", { name: label, exact: true })

// The report month a panel shows, beside its title.
const panelMonth = (region: Locator) => region.locator("[data-panel-month]")

const chart = (page: Page) =>
  page.getByRole("region", { name: "Holding composition (scripless)" })

const chartChoice = (page: Page, group: string, label: string) =>
  chart(page).getByRole("group", { name: group }).getByRole("button", {
    name: label,
    exact: true,
  })

const legendEntry = (page: Page, label: string) =>
  chartChoice(page, "Legend", label)

// The Bars chart: one tab stop whose arrow keys step the months.
const bars = (page: Page) =>
  chart(page).getByRole("img", { name: /^Holding composition by month/ })

// The Bars tooltip, whose label is what a screen reader hears.
const barsTooltip = (page: Page) => chart(page).getByRole("status")

// Focuses the Bars chart and presses End, retried until the page has
// hydrated: the tooltip shows the newest month and the chart has focus.
// It checks focus too, since the tooltip can show over a chart
// that lost focus. The server renders the chart's SVG, so End can land
// before React hydrates it. React then hydrates it inside that key press,
// and the dev build's StrictMode runs the chart's effects twice, which
// replaces the focused SVG. The same key press still shows the tooltip.
const focusNewest = async (page: Page, month: string) => {
  await expect(async () => {
    await bars(page).blur()
    await bars(page).focus()
    await page.keyboard.press("End")
    await expect(barsTooltip(page)).toContainText(month, { timeout: 1000 })
    await expect(bars(page)).toBeFocused({ timeout: 1000 })
  }).toPass()
}

const holderSize = (page: Page) =>
  page.getByRole("region", { name: "Holder size" })

const sizeChoice = (page: Page, group: string, label: string) =>
  holderSize(page).getByRole("group", { name: group }).getByRole("button", {
    name: label,
    exact: true,
  })

const sizeBar = (page: Page) =>
  holderSize(page).getByRole("group", { name: "Holder size bar" })

const sizeType = (page: Page, label: string) =>
  holderSize(page)
    .getByRole("table", { name: "Holder size by investor type" })
    .getByRole("row", { name: new RegExp(`^${label}`) })

const sizeColumns = (page: Page) =>
  holderSize(page)
    .getByRole("list", { name: "Holder size by month" })
    .getByRole("button")

// Each Table view column, oldest first, by what it says.
const expectColumns = async (page: Page, names: ReadonlyArray<string>) => {
  await expect(sizeColumns(page)).toHaveCount(names.length)
  for (const [index, name] of names.entries())
    await expect(sizeColumns(page).nth(index)).toHaveAccessibleName(name)
}

const atLeast5Row = (page: Page, label: string) =>
  holderSize(page)
    .getByRole("table", { name: "≥5% holders by month" })
    .getByRole("row", { name: new RegExp(`^${label}`) })

// BBCA's above-5% holders on 23 and 24 Nov 2026: Dwimuria up 1,000 lots
// through one of its two accounts (BCA Sekuritas, SQ), listed in another
// order, and Bank Gamma, held at a bank, off the list. 20 Nov is left unseeded, since shareholding-admin.spec.ts's
// Parse now parses it into the same HoldingsDb, with no BBCA holder.
const dwimuria = (kb: number) => ({
  name: "PT DWIMURIA INVESTAMA ANDALAN",
  holderKey: "ANDALAN DWIMURIA INVESTAMA",
  hundredths: kb === 3_000_000_000 ? 5494 : 5495,
  accounts: [
    {
      custodian: "PT BCA SEKURITAS",
      name: "DWIMURIA INVESTAMA ANDALAN, PT",
      origin: "local" as const,
      domicile: "INDONESIA",
      scripless: kb,
    },
    {
      custodian: "PT BANK CENTRAL ASIA TBK",
      name: "PT DWIMURIA INVESTAMA ANDALAN",
      origin: "local" as const,
      domicile: "INDONESIA",
      scripless: 64_729_950_100,
    },
  ],
})
const ABOVE_5_DAYS = {
  "2026-11-23": {
    BBCA: {
      issuer: BBCA,
      holders: [
        dwimuria(3_000_000_000),
        {
          name: "BANK GAMMA LTD",
          holderKey: "BANK GAMMA",
          hundredths: 510,
          accounts: [
            {
              custodian: "PT BANK HSBC INDONESIA",
              name: "BANK GAMMA LTD",
              origin: "foreign" as const,
              domicile: "SINGAPORE",
              scripless: 6_300_000_000,
            },
          ],
        },
      ],
    },
  },
  "2026-11-24": {
    BBCA: {
      issuer: BBCA,
      holders: [
        {
          ...dwimuria(3_000_100_000),
          accounts: [...dwimuria(3_000_100_000).accounts].reverse(),
        },
      ],
    },
    // A stock in no monthly report, only IDX's daily one.
    DAYO: {
      issuer: "DAILY ONLY Tbk",
      holders: [
        {
          name: "PT DAILY HOLDER",
          holderKey: "DAILY HOLDER",
          hundredths: 2500,
          accounts: [
            {
              custodian: "PT BCA SEKURITAS",
              name: "DAILY HOLDER, PT",
              origin: "local" as const,
              domicile: "INDONESIA",
              scripless: 1_000_000_000,
            },
          ],
        },
      ],
    },
  },
}

const dailyHolders = (page: Page) =>
  page.getByRole("region", { name: "Daily holders" })

const majorHolders = (page: Page) =>
  page.getByRole("region", { name: "Major holders" })

// A month column's header in the holder table, which sets the Holdings
// month.
const monthColumn = (page: Page, label: string) =>
  majorHolders(page)
    .getByRole("table", { name: "Major holders" })
    .getByRole("button", { name: label, exact: true })

// A row of the holder table, by the holder's name.
const holderRow = (page: Page, name: string) =>
  majorHolders(page)
    .getByRole("table", { name: "Major holders" })
    .getByRole("row")
    .filter({ hasText: name })

// The holder table's rows, its header row first.
const holderRows = (page: Page) =>
  majorHolders(page)
    .getByRole("table", { name: "Major holders" })
    .getByRole("row")

const stockSearch = (page: Page) =>
  page
    .getByRole("banner")
    .getByRole("combobox", { name: "Open a stock", exact: true })

// Serial, since every test reads the one HoldingsDb this block
// seeds. The admin specs' Parse now, beside it, replace KSEI's Sep and Oct
// 2026 and investor-type 2025-11-28 with fixtures whose BBCA and AADI rows
// equal this block's, no test here reads their other stocks' rows, and their
// Parse coverage checks take this seed's marks (apinrdw/kumora#405).
test.describe.serial("the stock page", () => {
  test.beforeAll(() => {
    seedClassificationMonths(MONTHS)
    seedKseiMonths(KSEI_MONTHS)
    seedInvestorTypeMonths(INVESTOR_TYPE_MONTHS)
    seedAbove1Months(ABOVE_1_MONTHS)
    seedAbove5Days(ABOVE_5_DAYS)
  })

  test.describe("for a member", () => {
    test.use({ storageState: MEMBER.storageState })

    test("opens a stock's newest month, compared with the month before", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      await expect(page).toHaveTitle("BBCA · KUMORA Terminal")
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        `BBCA ${BBCA}`
      )
      await expect(
        page.getByRole("navigation", { name: /breadcrumb/i })
      ).toContainText("Stocks")
      // The newest month any report has the stock in.
      await expect(holdingsMonth(page)).toHaveText("Oct 2026")
      await expect(origin(page, "All")).toBeChecked()
      await expect(panelMonth(panel(page))).toHaveText("Oct 2026")
      await expect(holder(page, "Individual")).toContainText("12.5 B")
      await expect(holder(page, "Individual")).toContainText(
        "63.16% → ▲ 65.79%"
      )
      await expect(holder(page, "Mutual fund")).toContainText(
        "21.05% → ▼ 18.42%"
      )
      // Unchanged: no previous figure shown.
      await expect(holder(page, "Financial institution")).toHaveText(
        /Financial institution\s*2 B\s*10\.53%/
      )
      await expect(panel(page)).toContainText("Retail")
      await expect(panel(page)).toContainText("65.79%")
      await expect(panel(page)).toContainText("Changes are from Sep 2026.")
    })

    test("switches month and origin in the URL, and keeps them on reload", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      // The page has just loaded: retry until hydration lets it switch.
      await expect(async () => {
        await origin(page, "Local").click()
        await expect(page).toHaveURL(
          /\/stocks\/BBCA\?tab=holdings&origin=local$/,
          {
            timeout: 1000,
          }
        )
      }).toPass()
      await expect(holder(page, "Individual")).toContainText(
        "92.31% → ▲ 92.59%"
      )
      await expect(panel(page)).toContainText("Total scripless shares (local)")

      await pickMonth(page, "May 2026")
      await expect(page).toHaveURL(/month=2026-05/)
      // May doesn't split: the tab keeps Local, and the panel shows all.
      await expect(origin(page, "Local")).toBeChecked()
      await expect(panel(page)).toContainText(
        "May 2026 has no local/foreign split, so all scripless shares are shown."
      )
      await expect(holder(page, "Individual")).toContainText(
        "55.56% → ▲ 59.46%"
      )
      await expect(panel(page)).toContainText("Changes are from Mar 2026.")

      await page.getByRole("button", { name: "Show all 39 classes" }).click()
      await expect(holder(page, "Exchange traded funds")).toContainText("2.70%")
      await expect(holder(page, "Mutual funds")).toContainText("21.62%")

      await page.reload()
      await expect(page).toHaveURL(/month=2026-05/)
      await expect(holdingsMonth(page)).toHaveText("May 2026")
      // Back on the newest month, its split shows the URL's origin again,
      // and the URL leaves the month out.
      await pickMonth(page, "Oct 2026")
      await expect(page).toHaveURL(/\/stocks\/BBCA\?tab=holdings&origin=local$/)
      await expect(origin(page, "Local")).toBeChecked()
      await expect(holder(page, "Individual")).toContainText(
        "92.31% → ▲ 92.59%"
      )
    })

    test("steps the Holdings month, each panel showing its report's month at or before it", async ({
      page,
    }) => {
      // Holder size has Apr 2026; the classification report has Mar, not Apr.
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings&month=2026-04`)
      await expect(holdingsMonth(page)).toHaveText("Apr 2026")
      await expect(panelMonth(panel(page))).toHaveText("Mar 2026")
      await expect(panel(page)).toContainText("Apr 2026 not in this report")
      await expect(panel(page)).toContainText("First month in the report.")
      await expect(holder(page, "Individual")).not.toContainText("→")
      await expect(panelMonth(holderSize(page))).toHaveText("Apr 2026")
      await expect(holderSize(page)).not.toContainText("not in this report")
      // Before a report's first month, its panel says when it starts.
      await expect(majorHolders(page)).toContainText(
        "IDX's above-1% report has no month at or before Apr 2026. It starts in Aug 2026."
      )

      // Retried, since a click before hydration does nothing.
      await expect(async () => {
        await holdingsBar(page)
          .getByRole("button", { name: "Next month" })
          .click()
        await expect(page).toHaveURL(/month=2026-05/, { timeout: 1000 })
      }).toPass()
      await expect(panelMonth(panel(page))).toHaveText("May 2026")
      await expect(panel(page)).not.toContainText("not in this report")
      await expect(panelMonth(holderSize(page))).toHaveText("Apr 2026")
      await expect(holderSize(page)).toContainText(
        "May 2026 not in this report"
      )

      // A month before them all opens the first.
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings&month=2025-11`)
      await expect(holdingsMonth(page)).toHaveText("Mar 2026")
      await expect(
        holdingsBar(page).getByRole("button", { name: "Previous month" })
      ).toBeDisabled()
      // Shareholders composition reads that first month, not the URL's.
      await expect(panelMonth(panel(page))).toHaveText("Mar 2026")
      await expect(panel(page).locator("[data-no-month]")).toHaveCount(0)
    })

    test("keeps the bar in view, uncovered, as the page scrolls", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      await dailyHolders(page).scrollIntoViewIfNeeded()
      await expect(majorHolders(page)).not.toBeInViewport()
      await expect(holdingsBar(page)).toBeInViewport()
      // Nothing, the Shell header included, sits over its month.
      const box = await holdingsMonth(page).boundingBox()
      if (box === null) throw new Error("The Holdings month has no box")
      const covered = await holdingsMonth(page).evaluate(
        (select, [x, y]) =>
          !select.contains(document.elementFromPoint(x ?? 0, y ?? 0)),
        [box.x + box.width / 2, box.y + box.height / 2]
      )
      expect(covered).toBe(false)
    })

    // Each panel's box at a width: one column on a phone, two from 80rem,
    // three from 160rem, Major holders first.
    for (const { width, layout } of [
      { width: 390, layout: "one column" },
      { width: 1280, layout: "two columns" },
      { width: 2560, layout: "three columns" },
    ] as const)
      test(`lays the panels out in ${layout} at ${width}px`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 900 })
        await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
        const boxOf = async (region: Locator) => {
          const box = await region.boundingBox()
          if (box === null) throw new Error("A panel has no box")
          return box
        }
        const [major, composition, size, holding, daily] = await Promise.all(
          [
            majorHolders(page),
            panel(page),
            holderSize(page),
            chart(page),
            dailyHolders(page),
          ].map(boxOf)
        )
        if (!major || !composition || !size || !holding || !daily)
          throw new Error("A panel is missing")
        const near = (a: number, b: number) => Math.abs(a - b) <= 2
        // Daily holders spans the grid; the others are fractions of it.
        const full = daily.width
        if (layout === "one column") {
          for (const each of [major, composition, size, holding])
            expect(near(each.width, full)).toBe(true)
          const tops = [major, composition, size, holding, daily].map(
            ({ y }) => y
          )
          expect(tops).toEqual([...tops].sort((a, b) => a - b))
        } else if (layout === "two columns") {
          expect(near(major.width, full)).toBe(true)
          expect(near(holding.width, full)).toBe(true)
          expect(near(composition.y, size.y)).toBe(true)
          expect(composition.x).toBeLessThan(size.x)
          expect(composition.width).toBeLessThan(full / 2)
          expect(major.y).toBeLessThan(composition.y)
          expect(size.y).toBeLessThan(holding.y)
          expect(holding.y).toBeLessThan(daily.y)
        } else {
          // Major holders takes two of three columns, Shareholders
          // composition the third; then Holder size, and Holding
          // composition across the other two.
          expect(near(major.y, composition.y)).toBe(true)
          expect(major.x).toBeLessThan(composition.x)
          expect(major.width).toBeGreaterThan(full / 2)
          expect(composition.width).toBeLessThan(full / 2)
          expect(near(size.x, major.x)).toBe(true)
          expect(near(size.y, holding.y)).toBe(true)
          expect(size.x).toBeLessThan(holding.x)
          expect(near(holding.width, major.width)).toBe(true)
          expect(holding.y).toBeLessThan(daily.y)
        }
      })

    test("folds an old link's panel month and origin into the Holdings month and origin", async ({
      page,
    }) => {
      await page.goto(
        `${DASHBOARD}/stocks/BBCA?tab=holdings&holdersMonth=2026-08&panel=local&chart=foreign`
      )
      await expect(page).toHaveURL(
        /\/stocks\/BBCA\?tab=holdings&month=2026-08&origin=local$/
      )
      await expect(holdingsMonth(page)).toHaveText("Aug 2026")
      await expect(origin(page, "Local")).toBeChecked()
      await expect(panelMonth(majorHolders(page))).toHaveText("Aug 2026")
    })

    test("switches stock with the picker", async ({ page }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA`)
      const picker = page.getByRole("combobox", { name: "Stock", exact: true })
      // The list loads once the page has hydrated.
      await expect(async () => {
        // A focus before hydration never opens the list: focus it again.
        await picker.blur()
        await picker.fill("WB")
        await expect(page.getByRole("option", { name: /WBSA/ })).toBeVisible({
          timeout: 1000,
        })
      }).toPass()
      await page.getByRole("option", { name: /WBSA/ }).click()
      await expect(page).toHaveURL(/\/stocks\/WBSA$/)
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        `WBSA ${WBSA}`
      )
    })

    test("switching stock carries the Broker inventory view and drops single brokers", async ({
      page,
    }) => {
      await page.goto(
        `${DASHBOARD}/stocks/BBCA?range=1Y&measure=value&investor=domestic&brokers=MG%2Csell`
      )
      const picker = page.getByRole("combobox", { name: "Stock", exact: true })
      await expect(async () => {
        await picker.blur()
        await picker.fill("WB")
        await expect(page.getByRole("option", { name: /WBSA/ })).toBeVisible({
          timeout: 1000,
        })
      }).toPass()
      await page.getByRole("option", { name: /WBSA/ }).click()
      await expect(page).toHaveURL(
        /\/stocks\/WBSA\?range=1Y&measure=value&investor=domestic&brokers=sell$/
      )
      await expect(lensPick(page, "Investor", "Domestic")).toHaveAttribute(
        "aria-pressed",
        "true"
      )
    })

    test("shows scrip vs scripless from KSEI's listed shares", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      const bar = panel(page).getByRole("group", { name: "Scrip vs Scripless" })
      await expect(bar).toHaveText(/Scrip\s*Scripless\s*84\.59%\s*15\.41%/)
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings&month=2026-03`)
      await expect(bar).toContainText(
        "Unavailable: KSEI has no listed shares for Mar 2026."
      )
    })

    test("says a stock only KSEI has isn't in the report", async ({ page }) => {
      await page.goto(`${DASHBOARD}/stocks/APOL?tab=holdings`)
      await expect(panel(page)).toContainText(
        "APOL isn't in IDX's classification report, so its shareholders composition isn't shown."
      )
      await expect(holderSize(page)).toContainText(
        "APOL isn't in IDX's investor-type report, so its holder size isn't shown."
      )
      await expect(majorHolders(page)).toContainText(
        "APOL isn't in any IDX above-1% report, so its ≥1% holders aren't shown."
      )
      // The picker offers it, though no report names its issuer.
      await page.goto(`${DASHBOARD}/stocks/BBCA`)
      const picker = page.getByRole("combobox", { name: "Stock", exact: true })
      await expect(async () => {
        await picker.blur()
        await picker.fill("AP")
        await expect(page.getByRole("option", { name: /APOL/ })).toBeVisible({
          timeout: 1000,
        })
      }).toPass()
    })

    test("says a stock neither source has has no data", async ({ page }) => {
      await page.goto(`${DASHBOARD}/stocks/ZZZZ?tab=holdings`)
      await expect(
        page.getByText("No holdings data for ZZZZ. Pick another stock.")
      ).toBeVisible()
      await expect(holderSize(page)).toHaveCount(0)
      await expect(
        page.getByRole("combobox", { name: "Stock", exact: true })
      ).toBeVisible()
    })

    test("shows Major holders for a stock only an above-1% report has", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/UNVR?tab=holdings`)
      await expect(
        page.getByText(
          "UNVR isn't in IDX's classification report, so its shareholders composition isn't shown."
        )
      ).toBeVisible()
      await expect(
        holderRow(page, "UNILEVER INDONESIA HOLDING BV")
      ).toHaveCount(1)
    })

    test("answers not found to a code that isn't a stock code, on either tab", async ({
      page,
    }) => {
      for (const url of ["/stocks/bbca", "/stocks/bbca?tab=holdings"]) {
        const response = await page.goto(`${DASHBOARD}${url}`)
        expect(response?.status()).toBe(404)
        await expect(
          page.getByRole("heading", { name: "Halaman tidak ditemukan" })
        ).toBeVisible()
      }
    })
  })

  test.describe("Holder size, for a member", () => {
    test.use({ storageState: MEMBER.storageState })

    test("splits shares outstanding into scrip, ≥5% and <5%, against the month before", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      // Major holders first, beside the two composition panels, then
      // Holding composition, Daily holders last.
      await expect(page.getByRole("heading", { level: 2 })).toHaveText([
        "Major holders",
        "Shareholders composition",
        "Holder size",
        "Holding composition (scripless)",
        "Daily holders",
      ])
      await expect(panelMonth(holderSize(page))).toHaveText("Oct 2026")
      await expect(sizeBar(page)).toContainText(
        /Scrip\s*50\.00%\s*0\.00% tidak berubah/
      )
      await expect(sizeBar(page)).toContainText(
        /≥5% holders\s*16\.00%\s*▼ 1\.00% turun/
      )
      await expect(sizeBar(page)).toContainText(
        /<5% holders\s*34\.00%\s*▲ 1\.00% naik/
      )
      // CP's ≥5% holders hold 16 of its 17 B shares.
      await expect(sizeType(page, "Corporate")).toHaveText(
        /Corporate\s*16\.00%\s*▼ 1\.00% turun\s*1\.00%\s*0\.00% tidak berubah\s*94\.12%/
      )
      await expect(sizeType(page, "Insurance")).toHaveText(
        /Insurance\s*0\.00%\s*0\.00% tidak berubah\s*0\.00%\s*0\.00% tidak berubah\s*–/
      )
      await expect(holderSize(page)).toContainText("Changes are from Apr 2026.")
      // Its notes sit behind the (i) button.
      await expect(async () => {
        await holderSize(page)
          .getByRole("button", { name: "About Holder size" })
          .click()
        await expect(
          page.getByRole("dialog", { name: "About Holder size" })
        ).toContainText(
          "IDX counts a holder as ≥5% when one investor holds at least 5% of shares outstanding in scripless form.",
          { timeout: 1000 }
        )
      }).toPass()
    })

    test("switches denominator and origin in the URL, and keeps them on reload", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      // The page has just loaded: retry until hydration lets it switch.
      await expect(async () => {
        await sizeChoice(page, "Share of", "Scripless").click()
        await expect(page).toHaveURL(
          /\/stocks\/BBCA\?tab=holdings&sizeBase=scripless$/,
          {
            timeout: 1000,
          }
        )
      }).toPass()
      await expect(sizeBar(page)).not.toContainText(/Scrip\s*\d/)
      await expect(sizeBar(page)).toContainText(/≥5% holders\s*32\.00%/)

      await origin(page, "Local").click()
      await expect(page).toHaveURL(/origin=local/)
      // Local is always of local scripless.
      await expect(
        sizeChoice(page, "Share of", "Shares outstanding")
      ).toHaveAttribute("aria-disabled", "true")
      await expect(sizeBar(page)).toContainText(
        /≥5% holders\s*41\.67%\s*▼ 1\.81% turun/
      )

      await page.reload()
      await expect(origin(page, "Local")).toBeChecked()
      await expect(sizeBar(page)).toContainText(/≥5% holders\s*41\.67%/)
    })

    test("shows the Holdings month's report, the change against the one before, and all holdings for a month without a split", async ({
      page,
    }) => {
      // shareholding-admin.spec.ts's classification Parse now may give AADI
      // a Dec 2025 classification month, so its other panels aren't checked.
      await page.goto(`${DASHBOARD}/stocks/AADI?tab=holdings`)
      await expect(panelMonth(holderSize(page))).toHaveText("Oct 2026")
      await expect(holderSize(page)).toContainText(
        "AADI isn't in Apr 2026's report, so no change is shown."
      )
      await page.goto(
        `${DASHBOARD}/stocks/AADI?tab=holdings&month=2025-11&origin=local`
      )
      await expect(panelMonth(holderSize(page))).toHaveText("Nov 2025")
      // Nov 2025 doesn't split local from foreign.
      await expect(holderSize(page)).toContainText(
        "Nov 2025 has no local/foreign split in IDX's investor-type report, so all holdings are shown."
      )
      await expect(holderSize(page)).toContainText("First month in the report.")
      await expect(sizeBar(page)).toContainText(/≥5% holders\s*62\.30%/)
      await expect(holderSize(page)).not.toContainText("pts")
    })

    test("switches to a Table of every month, kept in the URL on reload", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      await expect(async () => {
        await sizeChoice(page, "View", "Table").click()
        await expect(page).toHaveURL(
          /\/stocks\/BBCA\?tab=holdings&sizeView=table$/,
          {
            timeout: 1000,
          }
        )
      }).toPass()
      await page.reload()
      await expect(sizeChoice(page, "View", "Table")).toHaveAttribute(
        "aria-pressed",
        "true"
      )
      // ≥5% at the bottom, then <5%, then scrip.
      await expectColumns(page, [
        "Nov 2025: No data",
        "Apr 2026: ≥5% holders 17.00%, <5% holders 33.00%, Scrip 50.00%",
        "Oct 2026: ≥5% holders 16.00%, <5% holders 34.00%, Scrip 50.00%",
      ])
      await expect(atLeast5Row(page, "Corporate")).toHaveText(
        /Corporate\s*–\s*17\.00%\s*16\.00%/
      )
      await expect(
        holderSize(page)
          .getByRole("table", { name: "≥5% holders by month" })
          .getByRole("row")
      ).toHaveCount(2)
    })

    test("marks months without a local/foreign split n/a under Local", async ({
      page,
    }) => {
      await page.goto(
        `${DASHBOARD}/stocks/AADI?tab=holdings&origin=local&sizeView=table`
      )
      await expectColumns(page, [
        "Nov 2025: n/a, not split by origin",
        "Apr 2026: No data",
        "Oct 2026: ≥5% holders 69.78%, <5% holders 30.22%",
      ])
      await expect(atLeast5Row(page, "Individual")).toHaveText(
        /Individual\s*n\/a\s*–\s*6\.47%/
      )
      await expect(atLeast5Row(page, "Corporate")).toHaveText(
        /Corporate\s*n\/a\s*–\s*63\.31%/
      )

      await expect(async () => {
        await origin(page, "All").click()
        await expect(page).toHaveURL(
          /\/stocks\/AADI\?tab=holdings&sizeView=table$/,
          {
            timeout: 1000,
          }
        )
      }).toPass()
      await expect(sizeColumns(page).first()).toHaveAccessibleName(
        /^Nov 2025: ≥5% holders 62\.30%/
      )
    })

    test("says a stock with no ≥5% holders has none", async ({ page }) => {
      await page.goto(`${DASHBOARD}/stocks/HOBI?tab=holdings&sizeView=table`)
      await expect(holderSize(page)).toContainText(
        "HOBI has no ≥5% holders in any month."
      )
      await expect(
        holderSize(page).getByRole("table", { name: "≥5% holders by month" })
      ).toHaveCount(0)
    })
  })

  test.describe("Holding composition, for a member", () => {
    test.use({ storageState: MEMBER.storageState })

    test("stacks local vs foreign from KSEI, a gap marked", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      await expect(chart(page).getByLabel("Local share")).toHaveText("32.78%")
      await expect(chart(page).getByLabel("Foreign share")).toHaveText("67.22%")
      await expect(chart(page)).toContainText("As of Oct 2026.")
      // The page opens at the newest month: hovering its column, the last,
      // shows its tooltip. Retried until hydration shows it.
      await expect(async () => {
        await page.mouse.move(0, 0)
        const box = await bars(page).boundingBox()
        if (box === null) throw new Error("The Bars chart has no box")
        await bars(page).hover({ position: { x: box.width - 22, y: 120 } })
        await expect(barsTooltip(page)).toContainText("Oct 2026", {
          timeout: 1000,
        })
      }).toPass()
      await expect(barsTooltip(page)).toContainText("67.22%")
      await expect(barsTooltip(page)).toContainText(
        "Share of scripless shares."
      )
      await page.mouse.move(0, 0)

      await focusNewest(page, "Oct 2026")
      await expect(barsTooltip(page)).toHaveAttribute(
        "aria-label",
        "Oct 2026\nForeign 67.22%, down from 68.89%\nLocal 32.78%, up from 31.11%\nShare of scripless shares."
      )
      await expect(barsTooltip(page)).toContainText("68.89% → ▼ 67.22%")
      // September follows August, a month KSEI has no data for.
      await page.keyboard.press("ArrowLeft")
      await expect(barsTooltip(page)).toContainText("Sep 2026")
      await expect(barsTooltip(page)).toContainText(
        "Aug 2026 has no data, so no change is shown."
      )
      await expect(barsTooltip(page)).not.toContainText("→")
      // Back past August to July, another such month.
      for (let step = 0; step < 2; step++)
        await page.keyboard.press("ArrowLeft")
      await expect(barsTooltip(page)).toContainText("Jul 2026")
      await expect(barsTooltip(page)).toContainText("No data")
      await expect(barsTooltip(page)).toHaveAttribute(
        "aria-label",
        "Jul 2026: No data, KSEI's report has no row for this month."
      )
      await expect(bars(page)).toContainText("No data")
      // Its source sits behind the (i) button.
      await chart(page)
        .getByRole("button", { name: "About Holding composition (scripless)" })
        .click()
      await expect(
        page.getByRole("dialog", {
          name: "About Holding composition (scripless)",
        })
      ).toContainText("KSEI")
    })

    test("Escape hides the Bars tooltip and the next arrow key brings it back", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      await focusNewest(page, "Oct 2026")
      await page.keyboard.press("Escape")
      await expect(barsTooltip(page)).toBeHidden()
      await expect(bars(page)).toBeFocused()
      // The arrow steps from the month Escape hid, not from the first.
      await page.keyboard.press("ArrowLeft")
      await expect(barsTooltip(page)).toContainText("Sep 2026")
    })

    test("Escape hides a hovered Bars tooltip while focus is elsewhere", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      // Retried until hydration shows it.
      await expect(async () => {
        await page.mouse.move(0, 0)
        const box = await bars(page).boundingBox()
        if (box === null) throw new Error("The Bars chart has no box")
        await bars(page).hover({ position: { x: box.width - 22, y: 120 } })
        await expect(barsTooltip(page)).toContainText("Oct 2026", {
          timeout: 1000,
        })
      }).toPass()
      expect(await page.evaluate(() => document.activeElement?.tagName)).toBe(
        "BODY"
      )
      await page.keyboard.press("Escape")
      await expect(barsTooltip(page)).toBeHidden()
    })

    test("steps the arrow keys from the month the pointer hovered", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      await focusNewest(page, "Oct 2026")
      const box = await bars(page).boundingBox()
      if (box === null) throw new Error("The Bars chart has no box")
      // October's lower segment, not the month's own stop.
      await bars(page).hover({ position: { x: box.width - 22, y: 220 } })
      await expect(barsTooltip(page)).toContainText("Oct 2026")
      await page.keyboard.press("ArrowLeft")
      await expect(barsTooltip(page)).toContainText("Sep 2026")
    })

    test("steps the arrow keys from a hovered month that Escape hid", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      await focusNewest(page, "Oct 2026")
      const box = await bars(page).boundingBox()
      if (box === null) throw new Error("The Bars chart has no box")
      await bars(page).hover({ position: { x: box.width - 22, y: 220 } })
      await expect(barsTooltip(page)).toContainText("Oct 2026")
      await page.keyboard.press("Escape")
      await expect(barsTooltip(page)).toBeHidden()
      await page.keyboard.press("ArrowLeft")
      await expect(barsTooltip(page)).toContainText("Sep 2026")
    })

    test("styles the Bars tooltip as KTooltip", async ({ page }) => {
      const look = (element: Element) => {
        const style = getComputedStyle(element)
        return [
          "border-radius",
          "border-top-color",
          "border-top-width",
          "padding",
          "min-width",
          "max-width",
          "font-size",
          "line-height",
          "font-weight",
          "color",
          "background-color",
          "box-shadow",
        ].map((property) => `${property}: ${style.getPropertyValue(property)}`)
      }
      // Major holders' Off list chip is a KTooltip trigger.
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      const kTooltip = page.locator('[data-slot="tooltip-content"][data-open]')
      await expect(async () => {
        await page.mouse.move(0, 0)
        await holderRow(page, "GAMMA FUND LTD")
          .getByRole("button", { name: "Off list" })
          .hover()
        await expect(kTooltip).toBeVisible({ timeout: 1000 })
      }).toPass()
      const kLook = await kTooltip.evaluate(look)
      await page.mouse.move(0, 0)
      await focusNewest(page, "Oct 2026")
      const body = barsTooltip(page).locator(".ts-chart-tooltip__body > *")
      expect(await body.evaluate(look)).toEqual(kLook)
    })

    test("keeps its scroll when the pointer hovers a column at the edge", async ({
      page,
    }) => {
      // On a narrow phone BBCA's six months overflow their scroller.
      await page.setViewportSize({ width: 320, height: 800 })
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      await focusNewest(page, "Oct 2026")
      await bars(page).blur()
      const scrollLeft = () =>
        bars(page).evaluate((element) => {
          let scroller = element.parentElement
          while (scroller && scroller.scrollWidth <= scroller.clientWidth)
            scroller = scroller.parentElement
          return scroller?.scrollLeft ?? 0
        })
      const opened = await scrollLeft()
      expect(opened).toBeGreaterThan(0)
      // The leftmost column in view, just inside the scroller's edge.
      await bars(page).hover({ position: { x: opened + 22, y: 120 } })
      await expect(barsTooltip(page)).toBeVisible()
      expect(await scrollLeft()).toBe(opened)
      // The keyboard still scrolls the oldest month into view.
      await bars(page).focus()
      await page.keyboard.press("Home")
      await expect(barsTooltip(page)).toContainText("May 2026")
      expect(await scrollLeft()).toBe(0)
    })

    test("keeps a series' % of its origin when the legend hides the rest", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      await expect(async () => {
        await origin(page, "Foreign").click()
        await expect(page).toHaveURL(
          /\/stocks\/BBCA\?tab=holdings&origin=foreign$/,
          {
            timeout: 1000,
          }
        )
      }).toPass()
      await legendEntry(page, "Mutual fund").click()
      await expect(legendEntry(page, "Mutual fund")).toHaveAttribute(
        "aria-pressed",
        "false"
      )
      await legendEntry(page, "Individual").dblclick()
      for (const label of ["Mutual fund", "Corporate", "Others"])
        await expect(legendEntry(page, label)).toHaveAttribute(
          "aria-pressed",
          "false"
        )
      await expect(legendEntry(page, "Individual")).toHaveAttribute(
        "aria-pressed",
        "true"
      )
      // One Tab from the panel's (i) button reaches the chart, and the next
      // leaves it for the legend.
      await chart(page)
        .getByRole("button", { name: "About Holding composition (scripless)" })
        .focus()
      await page.keyboard.press("Tab")
      await expect(bars(page)).toBeFocused()
      await expect(barsTooltip(page)).toBeVisible()
      await page.keyboard.press("Tab")
      await expect(legendEntry(page, "Individual")).toBeFocused()
      await expect(barsTooltip(page)).toBeHidden()
      // Individual alone is 0.92% of BBCA's foreign holdings, not 100%: the
      // axis zooms to 1%.
      await focusNewest(page, "Oct 2026")
      await expect(barsTooltip(page)).toContainText(
        "Share of all foreign holdings."
      )
      await expect(barsTooltip(page)).toContainText("0.92%")
      await expect(chart(page).getByText("1%", { exact: true })).toBeVisible()

      await legendEntry(page, "Individual").dblclick()
      await expect(legendEntry(page, "Mutual fund")).toHaveAttribute(
        "aria-pressed",
        "true"
      )
    })

    test("switches to a table, kept in the URL on reload", async ({ page }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings&origin=foreign`)
      await expect(async () => {
        await chartChoice(page, "View", "Table").click()
        await expect(page).toHaveURL(
          /\/stocks\/BBCA\?tab=holdings&origin=foreign&view=table$/,
          { timeout: 1000 }
        )
      }).toPass()
      await page.reload()
      const table = chart(page).getByRole("table", {
        name: "Holding composition by month",
      })
      // Foreign mutual funds, up from September.
      await expect(table.getByRole("row", { name: /Oct 2026/ })).toContainText(
        "▲ 57.84%, up from 57.58%"
      )
      await expect(table.getByRole("row", { name: /Jul 2026/ })).toHaveText(
        /No data/
      )
      await expect(origin(page, "Foreign")).toBeChecked()
    })

    test("a click on a month sets the Holdings month, outlined in the chart", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      await focusNewest(page, "Oct 2026")
      const box = await bars(page).boundingBox()
      if (box === null) throw new Error("The Bars chart has no box")
      // Leftwards from October's column to the first point on September's.
      let x = box.width - 22
      await expect(async () => {
        x -= 8
        await bars(page).hover({ position: { x, y: 120 } })
        await expect(barsTooltip(page)).toContainText("Sep 2026", {
          timeout: 200,
        })
      }).toPass()
      await bars(page).click({ position: { x, y: 120 } })
      await expect(page).toHaveURL(/month=2026-09$/)
      await expect(holdingsMonth(page)).toHaveText("Sep 2026")
      await expect(panelMonth(chart(page))).toHaveText("Sep 2026")
      await expect(panelMonth(panel(page))).toHaveText("Sep 2026")
    })
  })

  test.describe("Daily holders, for a member", () => {
    test.use({ storageState: MEMBER.storageState })

    test("opens on the newest parsed day, each holder against the day before", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      const daily = dailyHolders(page)
      await expect(
        daily.getByRole("combobox", { name: "Trading day" })
      ).toHaveValue("2026-11-24")
      await expect(daily).toContainText(
        "1 holder holds 54.95% of listed shares · vs 23 Nov 2026: 0 new, 1 up, 0 down, 1 off list"
      )
      const table = daily.getByRole("table", { name: "Daily holders" })
      await expect(
        table
          .getByRole("row")
          .filter({ hasText: "PT DWIMURIA INVESTAMA ANDALAN" })
          .first()
      ).toContainText(
        /Up\s*SQ\s*▲ 1,000 naik\s*54\.94% → 54\.95%\s*▲ 0\.01% naik/
      )
      // Its accounts, largest first, each with its broker code or Custodian;
      // the shuffled one pairs unchanged.
      await expect(
        table.getByRole("row").filter({ hasText: "PT BANK CENTRAL ASIA TBK" })
      ).toContainText(
        /Custodian\s*PT BANK CENTRAL ASIA TBK.*INDONESIA0 tidak berubah/
      )
      await expect(
        table.getByRole("row").filter({ hasText: "PT BCA SEKURITAS" })
      ).toContainText(/SQ\s*PT BCA SEKURITAS.*▲ 1,000 naik/)
      await expect(
        table.getByRole("row").filter({ hasText: "BANK GAMMA LTD" }).first()
      ).toContainText(
        /Off list\s*Custodian\s*▼ 63,000,000\s+turun\s*5\.10% → under 5%/,
        // A closed tooltip stays in the row, hidden.
        { useInnerText: true }
      )

      // Retried, since a click before hydration does nothing.
      await expect(async () => {
        await daily
          .getByRole("button", { name: "Previous trading day" })
          .click()
        await expect(page).toHaveURL(
          /\/stocks\/BBCA\?tab=holdings&holdersDay=2026-11-23$/,
          {
            timeout: 1000,
          }
        )
      }).toPass()
      await expect(daily).toContainText(
        "2 holders hold 60.04% of listed shares"
      )
    })

    test("shows Daily holders alone for a stock in no monthly report", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/DAYO?tab=holdings`)
      await expect(
        dailyHolders(page)
          .getByRole("table", { name: "Daily holders" })
          .getByRole("row")
          .filter({ hasText: "PT DAILY HOLDER" })
          .first()
      ).toBeVisible()
      await expect(holdingsBar(page)).toHaveCount(0)
      await expect(panel(page)).toHaveCount(0)
      await expect(majorHolders(page)).toHaveCount(0)
      await expect(page.getByText(/No holdings data/)).toHaveCount(0)
    })

    test("says so for a stock without an above-5% holder", async ({ page }) => {
      await page.goto(`${DASHBOARD}/stocks/BBRI?tab=holdings`)
      await expect(dailyHolders(page)).toContainText(
        "BBRI has no holder above 5% on any day parsed from IDX's daily report."
      )
    })
  })

  test.describe("Major holders, for a member", () => {
    test.use({ storageState: MEMBER.storageState })

    test("lists the newest month's ≥1% holders against the month before", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      // The Holdings month is Oct 2026, which the above-1% report hasn't
      // reached: its newest month before it shows, and says so.
      await expect(panelMonth(majorHolders(page))).toHaveText("Sep 2026")
      await expect(majorHolders(page)).toContainText(
        "Oct 2026 not in this report"
      )
      await expect(majorHolders(page)).toContainText(
        "4 holders hold 59.14% of listed shares · vs Aug 2026: 1 new, 1 up, 1 down, 1 off list"
      )
      await expect(
        holderRow(page, "PT DWIMURIA INVESTAMA ANDALAN")
      ).toContainText(
        /Controller·Corporate·Local\s*Unchanged\s*54\.94%0\.00% tidak berubah\s*677,299,501▲ 1 naik/
      )
      await expect(holderRow(page, "ANTHONI SALIM")).toContainText(
        /Affiliate of controller·Individual·Local\s*Up\s*1\.60%▲ 0\.10% naik/
      )
      await expect(holderRow(page, "BLACKROCK INC")).toContainText(
        /Investment manager·Foreign·UNITED STATES\s*Down\s*1\.10%▼ 0\.20% turun/
      )
      // A holder on two rows shows once, summed, its scrip row included.
      const salim = holderRow(page, "PT. SALIM GROUP")
      await expect(salim).toContainText(/New\s*1\.50%\s*18,491,257\.5\s*27%/)
      await expect(async () => {
        await salim
          .getByRole("button", { name: "2 rows in the report" })
          .click()
        await expect(salim).toContainText(
          "SALIM GROUP, PT · 4,931,002 lots · 0.40%",
          {
            timeout: 1000,
          }
        )
      }).toPass()
      // Off list, greyed at the bottom with its last %.
      const gamma = majorHolders(page)
        .getByRole("table", { name: "Major holders" })
        .getByRole("row")
        .last()
      await expect(gamma).toContainText(
        /GAMMA FUND LTD[\s\S]*Off list\s*—\s*was 1\.20%/,
        { useInnerText: true }
      )
      await expect(async () => {
        await page.mouse.move(0, 0)
        await gamma.getByRole("button", { name: "Off list" }).hover()
        // Exact, as the notes say it inside a longer line.
        await expect(
          page.getByText("Sold out or fell below 1%", { exact: true })
        ).toBeVisible({ timeout: 1000 })
      }).toPass()
      await page.mouse.move(0, 0)
      await majorHolders(page)
        .getByRole("button", { name: "About Major holders" })
        .click()
      await expect(
        page.getByRole("dialog", { name: "About Major holders" })
      ).toContainText(
        "Percent of listed shares, scrip included, as IDX publishes it. Holders under 1% are not listed."
      )
    })

    test("splits the month's listed shares among its holders in the ownership bar", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      const segments = majorHolders(page)
        .getByRole("img", { name: "Ownership of listed shares" })
        .locator("> *")
      const legend = majorHolders(page)
        .getByRole("list", { name: "Ownership legend" })
        .getByRole("listitem")
      const expectBar = async (
        bar: ReadonlyArray<readonly [string, string, string]>
      ) => {
        await expect(segments).toHaveCount(bar.length)
        for (const [index, [title, width, tone]] of bar.entries()) {
          const segment = segments.nth(index)
          await expect(segment).toHaveAttribute("title", title)
          await expect(segment).toHaveAttribute("data-tone", tone)
          // The server renders `width:54.94%`, React on the client `width: 54.94%;`.
          expect(
            (await segment.getAttribute("style"))?.replace(/[\s;]/g, "")
          ).toBe(`width:${width}`)
        }
      }
      await expectBar([
        [
          "PT DWIMURIA INVESTAMA ANDALAN 54.94% · 677,299,501 lots",
          "54.94%",
          "gold",
        ],
        ["ANTHONI SALIM 1.60% · 19,724,008 lots", "1.6%", "gold"],
        ["PT. SALIM GROUP 1.50% · 18,491,257.5 lots", "1.5%", "blue"],
        ["BLACKROCK INC 1.10% · 13,560,255.5 lots", "1.1%", "blue"],
        ["Holders under 1% 40.86%", "40.86%", "under"],
      ])
      await expect(legend).toHaveText([
        "PT DWIMURIA INVESTAMA ANDALAN 54.94%",
        "ANTHONI SALIM 1.60%",
        "PT. SALIM GROUP 1.50%",
        "BLACKROCK INC 1.10%",
        "Under 1% 40.86%",
        "Gold = controller or affiliate",
      ])

      // The bar follows the Holdings month.
      await pickMonth(page, "Aug 2026")
      await expect(page).toHaveURL(/month=2026-08$/)
      await expectBar([
        [
          "PT DWIMURIA INVESTAMA ANDALAN 54.94% · 677,299,500 lots",
          "54.94%",
          "blue",
        ],
        ["ANTHONI SALIM 1.50% · 18,491,257.5 lots", "1.5%", "blue"],
        ["BLACKROCK INC 1.30% · 16,025,756.5 lots", "1.3%", "blue"],
        ["GAMMA FUND LTD 1.20% · 14,793,006 lots", "1.2%", "blue"],
        ["Holders under 1% 41.06%", "41.06%", "under"],
      ])
      await expect(legend.nth(4)).toHaveText("Under 1% 41.06%")
    })

    test("opens the stock's first month with nothing to compare, kept in the URL on reload", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      await pickMonth(page, "Aug 2026")
      await expect(page).toHaveURL(
        /\/stocks\/BBCA\?tab=holdings&month=2026-08$/
      )
      const firstMonth =
        "4 holders hold 58.94% of listed shares · First month reported, nothing to compare"
      await expect(majorHolders(page)).toContainText(firstMonth)
      await expect(holderRow(page, "GAMMA FUND LTD")).toContainText("1.20%")
      for (const chip of ["New", "Up", "Down", "Unchanged", "Off list"])
        await expect(
          majorHolders(page).getByRole("table", { name: "Major holders" })
        ).not.toContainText(chip)

      await page.reload()
      await expect(holdingsMonth(page)).toHaveText("Aug 2026")
      await expect(majorHolders(page)).toContainText(firstMonth)
    })

    test("gives each holder a column per month, outlining the month a header picks", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      const rows = holderRows(page)
      // Jul has BBRI only, so its column is all dots.
      await expect(rows.first()).toContainText(
        /Holder.*In scrip\s*Jul 26\s*Aug 26\s*Sep 26$/
      )
      const outlined = rows.first().locator('th[aria-current="true"]')
      await expect(outlined).toHaveText("Sep 26")
      await expect(rows.nth(1)).toContainText(
        /PT DWIMURIA INVESTAMA ANDALAN.*·54\.9454\.94$/
      )
      // Gamma left the list in Sep: a dot, greyed at the bottom.
      await expect(rows.last()).toContainText(/GAMMA FUND LTD.*1\.20·$/)
      await expect(rows.last()).toHaveAttribute("data-off-list", "true")

      // A month's header sets the Holdings month.
      await expect(async () => {
        await monthColumn(page, "Aug 26").click()
        await expect(outlined).toHaveText("Aug 26", { timeout: 1000 })
      }).toPass()
      await expect(page).toHaveURL(/month=2026-08$/)
      await expect(holdingsMonth(page)).toHaveText("Aug 2026")
      // Salim joined in Sep, so in Aug it is listed only later, greyed last.
      // Its Sep is a first listing, which no mark flags.
      await expect(rows.last()).toContainText(
        /PT\. SALIM GROUP\s*First listed Sep 2026\s*··1\.50$/
      )
      await expect(rows.last()).toHaveAttribute("data-later", "true")
      await expect(
        rows.filter({ hasText: "GAMMA FUND LTD" })
      ).not.toHaveAttribute("data-off-list")
    })
  })

  test.describe("for an admin", () => {
    test.use({ storageState: ADMIN.storageState })

    test("opens too", async ({ page }) => {
      await page.goto(`${DASHBOARD}/stocks/BBCA?tab=holdings`)
      await expect(holder(page, "Individual")).toContainText("65.79%")
    })
  })

  test.describe("the Shell header's stock search", () => {
    test.use({ storageState: MEMBER.storageState })

    test("lists code matches before issuer names and opens the highlighted stock", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto(`${DASHBOARD}/account`)
      const search = stockSearch(page)
      await expect(search).toBeVisible()
      // The list loads once the page has hydrated and the search has focus.
      await expect(async () => {
        await search.blur()
        await search.fill("bb")
        await expect(page.getByRole("option")).toHaveCount(3, {
          timeout: 1000,
        })
      }).toPass()
      await expect(page.getByRole("option")).toHaveText([
        /^BBCA/,
        /^BBRI/,
        /^HOBI/,
      ])
      await search.press("ArrowDown")
      await search.press("Enter")
      await expect(page).toHaveURL(/\/stocks\/BBRI$/)
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        `BBRI ${BBRI}`
      )
    })

    test("/ focuses it from Market Ocean", async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto(`${DASHBOARD}/market-ocean?code=BBCA`)
      await expect(async () => {
        await page.locator("body").press("/")
        await expect(stockSearch(page)).toBeFocused({ timeout: 1000 })
      }).toPass()
      // Typed into the search, not the page's own palette.
      await expect(
        page.getByRole("dialog", { name: "Go to code" })
      ).toHaveCount(0)
    })

    test("collapses to an icon on a phone that opens a full-width search", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(`${DASHBOARD}/account`)
      await expect(stockSearch(page)).toBeHidden()
      const open = page.getByRole("button", { name: "Search stocks" })
      await expect(async () => {
        await open.click()
        await expect(stockSearch(page)).toBeFocused({ timeout: 1000 })
      }).toPass()
      const box = await stockSearch(page).boundingBox()
      // Full width, less the header's 16px gutters.
      expect(box?.width).toBeGreaterThanOrEqual(390 - 2 * 16 - 1)
      await stockSearch(page).fill("wb")
      await page.getByRole("option", { name: /WBSA/ }).click()
      await expect(page).toHaveURL(/\/stocks\/WBSA$/)
      await expect(stockSearch(page)).toBeHidden()
      await expect(open).toBeVisible()
    })

    test("/stocks opens Market Ocean's default, then the last stock viewed", async ({
      page,
    }) => {
      await page.goto(`${DASHBOARD}/stocks`)
      await expect(page).toHaveURL(/\/stocks\/BBCA$/)
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        `BBCA ${BBCA}`
      )
      // The redirect ran in the browser, so the page has hydrated.
      await stockSearch(page).fill("wbsa")
      await expect(page.getByRole("option", { name: /WBSA/ })).toBeVisible()
      await stockSearch(page).press("Enter")
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        `WBSA ${WBSA}`
      )
      await page.goto(`${DASHBOARD}/stocks`)
      await expect(page).toHaveURL(/\/stocks\/WBSA$/)
    })
  })

  test.describe("the stock search for an admin", () => {
    test.use({ storageState: ADMIN.storageState })

    test("/ focuses it from an admin page", async ({ page }) => {
      await page.goto(`${DASHBOARD}/admin/users`)
      await expect(async () => {
        await page.locator("body").press("/")
        await expect(stockSearch(page)).toBeFocused({ timeout: 1000 })
      }).toPass()
      await page.keyboard.type("wbsa")
      await expect(page.getByRole("option", { name: /WBSA/ })).toBeVisible()
      await page.keyboard.press("Enter")
      await expect(page).toHaveURL(/\/stocks\/WBSA$/)
    })
  })

  test("sends a visitor with no session to sign-in", async ({ page }) => {
    await page.goto(`${DASHBOARD}/stocks/BBCA`)
    await expect(page).toHaveURL(/\/sign-in\?redirect=%2Fstocks%2FBBCA/)
  })
})

// BBCA's last 80 trading days before today, with the one 25 trading days
// back never built. Every candle sits at 9,000 but the oldest, which opens
// at 11,000, and the newest, which closes at 9,900: so the header's change is
// +10% over any Range short of the oldest day, and −10% over 1Y. Ten brokers buy or sell the same lots every day; over
// the last 10 days NI turns from seller to the biggest buyer and MG the
// other way, so 2W's Top 5 differ from 3M's.
const STEADY = {
  YP: 100,
  PD: 80,
  CC: 60,
  KZ: 40,
  AK: 30,
  BK: -100,
  ZP: -80,
  RX: -60,
  CS: -40,
  DX: -30,
} as const
const TOP_3M = Object.keys(STEADY)
const BROKER_DAYS: ReadonlyArray<SeededDay> = tradingDaysBeforeToday(80)
  .map((day, index) => {
    const late = index >= 70
    const nets: Record<string, number> = {
      ...STEADY,
      NI: late ? 500 : -100,
      MG: late ? -500 : 100,
    }
    return {
      day,
      price: 9_000,
      ...(index === 0 && { open: 11_000 }),
      ...(index === 79 && { close: 9_900 }),
      // The newest day built with 3 of its trades missing.
      missingTrades: index === 79 ? 3 : 0,
      flows: Object.entries(nets).map(([broker, net]) => ({
        broker,
        investorType: broker === "KZ" || broker === "BK" ? "F" : "D",
        buyLots: Math.max(net, 0) + 20,
        sellLots: Math.max(-net, 0) + 20,
      })),
    } satisfies SeededDay
  })
  .filter((_, index) => index !== 55)

// WBSA on BBCA's built days: AK buys 30 lots a day for foreign investors
// and sells 50 for domestic ones, YP buys 20 for domestic ones. It trades at
// 1,200 until the last 10 days, at 1,000, so its averages over 1Y are 1,175
// and over those 10 days 1,000.
const SPLIT_DAYS: ReadonlyArray<SeededDay> = BROKER_DAYS.map(
  ({ day }, index) => ({
    day,
    price: index >= BROKER_DAYS.length - 10 ? 1_000 : 1_200,
    flows: [
      { broker: "AK", investorType: "F", buyLots: 30, sellLots: 0 },
      { broker: "AK", investorType: "D", buyLots: 0, sellLots: 50 },
      { broker: "YP", investorType: "D", buyLots: 20, sellLots: 0 },
    ],
  })
)

// BMRI on BBCA's built days: 30 brokers, AA to BD, each buying a few lots a
// day, to plot more lines than a short plot holds rows for in its legend.
const MANY_BROKERS = Array.from(
  { length: 30 },
  (_, k) =>
    `${String.fromCodePoint(65 + Math.floor(k / 26))}${String.fromCodePoint(65 + (k % 26))}`
)
const MANY_DAYS: ReadonlyArray<SeededDay> = BROKER_DAYS.map(({ day }) => ({
  day,
  price: 4_000,
  flows: MANY_BROKERS.map((broker, k) => ({
    broker,
    investorType: "D" as const,
    buyLots: 10 + k,
    sellLots: 0,
  })),
}))

const brokerInventory = (page: Page) =>
  page.getByRole("region", { name: "Broker inventory" })

const inventoryChart = (page: Page) =>
  brokerInventory(page).getByRole("img", { name: "Broker inventory chart" })

// The chart's visually hidden text copy: what it draws, for a screen reader.
// Every case below reads the chart through it, visible text, roles, URLs
// and the chart's bounding box, never its drawing, so they hold for the SVG
// chart and the canvas chart that replaces it (spec apinrdw/kumora#938).
const textCopy = (page: Page) =>
  brokerInventory(page).getByRole("group", {
    name: "Broker inventory chart as text",
  })

// The plotted lines as the text copy lists them: `AK [F] +2,370`.
const plottedLines = (page: Page) =>
  textCopy(page)
    .getByRole("list", { name: "Plotted lines" })
    .getByRole("listitem")
    .allTextContents()

// The brokers the chart draws a line for, in its order.
const plotted = (page: Page) =>
  plottedLines(page).then((lines) => lines.map((line) => line.split(" ")[0]))

// A paragraph of the text copy, by the label it starts with.
const copyLine = (page: Page, label: RegExp) =>
  textCopy(page).locator("p").filter({ hasText: label })

// The days a paragraph of the text copy names, as `YYYY-MM-DD`.
const copyDays = (line: Locator) =>
  line
    .locator("time")
    .evaluateAll((times) => times.map((time) => time.getAttribute("datetime")))

// The day the crosshair marks, hovered or pinned; undefined with none.
const markedDay = async (page: Page) => {
  const line = copyLine(page, /^(Hovered|Pinned) day:/)
  if ((await line.count()) === 0) return undefined
  return (await copyDays(line))[0] ?? undefined
}

// The price under the pointer, while it is over the net plot.
const crosshairPrice = async (page: Page) => {
  const line = copyLine(page, /^Crosshair price:/)
  if ((await line.count()) === 0) return undefined
  const text = await line.textContent()
  return Number(text?.replace(/[^\d.]/g, ""))
}

const rangePreset = (page: Page, label: string) =>
  brokerInventory(page)
    .getByRole("group", { name: "Range" })
    .getByRole("button", {
      name: label,
      exact: true,
    })

const summaryTable = (page: Page) =>
  brokerInventory(page).getByRole("table", { name: "Broker summary" })

// A summary row, by its broker code.
const summaryRow = (page: Page, broker: string) =>
  summaryTable(page)
    .locator("tbody tr")
    .filter({
      has: page.getByRole("rowheader", { name: new RegExp(`^${broker}`) }),
    })

// The tab the docked Broker summary collapses to, on the chart's right edge.
const summaryTab = (page: Page) =>
  brokerInventory(page).getByRole("button", {
    name: "Broker summary",
    exact: true,
  })

// Opens the docked Broker summary from its tab, where it is collapsed, once
// the page has hydrated.
const openSummary = async (page: Page) => {
  await expect(async () => {
    if (await summaryTab(page).isVisible()) await summaryTab(page).click()
    await expect(summaryTable(page)).toBeVisible({ timeout: 1000 })
  }).toPass()
}

// A Net buyers or Net sellers table.
const netTable = (page: Page, side: "Net buyers" | "Net sellers") =>
  brokerInventory(page).getByRole("table", { name: side })

// A Net buyers or Net sellers table's brokers, in its order: each row header's code, without
// its [F] or [D].
const ranked = (page: Page, side: "Net buyers" | "Net sellers") =>
  netTable(page, side)
    .locator("tbody th")
    .allInnerTexts()
    .then((codes) => codes.map((code) => code.replace(/\W*\[[FD]\]$/, "")))

// A table row's last cell: its Freq.
const freqCell = (row: Locator) => row.locator("td").last()

const chips = (page: Page) =>
  brokerInventory(page).getByRole("list", { name: "Plotted brokers" })

const lensPick = (page: Page, group: string, label: string) =>
  brokerInventory(page)
    .getByRole("group", { name: group })
    .getByRole("button", { name: label, exact: true })

// The legend on the chart's plot: the hovered or pinned day, else the drag
// selection, else the Range.
const legend = (page: Page) =>
  brokerInventory(page).getByRole("region", { name: "Chart legend" })

// A legend row, by its broker code.
const legendRow = (page: Page, broker: string) =>
  legend(page)
    .getByRole("row")
    .filter({
      has: page.getByRole("rowheader", { name: new RegExp(`^${broker}`) }),
    })

// The Avg lines the chart draws on the price axis, by their tags, as the
// text copy lists them: `AK [F] avg buy 1,175`.
const avgLinesShown = async (page: Page) => {
  const list = textCopy(page).getByRole("list", { name: "Avg lines" })
  return (await list.count()) === 0
    ? []
    : list.getByRole("listitem").allTextContents()
}

const allAvgSwitch = (page: Page) =>
  brokerInventory(page).getByRole("switch", { name: "Avg lines: all" })

// The chart's box, scrolled into view: its height follows the screen's, so
// part of it can sit under the fold, where the mouse reaches nothing.
const chartArea = async (page: Page) => {
  const drawing = inventoryChart(page)
  await drawing.scrollIntoViewIfNeeded()
  const box = await drawing.boundingBox()
  if (box === null) throw new Error("no chart")
  return box
}

// What `read` gives with the pointer at (`x`, `y`), the pointer coming
// from off the chart so nothing earlier is read.
const readAt = async <A>(
  page: Page,
  x: number,
  y: number,
  read: () => Promise<A | undefined>
) => {
  await page.mouse.move(1, 1)
  await page.mouse.move(x, y)
  let value: A | undefined
  await expect
    .poll(async () => {
      value = await read()
      return value
    })
    .toBeDefined()
  return value as A
}

// The height the cases point at the chart: 60% of the way down, over the
// net plot, below the legend's rows, whose tags take the pointer to focus
// a broker, and above the flat candles at 9,000.
const hoverY = (box: { y: number; height: number }) => box.y + box.height * 0.6

// An x inside `day`'s column, one of `days`: read off the crosshair at two
// points, then stepped until it marks `day`. Days are evenly spaced.
const dayX = async (page: Page, days: ReadonlyArray<string>, day: string) => {
  const box = await chartArea(page)
  const y = hoverY(box)
  const indexAt = async (x: number) =>
    days.indexOf(await readAt(page, x, y, () => markedDay(page)))
  const [left, right] = [box.x + box.width / 4, box.x + (box.width * 3) / 4]
  const [first, last] = [await indexAt(left), await indexAt(right)]
  const step = (right - left) / (last - first)
  const target = days.indexOf(day)
  if (target < 0 || first < 0 || last <= first)
    throw new Error(`no column for ${day}`)
  let x = left + (target - first) * step
  // Each overshoot halves the step: the estimate can be off by more than a
  // narrow column, and the full step would jump over it both ways.
  let [jump, before] = [step, 0]
  for (let tries = 0; tries < 12; tries++) {
    const at = await indexAt(x)
    // Clear of the column's edges by 2px, where it is that wide: the cases
    // move a pixel off the x they get.
    if (at === target)
      for (const inside of [x, x - 2, x + 2])
        if (
          (await indexAt(inside - 2)) === target &&
          (await indexAt(inside + 2)) === target
        )
          return inside
    if (at === target) return x
    if (before !== 0 && Math.sign(target - at) !== before) jump /= 2
    before = Math.sign(target - at)
    x += (target - at) * jump
  }
  throw new Error(`never reached ${day}`)
}

// The x of `day`'s middle: half a column past the edge where the crosshair
// turns from the day before to `day`, a column being the step between that
// edge and the day before's. The newest day's far edge is the axis, so
// both edges are on its near side.
const dayCentre = async (
  page: Page,
  days: ReadonlyArray<string>,
  day: string
) => {
  const y = hoverY(await chartArea(page))
  const at = days.indexOf(day)
  const [twoBack, oneBack] = [days[at - 2] ?? "", days[at - 1] ?? ""]
  const xs = [
    await dayX(page, days, twoBack),
    await dayX(page, days, oneBack),
    await dayX(page, days, day),
  ]
  // The x where the crosshair turns to `into`, between `from` and `to`.
  const edge = async (from: number, to: number, into: string) => {
    let [before, after] = [from, to]
    while (after - before > 0.5) {
      const middle = (before + after) / 2
      if ((await readAt(page, middle, y, () => markedDay(page))) === into)
        after = middle
      else before = middle
    }
    return after
  }
  const [first = 0, second = 0, third = 0] = xs
  const near = await edge(second, third, day)
  return near + (near - (await edge(first, second, oneBack))) / 2
}

// The y of `price` at `x`, read off the crosshair at two heights over the
// net plot: the price scale is linear.
const priceY = async (page: Page, x: number, price: number) => {
  const box = await chartArea(page)
  const [top, bottom] = [box.y + box.height / 6, box.y + box.height / 2]
  const [high, low] = [
    await readAt(page, x, top, () => crosshairPrice(page)),
    await readAt(page, x, bottom, () => crosshairPrice(page)),
  ]
  return top + ((high - price) * (bottom - top)) / (high - low)
}

// The days the chart shows, as the text copy reads them: the first and
// last, as `YYYY-MM-DD`, and how many.
const inView = async (page: Page) => {
  const line = copyLine(page, /^In view:/)
  const [first, last] = await copyDays(line)
  const text = (await line.textContent()) ?? ""
  return {
    first,
    last: last ?? first,
    count: Number(/(\d+) days?$/.exec(text)?.[1]),
  }
}

// Zooms in with the wheel near the chart's right edge, the newest days,
// until it shows at most `most` days; returns the days it shows.
const zoomIn = async (page: Page, most: number) => {
  const box = await chartArea(page)
  await page.mouse.move(box.x + box.width * 0.85, hoverY(box))
  await expect(async () => {
    await page.mouse.wheel(0, -100)
    expect((await inView(page)).count).toBeLessThanOrEqual(most)
  }).toPass()
  return inView(page)
}

// The legend's date links, each opening its day in Market Ocean.
const LEGEND_DAY_LINK = /in Market Ocean$/

// The day the legend's first date link opens.
const linkedDay = (side: Locator) =>
  side
    .getByRole("link", { name: LEGEND_DAY_LINK })
    .first()
    .getAttribute("href")
    .then((href) => href?.replace(/.*day=/, ""))

test.describe.serial("the Broker inventory tab", () => {
  test.beforeAll(() => {
    seedBrokerTotals({
      BBCA: BROKER_DAYS,
      WBSA: SPLIT_DAYS,
      BMRI: MANY_DAYS,
    })
    // The header's issuer name, the same months "the stock page" seeds.
    seedClassificationMonths(MONTHS)
  })

  test.use({ storageState: MEMBER.storageState })

  test("opens first, its tab before Holdings, on Top 5 net buy and sell over 3M", async ({
    page,
  }) => {
    await page.goto(`${DASHBOARD}/stocks/BBCA`)
    const tabs = page
      .getByRole("tablist", { name: "Stock views" })
      .getByRole("tab")
    await expect(tabs).toHaveText(["Broker inventory", "Holdings"])
    await expect(tabs.first()).toHaveAttribute("aria-selected", "true")
    await expect(page).toHaveURL(/\/stocks\/BBCA$/)
    // The issuer name, without the holdings read, in the first render.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      `BBCA ${BBCA}`
    )
    await expect(rangePreset(page, "3M")).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    await expect.poll(() => plotted(page)).toStrictEqual(TOP_3M)
    // Each line with its investor type and its last running net.
    await expect
      .poll(() => plottedLines(page))
      .toContainEqual(expect.stringMatching(/^YP \[D\] \+[\d,]+$/))
    await expect
      .poll(() => plottedLines(page))
      .toContainEqual(expect.stringMatching(/^BK \[F\] −[\d,]+$/))
    // The day never built is a gap day.
    await expect
      .poll(() => copyDays(copyLine(page, /^Gap days:/)))
      .toStrictEqual([tradingDaysBeforeToday(80)[55]])
    await expect(brokerInventory(page)).toContainText(/Today \(.+\) is pending/)
    // The Range's first and last days, and its trading days, gap included.
    await expect(brokerInventory(page)).toContainText(
      /Range\s*\w{3} \d{1,2} – \w{3} \d{1,2}, \d{4} · \d+ trading days/
    )
    // Before any hover or drag, the legend reads the whole Range.
    await expect(legend(page)).toContainText(/Range.+\d+ days/)
  })

  test("has no rail at any width: the legend sits on the plot, right of the price axis and, but on a phone, clear of the net axis' tags", async ({
    page,
  }) => {
    for (const width of [626, 1440, 5120]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`${DASHBOARD}/stocks/BBCA`)
      await expect(legend(page)).toBeVisible()
      await expect(
        brokerInventory(page).getByRole("complementary", {
          name: "Day and selection",
        })
      ).toHaveCount(0)
      // Inside the chart's box, at its top, past the price axis; on a plot
      // wider than a phone's, short of the net axis on the right too.
      const tagRoom = width >= 1440 ? 40 : 0
      await expect
        .poll(async () => {
          const chartBox = await inventoryChart(page).boundingBox()
          const box = await legend(page).boundingBox()
          if (chartBox === null || box === null) return "hidden"
          return {
            top: box.y >= chartBox.y && box.y - chartBox.y <= 16,
            pastAxis: box.x - chartBox.x >= 40,
            inside: box.x + box.width <= chartBox.x + chartBox.width - tagRoom,
          }
        })
        .toStrictEqual({ top: true, pastAxis: true, inside: true })
    }
  })

  test("keeps every legend figure in reach on a phone: its table scrolls sideways inside the plot", async ({
    page,
  }) => {
    for (const width of [360, 626]) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto(`${DASHBOARD}/stocks/BBCA`)
      const table = legend(page).getByRole("table", { name: "Legend figures" })
      await expect(table).toBeVisible()
      const area = await chartArea(page)
      // Once the canvas draws its price axis, the legend sits past it.
      await expect
        .poll(async () => ((await legend(page).boundingBox())?.x ?? 0) - area.x)
        .toBeGreaterThanOrEqual(40)
      // A wheel sideways over the first line's name, as a trackpad's swipe,
      // brings the table's last column into the legend, inside the plot.
      await legend(page).scrollIntoViewIfNeeded()
      await expect(async () => {
        const box = await table.getByRole("rowheader").first().boundingBox()
        if (box === null) throw new Error("no legend row")
        await page.mouse.move(box.x + 8, box.y + box.height / 2)
        await page.mouse.wheel(2000, 0)
        const plot = await inventoryChart(page).boundingBox()
        const shown = await legend(page).boundingBox()
        const freq = await table
          .getByRole("columnheader", { name: "Freq" })
          .boundingBox()
        if (plot === null || shown === null || freq === null)
          throw new Error("no legend")
        expect({
          inLegend:
            freq.x >= shown.x && freq.x + freq.width <= shown.x + shown.width,
          inPlot:
            freq.x >= plot.x && freq.x + freq.width <= plot.x + plot.width,
        }).toStrictEqual({ inLegend: true, inPlot: true })
      }).toPass()
      // The page itself never scrolled from under it.
      expect(await page.evaluate(() => window.scrollX)).toBe(0)
    }
  })

  test("keeps every row of a tall legend in reach at any width: its table scrolls inside the plot, by wheel or by keyboard", async ({
    page,
  }) => {
    // At 5120 the legend has more than 28rem of room; at 1440 the docked
    // Broker summary leaves it less, as a phone does.
    for (const width of [5120, 1440, 360]) {
      // The shortest chart: 22.5rem tall, a plot of about 17rem.
      await page.setViewportSize({ width, height: 540 })
      await page.goto(
        `${DASHBOARD}/stocks/BMRI?range=3M&brokers=${MANY_BROKERS.join("%2C")}`
      )
      const table = legend(page).getByRole("table", { name: "Legend figures" })
      await expect(table.getByRole("rowheader")).toHaveCount(30)
      const area = await chartArea(page)
      await expect
        .poll(async () => ((await legend(page).boundingBox())?.x ?? 0) - area.x)
        .toBeGreaterThanOrEqual(40)
      // The legend stays inside the plot, above the time axis. Boxes are
      // read together: the page can still move under them.
      const bounded = async () => {
        const plot = await inventoryChart(page).boundingBox()
        const shown = await legend(page).boundingBox()
        if (plot === null || shown === null) throw new Error("no legend")
        return shown.y + shown.height <= plot.y + plot.height - 28
      }
      await expect.poll(bounded).toBe(true)
      // A wheel over the first line's name brings the last row into the
      // legend, inside the plot.
      const last = table.getByRole("rowheader").last()
      // The legend may sit under the fold, where the wheel scrolls the page.
      // The pointer stays where the first row starts: the row scrolls away.
      await legend(page).scrollIntoViewIfNeeded()
      const box = await table.getByRole("rowheader").first().boundingBox()
      if (box === null) throw new Error("no legend row")
      await expect(async () => {
        await page.mouse.move(box.x + 8, box.y + box.height / 2)
        await page.mouse.wheel(0, 2000)
        const row = await last.boundingBox()
        const now = await legend(page).boundingBox()
        const plot = await inventoryChart(page).boundingBox()
        if (row === null || now === null || plot === null)
          throw new Error("no legend")
        expect({
          inLegend: row.y >= now.y && row.y + row.height <= now.y + now.height,
          inPlot: row.y + row.height <= plot.y + plot.height,
        }).toStrictEqual({ inLegend: true, inPlot: true })
      }).toPass()
      // The scroller is a region the keyboard reaches: Home takes it back
      // to its first row.
      const scroller = legend(page).getByRole("region", {
        name: "Legend figures, scrollable",
      })
      await scroller.focus()
      await expect(scroller).toBeFocused()
      await page.keyboard.press("Home")
      await expect
        .poll(() => scroller.evaluate((element) => element.scrollTop))
        .toBe(0)
      await page.keyboard.press("End")
      await expect
        .poll(() => scroller.evaluate((element) => element.scrollTop))
        .toBeGreaterThan(0)
    }
  })

  test("lands an old ?tab=brokers link on the URL without it, its other params kept", async ({
    page,
  }) => {
    await page.goto(`${DASHBOARD}/stocks/BBCA?tab=brokers&range=1Y`)
    await expect(page).toHaveURL(/\/stocks\/BBCA\?range=1Y$/)
    await expect(rangePreset(page, "1Y")).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    await expect(
      page
        .getByRole("tablist", { name: "Stock views" })
        .getByRole("tab", { name: "Broker inventory" })
    ).toHaveAttribute("aria-selected", "true")
  })

  test("opens Holdings for a link with a Holdings panel's param, and leaves it behind on Broker inventory", async ({
    page,
  }) => {
    // A Holdings link from before Broker inventory opened first.
    await page.goto(`${DASHBOARD}/stocks/BBCA?month=2026-03&range=1Y`)
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/stocks/BBCA" &&
        url.searchParams.get("tab") === "holdings" &&
        url.searchParams.get("month") === "2026-03" &&
        url.searchParams.get("range") === "1Y"
    )
    const tabs = page.getByRole("tablist", { name: "Stock views" })
    await expect(tabs.getByRole("tab", { name: "Holdings" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    await expect(async () => {
      await tabs.getByRole("tab", { name: "Broker inventory" }).click()
      await expect(page).toHaveURL(/\/stocks\/BBCA\?range=1Y$/, {
        timeout: 1000,
      })
    }).toPass()
    await expect(
      tabs.getByRole("tab", { name: "Broker inventory" })
    ).toHaveAttribute("aria-selected", "true")
  })

  test("opens Holdings at ?tab=holdings, kept on reload, and never reads the holdings on Broker inventory", async ({
    page,
  }) => {
    // The server functions the page calls, by name: a dev server's function
    // id is its file and export, base64url-encoded.
    const calls: Array<string> = []
    page.on("request", (request) => {
      const id = /\/_serverFn\/([^?]+)/.exec(request.url())?.[1]
      if (id !== undefined)
        calls.push(
          (
            JSON.parse(Buffer.from(id, "base64url").toString()) as {
              export: string
            }
          ).export.replace(/_.*/, "")
        )
    })
    await page.goto(`${DASHBOARD}/stocks/BBCA`)
    const views = page.getByRole("tablist", { name: "Stock views" })
    await expect(async () => {
      await views.getByRole("tab", { name: "Holdings" }).click()
      await expect(page).toHaveURL(/\/stocks\/BBCA\?tab=holdings$/, {
        timeout: 1000,
      })
    }).toPass()
    await expect(holder(page, "Individual")).toContainText("65.79%")
    await page.reload()
    await expect(views.getByRole("tab", { name: "Holdings" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      `BBCA ${BBCA}`
    )
    await expect(holder(page, "Individual")).toContainText("65.79%")
    await expect(brokerInventory(page)).toHaveCount(0)
    calls.length = 0
    await expect(async () => {
      await views.getByRole("tab", { name: "Broker inventory" }).click()
      await expect(page).toHaveURL(/\/stocks\/BBCA$/, { timeout: 1000 })
    }).toPass()
    await expect.poll(() => plotted(page)).toStrictEqual(TOP_3M)
    await rangePreset(page, "2W").click()
    await expect.poll(() => plotted(page)).toContain("NI")
    // One Broker inventory read per range, and no holdings read.
    expect(calls.filter((name) => name === "brokerInventoryFn")).toHaveLength(2)
    expect(calls).not.toContain("stockPageFn")
  })

  test("heads the page with the last close and its change over the Range, Recorded", async ({
    page,
  }) => {
    const quote = page.getByRole("group", { name: "Last close" })
    await page.goto(`${DASHBOARD}/stocks/BBCA`)
    // 3M opens on a 9,000 open; the newest day closes at 9,900.
    await expect(quote).toContainText(/^9,900\s*▲ 10\.00% naik\s*over 3M/)
    await expect(quote).toContainText("RECORDED")
    // Until the page hydrates, a click does nothing.
    await expect(async () => {
      await rangePreset(page, "1Y").click()
      await expect(page).toHaveURL(/[?&]range=1Y/, { timeout: 1000 })
    }).toPass()
    // 1Y reaches the oldest day, which opens at 11,000.
    await expect(quote).toContainText(/^9,900\s*▼ 10\.00% turun\s*over 1Y/)
    // Holdings has no Range: the same header, without the close.
    await page
      .getByRole("tablist", { name: "Stock views" })
      .getByRole("tab", { name: "Holdings" })
      .click()
    await expect(page).toHaveURL(/[?&]tab=holdings/)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      `BBCA ${BBCA}`
    )
    await expect(quote).toHaveCount(0)
  })

  test("opens bare and re-ranks for another preset", async ({ page }) => {
    await page.goto(`${DASHBOARD}/stocks/BBCA`)
    await expect.poll(() => plotted(page)).toStrictEqual(TOP_3M)
    await expect(async () => {
      await rangePreset(page, "2W").click()
      await expect(page).toHaveURL(/[?&]range=2W/, { timeout: 1000 })
    }).toPass()
    await expect
      .poll(() => plotted(page))
      .toStrictEqual([
        "NI",
        "YP",
        "PD",
        "CC",
        "KZ",
        "MG",
        "BK",
        "ZP",
        "RX",
        "CS",
      ])
    await expect(copyLine(page, /^Gap days:/)).toHaveText("Gap days: none")
    await page.reload()
    await expect(rangePreset(page, "2W")).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    await expect.poll(() => plotted(page)).toContain("NI")
    // Back to the default leaves the range out of the URL.
    // The reload's page may not have hydrated yet.
    await expect(async () => {
      await rangePreset(page, "3M").click()
      await expect(page).toHaveURL(/\/stocks\/BBCA$/, {
        timeout: 1000,
      })
    }).toPass()
    await expect.poll(() => plotted(page)).toStrictEqual(TOP_3M)
  })

  test("ranks Net buyers above 0 and Net sellers at or below it, and re-ranks for the Range and the Investor filter", async ({
    page,
  }) => {
    await page.goto(`${DASHBOARD}/stocks/BBCA`)
    // Over 3M, as in the Top 5 chips, then MG a buyer and NI a seller.
    await expect
      .poll(() => ranked(page, "Net buyers"))
      .toStrictEqual(["YP", "PD", "CC", "KZ", "AK", "MG"])
    await expect
      .poll(() => ranked(page, "Net sellers"))
      .toStrictEqual(["BK", "ZP", "RX", "CS", "DX", "NI"])
    // KZ trades for foreign investors, YP for domestic ones; a net keeps
    // its sign and never takes a triangle.
    const kz = netTable(page, "Net buyers").getByRole("row", {
      name: /^KZ/,
    })
    await expect(kz.getByRole("rowheader")).toHaveText("KZ[F]")
    await expect(kz).toContainText(/\+[\d,]+/)
    await expect(kz).not.toContainText(/[▲▼]/)
    await expect(
      netTable(page, "Net buyers").getByRole("rowheader", { name: /^YP/ })
    ).toHaveText("YP[D]")
    await expect(
      netTable(page, "Net sellers").getByRole("row", { name: /^BK/ })
    ).toContainText(/−[\d,]+/)
    // Over 2W, NI's late buying and MG's late selling swap their sides.
    await expect(async () => {
      await rangePreset(page, "2W").click()
      await expect(page).toHaveURL(/[?&]range=2W/, { timeout: 1000 })
    }).toPass()
    await expect
      .poll(() => ranked(page, "Net buyers"))
      .toStrictEqual(["NI", "YP", "PD", "CC", "KZ", "AK"])
    await expect
      .poll(() => ranked(page, "Net sellers"))
      .toStrictEqual(["MG", "BK", "ZP", "RX", "CS", "DX"])
    await lensPick(page, "Investor", "Foreign").click()
    await expect(page).toHaveURL(/[?&]investor=foreign/)
    await expect.poll(() => ranked(page, "Net buyers")).toStrictEqual(["KZ"])
    await expect.poll(() => ranked(page, "Net sellers")).toStrictEqual(["BK"])
  })

  test("shows each Net buyers and Net sellers table's Freq whole at 1440 and on the foldables", async ({
    page,
  }) => {
    for (const [width, height] of [
      [1440, 900],
      [1224, 924],
      [984, 1092],
      [884, 1028],
      [626, 890],
    ] as const) {
      await page.setViewportSize({ width, height })
      await page.goto(`${DASHBOARD}/stocks/BBCA`)
      for (const side of ["Net buyers", "Net sellers"] as const) {
        const table = netTable(page, side)
        const freq = table.getByRole("columnheader", { name: "Freq" })
        await freq.scrollIntoViewIfNeeded()
        await expect(freq, `${side} at ${width}`).toBeInViewport({ ratio: 1 })
        // The table fits its card: nothing scrolls sideways out of sight.
        await expect
          .poll(
            () =>
              table.evaluate((element) => {
                const scroller = element.parentElement
                return scroller === null
                  ? false
                  : scroller.scrollWidth <= scroller.clientWidth
              }),
            { message: `${side} at ${width}` }
          )
          .toBe(true)
      }
    }
  })

  test("the investor filter and measure reshape the summary and lines, and a reload keeps them", async ({
    page,
  }) => {
    // Wide enough for the Broker summary to be docked open.
    await page.setViewportSize({ width: 1440, height: 900 })
    // 1Y holds all 80 days.
    await page.goto(`${DASHBOARD}/stocks/BBCA?range=1Y`)
    const rows = summaryTable(page).locator("tbody tr")
    await expect(rows).toHaveCount(12)
    // 69 days of 650 lots and 10 of 1,050, a trade every 5 lots.
    await expect(brokerInventory(page)).toContainText(
      "12 brokers · 55.35 K lots traded · 11.07 K trades counted · regular board + auction matches · 3 trades missing · 1 gap day skipped"
    )
    await expect(summaryRow(page, "YP")).toContainText("+7,900")
    // A trade every 5 lots. YP buys 120 lots a day over 79 days; NI nets
    // a seller, selling 120 a day for 69 days and 20 a day for 10.
    await expect(
      summaryTable(page).getByRole("columnheader", { name: "Freq" })
    ).toBeVisible()
    await expect(freqCell(summaryRow(page, "YP"))).toHaveText("1,896")
    await expect(freqCell(summaryRow(page, "NI"))).toHaveText("1,696")
    await expect(async () => {
      await lensPick(page, "Investor", "Foreign").click()
      await expect(page).toHaveURL(/[?&]investor=foreign/, { timeout: 1000 })
    }).toPass()
    // Only KZ and BK trade for foreign investors.
    await expect.poll(() => plotted(page)).toStrictEqual(["KZ", "BK"])
    await expect(rows).toHaveCount(2)
    await expect(summaryRow(page, "KZ").getByRole("rowheader")).toHaveText(
      "KZ[F]"
    )
    // KZ buys 60 lots a day, BK sells 120.
    await expect(freqCell(summaryRow(page, "KZ"))).toHaveText("948")
    await expect(freqCell(summaryRow(page, "BK"))).toHaveText("1,896")
    await lensPick(page, "Measure", "Net value").click()
    await expect(page).toHaveURL(/[?&]measure=value/)
    await expect(
      summaryTable(page).getByRole("columnheader", { name: "Net value" })
    ).toBeVisible()
    // 79 built days of 40 lots at 9,000.
    await expect(summaryRow(page, "KZ")).toContainText("+Rp2.84 B")
    await expect.poll(() => plottedLines(page)).toContain("KZ [F] +Rp2.84 B")
    await page.reload()
    await expect(lensPick(page, "Investor", "Foreign")).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    await expect(lensPick(page, "Measure", "Net value")).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    await expect.poll(() => plotted(page)).toStrictEqual(["KZ", "BK"])
    await expect(summaryRow(page, "KZ")).toContainText("+Rp2.84 B")
  })

  test("adds a broker from its summary row, and its chip's ✕ removes it", async ({
    page,
  }) => {
    // Over 1Y, as over 3M, MG is a net buyer outside the Top 5.
    await page.goto(`${DASHBOARD}/stocks/BBCA?range=1Y`)
    await expect.poll(() => plotted(page)).toStrictEqual(TOP_3M)
    // Below 1100px the docked summary opens from its tab.
    await openSummary(page)
    await expect(async () => {
      await summaryRow(page, "MG").click()
      await expect(page).toHaveURL(/[?&]brokers=buy%2Csell%2CMG\.D$/, {
        timeout: 1000,
      })
    }).toPass()
    await expect.poll(() => plotted(page)).toStrictEqual([...TOP_3M, "MG"])
    await expect(
      brokerInventory(page).getByRole("list", { name: "Net buy" })
    ).toContainText("MG[D]")
    await chips(page)
      .getByRole("button", { name: "Remove Top 5 net sell" })
      .click()
    await expect(page).toHaveURL(/[?&]brokers=buy%2CMG\.D$/)
    await expect
      .poll(() => plotted(page))
      .toStrictEqual([...TOP_3M.slice(0, 5), "MG"])
    await page.reload()
    await expect
      .poll(() => plotted(page))
      .toStrictEqual([...TOP_3M.slice(0, 5), "MG"])
    await expect(async () => {
      await chips(page)
        .getByRole("button", { name: "Remove MG [D]", exact: true })
        .click()
      await expect(page).toHaveURL(/[?&]brokers=buy$/, { timeout: 1000 })
    }).toPass()
    await expect.poll(() => plotted(page)).toStrictEqual(TOP_3M.slice(0, 5))
    await chips(page).getByRole("button", { name: "Top 5 net sell" }).click()
    // Both groups again are the default, left out of the URL.
    await expect(page).toHaveURL(/\/stocks\/BBCA\?range=1Y$/)
    await expect.poll(() => plotted(page)).toStrictEqual(TOP_3M)
  })

  test("sorts the Broker summary by a header, flips it on a second click, keeps it on reload, and a sorted row still adds its chip", async ({
    page,
  }) => {
    // Wide enough for the summary to be docked open.
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(`${DASHBOARD}/stocks/BBCA`)
    const header = (name: string) =>
      summaryTable(page).getByRole("columnheader", { name })
    // Each row's broker code, top to bottom.
    const order = () =>
      summaryTable(page)
        .getByRole("rowheader")
        .evaluateAll((cells) =>
          cells.map((cell) => cell.textContent?.slice(0, 2))
        )
    await expect(header("Net lots")).toHaveAttribute("aria-sort", "descending")
    await expect(header("Broker")).toHaveAttribute("aria-sort", "none")
    await expect.poll(async () => (await order())[0]).toBe("YP")
    await expect(async () => {
      await header("Net lots").getByRole("button").click()
      await expect(header("Net lots")).toHaveAttribute(
        "aria-sort",
        "ascending",
        { timeout: 1000 }
      )
    }).toPass()
    await expect.poll(async () => (await order())[0]).toBe("BK")
    await header("Broker").getByRole("button").click()
    await expect(header("Broker")).toHaveAttribute("aria-sort", "ascending")
    await expect(header("Net lots")).toHaveAttribute("aria-sort", "none")
    const codes = [...TOP_3M, "NI", "MG"].sort()
    await expect.poll(order).toStrictEqual(codes)
    await header("Broker").getByRole("button").click()
    await expect(header("Broker")).toHaveAttribute("aria-sort", "descending")
    await expect.poll(order).toStrictEqual([...codes].reverse())
    // The sort is in the URL, so a reload keeps it.
    await expect(page).toHaveURL(/\/stocks\/BBCA\?sort=broker&sortDir=desc$/)
    await page.reload()
    await expect(header("Broker")).toHaveAttribute("aria-sort", "descending")
    await expect.poll(order).toStrictEqual([...codes].reverse())
    // A row still adds its broker, once the reloaded page has hydrated.
    await expect(async () => {
      await summaryRow(page, "MG").click()
      await expect(page).toHaveURL(/[?&]brokers=buy%2Csell%2CMG\.D$/, {
        timeout: 1000,
      })
    }).toPass()
    await expect.poll(() => plotted(page)).toStrictEqual([...TOP_3M, "MG"])
  })

  test("from 1100px the Broker summary is docked open on the chart's right edge, beside the plot, the Net buyers and Net sellers below", async ({
    page,
  }) => {
    for (const [width, height] of [
      [1440, 900],
      [5120, 1440],
    ] as const) {
      await page.setViewportSize({ width, height })
      await page.goto(`${DASHBOARD}/stocks/BBCA`)
      await expect(summaryTable(page), `at ${width}`).toBeVisible()
      await expect(summaryTab(page), `at ${width}`).toBeHidden()
      // Right of the plot, inside the chart's card, from the plot's top
      // down to its bottom; the tables below the plot.
      await expect
        .poll(
          async () => {
            const chartBox = await inventoryChart(page).boundingBox()
            const box = await brokerInventory(page)
              .getByRole("region", { name: "Broker summary" })
              .boundingBox()
            const buyers = await netTable(page, "Net buyers").boundingBox()
            if (!chartBox || !box || !buyers) return "hidden"
            return {
              right: box.x >= chartBox.x + chartBox.width,
              top: Math.abs(box.y - chartBox.y) <= 24,
              tall: box.y + box.height <= chartBox.y + chartBox.height + 24,
              below: buyers.y >= chartBox.y + chartBox.height,
            }
          },
          { message: `at ${width}` }
        )
        .toStrictEqual({ right: true, top: true, tall: true, below: true })
    }
    // Collapsed, the plot takes its width back; opened, it narrows again.
    const plotWidth = async () =>
      (await inventoryChart(page).boundingBox())?.width ?? 0
    const open = await plotWidth()
    await expect(async () => {
      await brokerInventory(page)
        .getByRole("button", { name: "Collapse Broker summary" })
        .click()
      await expect(summaryTable(page)).toBeHidden({ timeout: 1000 })
    }).toPass()
    await expect.poll(plotWidth).toBeGreaterThan(open + 200)
    await summaryTab(page).click()
    await expect(summaryTable(page)).toBeVisible()
    await expect.poll(plotWidth).toBe(open)
  })

  test("below 1100px the Broker summary is collapsed to a tab that opens it, where sorting and a row's click work", async ({
    page,
  }) => {
    for (const [width, height] of [
      [984, 1092],
      [626, 890],
    ] as const) {
      await page.setViewportSize({ width, height })
      await page.goto(`${DASHBOARD}/stocks/BBCA`)
      await expect(summaryTab(page), `at ${width}`).toBeVisible()
      await expect(summaryTab(page)).toHaveAttribute("aria-expanded", "false")
      await expect(summaryTable(page), `at ${width}`).toBeHidden()
      await openSummary(page)
      // Inside the chart's frame.
      const chartBox = await inventoryChart(page).boundingBox()
      const box = await summaryTable(page).boundingBox()
      expect(chartBox).not.toBeNull()
      expect(box).not.toBeNull()
      if (chartBox && box) {
        expect(box.x, `at ${width}`).toBeGreaterThanOrEqual(chartBox.x - 1)
        expect(box.x, `at ${width}`).toBeLessThan(chartBox.x + chartBox.width)
      }
      await brokerInventory(page)
        .getByRole("button", { name: "Collapse Broker summary" })
        .click()
      await expect(summaryTable(page)).toBeHidden()
      await expect(summaryTab(page)).toBeVisible()
    }
    // Opened at a phone's width, a header sorts and a row adds its chip.
    await openSummary(page)
    const header = summaryTable(page).getByRole("columnheader", {
      name: "Broker",
    })
    await header.getByRole("button").click()
    await expect(header).toHaveAttribute("aria-sort", "ascending")
    // Ascending is the column's first sort, left out of the URL.
    await expect(page).toHaveURL(/[?&]sort=broker(?:&|$)/)
    await summaryRow(page, "MG").click()
    await expect(page).toHaveURL(/[?&]brokers=buy%2Csell%2CMG\.D/)
    await expect.poll(() => plotted(page)).toStrictEqual([...TOP_3M, "MG"])
    // The footer reads under the table.
    await expect(
      brokerInventory(page).getByRole("region", { name: "Broker summary" })
    ).toContainText(/\d+ brokers · .+ lots traded/)
  })

  test("under All, gives a broker that traded for both investor types a row and a line for each, with its own figures and tag; Foreign one", async ({
    page,
  }) => {
    // Wide enough for the Broker summary to be docked open.
    await page.setViewportSize({ width: 1440, height: 900 })
    // 1Y holds all 79 built days.
    await page.goto(`${DASHBOARD}/stocks/WBSA?range=1Y`)
    const rows = summaryTable(page).locator("tbody tr")
    await expect(rows).toHaveCount(3)
    const row = (tag: string) =>
      rows.filter({ has: page.getByRole("rowheader").getByText(tag) })
    await expect(row("AK[F]").getByRole("rowheader")).toHaveText("AK[F]")
    await expect(row("AK[F]")).toContainText("+2,370")
    await expect(row("AK[D]").getByRole("rowheader")).toHaveText("AK[D]")
    await expect(row("AK[D]")).toContainText("−3,950")
    // AK's two rows are one broker; each lot is counted once.
    await expect(brokerInventory(page)).toContainText(
      "2 brokers · 3.95 K lots traded"
    )
    await expect
      .poll(() => ranked(page, "Net buyers"))
      .toStrictEqual(["AK", "YP"])
    await expect(
      netTable(page, "Net buyers").getByRole("rowheader").first()
    ).toHaveText("AK[F]")
    await expect(
      netTable(page, "Net sellers").getByRole("rowheader")
    ).toHaveText(["AK[D]"])
    // Top 5 net buy plots AK's foreign line, Top 5 net sell its domestic.
    const lines = () =>
      plottedLines(page).then((each) =>
        each.map((line) => line.replace(/^(\w+) \[([FD])\].*/, "$1.$2"))
      )
    // Each line's tag and last running net, over the 79 built days.
    await expect
      .poll(() => plottedLines(page))
      .toStrictEqual(["AK [F] +2,370", "YP [D] +1,580", "AK [D] −3,950"])
    // The legend has a row for each, with no day hovered over the Range: AK
    // bought 30 lots a day for foreign investors and sold 50 for domestic
    // ones at 1,175 on average, a trade every 5 lots, over 79 built days.
    await expect(legend(page)).toContainText(/Range.+80 days/)
    await expect(legend(page).getByRole("rowheader")).toHaveText([
      "AK[F]",
      "YP[D]",
      "AK[D]",
    ])
    const rangeRow = (tag: string) =>
      legend(page)
        .getByRole("row")
        .filter({ has: page.getByRole("rowheader").getByText(tag) })
    await expect(rangeRow("AK[F]").getByRole("cell")).toHaveText([
      "+2,370",
      "1,175",
      "–",
      "474",
    ])
    await expect(rangeRow("AK[D]").getByRole("cell")).toHaveText([
      "−3,950",
      "–",
      "1,175",
      "790",
    ])
    // A link's bare code plots a line for each type it traded.
    await page.goto(`${DASHBOARD}/stocks/WBSA?range=1Y&brokers=AK`)
    await expect.poll(lines).toStrictEqual(["AK.F", "AK.D"])
    await expect(async () => {
      await lensPick(page, "Investor", "Foreign").click()
      await expect(page).toHaveURL(/[?&]investor=foreign/, { timeout: 1000 })
    }).toPass()
    await expect(rows).toHaveCount(1)
    await expect(rows.getByRole("rowheader")).toHaveText("AK[F]")
    await expect(rows).toContainText("+2,370")
    await expect.poll(lines).toStrictEqual(["AK.F"])
  })

  test("hovering a summary row or a legend row draws that broker's Avg lines over the Range, plotted or not, and leaves the URL alone", async ({
    page,
  }) => {
    // Wide enough for the Broker summary to be docked open.
    await page.setViewportSize({ width: 1440, height: 900 })
    const url = `${DASHBOARD}/stocks/BBCA?range=1Y&brokers=YP`
    await page.goto(url)
    await expect(copyLine(page, /^Avg lines:/)).toHaveText("Avg lines: none")
    // PD isn't plotted; every BBCA trade is at 9,000.
    // A hover before hydration is lost: come back to the row each try.
    await expect(async () => {
      await page.mouse.move(1, 1)
      await summaryRow(page, "PD").hover()
      expect(await avgLinesShown(page)).toStrictEqual([
        "PD [D] avg buy 9,000",
        "PD [D] avg sell 9,000",
      ])
    }).toPass()
    await summaryRow(page, "YP").hover()
    await expect
      .poll(() => avgLinesShown(page))
      .toStrictEqual(["YP [D] avg buy 9,000", "YP [D] avg sell 9,000"])
    // Off the rows, nothing is focused.
    await page.mouse.move(1, 1)
    await expect.poll(() => avgLinesShown(page)).toStrictEqual([])
    await legendRow(page, "YP").getByRole("rowheader").hover()
    await expect
      .poll(() => avgLinesShown(page))
      .toStrictEqual(["YP [D] avg buy 9,000", "YP [D] avg sell 9,000"])
    await page.mouse.move(1, 1)
    await expect.poll(() => avgLinesShown(page)).toStrictEqual([])
    await expect(page).toHaveURL(url)
  })

  test("Avg lines: all draws every plotted line's Avg lines over the Range, and stays out of the URL", async ({
    page,
  }) => {
    const url = `${DASHBOARD}/stocks/WBSA?range=1Y`
    await page.goto(url)
    await expect(allAvgSwitch(page)).toHaveAttribute("aria-checked", "false")
    await expect(async () => {
      await allAvgSwitch(page).click()
      await expect(allAvgSwitch(page)).toHaveAttribute("aria-checked", "true", {
        timeout: 1000,
      })
    }).toPass()
    // Each pair trades one side only, so each has one line.
    await expect
      .poll(() => avgLinesShown(page))
      .toStrictEqual([
        "AK [F] avg buy 1,175",
        "YP [D] avg buy 1,175",
        "AK [D] avg sell 1,175",
      ])
    await expect(page).toHaveURL(url)
    await page.reload()
    await expect(allAvgSwitch(page)).toHaveAttribute("aria-checked", "false")
    await expect(copyLine(page, /^Avg lines:/)).toHaveText("Avg lines: none")
  })

  test("a selection gives the Avg lines its own averages", async ({ page }) => {
    const days = tradingDaysBeforeToday(80)
    // Wide enough for the Broker summary to be docked open.
    await page.setViewportSize({ width: 1440, height: 900 })
    const [from, to] = [days[70], days[79]]
    await page.goto(
      `${DASHBOARD}/stocks/WBSA?range=1Y&selFrom=${from}&selTo=${to}`
    )
    await expect(copyLine(page, /^Selection:/)).toHaveText(/, 10 days$/)
    // The last 10 days traded at 1,000; the Range's average is 1,175.
    // A hover before hydration is lost: come back to the row each try.
    await expect(async () => {
      await page.mouse.move(1, 1)
      await summaryRow(page, "YP").hover()
      expect(await avgLinesShown(page)).toStrictEqual(["YP [D] avg buy 1,000"])
    }).toPass()
    await page.mouse.move(1, 1)
    await allAvgSwitch(page).click()
    await expect
      .poll(() => avgLinesShown(page))
      .toStrictEqual([
        "AK [F] avg buy 1,000",
        "YP [D] avg buy 1,000",
        "AK [D] avg sell 1,000",
      ])
    await legend(page).getByRole("button", { name: "Clear" }).click()
    await expect
      .poll(() => avgLinesShown(page))
      .toStrictEqual([
        "AK [F] avg buy 1,175",
        "YP [D] avg buy 1,175",
        "AK [D] avg sell 1,175",
      ])
  })

  test("keeps no chips as an empty list", async ({ page }) => {
    // Wide enough for the Broker summary to be docked open.
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(`${DASHBOARD}/stocks/BBCA?brokers=`)
    await expect(summaryTable(page).locator("tbody tr")).toHaveCount(12)
    await expect.poll(() => plotted(page)).toStrictEqual([])
    await page.reload()
    await expect(page).toHaveURL(/[?&]brokers=$/)
    await expect.poll(() => plotted(page)).toStrictEqual([])
  })

  test("tags the last close and its move", async ({ page }) => {
    await page.goto(`${DASHBOARD}/stocks/BBCA`)
    // The newest day closes at 9,900, up from 9,000.
    await expect(copyLine(page, /^Last close:/)).toHaveText(
      "Last close: 9,900, up"
    )
  })

  test("opens a candle's day in Market Ocean, and Back restores the view", async ({
    page,
  }) => {
    const days = tradingDaysBeforeToday(80)
    const newest = days.at(-1) ?? ""
    await page.goto(`${DASHBOARD}/stocks/BBCA`)
    await expect(async () => {
      await rangePreset(page, "2W").click()
      await expect(page).toHaveURL(/[?&]range=2W/, { timeout: 1000 })
    }).toPass()
    await expect.poll(() => plotted(page)).toContain("NI")
    const twoWeeks = await plottedLines(page)
    // The newest candle's body runs from its open at 9,000 to its close at
    // 9,900; its middle opens the day.
    let body = { x: 0, y: 0 }
    await expect(async () => {
      // Measured each try: until the page hydrates, the chart is drawn at
      // its default width.
      const x = await dayCentre(page, days, newest)
      body = { x, y: await priceY(page, x, 9_450) }
      await page.mouse.move(body.x, body.y)
      await expect
        .poll(() => crosshairPrice(page), { timeout: 1000 })
        .toBeGreaterThan(9_100)
      await expect
        .poll(() => crosshairPrice(page), { timeout: 1000 })
        .toBeLessThan(9_800)
    }).toPass()
    await page.mouse.click(body.x, body.y)
    await expect(page).toHaveURL(
      `${DASHBOARD}/market-ocean?code=BBCA&day=${newest}`
    )
    await page.goBack()
    await expect(page).toHaveURL(`${DASHBOARD}/stocks/BBCA?range=2W`)
    await expect(rangePreset(page, "2W")).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    await expect.poll(() => plottedLines(page)).toStrictEqual(twoWeeks)
    // A drag that starts on the candle selects days and opens nothing.
    const from = days[75] ?? ""
    await expect(async () => {
      const x = await dayCentre(page, days, newest)
      const start = { x, y: await priceY(page, x, 9_450) }
      const end = await dayX(page, days, from)
      await page.mouse.move(start.x, start.y)
      await page.mouse.down()
      await page.mouse.move(end, start.y, { steps: 8 })
      await page.mouse.up()
      await expect(page).toHaveURL(
        new RegExp(`/stocks/BBCA\\?.*selFrom=${from}&selTo=${newest}`),
        { timeout: 1000 }
      )
    }).toPass()
  })

  test("hovering reads a day; a click on empty space pins it, Esc or another click unpins, and the URL never changes", async ({
    page,
  }) => {
    const days = tradingDaysBeforeToday(80)
    const [first, second, third] = [days[60], days[65], days[70]]
    const url = `${DASHBOARD}/stocks/BBCA?range=1Y`
    await page.goto(url)
    // With nothing hovered, no day is marked, and the legend reads the
    // Range, through the newest day.
    await expect(legend(page)).toContainText("Range")
    await expect(
      legend(page).getByRole("link", { name: LEGEND_DAY_LINK }).last()
    ).toHaveAttribute("href", new RegExp(`day=${days.at(-1)}$`))
    await expect.poll(() => markedDay(page)).toBeUndefined()
    // A third of the way down: empty space, above the flat candles.
    const at = async (day: string | undefined) => ({
      x: await dayX(page, days, day ?? ""),
      y: hoverY(await chartArea(page)),
    })
    let [empty, elsewhere, last] = [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ]
    await expect(async () => {
      // Measured each try: until the page hydrates, the chart is drawn at
      // its default width. All before the pin, which holds the marked day.
      ;[elsewhere, last, empty] = [
        await at(second),
        await at(third),
        await at(first),
      ]
      await page.mouse.move(empty.x, empty.y)
      await expect(copyLine(page, /day:/)).toHaveText(/^Hovered day:/, {
        timeout: 1000,
      })
      await expect.poll(() => markedDay(page), { timeout: 1000 }).toBe(first)
    }).toPass()
    // YP buys a steady 100 lots a day: day 60 is its 60th built day, 0 to 59
    // less the gap at 55, so 60 × 100 by then. It buys 120 lots a day, a
    // trade every 5 lots: a Freq of 24.
    await expect.poll(() => linkedDay(legend(page))).toBe(first)
    // The day's candle, as the old SVG chart's tooltip read it before the
    // chart moved to Lightweight Charts.
    await expect(legend(page)).toContainText("O 9,000 H 9,000 L 9,000 C 9,000")
    const ypDay = legendRow(page, "YP")
    await expect(ypDay.getByRole("rowheader")).toHaveText("YP[D]")
    await expect(ypDay.getByRole("cell")).toHaveText([
      "+6,000",
      "+100",
      "9,000",
      "9,000",
      "24",
    ])
    await page.mouse.click(empty.x, empty.y)
    await expect(copyLine(page, /day:/)).toHaveText(/^Pinned day:/)
    expect(await markedDay(page)).toBe(first)
    await page.mouse.move(elsewhere.x, elsewhere.y)
    await expect.poll(() => markedDay(page)).toBe(first)
    await page.keyboard.press("Escape")
    await expect(copyLine(page, /day:/)).toHaveText(/^Hovered day:/)
    await page.mouse.move(elsewhere.x + 1, elsewhere.y)
    await expect.poll(() => markedDay(page)).toBe(second)
    // Another click unpins too.
    await page.mouse.click(elsewhere.x, elsewhere.y)
    await expect(copyLine(page, /day:/)).toHaveText(/^Pinned day:/)
    await page.mouse.click(elsewhere.x, elsewhere.y)
    await expect(copyLine(page, /day:/)).toHaveText(/^Hovered day:/)
    await page.mouse.move(last.x, last.y)
    await expect.poll(() => markedDay(page)).toBe(third)
    await page.mouse.move(1, 1)
    await expect.poll(() => markedDay(page)).toBeUndefined()
    await expect(page).toHaveURL(url)
  })

  test("the docked Broker summary reads the hovered day, keeps a pinned one, and its Range button unpins it", async ({
    page,
  }) => {
    // Wide enough for the Broker summary to be docked open.
    await page.setViewportSize({ width: 1440, height: 900 })
    const days = tradingDaysBeforeToday(80)
    const day = days[60] ?? ""
    const label = new Intl.DateTimeFormat("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${day}T00:00:00Z`))
    await page.goto(`${DASHBOARD}/stocks/BBCA?range=1Y`)
    const region = brokerInventory(page).getByRole("region", {
      name: "Broker summary",
    })
    const range = region.getByRole("button", {
      name: "Show the Range in the Broker summary",
    })
    // The Range: YP's 79 built days, and the gap day skipped.
    await expect(summaryRow(page, "YP")).toContainText("+7,900")
    await expect(region).toContainText("1 gap day skipped")
    await expect(region).not.toContainText(label)
    let at = { x: 0, y: 0 }
    await expect(async () => {
      at = {
        x: await dayX(page, days, day),
        y: hoverY(await chartArea(page)),
      }
      await page.mouse.move(at.x, at.y)
      await expect(region).toContainText(label, { timeout: 1000 })
    }).toPass()
    // That day alone: YP's 100 lots, and no gap.
    await expect(summaryRow(page, "YP")).toContainText("+100")
    await expect(region).toContainText("0 gap days skipped")
    await expect(range).toBeHidden()
    // Off the plot, it reads the Range again.
    await page.mouse.move(1, 1)
    await expect(region).not.toContainText(label)
    await expect(summaryRow(page, "YP")).toContainText("+7,900")
    // A pinned day stays while the pointer goes to the summary itself.
    await page.mouse.move(at.x, at.y)
    await expect(region).toContainText(label)
    await page.mouse.click(at.x, at.y)
    await expect(copyLine(page, /day:/)).toHaveText(/^Pinned day:/)
    await summaryRow(page, "YP").hover()
    await expect(region).toContainText(label)
    await expect(summaryRow(page, "YP")).toContainText("+100")
    await range.click()
    await expect(region).not.toContainText(label)
    await expect(summaryRow(page, "YP")).toContainText("+7,900")
    await expect(copyLine(page, /^Pinned day:/)).toHaveCount(0)
  })

  test("a drag selects days, a reload keeps them, and a date opens Market Ocean with Back restoring them", async ({
    page,
  }) => {
    const days = tradingDaysBeforeToday(80)
    const [from, to] = [days[60], days[69]]
    await page.goto(`${DASHBOARD}/stocks/BBCA?range=1Y`)
    const selected = copyLine(page, /^Selection:/)
    await expect(selected).toHaveText("Selection: none")
    await expect(async () => {
      const start = await dayX(page, days, from ?? "")
      const end = await dayX(page, days, to ?? "")
      const y = hoverY(await chartArea(page))
      await page.mouse.move(start, y)
      await page.mouse.down()
      await page.mouse.move(end, y, { steps: 8 })
      await page.mouse.up()
      await expect(page).toHaveURL(
        new RegExp(`[?&]selFrom=${from}&selTo=${to}`),
        { timeout: 1000 }
      )
    }).toPass()
    await expect(page).toHaveURL(/\/stocks\/BBCA\?/)
    await expect(selected).toHaveText(/, 10 days$/)
    expect(await copyDays(selected)).toStrictEqual([from, to])
    // A drag neither pins nor opens a day.
    await expect(copyLine(page, /^Pinned day:/)).toHaveCount(0)
    // Off the chart, the legend reads the selection, not a hovered day.
    await page.mouse.move(1, 1)
    const selection = legend(page)
    await expect(selection).toContainText(/Selection.+10 days/)
    await expect(selection).toContainText("0.00%")
    await expect(selection.locator("tbody tr")).toHaveCount(10)
    // Over the 10 days: YP's steady 100 a day, BK's −100.
    await expect(legendRow(page, "YP")).toContainText("YP[D]+1,000")
    await expect(legendRow(page, "BK")).toContainText("BK[F]−1,000")
    // YP's buys and BK's sells, a trade every 5 lots.
    await expect(freqCell(legendRow(page, "YP"))).toHaveText("240")
    await expect(freqCell(legendRow(page, "BK"))).toHaveText("240")
    await page.reload()
    await expect(selected).toHaveText(/, 10 days$/)
    expect(await copyDays(selected)).toStrictEqual([from, to])
    await expect(legend(page)).toContainText(/Selection.+10 days/)
    await expect.poll(() => linkedDay(legend(page))).toBe(from)
    await expect(async () => {
      await legend(page)
        .getByRole("link", { name: LEGEND_DAY_LINK })
        .first()
        .click()
      await expect(page).toHaveURL(
        `${DASHBOARD}/market-ocean?code=BBCA&day=${from}`,
        { timeout: 1000 }
      )
    }).toPass()
    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`[?&]selFrom=${from}&selTo=${to}`))
    await expect(selected).toHaveText(/, 10 days$/)
    // Back may reload the page, which may not have hydrated yet.
    await expect(async () => {
      await legend(page).getByRole("button", { name: "Clear" }).click()
      await expect(page).toHaveURL(`${DASHBOARD}/stocks/BBCA?range=1Y`, {
        timeout: 1000,
      })
    }).toPass()
    await expect(selected).toHaveText("Selection: none")
    await expect(legend(page)).toContainText(/Range.+\d+ days/)
  })

  test("a screen reader reaches a candle's day as a link to it in Market Ocean", async ({
    page,
  }) => {
    const newest = tradingDaysBeforeToday(80).at(-1) ?? ""
    // The day as the chart names it: Nov 13.
    const named = new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${newest}T00:00:00Z`))
    await page.goto(`${DASHBOARD}/stocks/BBCA?range=2W`)
    const candle = brokerInventory(page).getByRole("link", {
      name: `Open ${named} in Market Ocean`,
      exact: true,
    })
    // Its href, not a click: a screen reader follows it natively, which a
    // synthetic click can't, and Enter on the SVG chart's links opens
    // nothing.
    await expect(candle).toHaveAttribute(
      "href",
      `/market-ocean?code=BBCA&day=${newest}`
    )
    // Hidden until focused; focused by the keyboard, it shows over the
    // chart, so a sighted keyboard user sees where focus is.
    // Whether the link is what shows at its own middle: a visually hidden
    // one is clipped away, so the page shows what lies under it.
    const shown = () =>
      candle.evaluate((link) => {
        const box = link.getBoundingClientRect()
        const at = document.elementFromPoint(
          box.x + box.width / 2,
          box.y + box.height / 2
        )
        return at !== null && link.contains(at)
      })
    expect(await shown()).toBe(false)
    await expect(async () => {
      await candle.focus()
      await expect(candle).toBeFocused({ timeout: 1000 })
    }).toPass()
    await expect.poll(shown).toBe(true)
    const chartBox = await inventoryChart(page).boundingBox()
    const box = await candle.boundingBox()
    expect(chartBox).not.toBeNull()
    expect(box).not.toBeNull()
    if (chartBox !== null && box !== null) {
      expect(box.x).toBeGreaterThanOrEqual(chartBox.x)
      expect(box.y).toBeGreaterThanOrEqual(chartBox.y)
      expect(box.x + box.width).toBeLessThanOrEqual(chartBox.x + chartBox.width)
      expect(box.y + box.height).toBeLessThanOrEqual(
        chartBox.y + chartBox.height
      )
    }
    // Tab moves on to the candle before, which shows in its place.
    await page.keyboard.press("Shift+Tab")
    await expect.poll(shown).toBe(false)
  })

  test("a selection and a pinned day hold through a resize, and the pointer reads days at a phone's width", async ({
    page,
  }) => {
    const days = tradingDaysBeforeToday(80)
    const [from, to, pin] = [days[60] ?? "", days[69] ?? "", days[65] ?? ""]
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(
      `${DASHBOARD}/stocks/BBCA?range=1Y&selFrom=${from}&selTo=${to}`
    )
    const selected = copyLine(page, /^Selection:/)
    await expect(selected).toHaveText(/, 10 days$/)
    // A phone's cover screen.
    await page.setViewportSize({ width: 626, height: 900 })
    await expect(selected).toHaveText(/, 10 days$/)
    expect(await copyDays(selected)).toStrictEqual([from, to])
    let point = { x: 0, y: 0 }
    await expect(async () => {
      point = {
        x: await dayX(page, days, pin),
        y: hoverY(await chartArea(page)),
      }
      await page.mouse.move(point.x, point.y)
      await expect.poll(() => markedDay(page), { timeout: 1000 }).toBe(pin)
    }).toPass()
    await page.mouse.click(point.x, point.y)
    await expect(copyLine(page, /day:/)).toHaveText(/^Pinned day:/)
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(copyLine(page, /day:/)).toHaveText(/^Pinned day:/)
    expect(await markedDay(page)).toBe(pin)
    await expect(selected).toHaveText(/, 10 days$/)
  })

  test("the wheel zooms in time, the text copy reads the days in view, and the URL keeps none of it", async ({
    page,
  }) => {
    const url = `${DASHBOARD}/stocks/BBCA?range=1Y`
    await page.goto(url)
    await expect(copyLine(page, /^In view:/)).toHaveCount(1)
    const whole = await inView(page)
    const newest = tradingDaysBeforeToday(80).at(-1)
    expect(whole.last).toBe(newest)
    const zoomed = await zoomIn(page, 30)
    expect(zoomed.count).toBeLessThan(whole.count)
    expect(zoomed.count).toBeGreaterThan(1)
    // Zoomed at its right edge, the newest day stays in view.
    expect(zoomed.last).toBe(newest)
    await expect(page).toHaveURL(url)
  })

  test("panning, by a horizontal wheel or a drag on the time axis, stops at the Range's edges", async ({
    page,
  }) => {
    await page.goto(`${DASHBOARD}/stocks/BBCA?range=1Y`)
    await expect(copyLine(page, /^In view:/)).toHaveCount(1)
    const whole = await inView(page)
    const zoomed = await zoomIn(page, 30)
    const box = await chartArea(page)
    // Far past the oldest day: the view stops at it, as wide as it was.
    await expect(async () => {
      await page.mouse.wheel(-2000, 0)
      expect(await inView(page)).toStrictEqual({
        first: whole.first,
        last: expect.any(String),
        count: zoomed.count,
      })
    }).toPass()
    // A drag on the time axis, below the panes, pans toward the newest days
    // and stops at the newest.
    const axisY = box.y + box.height - 8
    await expect(async () => {
      await page.mouse.move(box.x + box.width * 0.8, axisY)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width * 0.1, axisY, { steps: 6 })
      await page.mouse.up()
      expect(await inView(page)).toStrictEqual({
        first: expect.any(String),
        last: whole.last,
        count: zoomed.count,
      })
    }).toPass()
    // The drag neither pinned nor selected a day.
    await expect(copyLine(page, /^Pinned day:/)).toHaveCount(0)
    await expect(copyLine(page, /^Selection:/)).toHaveText("Selection: none")
    // A double click on the time axis fits the whole Range again.
    await page.mouse.dblclick(box.x + box.width / 2, axisY)
    await expect.poll(() => inView(page)).toStrictEqual(whole)
  })

  test("after a zoom, a chip change keeps the days in view, and a new Range or a reload fits the whole Range", async ({
    page,
  }) => {
    await page.goto(`${DASHBOARD}/stocks/BBCA?range=6M`)
    await expect(copyLine(page, /^In view:/)).toHaveCount(1)
    const sixMonths = await inView(page)
    await page.goto(`${DASHBOARD}/stocks/BBCA?range=1Y`)
    await expect(copyLine(page, /^In view:/)).toHaveCount(1)
    const year = await inView(page)
    const zoomed = await zoomIn(page, 30)
    await chips(page)
      .getByRole("button", { name: "Remove Top 5 net sell" })
      .click()
    await expect(page).toHaveURL(/[?&]brokers=buy$/)
    await expect.poll(() => plotted(page)).toStrictEqual(TOP_3M.slice(0, 5))
    expect(await inView(page)).toStrictEqual(zoomed)
    await page.reload()
    await expect.poll(() => inView(page)).toStrictEqual(year)
    await zoomIn(page, 30)
    await rangePreset(page, "6M").click()
    await expect(page).toHaveURL(/[?&]range=6M/)
    await expect.poll(() => inView(page)).toStrictEqual(sixMonths)
  })

  test("after a zoom, a drag on the plot still selects days", async ({
    page,
  }) => {
    const days = tradingDaysBeforeToday(80)
    const [from, to] = [days[66] ?? "", days[70] ?? ""]
    await page.goto(`${DASHBOARD}/stocks/BBCA?range=1Y`)
    await expect(copyLine(page, /^In view:/)).toHaveCount(1)
    const zoomed = await zoomIn(page, 30)
    expect(days.indexOf(zoomed.first ?? "")).toBeLessThan(66)
    await expect(async () => {
      const start = await dayX(page, days, from)
      const end = await dayX(page, days, to)
      const y = hoverY(await chartArea(page))
      await page.mouse.move(start, y)
      await page.mouse.down()
      await page.mouse.move(end, y, { steps: 8 })
      await page.mouse.up()
      await expect(page).toHaveURL(
        new RegExp(`[?&]selFrom=${from}&selTo=${to}`),
        { timeout: 1000 }
      )
    }).toPass()
    await expect(copyLine(page, /^Selection:/)).toHaveText(/, 5 days$/)
    // Selecting moved no day out of view.
    expect(await inView(page)).toStrictEqual(zoomed)
  })

  test("a link whose selection falls outside the range drops it from the URL", async ({
    page,
  }) => {
    const days = tradingDaysBeforeToday(80)
    // 2W holds only the newest days; these are months back.
    const [from, to] = [days[10], days[19]]
    await page.goto(
      `${DASHBOARD}/stocks/BBCA?range=2W&selFrom=${from}&selTo=${to}`
    )
    await expect(page).toHaveURL(`${DASHBOARD}/stocks/BBCA?range=2W`)
    await expect(legend(page)).toContainText(/Range.+\d+ days/)
  })
})
