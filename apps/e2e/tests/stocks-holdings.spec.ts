import type { Locator, Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { ADMIN, DASHBOARD, MEMBER } from "../support/accounts"
import { seedCorporateActions } from "../support/corporate-actions"
import {
  seedClassificationMonths,
  seedAbove1Months,
  seedAbove5Days,
  seedInvestorTypeMonths,
  seedKseiMonths,
} from "../support/holdings"
import {
  BBCA,
  WBSA,
  BBRI,
  MONTHS,
  panel,
  holder,
  serverCalls,
  lensPick,
} from "../support/stocks"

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

// The files of the two tabs that load when they open, as the dev server names
// them.
const TAB_FILES = /\/stocks\/(holdings-tab|insider-panels)\.tsx/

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
// Two holders of a stock split 1:5 on 20 Nov 2026, whose new shares KSEI's
// list first counts on the 24th.
const splitHolders = (kept: number, sold: number, soldHundredths: number) => ({
  issuer: "SPLIT ONCE Tbk",
  holders: [
    { name: "PT STEADY HOLDER", shares: kept, hundredths: 4500 },
    { name: "PT SELLING HOLDER", shares: sold, hundredths: soldHundredths },
  ].map(({ name, shares, hundredths }) => ({
    name,
    holderKey: name.slice(3),
    hundredths,
    accounts: [
      {
        custodian: "PT BCA SEKURITAS",
        name,
        origin: "local" as const,
        domicile: "INDONESIA",
        scripless: shares,
      },
    ],
  })),
})

const ABOVE_5_DAYS = {
  "2026-11-23": {
    SPLO: splitHolders(90_000_000, 40_000_000, 2000),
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
    SPLO: splitHolders(450_000_000, 197_500_000, 1975),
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

const stockPicker = (page: Page) =>
  page.getByRole("combobox", { name: "Stock", exact: true })

// Serial, since every test reads the one HoldingsDb this block
// seeds. The admin specs' Parse now, beside it, replace KSEI's Sep and Oct
// 2026 and investor-type 2025-11-28 with fixtures whose BBCA and AADI rows
// equal this block's, and add a classification month, Dec 2025, without BBCA.
// No test here reads their other stocks' rows, and their Parse coverage checks
// take this seed's marks (apinrdw/kumora#405).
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

    test("opens each tab by link, drawn by the server, and by click, with no empty frame and no console error", async ({
      page,
    }) => {
      const errors: Array<string> = []
      page.on("console", (message) => {
        // An unloaded resource, such as a code's missing logo, is an answer.
        if (message.text().startsWith("Failed to load resource")) return
        if (message.type() === "error") errors.push(message.text())
      })
      page.on("pageerror", (error) => errors.push(error.message))
      const tabs = [
        { name: "Broker inventory", search: "", region: "Broker inventory" },
        { name: "Holdings", search: "?tab=holdings", region: "Major holders" },
        {
          name: "Insider",
          search: "?tab=ownership-changes",
          region: "Insider",
        },
      ]
      const shows = async ({ name, region }: (typeof tabs)[number]) => {
        await expect(
          page.getByRole("tab", { name, exact: true })
        ).toHaveAttribute("aria-selected", "true")
        await expect(
          page.getByRole("region", { name: region, exact: true })
        ).toBeVisible()
      }

      // By link. The tab's file is held back at first, so what shows is the
      // server's HTML, and it stays while the file is on its way.
      let held = Promise.resolve()
      await page.route(TAB_FILES, async (route) => {
        await held
        await route.fallback()
      })
      for (const tab of tabs) {
        let release = () => {}
        held = new Promise((resolve) => {
          release = resolve
        })
        const asked =
          tab.search === "" ? undefined : page.waitForRequest(TAB_FILES)
        await page.goto(`${DASHBOARD}/stocks/BBCA${tab.search}`, {
          waitUntil: "commit",
        })
        await asked
        await shows(tab)
        release()
        await page.waitForLoadState("networkidle")
        await shows(tab)
      }

      // By click, from a page that has loaded neither tab's file. Each frame
      // shows a tab's region.
      await page.goto(`${DASHBOARD}/stocks/BBCA`)
      await page.waitForLoadState("networkidle")
      await page.evaluate(() => {
        const seen = { empty: 0, frames: 0 }
        Object.assign(window, { seenFrames: seen })
        const look = () => {
          seen.frames += 1
          const regions = document.querySelectorAll(
            '[role="tablist"][aria-label="Stock views"] ~ *'
          )
          if (![...regions].some(({ clientHeight }) => clientHeight > 0))
            seen.empty += 1
          requestAnimationFrame(look)
        }
        requestAnimationFrame(look)
      })
      for (const tab of [...tabs.slice(1), ...tabs]) {
        await page.getByRole("tab", { name: tab.name, exact: true }).click()
        await shows(tab)
      }
      const seen = await page.evaluate(
        () =>
          (window as unknown as { seenFrames: Record<string, number> })
            .seenFrames
      )
      expect(seen.frames).toBeGreaterThan(0)
      expect(seen.empty).toBe(0)
      expect(errors).toEqual([])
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
      const previous = holdingsBar(page).getByRole("button", {
        name: "Previous month",
      })
      await expect(previous).toBeDisabled()
      // The keyboard still reaches it, and its tooltip names it. Retried, since
      // no tooltip opens before hydration.
      await expect(async () => {
        await holdingsMonth(page).focus()
        await page.keyboard.press("Shift+Tab")
        await expect(previous).toBeFocused({ timeout: 1000 })
        await expect(
          page.getByRole("tooltip").filter({ hasText: "Previous month" })
        ).toBeVisible({ timeout: 1000 })
      }).toPass()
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
      await stockPicker(page).fill("WB")
      await page.getByRole("option", { name: /WBSA/ }).click()
      await expect(page).toHaveURL(/\/stocks\/WBSA$/)
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        `WBSA ${WBSA}`
      )
    })

    test("asks for the stock list when the picker takes focus, then once from stock to stock", async ({
      page,
    }) => {
      const calls = serverCalls(page)
      await page.goto(`${DASHBOARD}/stocks/BBCA`)
      // A tab that answers a click shows that the page has hydrated.
      await expect(async () => {
        await page.getByRole("tab", { name: "Holdings" }).click()
        await expect(page).toHaveURL(/tab=holdings$/, { timeout: 1000 })
      }).toPass()
      await expect(holder(page, "Individual")).toContainText("65.79%")
      expect(calls).toContain("stockPageFn")
      expect(calls).not.toContain("stockListFn")

      await stockPicker(page).fill("WB")
      await page.getByRole("option", { name: /WBSA/ }).click()
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        `WBSA ${WBSA}`
      )
      await stockPicker(page).blur()
      await stockPicker(page).fill("BBC")
      await expect(page.getByRole("option", { name: /BBCA/ })).toBeVisible()
      expect(calls.filter((name) => name === "stockListFn")).toHaveLength(1)
    })

    test("a picker typed in before the page hydrates shows its matches once it has", async ({
      page,
    }) => {
      // The page's scripts wait, so only the server's HTML is on screen.
      let release = () => {}
      const released = new Promise<void>((resolve) => {
        release = resolve
      })
      await page.route("**/*", async (route) => {
        if (route.request().resourceType() === "script") await released
        await route.continue()
      })
      await page.goto(`${DASHBOARD}/stocks/BBCA`, { waitUntil: "commit" })
      await stockPicker(page).fill("WB")
      await expect(page.getByRole("option")).toHaveCount(0)
      release()
      await expect(page.getByRole("option", { name: /WBSA/ })).toBeVisible()
      await expect(page.getByRole("option")).toHaveCount(1)
      await expect(stockPicker(page)).toHaveValue("WB")
    })

    test.describe("on a phone", () => {
      test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

      test("a tap on the picker opens the stock list", async ({ page }) => {
        await page.goto(`${DASHBOARD}/stocks/BBCA`)
        await stockPicker(page).tap()
        await page.getByRole("option", { name: /WBSA/ }).tap()
        await expect(page).toHaveURL(/\/stocks\/WBSA$/)
      })
    })

    test("switching stock carries the Broker inventory view and drops single brokers", async ({
      page,
    }) => {
      await page.goto(
        `${DASHBOARD}/stocks/BBCA?range=1Y&measure=value&investor=domestic&brokers=MG%2Csell`
      )
      await stockPicker(page).fill("WB")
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
      await stockPicker(page).fill("AP")
      await expect(page.getByRole("option", { name: /APOL/ })).toBeVisible()
    })

    test("says a stock neither source has has no data", async ({ page }) => {
      await page.goto(`${DASHBOARD}/stocks/ZZZZ?tab=holdings`)
      await expect(
        page.getByText("No holdings data for ZZZZ. Pick another stock.")
      ).toBeVisible()
      await expect(holderSize(page)).toHaveCount(0)
      await expect(stockPicker(page)).toBeVisible()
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
          page.getByRole("heading", { name: "Page not found" })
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

    test("counts a change across a split in new shares, and none while the split is held", async ({
      page,
    }) => {
      const split = {
        code: "SPLO",
        kind: "split",
        exDate: "2026-11-20",
        oldShares: 1,
        newShares: 5,
      } as const
      seedCorporateActions([{ ...split, status: "applied", factor: 0.2 }])
      await page.goto(`${DASHBOARD}/stocks/SPLO?tab=holdings`)
      const daily = dailyHolders(page)
      const rowOf = (name: string) =>
        daily
          .getByRole("table", { name: "Daily holders" })
          .getByRole("row")
          .filter({ hasText: name })
          .first()
      await expect(daily).toContainText("vs 23 Nov 2026: 0 new, 0 up, 1 down")
      // In lots, as the page shows shares.
      await expect(rowOf("PT SELLING HOLDER")).toContainText(
        /Down\s+SQ\s+▼ 25,000\s+turun\s*20\.00% → 19\.75%/,
        { useInnerText: true }
      )
      await expect(rowOf("PT STEADY HOLDER")).not.toContainText(/[▲▼]/)

      seedCorporateActions([{ ...split, status: "held" }])
      await page.reload()
      await expect(daily).toContainText("vs 23 Nov 2026: 0 new, 0 up, 1 down")
      await expect(rowOf("PT SELLING HOLDER")).toContainText("20.00% → 19.75%")
      await expect(rowOf("PT SELLING HOLDER")).not.toContainText("25,000")
      await expect(rowOf("PT STEADY HOLDER")).not.toContainText(/[▲▼]/)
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
      // Jul has BBRI only, so its column is all dots. The shareholding admin
      // spec's Parse now adds Feb and Apr when it lands after this block's
      // seed, so the columns here are the last three, not all.
      await expect(rows.first()).toContainText(
        /Holder.*In scrip.*Jul 26\s*Aug 26\s*Sep 26$/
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
        /PT\. SALIM GROUP\s*First listed Sep 2026\s*·*··1\.50$/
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

  test("sends a visitor with no session to sign-in", async ({ page }) => {
    await page.goto(`${DASHBOARD}/stocks/BBCA`)
    await expect(page).toHaveURL(/\/sign-in\?redirect=%2Fstocks%2FBBCA/)
  })
})
