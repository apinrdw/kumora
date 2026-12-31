import type { Locator, Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { ADMIN, DASHBOARD, MEMBER } from "../support/accounts"
import {
  type SeededDay,
  seedBrokerTotals,
  seedBuiltDays,
  tradingDaysBeforeToday,
} from "../support/broker-totals"
import {
  type SeededCorporateAction,
  seedCorporateActions,
} from "../support/corporate-actions"
import { seedListedDisclosures } from "../support/disclosures"
import {
  seedClassificationMonths,
  seedAbove1Months,
  seedAbove5Days,
  seedInferredBrokers,
  seedInvestorTypeMonths,
  seedKseiMonths,
  seedOwnershipChangeReads,
  seedKseiLines,
  seedOwnershipChanges,
  type SeededBrokerMatch,
  type SeededInsiderChange,
  type SeededKseiLine,
} from "../support/holdings"
import { expectTooltipReady } from "../support/tooltip"
import { BROKER_INVENTORY } from "../support/video"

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

// The files of the two tabs that load when they open, as the dev server names
// them.
const TAB_FILES = /\/stocks\/(holdings-tab|insider-panels)\.tsx/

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

// The server functions the page calls from here on, by name: a dev server's
// function id is its file and export, base64url-encoded.
const serverCalls = (page: Page) => {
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
  return calls
}

const stockPicker = (page: Page) =>
  page.getByRole("combobox", { name: "Stock", exact: true })

const stockSearch = (page: Page) =>
  page
    .getByRole("banner")
    .getByRole("combobox", { name: "Open a stock", exact: true })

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

// RMKE over the last 20 of those days: 2,140 until a 1:5 split's ex-date
// on day 8, 428 until a 655:104 rights issue at 350 goes ex on day 14
// (TERP 417.31, factor 0.975…), then 418. YP buys 400 lots a day.
const ACTION_DAYS = tradingDaysBeforeToday(20)
const SPLIT_EX = ACTION_DAYS[8] ?? ""
const RIGHTS_EX = ACTION_DAYS[14] ?? ""
const CORPORATE_ACTION_DAYS: ReadonlyArray<SeededDay> = ACTION_DAYS.map(
  (day, index) => ({
    day,
    price: index < 8 ? 2_140 : index < 14 ? 428 : 418,
    flows: [
      { broker: "YP", investorType: "D", buyLots: 400, sellLots: 0 },
      { broker: "AK", investorType: "F", buyLots: 0, sellLots: 400 },
    ],
  })
)
const RMKE_ACTIONS: ReadonlyArray<SeededCorporateAction> = [
  {
    code: "RMKE",
    kind: "split",
    exDate: SPLIT_EX,
    oldShares: 1,
    newShares: 5,
    status: "applied",
    factor: 0.2,
  },
  {
    code: "RMKE",
    kind: "rights_issue",
    exDate: RIGHTS_EX,
    oldShares: 655,
    newShares: 104,
    exercisePrice: 350,
    status: "applied",
    factor: 0.9750286284215581,
  },
]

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

// The Broker summary's region: its heading, segments, table and footer.
const summaryRegion = (page: Page) =>
  brokerInventory(page).getByRole("region", { name: "Broker summary" })

// One of the Broker summary's Buyers / Sellers / All segments, by its
// label before the count.
const segment = (page: Page, label: "Buyers" | "Sellers" | "All") =>
  brokerInventory(page)
    .getByRole("group", { name: "Segment" })
    .getByRole("button", { name: new RegExp(`^${label} \\d+$`) })

// The segments' labels with their counts: `["Buyers 6", "Sellers 6", "All 12"]`.
const segmentCounts = (page: Page) =>
  brokerInventory(page)
    .getByRole("group", { name: "Segment" })
    .getByRole("button")
    .allTextContents()

// A table row's last cell: its Freq.
const freqCell = (row: Locator) => row.locator("td").last()

const chips = (page: Page) =>
  brokerInventory(page).getByRole("list", { name: "Plotted brokers" })

const lensPick = (page: Page, group: string, label: string) =>
  brokerInventory(page)
    .getByRole("group", { name: group })
    .getByRole("button", { name: label, exact: true })

// The Broker summary's rows' broker codes, top to bottom: the plotted ones
// pinned first.
const summaryOrder = (page: Page) =>
  summaryTable(page)
    .getByRole("rowheader")
    .evaluateAll((cells) => cells.map((cell) => cell.textContent?.slice(0, 2)))

// The status line across the top of the chart and the Broker summary: the
// hovered or pinned day, else the drag selection, else the Range.
const statusLine = (page: Page) =>
  brokerInventory(page).getByRole("region", { name: "Status line" })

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

// The toolbar's controls in the order it reads: Range, Measure, Investor,
// the plotted-brokers chips, then Scale and Avg lines.
const toolbar = (page: Page) => [
  brokerInventory(page).getByRole("group", { name: "Range" }),
  brokerInventory(page).getByRole("group", { name: "Measure" }),
  brokerInventory(page).getByRole("group", { name: "Investor" }),
  chips(page),
  brokerInventory(page).getByRole("group", { name: "Scale" }),
  allAvgSwitch(page),
]

const boxOf = async (locator: Locator) => {
  const box = await locator.boundingBox()
  if (box === null) throw new Error("not laid out")
  return box
}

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
// net plot, and above the flat candles at 9,000.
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

// The status line's date links, each opening its day in Market Ocean.
const DAY_LINK = /in Market Ocean$/

// The day the status line's first date link opens.
const linkedDay = (side: Locator) =>
  side
    .getByRole("link", { name: DAY_LINK })
    .first()
    .getAttribute("href")
    .then((href) => href?.replace(/.*day=/, ""))

// Wide enough for the Insider tab's table: the default 1280 px shows cards.
const INSIDER_TABLE_VIEWPORT = { width: 1440, height: 900 }

// E2IB's one ownership change, a holder for each way its brokers can show. Its
// days are ones no other test builds in the broker totals.
const BROKER_BUY = {
  kind: "buy",
  ownership: "direct",
  shares: 1_000_000,
  price: 500,
  purpose: "Investasi",
} as const
const brokerHolder = (
  name: string,
  trades: ReadonlyArray<readonly [day: string, shares?: number]>
): SeededInsiderChange["holders"][number] => ({
  holder: name,
  holderKey: name.toUpperCase(),
  director: 0,
  sharesBefore: 60_000_000,
  sharesAfter: 65_000_000,
  percentBefore: 6,
  percentAfter: 6.5,
  addsUp: true,
  transactions: trades.map(([date, shares = BROKER_BUY.shares]) => ({
    ...BROKER_BUY,
    date,
    shares,
  })),
})
const BROKER_CHANGE: SeededInsiderChange = {
  key: "20260612090000-00001/E2E/BROKERS",
  stock: "E2IB",
  publishedAt: "2026-06-12T02:00:00.000Z",
  path: "/StaticData/E2IB/1.pdf",
  holders: [
    brokerHolder("Budi Santoso", [
      ["2026-06-02"],
      ["2026-06-03", 3_000_000],
      ["2026-06-04"],
      ["2026-06-05"],
      ["2026-05-04"],
    ]),
    brokerHolder("Sari Wijaya", [["2026-06-02"]]),
    brokerHolder("Agus Halim", [["2026-06-02"]]),
    brokerHolder("Rina Kusuma", [["2026-05-04"]]),
    brokerHolder("Joko Susilo", [["2026-06-05"]]),
    brokerHolder("Maya Putri", [["2026-06-02"], ["2026-05-04"]]),
    brokerHolder("Dana Lestari", [
      ["2026-06-02", 1_500_000],
      ["2026-06-03"],
      ["2026-06-05"],
    ]),
    brokerHolder("Eko Prasetyo", [["2026-06-02"], ["2026-06-03", 2_000_000]]),
  ],
}
// As many trades as the largest match measured had (ADR 0200).
const MANY_TRADES = 510
const BROKER_MATCHES: ReadonlyArray<SeededBrokerMatch> = [
  {
    holder: 1,
    side: "buy",
    day: "2026-06-02",
    outcome: "named",
    broker: "YP",
    fit: "price",
    lots: MANY_TRADES * 25,
    trades: Array.from({ length: MANY_TRADES }, (_, index) => [
      Date.parse("2026-06-02T02:00:00.000Z") + index * 20_000,
      500,
      25,
    ]),
  },
  {
    holder: 1,
    side: "buy",
    day: "2026-06-03",
    outcome: "named",
    broker: "PD",
    matchedDay: "2026-05-29",
    lots: 30_000,
    // Without the 500 lots of trades its day's tape lost.
    trades: [
      [Date.parse("2026-05-29T02:00:07.000Z"), 498, 12_000],
      [null, 500, 2_500],
      [Date.parse("2026-05-29T03:15:00.000Z"), 502, 15_000],
    ],
  },
  { holder: 1, side: "buy", day: "2026-06-04", outcome: "several" },
  { holder: 2, side: "buy", day: "2026-06-02", outcome: "several" },
  { holder: 3, side: "buy", day: "2026-06-02", outcome: "none" },
  { holder: 6, side: "buy", day: "2026-06-02", outcome: "none" },
  // Overridden by KSEI's record.
  { holder: 7, side: "buy", day: "2026-06-02", outcome: "named", broker: "YP" },
  { holder: 7, side: "buy", day: "2026-06-03", outcome: "named", broker: "AK" },
  { holder: 8, side: "buy", day: "2026-06-02", outcome: "none" },
]

// Its tag puts it in the config's broker-inventory project, whose one worker
// runs it a test at a time: the last cases build days the charts before them
// must not show. No mode ties the tests together, so CI's shards can split them.
// Decision: tests, not files, run in parallel; a sequence is one group or has one worker
// (apps/e2e/docs/adr/0002-tests-not-files-are-the-unit-of-parallelism.md)
test.describe("the Broker inventory tab", { tag: BROKER_INVENTORY }, () => {
  test.beforeAll(() => {
    seedBrokerTotals({
      BBCA: BROKER_DAYS,
      WBSA: SPLIT_DAYS,
      RMKE: CORPORATE_ACTION_DAYS,
    })
    seedCorporateActions(RMKE_ACTIONS)
    // The header's issuer name, the same months "the stock page" seeds.
    seedClassificationMonths(MONTHS)
  })

  test.use({ storageState: MEMBER.storageState })

  test("adjusts every day before a split and a rights issue to today's basis, each ex-date marked", async ({
    page,
  }) => {
    await page.goto(`${DASHBOARD}/stocks/RMKE`)
    const exDates = textCopy(page).getByRole("list", { name: "Ex-dates" })
    await expect(exDates.getByRole("listitem")).toHaveText([
      /SS 1:5$/,
      /HMETD 655:104$/,
    ])
    await expect
      .poll(() =>
        exDates
          .locator("time")
          .evaluateAll((times) =>
            times.map((time) => time.getAttribute("datetime"))
          )
      )
      .toStrictEqual([SPLIT_EX, RIGHTS_EX])
    const candle = (day: string) =>
      textCopy(page)
        .getByRole("list", { name: "Candles" })
        .getByRole("listitem")
        .filter({ has: page.locator(`a[href$="day=${day}"]`) })
    // 2,140 × 0.2 × 0.975… before the split, 428 × 0.975… before the
    // rights issue, and 418 as traded since.
    await expect(candle(ACTION_DAYS[0] ?? "")).toHaveText(
      /O 417\.31 H 417\.31 L 417\.31 C 417\.31$/
    )
    await expect(candle(SPLIT_EX)).toHaveText(/C 417\.31$/)
    await expect(candle(RIGHTS_EX)).toHaveText(/C 418$/)
    // YP's 400 lots a day before the split count as 2,000 of today's.
    await expect.poll(() => plottedLines(page)).toContainEqual("YP [D] +20,800")
  })

  test("opens first, its tab before Holdings, on Top 5 net buy and sell over 3M", async ({
    page,
  }) => {
    await page.goto(`${DASHBOARD}/stocks/BBCA`)
    const tabs = page
      .getByRole("tablist", { name: "Stock views" })
      .getByRole("tab")
    await expect(tabs).toHaveText(["Broker inventory", "Holdings", "Insider"])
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
    // Before any hover or drag, the status line reads the whole Range.
    await expect(statusLine(page)).toContainText(/Range.+\d+ days/)
  })

  test("lays nothing over the plot: the plotted brokers are pinned on top of the Broker summary, in plotted order, each in its line's colour", async ({
    page,
  }) => {
    for (const width of [626, 1440, 5120]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`${DASHBOARD}/stocks/BBCA`)
      await expect(summaryTable(page)).toBeVisible()
      await expect(
        brokerInventory(page).getByRole("region", { name: "Chart legend" })
      ).toHaveCount(0)
      // Over 3M MG is a net buyer and NI a net seller, both unplotted.
      await expect
        .poll(() => summaryOrder(page))
        .toStrictEqual([...TOP_3M, "MG", "NI"])
    }
    // Each pinned row's stripe is its line's colour, two lines never alike;
    // an unplotted row has none.
    const stripes = await summaryTable(page)
      .locator("tbody [data-swatch]")
      .evaluateAll((swatches) =>
        swatches.map((swatch) => getComputedStyle(swatch).backgroundColor)
      )
    const transparent = "rgba(0, 0, 0, 0)"
    expect(stripes.slice(TOP_3M.length)).toStrictEqual([
      transparent,
      transparent,
    ])
    expect(new Set(stripes.slice(0, TOP_3M.length)).size).toBe(TOP_3M.length)
    expect(stripes.slice(0, TOP_3M.length)).not.toContain(transparent)
  })

  test("the toolbar reads Range, Measure, Investor, the plotted brokers, then Scale and Avg lines, wrapping within the tab, its targets 30 px tall, and the summary's text 11.5 px or larger", async ({
    page,
  }) => {
    for (const width of [390, 1440, 5120]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`${DASHBOARD}/stocks/BBCA`)
      const controls = toolbar(page)
      const boxes = await Promise.all(controls.map(boxOf))
      // Each after the one before it: right of it on its row, or on a row below.
      for (const [at, box] of boxes.entries()) {
        const before = boxes[at - 1]
        if (before === undefined) continue
        expect(
          box.y >= before.y + before.height - 1 ||
            (box.x >= before.x + before.width - 1 &&
              box.y < before.y + before.height),
          `toolbar control ${at} at ${width} px`
        ).toBe(true)
      }
      // Nothing runs past the tab's edge.
      for (const box of boxes)
        expect(box.x + box.width).toBeLessThanOrEqual(width)
      const targets = [
        ...(await Promise.all(
          ["Range", "Measure", "Investor", "Scale"].map((name) =>
            brokerInventory(page)
              .getByRole("group", { name })
              .getByRole("button")
              .all()
          )
        )),
        await chips(page).getByRole("listitem").all(),
        [allAvgSwitch(page)],
      ].flat()
      for (const target of targets)
        expect((await boxOf(target)).height).toBeGreaterThanOrEqual(30)
      if (width < 1440) continue
      await expect(summaryTable(page)).toBeVisible()
      for (const chip of await brokerInventory(page)
        .getByRole("group", { name: "Segment" })
        .getByRole("button")
        .all())
        expect((await boxOf(chip)).height).toBeGreaterThanOrEqual(30)
      const sizes = await summaryTable(page)
        .locator("th, td, th *, td *")
        .evaluateAll((cells) =>
          cells
            .filter((cell) => cell.textContent?.trim())
            .map((cell) => Number.parseFloat(getComputedStyle(cell).fontSize))
        )
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(11.5)
    }
  })

  test("a pinned row hides and shows its line, keeping its chip, and stops plotting it: a single broker's chip goes, a Top 5 line is hidden", async ({
    page,
  }) => {
    // Wide enough for the Broker summary to be docked open.
    await page.setViewportSize({ width: 1440, height: 900 })
    const url = `${DASHBOARD}/stocks/BBCA?range=1Y&brokers=buy%2CMG.D`
    await page.goto(url)
    await expect
      .poll(() => plotted(page))
      .toStrictEqual([...TOP_3M.slice(0, 5), "MG"])
    await expect
      .poll(() => summaryOrder(page).then((order) => order.slice(0, 6)))
      .toStrictEqual([...TOP_3M.slice(0, 5), "MG"])
    const control = (name: string) =>
      summaryTable(page).getByRole("button", { name, exact: true })
    // Before hydration a click is lost: come back to it each try.
    await expect(async () => {
      await control("Hide PD [D] line").click()
      await expect
        .poll(() => plotted(page), { timeout: 1000 })
        .toStrictEqual(["YP", "CC", "KZ", "AK", "MG"])
    }).toPass()
    // Hidden, it stays pinned, and its chip stays.
    await expect(summaryRow(page, "PD")).toBeVisible()
    await expect(
      chips(page).getByRole("button", { name: "Remove Top 5 net buy" })
    ).toBeVisible()
    await expect(page).toHaveURL(url)
    await control("Show PD [D] line").click()
    await expect
      .poll(() => plotted(page))
      .toStrictEqual([...TOP_3M.slice(0, 5), "MG"])
    // Stop plotting a single broker's line takes its chip off.
    await control("Stop plotting MG [D]").click()
    await expect(page).toHaveURL(/[?&]brokers=buy$/)
    await expect.poll(() => plotted(page)).toStrictEqual(TOP_3M.slice(0, 5))
    await expect
      .poll(() => summaryOrder(page).then((order) => order.slice(0, 6)))
      .toStrictEqual([...TOP_3M.slice(0, 5), "MG"])
    // A Top 5 line's group chip stays: its line is hidden instead.
    await control("Stop plotting YP [D]").click()
    await expect
      .poll(() => plotted(page))
      .toStrictEqual(["PD", "CC", "KZ", "AK"])
    await expect(page).toHaveURL(/[?&]brokers=buy$/)
    await expect(control("Show YP [D] line")).toBeVisible()
  })

  test("stopping one type's line of a bare code's chip under All leaves the other type's line plotted, as its pair's chip", async ({
    page,
  }) => {
    // Wide enough for the Broker summary to be docked open.
    await page.setViewportSize({ width: 1440, height: 900 })
    // 1Y holds all 79 built days; AK traded for both investor types.
    await page.goto(`${DASHBOARD}/stocks/WBSA?range=1Y&brokers=AK`)
    await expect.poll(() => plotted(page)).toStrictEqual(["AK", "AK"])
    const control = (name: string) =>
      summaryTable(page).getByRole("button", { name, exact: true })
    // Before hydration a click is lost: come back to it each try. The chip
    // count stays one, AK for AK.D.
    await expect(async () => {
      await control("Stop plotting AK [F]").click()
      await expect(page).toHaveURL(/[?&]brokers=AK\.D$/, { timeout: 1000 })
    }).toPass()
    await expect.poll(() => plottedLines(page)).toStrictEqual(["AK [D] −3,950"])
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
    const calls = serverCalls(page)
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

  test("the Broker summary's Buyers rank nets above 0 and its Sellers those at or below it, and re-rank for the Range and the Investor filter", async ({
    page,
  }) => {
    // Wide enough for the Broker summary to be docked open, and nothing
    // plotted, so no row is pinned above the segment's.
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(`${DASHBOARD}/stocks/BBCA?brokers=`)
    const ranked = async (label: "Buyers" | "Sellers") => {
      await segment(page, label).click()
      return summaryOrder(page)
    }
    // Over 3M, as in the Top 5 chips, then MG a buyer and NI a seller.
    await expect
      .poll(() => ranked("Buyers"))
      .toStrictEqual(["YP", "PD", "CC", "KZ", "AK", "MG"])
    await expect
      .poll(() => ranked("Sellers"))
      .toStrictEqual(["BK", "ZP", "RX", "CS", "DX", "NI"])
    await expect
      .poll(() => segmentCounts(page))
      .toStrictEqual(["Buyers 6", "Sellers 6", "All 12"])
    // All: the buyers largest first, then the sellers most negative first.
    await segment(page, "All").click()
    await expect
      .poll(() => summaryOrder(page))
      .toStrictEqual(
        ["YP", "PD", "CC", "KZ", "AK", "MG"].concat([
          "BK",
          "ZP",
          "RX",
          "CS",
          "DX",
          "NI",
        ])
      )
    // KZ trades for foreign investors, YP for domestic ones; a net keeps
    // its sign and never takes a triangle.
    await expect(summaryRow(page, "KZ").getByRole("rowheader")).toHaveText(
      "KZ[F]"
    )
    await expect(summaryRow(page, "KZ")).toContainText(/\+[\d,]+/)
    await expect(summaryRow(page, "KZ")).not.toContainText(/[▲▼]/)
    await expect(summaryRow(page, "YP").getByRole("rowheader")).toHaveText(
      "YP[D]"
    )
    await expect(summaryRow(page, "BK")).toContainText(/−[\d,]+/)
    // Over 2W, NI's late buying and MG's late selling swap their sides.
    await expect(async () => {
      await rangePreset(page, "2W").click()
      await expect(page).toHaveURL(/[?&]range=2W/, { timeout: 1000 })
    }).toPass()
    await expect
      .poll(() => ranked("Buyers"))
      .toStrictEqual(["NI", "YP", "PD", "CC", "KZ", "AK"])
    await expect
      .poll(() => ranked("Sellers"))
      .toStrictEqual(["MG", "BK", "ZP", "RX", "CS", "DX"])
    await lensPick(page, "Investor", "Foreign").click()
    await expect(page).toHaveURL(/[?&]investor=foreign/)
    await expect.poll(() => ranked("Buyers")).toStrictEqual(["KZ"])
    await expect.poll(() => ranked("Sellers")).toStrictEqual(["BK"])
    // The segment is in the URL, so a reload keeps it; All leaves it out.
    await expect(page).toHaveURL(/[?&]segment=sellers/)
    await page.reload()
    await expect(segment(page, "Sellers")).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    await expect.poll(() => summaryOrder(page)).toStrictEqual(["BK"])
    await expect(async () => {
      await segment(page, "All").click()
      await expect(page).not.toHaveURL(/segment=/, { timeout: 1000 })
    }).toPass()
  })

  test("the Broker summary's segments and counts follow the hovered or pinned day, a broker that didn't trade in neither, and return to the Range's", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const days = tradingDaysBeforeToday(80)
    // ZZ never traded: its flat line is pinned on top with no figures, and
    // the rows below are the segment's.
    await page.goto(`${DASHBOARD}/stocks/BBCA?range=1Y&brokers=ZZ`)
    const rest = () => summaryOrder(page).then((codes) => codes.slice(1))
    const RANGE = ["Buyers 6", "Sellers 6", "All 12"]
    await expect.poll(() => segmentCounts(page)).toStrictEqual(RANGE)
    // Both days' x measured up front.
    // Retried until hydration lets the pointer mark a day.
    let [gap, late] = [0, 0]
    await expect(async () => {
      gap = await dayX(page, days, days[55] ?? "")
      late = await dayX(page, days, days[75] ?? "")
    }).toPass()
    const y = hoverY(await chartArea(page))
    // The gap day: nobody traded, so neither count holds anyone.
    await expect(async () => {
      await page.mouse.move(gap, y)
      await expect
        .poll(() => segmentCounts(page), { timeout: 1000 })
        .toStrictEqual(["Buyers 0", "Sellers 0", "All 12"])
    }).toPass()
    // Off the plot, the Range's again.
    await page.mouse.move(1, 1)
    await expect.poll(() => segmentCounts(page)).toStrictEqual(RANGE)
    // A late day pinned: NI the biggest buyer, MG the biggest seller.
    await page.mouse.move(late, y)
    await page.mouse.click(late, y)
    await expect(copyLine(page, /day:/)).toHaveText(/^Pinned day:/)
    await segment(page, "Buyers").click()
    await expect
      .poll(() => rest())
      .toStrictEqual(["NI", "YP", "PD", "CC", "KZ", "AK"])
    await segment(page, "Sellers").click()
    await expect
      .poll(() => rest())
      .toStrictEqual(["MG", "BK", "ZP", "RX", "CS", "DX"])
    // Cleared, the Range's sellers, most negative first.
    await statusLine(page)
      .getByRole("button", { name: "Clear the pinned day" })
      .click()
    await expect
      .poll(() => rest())
      .toStrictEqual(["BK", "ZP", "RX", "CS", "DX", "NI"])
    // The gap day pinned: every broker under All, with a dash for each
    // figure, and none under Buyers.
    await page.mouse.move(gap, y)
    await page.mouse.click(gap, y)
    await expect(copyLine(page, /day:/)).toHaveText(/^Pinned day:/)
    await expect
      .poll(() => segmentCounts(page))
      .toStrictEqual(["Buyers 0", "Sellers 0", "All 12"])
    await segment(page, "All").click()
    await expect.poll(() => rest()).toHaveLength(12)
    await expect(summaryRow(page, "YP").locator("td").nth(1)).toHaveText("–")
    await expect(summaryRow(page, "YP").locator("td").last()).toHaveText("–")
    await segment(page, "Buyers").click()
    await expect.poll(() => rest()).toStrictEqual([])
    await expect(summaryTable(page)).toContainText("No other net buyers")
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
    await expect(async () => {
      await summaryRow(page, "MG").click()
      await expect(page).toHaveURL(/[?&]brokers=buy%2Csell%2CMG\.D$/, {
        timeout: 1000,
      })
    }).toPass()
    await expect.poll(() => plotted(page)).toStrictEqual([...TOP_3M, "MG"])
    // MG is pinned under the Top 5 lines.
    await expect
      .poll(() => summaryOrder(page).then((order) => order.slice(0, 11)))
      .toStrictEqual([...TOP_3M, "MG"])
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
    // The Top 5 net sell lines stay pinned on top whatever the sort.
    await page.goto(`${DASHBOARD}/stocks/BBCA?brokers=sell`)
    const sellers = TOP_3M.slice(5)
    const header = (name: string) =>
      summaryTable(page).getByRole("columnheader", { name })
    // The rows below the pinned ones, top to bottom.
    const order = async () => {
      const all = await summaryOrder(page)
      expect(all.slice(0, sellers.length)).toStrictEqual(sellers)
      return all.slice(sellers.length)
    }
    // The default order, buyers then sellers, marks no header sorted.
    await expect(header("Net lots")).toHaveAttribute("aria-sort", "none")
    await expect(header("Broker")).toHaveAttribute("aria-sort", "none")
    await expect.poll(async () => (await order())[0]).toBe("YP")
    // Net picked runs highest first, then flips.
    await expect(async () => {
      await header("Net lots").getByRole("button").click()
      await expect(header("Net lots")).toHaveAttribute(
        "aria-sort",
        "descending",
        { timeout: 1000 }
      )
    }).toPass()
    await expect(page).toHaveURL(/[?&]sort=net(?:&|$)/)
    await expect.poll(async () => (await order())[0]).toBe("YP")
    await header("Net lots").getByRole("button").click()
    await expect(header("Net lots")).toHaveAttribute("aria-sort", "ascending")
    await expect.poll(async () => (await order())[0]).toBe("NI")
    await header("Broker").getByRole("button").click()
    await expect(header("Broker")).toHaveAttribute("aria-sort", "ascending")
    await expect(header("Net lots")).toHaveAttribute("aria-sort", "none")
    const codes = [...TOP_3M.slice(0, 5), "NI", "MG"].sort()
    await expect.poll(order).toStrictEqual(codes)
    await header("Broker").getByRole("button").click()
    await expect(header("Broker")).toHaveAttribute("aria-sort", "descending")
    await expect.poll(order).toStrictEqual([...codes].reverse())
    // The sort is in the URL, so a reload keeps it.
    await expect(page).toHaveURL(/[?&]sort=broker&sortDir=desc/)
    await page.reload()
    await expect(header("Broker")).toHaveAttribute("aria-sort", "descending")
    await expect.poll(order).toStrictEqual([...codes].reverse())
    // A row still adds its broker, once the reloaded page has hydrated.
    await expect(async () => {
      await summaryRow(page, "MG").click()
      await expect(page).toHaveURL(/[?&]brokers=sell%2CMG\.D/, {
        timeout: 1000,
      })
    }).toPass()
    await expect.poll(() => plotted(page)).toStrictEqual([...sellers, "MG"])
  })

  test("widening the docked Broker summary by its edge reveals Buy and Sell, and Running net while a day is marked; the width survives a reload, out of the URL", async ({
    page,
  }) => {
    // Wide enough for the Broker summary to be docked open.
    await page.setViewportSize({ width: 1440, height: 900 })
    const days = tradingDaysBeforeToday(80)
    await page.goto(`${DASHBOARD}/stocks/BBCA?range=1Y`)
    const header = (name: string) =>
      summaryTable(page).getByRole("columnheader", { name, exact: true })
    const region = brokerInventory(page).getByRole("region", {
      name: "Broker summary",
    })
    const grip = brokerInventory(page).getByRole("separator", {
      name: "Resize Broker summary",
    })
    // Its compact columns, none clipped.
    for (const name of [
      "Broker",
      "Inventory",
      "Net lots",
      "Avg buy",
      "Avg sell",
      "Freq",
    ])
      await expect(header(name), name).toBeVisible()
    for (const name of ["Buy lots", "Sell lots"])
      await expect(header(name), name).toBeHidden()
    await expect(header("Running net")).toHaveCount(0)
    await expect
      .poll(() =>
        summaryTable(page).evaluate((table) => {
          const box = table.parentElement
          return box !== null && box.scrollWidth <= box.clientWidth
        })
      )
      .toBe(true)
    const width = async () => (await region.boundingBox())?.width ?? 0
    const narrow = await width()
    expect(narrow).toBeLessThan(600)
    // Dragged 200px to the left, it widens past 600px.
    const drag = async (by: number) => {
      const box = await grip.boundingBox()
      if (box === null) throw new Error("no grip")
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + by / 2, y)
      await page.mouse.move(x + by, y)
      await page.mouse.up()
    }
    await expect(async () => {
      await drag(-200)
      await expect.poll(width, { timeout: 1000 }).toBeGreaterThan(600)
    }).toPass()
    for (const name of ["Buy lots", "Sell lots"])
      await expect(header(name), name).toBeVisible()
    await expect(header("Running net")).toHaveCount(0)
    // A marked day adds Running net: YP's 100 lots a day through it, the
    // gap day (55) skipped, beside that day's own +100.
    const day = days[60] ?? ""
    await expect(async () => {
      await page.mouse.move(
        await dayX(page, days, day),
        hoverY(await chartArea(page))
      )
      await expect(header("Running net")).toBeVisible({ timeout: 1000 })
    }).toPass()
    await expect(summaryRow(page, "YP")).toContainText("+6,000")
    await expect(summaryRow(page, "YP")).toContainText("+100")
    // Off the plot, the Range again: no Running net.
    await page.mouse.move(1, 1)
    await expect(header("Running net")).toHaveCount(0)
    // The width is this browser's, not the link's.
    const wide = await width()
    await expect(page).toHaveURL(/\/stocks\/BBCA\?range=1Y$/)
    await page.reload()
    await expect.poll(width).toBe(wide)
    await expect(header("Buy lots")).toBeVisible()
    // Dragged back right, the wide columns go again.
    await drag(300)
    await expect.poll(width).toBeLessThan(600)
    await expect(header("Buy lots")).toBeHidden()
  })

  test("from 1100px the Broker summary is docked open on the chart's right edge, beside the plot, with no tables below and nothing to collapse it", async ({
    page,
  }) => {
    for (const [width, height] of [
      [1440, 900],
      [5120, 1440],
    ] as const) {
      await page.setViewportSize({ width, height })
      await page.goto(`${DASHBOARD}/stocks/BBCA`)
      await expect(summaryTable(page), `at ${width}`).toBeVisible()
      // Right of the plot, inside the chart's card, from the plot's top
      // down to its bottom.
      await expect
        .poll(
          async () => {
            const chartBox = await inventoryChart(page).boundingBox()
            const box = await summaryRegion(page).boundingBox()
            if (!chartBox || !box) return "hidden"
            return {
              right: box.x >= chartBox.x + chartBox.width,
              top: Math.abs(box.y - chartBox.y) <= 24,
              tall: box.y + box.height <= chartBox.y + chartBox.height + 24,
            }
          },
          { message: `at ${width}` }
        )
        .toStrictEqual({ right: true, top: true, tall: true })
      await expect(
        brokerInventory(page).getByRole("separator", {
          name: "Resize Broker summary",
        }),
        `at ${width}`
      ).toBeVisible()
      // No Net buyers or Net sellers tables under the chart any more.
      await expect(brokerInventory(page).getByRole("table")).toHaveCount(1)
      // No tab and no button collapses it, at any width.
      await expect(
        brokerInventory(page).getByRole("button", {
          name: /^(Broker summary|Collapse Broker summary)$/,
        })
      ).toHaveCount(0)
    }
  })

  test("below 1100px the Broker summary sits full width under the chart, always shown, where sorting and a row's click work", async ({
    page,
  }) => {
    for (const [width, height] of [
      [984, 1092],
      [626, 890],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width, height })
      await page.goto(`${DASHBOARD}/stocks/BBCA`)
      await expect(summaryTable(page), `at ${width}`).toBeVisible()
      // Under the plot, as wide as it.
      await expect
        .poll(
          async () => {
            const chartBox = await inventoryChart(page).boundingBox()
            const box = await summaryRegion(page).boundingBox()
            if (!chartBox || !box) return "hidden"
            return {
              under: box.y >= chartBox.y + chartBox.height,
              left: Math.abs(box.x - chartBox.x) <= 24,
              wide: Math.abs(box.width - chartBox.width) <= 48,
            }
          },
          { message: `at ${width}` }
        )
        .toStrictEqual({ under: true, left: true, wide: true })
      // No tab, no collapse button, no grip: nothing resizes or hides it.
      await expect(
        brokerInventory(page).getByRole("button", {
          name: /^(Broker summary|Collapse Broker summary)$/,
        })
      ).toHaveCount(0)
      await expect(
        brokerInventory(page).getByRole("separator", {
          name: "Resize Broker summary",
        })
      ).toBeHidden()
      // The page never scrolls sideways; a narrow table scrolls in its box.
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth
        ),
        `at ${width}`
      ).toBe(true)
    }
    // Full width at 984px, the summary is past 600px: Buy and Sell show.
    await page.setViewportSize({ width: 984, height: 1092 })
    await page.goto(`${DASHBOARD}/stocks/BBCA`)
    for (const name of ["Buy lots", "Sell lots", "Avg buy", "Avg sell", "Freq"])
      await expect(
        summaryTable(page).getByRole("columnheader", { name, exact: true })
      ).toBeVisible()
    // At a phone's width, a header sorts and a row adds its chip.
    await page.setViewportSize({ width: 390, height: 844 })
    const header = summaryTable(page).getByRole("columnheader", {
      name: "Broker",
    })
    await expect(async () => {
      await header.getByRole("button").click()
      await expect(header).toHaveAttribute("aria-sort", "ascending", {
        timeout: 1000,
      })
    }).toPass()
    // Ascending is the column's first sort, left out of the URL.
    await expect(page).toHaveURL(/[?&]sort=broker(?:&|$)/)
    await summaryRow(page, "MG").click()
    await expect(page).toHaveURL(/[?&]brokers=buy%2Csell%2CMG\.D/)
    await expect.poll(() => plotted(page)).toStrictEqual([...TOP_3M, "MG"])
    // The footer reads under the table.
    await expect(summaryRegion(page)).toContainText(
      /\d+ brokers · .+ lots traded/
    )
  })

  test("the Broker summary moves from beside the chart to under it and back as the tab crosses 1100px, keeping focus, and ignores its stored width below it", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(`${DASHBOARD}/stocks/BBCA`)
    const place = async () => {
      const chartBox = await inventoryChart(page).boundingBox()
      const box = await summaryRegion(page).boundingBox()
      if (!chartBox || !box) return "hidden"
      if (box.x >= chartBox.x + chartBox.width) return "beside"
      if (box.y >= chartBox.y + chartBox.height) return "under"
      return "over"
    }
    await expect.poll(place).toBe("beside")
    const net = summaryTable(page)
      .getByRole("columnheader", { name: "Net lots" })
      .getByRole("button")
    await net.focus()
    const focused = () =>
      page.evaluate(() => document.activeElement?.textContent?.trim())
    const before = await focused()
    await page.setViewportSize({ width: 1000, height: 900 })
    await expect.poll(place).toBe("under")
    expect(await focused()).toBe(before)
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(place).toBe("beside")
    expect(await focused()).toBe(before)
    // A width the member gave the dock is the docked panel's only. The key
    // is WIDTH_KEY in apps/dashboard/src/components/stocks/broker-summary-dock.tsx.
    await page.evaluate(() =>
      window.localStorage.setItem("kumora:stocks:broker-summary-width", "400")
    )
    await page.setViewportSize({ width: 1000, height: 900 })
    await page.reload()
    await expect.poll(place).toBe("under")
    await expect
      .poll(async () => {
        const chartBox = await inventoryChart(page).boundingBox()
        const box = await summaryRegion(page).boundingBox()
        return Math.abs((box?.width ?? 0) - (chartBox?.width ?? 0)) <= 48
      })
      .toBe(true)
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
    // AK's foreign row and YP buy, AK's domestic row sells.
    await expect
      .poll(() => segmentCounts(page))
      .toStrictEqual(["Buyers 2", "Sellers 1", "All 3"])
    // Top 5 net buy plots AK's foreign line, Top 5 net sell its domestic.
    const lines = () =>
      plottedLines(page).then((each) =>
        each.map((line) => line.replace(/^(\w+) \[([FD])\].*/, "$1.$2"))
      )
    // Each line's tag and last running net, over the 79 built days.
    await expect
      .poll(() => plottedLines(page))
      .toStrictEqual(["AK [F] +2,370", "YP [D] +1,580", "AK [D] −3,950"])
    // The Broker summary pins a row for each, in plotted order, with no day
    // hovered over the Range: AK bought 30 lots a day for foreign investors
    // and sold 50 for domestic ones at 1,175 on average, a trade every 5
    // lots, over 79 built days. The dock is compact: Inventory, Net, Avg
    // buy, Avg sell and Freq.
    await expect(statusLine(page)).toContainText(/Range.+80 days/)
    await expect(rows.getByRole("rowheader")).toHaveText([
      "AK[F]",
      "YP[D]",
      "AK[D]",
    ])
    // Each row's first cell is its Inventory sparkline, which has no text.
    await expect(row("AK[F]").getByRole("cell")).toHaveText([
      "",
      "+2,370",
      "1,175",
      "–",
      "474",
    ])
    await expect(row("AK[D]").getByRole("cell")).toHaveText([
      "",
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

  test("hovering a summary row, pinned or not, draws that broker's Avg lines over the Range, plotted or not, and leaves the URL alone", async ({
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

  test("opens on Own range, switches to Shared, kept on reload, and the lines' nets read the same under either", async ({
    page,
  }) => {
    const url = `${DASHBOARD}/stocks/BBCA`
    await page.goto(url)
    const scale = copyLine(page, /^Scale:/)
    await expect(lensPick(page, "Scale", "Own range")).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    await expect(scale).toHaveText(
      "Scale: Own range, each line from its own low to its high"
    )
    await expect.poll(() => plottedLines(page)).not.toStrictEqual([])
    const nets = await plottedLines(page)
    await expect(page).toHaveURL(url)
    // The page has just loaded: retry until hydration lets it switch.
    await expect(async () => {
      await lensPick(page, "Scale", "Shared").click()
      await expect(page).toHaveURL(/[?&]scale=shared/, { timeout: 1000 })
    }).toPass()
    await expect(scale).toHaveText("Scale: Shared, every line on the net axis")
    await expect.poll(() => plottedLines(page)).toStrictEqual(nets)
    await page.reload()
    await expect(lensPick(page, "Scale", "Shared")).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    await expect(scale).toHaveText("Scale: Shared, every line on the net axis")
    // Own range leaves the URL, and a Scale it doesn't know opens on it.
    await expect(async () => {
      await lensPick(page, "Scale", "Own range").click()
      await expect(page).toHaveURL(url, { timeout: 1000 })
    }).toPass()
    await page.goto(`${url}?scale=log`)
    await expect(scale).toHaveText(
      "Scale: Own range, each line from its own low to its high"
    )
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
    await statusLine(page)
      .getByRole("button", { name: "Clear the selection" })
      .click()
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

  test("hovering reads a day; a click on empty space pins it, another day hovered reads over it, Esc or another click unpins, and the URL never changes", async ({
    page,
  }) => {
    // Wide enough for the Broker summary to be docked open.
    await page.setViewportSize({ width: 1440, height: 900 })
    const days = tradingDaysBeforeToday(80)
    const [first, second, third] = [days[60], days[65], days[70]]
    const url = `${DASHBOARD}/stocks/BBCA?range=1Y`
    await page.goto(url)
    // With nothing hovered, no day is marked, and the status line reads the
    // Range, through the newest day.
    await expect(statusLine(page)).toContainText("Range")
    await expect(
      statusLine(page).getByRole("link", { name: DAY_LINK }).last()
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
      // its default width.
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
    await expect.poll(() => linkedDay(statusLine(page))).toBe(first)
    // The day's candle, as the old SVG chart's tooltip read it before the
    // chart moved to Lightweight Charts.
    await expect(statusLine(page)).toContainText(
      /O 9,000\s*H 9,000\s*L 9,000\s*C 9,000/
    )
    // YP's pinned summary row reads the day: it buys 120 lots and sells 20,
    // both at 9,000, a net of 100, a trade every 5 lots bought: a Freq of
    // 24. The compact dock shows Inventory, Net, Avg buy, Avg sell and
    // Freq; the Inventory sparkline cell has no text.
    const ypDay = summaryRow(page, "YP")
    await expect(ypDay.getByRole("rowheader")).toHaveText("YP[D]")
    await expect(ypDay.getByRole("cell")).toHaveText([
      "",
      "+100",
      "9,000",
      "9,000",
      "24",
    ])
    await page.mouse.click(empty.x, empty.y)
    await expect(copyLine(page, /day:/)).toHaveText(/^Pinned day:/)
    expect(await markedDay(page)).toBe(first)
    // Another day hovered reads while one is pinned; off the plot, the
    // pinned day returns.
    await page.mouse.move(elsewhere.x, elsewhere.y)
    await expect.poll(() => markedDay(page)).toBe(second)
    await expect(copyLine(page, /day:/)).toHaveText(/^Hovered day:/)
    await page.mouse.move(1, 1)
    await expect.poll(() => markedDay(page)).toBe(first)
    await expect(copyLine(page, /day:/)).toHaveText(/^Pinned day:/)
    await page.keyboard.press("Escape")
    await expect.poll(() => markedDay(page)).toBeUndefined()
    await page.mouse.move(elsewhere.x + 1, elsewhere.y)
    await expect.poll(() => markedDay(page)).toBe(second)
    await expect(copyLine(page, /day:/)).toHaveText(/^Hovered day:/)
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

  test("the docked Broker summary reads the hovered day, over a pinned one, which it keeps off the plot until the status line's Clear unpins it", async ({
    page,
  }) => {
    // Wide enough for the Broker summary to be docked open.
    await page.setViewportSize({ width: 1440, height: 900 })
    const days = tradingDaysBeforeToday(80)
    const [day, other] = [days[60] ?? "", days[65] ?? ""]
    const labelOf = (date: string) =>
      new Intl.DateTimeFormat("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      }).format(new Date(`${date}T00:00:00Z`))
    const label = labelOf(day)
    await page.goto(`${DASHBOARD}/stocks/BBCA?range=1Y`)
    const region = brokerInventory(page).getByRole("region", {
      name: "Broker summary",
    })
    const clear = statusLine(page).getByRole("button", {
      name: "Clear the pinned day",
    })
    // The Range: YP's 79 built days, and the gap day skipped.
    await expect(summaryRow(page, "YP")).toContainText("+7,900")
    await expect(region).toContainText("1 gap day skipped")
    await expect(region).not.toContainText(label)
    let [at, otherX] = [{ x: 0, y: 0 }, 0]
    await expect(async () => {
      otherX = await dayX(page, days, other)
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
    await expect(clear).toHaveCount(0)
    // Off the plot, it reads the Range again.
    await page.mouse.move(1, 1)
    await expect(region).not.toContainText(label)
    await expect(summaryRow(page, "YP")).toContainText("+7,900")
    // A pinned day stays while the pointer goes to the summary itself.
    await page.mouse.move(at.x, at.y)
    await expect(region).toContainText(label)
    await page.mouse.click(at.x, at.y)
    await expect(copyLine(page, /day:/)).toHaveText(/^Pinned day:/)
    // Another day hovered reads over the pinned one.
    await page.mouse.move(otherX, at.y)
    await expect(region).toContainText(labelOf(other))
    await expect(region).not.toContainText(label)
    await summaryRow(page, "YP").hover()
    await expect(region).toContainText(label)
    await expect(summaryRow(page, "YP")).toContainText("+100")
    await clear.click()
    await expect(region).not.toContainText(label)
    await expect(summaryRow(page, "YP")).toContainText("+7,900")
    await expect(copyLine(page, /^Pinned day:/)).toHaveCount(0)
  })

  test("the status line spans the chart and the Broker summary, reads the hovered day's candle, change and volume, over a pinned one, which it keeps with Clear, and the Range otherwise", async ({
    page,
  }) => {
    // Wide enough for the Broker summary to be docked open.
    await page.setViewportSize({ width: 1440, height: 900 })
    const days = tradingDaysBeforeToday(80)
    const [day, other] = [days[60] ?? "", days[65] ?? ""]
    const labelOf = (date: string) =>
      new Intl.DateTimeFormat("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      }).format(new Date(`${date}T00:00:00Z`))
    const label = labelOf(day)
    await page.goto(`${DASHBOARD}/stocks/BBCA?range=1Y`)
    const status = statusLine(page)
    const clear = status.getByRole("button", { name: "Clear the pinned day" })
    // The Range: its first and last days, its days, and the price change
    // from the first open, 11,000, to the last close, 9,900.
    await expect(status).toHaveText(
      /^Range\s*\w{3}, \w{3} \d{1,2}\s*–\s*\w{3}, \w{3} \d{1,2}\s*\d+ days\s*price\s*▼\s*10\.00%/
    )
    await expect(clear).toHaveCount(0)
    // From the plot's left edge to the docked summary's right edge.
    const region = brokerInventory(page).getByRole("region", {
      name: "Broker summary",
    })
    await expect(async () => {
      const [line, plot, summary] = await Promise.all([
        status.boundingBox(),
        inventoryChart(page).boundingBox(),
        region.boundingBox(),
      ])
      if (line === null || plot === null || summary === null)
        throw new Error("no status line, plot or summary")
      expect(line.x).toBeLessThanOrEqual(plot.x + 1)
      expect(line.x + line.width).toBeGreaterThanOrEqual(
        summary.x + summary.width - 1
      )
    }).toPass()
    let [at, otherX] = [{ x: 0, y: 0 }, 0]
    await expect(async () => {
      otherX = await dayX(page, days, other)
      at = {
        x: await dayX(page, days, day),
        y: hoverY(await chartArea(page)),
      }
      await page.mouse.move(at.x, at.y)
      await expect(status).toContainText(label, { timeout: 1000 })
    }).toPass()
    // The day's flat candle, no change from the day before's close, and the
    // 650 lots its brokers bought.
    await expect(status).toHaveText(
      new RegExp(
        `^Hovered\\s*${label}\\s*O 9,000\\s*H 9,000\\s*L 9,000\\s*C 9,000\\s*0\\.00%.*Vol 650$`
      )
    )
    await expect(clear).toHaveCount(0)
    // Off the plot, it reads the Range again.
    await page.mouse.move(1, 1)
    await expect(status).toHaveText(/^Range/)
    // Another day hovered reads over a pinned one; off the plot, the pinned
    // day returns, with Clear.
    await page.mouse.move(at.x, at.y)
    await expect(status).toContainText(label)
    await page.mouse.click(at.x, at.y)
    await expect(status).toHaveText(
      new RegExp(`^Pinned\\s*${label}\\s*O 9,000`)
    )
    await page.mouse.move(otherX, at.y)
    await expect.poll(() => markedDay(page)).toBe(other)
    await expect(status).toHaveText(new RegExp(`^Hovered\\s*${labelOf(other)}`))
    await page.mouse.move(1, 1)
    await expect(status).toHaveText(
      new RegExp(`^Pinned\\s*${label}\\s*O 9,000`)
    )
    await clear.click()
    await expect(copyLine(page, /^Pinned day:/)).toHaveCount(0)
    await page.mouse.move(1, 1)
    await expect(status).toHaveText(/^Range/)
    await expect(clear).toHaveCount(0)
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
    // Off the chart, the status line reads the selection, not a hovered day.
    await page.mouse.move(1, 1)
    const selection = statusLine(page)
    await expect(selection).toContainText(/Selection.+10 days/)
    await expect(selection).toContainText("0.00%")
    await page.reload()
    await expect(selected).toHaveText(/, 10 days$/)
    expect(await copyDays(selected)).toStrictEqual([from, to])
    await expect(statusLine(page)).toContainText(/Selection.+10 days/)
    await expect.poll(() => linkedDay(statusLine(page))).toBe(from)
    await expect(async () => {
      await statusLine(page)
        .getByRole("link", { name: DAY_LINK })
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
      await statusLine(page)
        .getByRole("button", { name: "Clear the selection" })
        .click()
      await expect(page).toHaveURL(`${DASHBOARD}/stocks/BBCA?range=1Y`, {
        timeout: 1000,
      })
    }).toPass()
    await expect(selected).toHaveText("Selection: none")
    await expect(statusLine(page)).toContainText(/Range.+\d+ days/)
  })

  test("the Broker summary and the status line read a drag's selection, a hovered day winning, until Escape clears a pinned day then the selection", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const days = tradingDaysBeforeToday(80)
    const [from, inside, to] = [days[70], days[75], days[79]]
    // The days as the summary's heading names them: Nov 3.
    const named = (day: string | undefined) =>
      new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      }).format(new Date(`${day}T00:00:00Z`))
    const summary = brokerInventory(page).getByRole("region", {
      name: "Broker summary",
    })
    const status = statusLine(page)
    // The first row below the pinned Top 5 lines.
    const firstUnpinned = async () =>
      (await summaryOrder(page)).find(
        (code) => code !== undefined && !TOP_3M.includes(code)
      )
    // Nothing plotted would leave the newest day at the canvas's edge,
    // where `dayX` can't probe around it; the Top 5 lines stay plotted.
    await page.goto(`${DASHBOARD}/stocks/BBCA?range=1Y`)
    // Over 1Y, MG bought until the last 10 days and leads the unpinned rows;
    // NI sold until then.
    await expect.poll(firstUnpinned).toBe("MG")
    await expect(summaryRow(page, "NI")).toContainText("1,900")
    let [start, end, mid] = [0, 0, 0]
    const y = async () => hoverY(await chartArea(page))
    await expect(async () => {
      // Measured each try, as the page hydrates.
      ;[start, mid, end] = [
        await dayX(page, days, from ?? ""),
        await dayX(page, days, inside ?? ""),
        await dayX(page, days, to ?? ""),
      ]
      await page.mouse.move(start, await y())
      await page.mouse.down()
      await page.mouse.move(end, await y(), { steps: 8 })
      await page.mouse.up()
      await expect(page).toHaveURL(
        new RegExp(`[?&]selFrom=${from}&selTo=${to}`),
        { timeout: 1000 }
      )
    }).toPass()
    // Letting go never pins a day.
    await expect(copyLine(page, /^Pinned day:/)).toHaveCount(0)
    await page.mouse.move(1, 1)
    // The selection's span: its first open, highest high, lowest low and
    // last close, its change and its volume, with Clear.
    await expect(status).toHaveText(
      /^Selection.+10 days\s*O 9,000\s*H 9,900\s*L 9,000\s*C 9,900.+10\.00%.+Vol [\d,]+\s*Clear$/
    )
    // The summary's heading names the selected days, and its rows cover
    // them: NI bought 500 a day, and leads the unpinned rows.
    await expect(summary).toContainText(`${named(from)} – ${named(to)}`)
    await expect.poll(firstUnpinned).toBe("NI")
    await expect(summaryRow(page, "NI")).toContainText("+5,000")
    // Each sparkline shades the selection.
    await expect(summaryRow(page, "NI").locator("svg rect")).toHaveCount(1)
    // A day hovered inside it wins, and moving off returns to the selection.
    await page.mouse.move(mid, await y())
    await expect(status).toHaveText(/^Hovered/)
    await expect.poll(() => markedDay(page)).toBe(inside)
    await expect(summaryRow(page, "NI")).toContainText("+500")
    await page.mouse.move(1, 1)
    await expect(status).toHaveText(/^Selection/)
    await expect(summaryRow(page, "NI")).toContainText("+5,000")
    // Escape clears a pinned day first, then the selection.
    await page.mouse.click(mid, await y())
    await expect(copyLine(page, /day:/)).toHaveText(/^Pinned day:/)
    await page.mouse.move(1, 1)
    await expect(status).toHaveText(/^Pinned/)
    await page.keyboard.press("Escape")
    await expect(status).toHaveText(/^Selection/)
    await expect(page).toHaveURL(new RegExp(`[?&]selFrom=${from}`))
    await page.keyboard.press("Escape")
    await expect(status).toHaveText(/^Range/)
    await expect(page).not.toHaveURL(/selFrom/)
    await expect.poll(firstUnpinned).toBe("MG")
    await expect(summaryRow(page, "NI").locator("svg rect")).toHaveCount(0)
  })

  test("the Broker summary's segments and counts follow the selection", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const gap = tradingDaysBeforeToday(80)[55]
    // A selection of the gap day alone: nobody traded in it.
    await page.goto(
      `${DASHBOARD}/stocks/BBCA?range=1Y&brokers=&selFrom=${gap}&selTo=${gap}`
    )
    await expect(statusLine(page)).toHaveText(/^Selection.+1 day\s*No candle/)
    await expect
      .poll(() => segmentCounts(page))
      .toStrictEqual(["Buyers 0", "Sellers 0", "All 12"])
    await expect(summaryRow(page, "YP").locator("td").nth(1)).toHaveText("–")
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
    await expect(statusLine(page)).toContainText(/Range.+\d+ days/)
  })

  // Here, last, because a built day is one for every stock: these cases' days
  // would start the charts above months before their own.
  test.describe("the Insider tab's inferred brokers", () => {
    test.use({
      storageState: MEMBER.storageState,
      viewport: INSIDER_TABLE_VIEWPORT,
    })

    const FAST = { timeout: 2000 }
    // For a control disabled until the page hydrates, which a browser's first
    // stock page can take over 5 s to do.
    const HYDRATED = { timeout: 20_000 }
    const seed = () => {
      seedBuiltDays([
        // A month and more either side, so no broker's link is cut.
        "2026-04-28",
        "2026-05-29",
        "2026-06-02",
        "2026-06-03",
        "2026-06-04",
        "2026-06-05",
        "2026-07-06",
      ])
      seedKseiLines([
        {
          day: "2026-06-04",
          stock: "E2IB",
          name: "DANA LESTARI",
          holderKey: "DANA LESTARI",
          move: "up",
          change: 1_500_000,
          stake: [600, 650],
          custodians: ["MANDIRI SEKURITAS", "PT BANK CONTOH"],
        },
        // Both days together through two brokers, neither day alone.
        ...(
          [
            ["2026-06-04", 1_400_000, "MANDIRI SEKURITAS"],
            ["2026-06-05", 1_600_000, "BCA SEKURITAS"],
          ] as const
        ).map(([day, change, custodian]) => ({
          day,
          stock: "E2IB",
          name: "EKO PRASETYO",
          holderKey: "EKO PRASETYO",
          move: "up" as const,
          change,
          stake: [600, 650] as const,
          custodians: [custodian],
        })),
      ])
    }

    // Seeded and opened until the matches show: tests on other workers replace
    // KSEI's lines as they seed or parse their own.
    const open = (page: Page) =>
      expect(async () => {
        seed()
        await page.goto(`${DASHBOARD}/stocks/E2IB?tab=ownership-changes`)
        const brokers = (name: string) =>
          insiderRow(page, name).getByRole("cell").nth(5)
        for (const [name, text] of [
          ["Budi Santoso", "~PD~YP2 of 5 days"],
          ["Dana Lestari", "CCCustodian~AK2 of 3 days"],
          ["Eko Prasetyo", "SQCC"],
          ["Sari Wijaya", "Several possible"],
          ["Agus Halim", "No match"],
          ["Rina Kusuma", "No broker data"],
          ["Joko Susilo", "Not matched yet"],
          ["Maya Putri", "None named"],
        ] as const)
          await expect(brokers(name)).toHaveText(text, { timeout: 2000 })
      }).toPass()

    test.beforeAll(() => {
      seedOwnershipChanges([BROKER_CHANGE])
      seedInferredBrokers(BROKER_CHANGE, BROKER_MATCHES)
    })

    test("a row names its inferred brokers with a ~ and its reported ones plain, or says why it names none, each with a tooltip by hover and by keyboard", async ({
      page,
    }) => {
      await open(page)
      const row = insiderRow(page, "Budi Santoso")
      const tooltip = (text: string) =>
        page.getByRole("tooltip").filter({ hasText: text })
      const toggle = row.getByRole("button", { name: /^5 transactions/ })
      await expect(toggle).toBeEnabled(HYDRATED)
      await row.getByRole("link", { name: "~PD" }).hover()
      await expect(tooltip("Matched from running trades")).toContainText(
        "It can be wrong."
      )
      await expect(tooltip("Matched from running trades")).toContainText(
        "Filed for 3 Jun 2026, matched on 29 May 2026"
      )
      await toggle.click()
      const list = insiderTable(page).getByRole("group", {
        name: "Transactions of Budi Santoso, 12 Jun 2026",
      })
      const each = list.getByRole("row").filter({ has: page.locator("td") })
      for (const [index, text] of [
        "~YP",
        "~PD",
        "Several possible",
        "Not matched yet",
        "No broker data",
      ].entries())
        await expect(each.nth(index).getByRole("cell").nth(4)).toHaveText(text)
      // By the Tab key alone, from the lots before it.
      await each.nth(2).getByRole("button", { name: "10,000" }).focus()
      await page.keyboard.press("Tab")
      await expect(
        each.nth(2).getByRole("button", { name: "Several possible" })
      ).toBeFocused()
      await expect(tooltip("don't point to one broker alone")).toBeVisible()
    })

    test("a broker code opens Broker inventory with it plotted, a month either side of the day it was matched on, from a row by keyboard and from a transaction, a custodian nothing", async ({
      page,
    }) => {
      const opened = async (broker: string, from: string, to: string) => {
        await expect(page).toHaveURL(
          `${DASHBOARD}/stocks/E2IB?from=${from}&to=${to}&brokers=${broker}`
        )
        await expect(
          page.getByRole("tab", { name: "Broker inventory" })
        ).toHaveAttribute("aria-selected", "true")
        await expect(
          page
            .getByRole("list", { name: "Plotted brokers" })
            .getByRole("button", { name: /^Remove/ })
        ).toHaveAccessibleName(`Remove ${broker}`)
        await expect(page.getByLabel("From", { exact: true })).toHaveValue(from)
        await expect(page.getByLabel("To", { exact: true })).toHaveValue(to)
      }
      await open(page)
      const budi = insiderRow(page, "Budi Santoso")
      const toggle = budi.getByRole("button", { name: /^5 transactions/ })
      await expect(toggle).toBeEnabled(HYDRATED)
      // Filed for 3 June and matched on 29 May.
      await toggle.focus()
      await page.keyboard.press("Tab")
      await expect(
        budi.getByRole("link", {
          name: "~PD in Broker inventory, 29 Apr 2026 to 29 Jun 2026",
        })
      ).toBeFocused()
      await page.keyboard.press("Enter")
      await opened("PD", "2026-04-29", "2026-06-29")

      await open(page)
      const dana = insiderRow(page, "Dana Lestari")
      await expect(dana.getByRole("cell").nth(5).getByRole("link")).toHaveText([
        "CC",
        "~AK",
      ])
      const list = dana.getByRole("button", { name: /^3 transactions/ })
      await expect(list).toBeEnabled(HYDRATED)
      await list.click()
      await insiderTable(page)
        .getByRole("group", {
          name: "Transactions of Dana Lestari, 12 Jun 2026",
        })
        .getByRole("link", { name: "CC in Broker inventory" })
        .click()
      await opened("CC", "2026-05-02", "2026-07-02")
    })

    test("an inferred broker on a transaction opens its trades by keyboard, read only then, and a load that failed is tried again", async ({
      page,
    }) => {
      await open(page)
      let reads = 0
      let fail = true
      const isRead = (url: URL) =>
        Buffer.from(url.pathname.replace("/_serverFn/", ""), "base64url")
          .toString()
          .includes("brokerTradesFn")
      await page.route(isRead, async (route) => {
        reads++
        await (fail ? route.abort() : route.continue())
      })
      const toggle = insiderRow(page, "Budi Santoso").getByRole("button", {
        name: /^5 transactions/,
      })
      await expect(toggle).toBeEnabled(HYDRATED)
      await toggle.click()
      const table = insiderTable(page)
      // None beside a reason, and one for each inferred broker.
      await expect(
        table.getByRole("button", { name: /^Trades behind/ })
      ).toHaveCount(2)
      // The next stop after the code.
      await table
        .getByRole("group", { name: /^Transactions of Budi Santoso/ })
        .getByRole("link", { name: "~YP in Broker inventory" })
        .focus()
      await page.keyboard.press("Tab")
      const opener = table.getByRole("button", {
        name: "Trades behind ~YP, buys of 2 Jun 2026",
      })
      await expect(opener).toBeFocused()
      expect(reads).toBe(0)
      await page.keyboard.press("Enter")
      const dialog = page.getByRole("dialog", { name: "Trades behind ~YP" })
      await expect(dialog.getByRole("alert")).toContainText(
        "The trades didn't load."
      )
      fail = false
      await dialog.getByRole("button", { name: "Try again" }).press("Enter")
      await expect(dialog).toContainText(
        "The ownership change covers 10,000 of the 12,750 lots YP bought at the filed prices."
      )
      await expect(dialog).toContainText("may be for YP's other clients")
      const lines = dialog.locator("tbody tr")
      await expect(lines).toHaveCount(MANY_TRADES)
      await expect(lines.first()).toHaveText("09:00:0050025")
      await expect(lines.last()).toHaveText("11:49:4050025")
      await page.keyboard.press("Escape")
      await expect(dialog).toBeHidden()
      await expect(opener).toBeFocused()
      // An exact fit on another day, with lots whose trades weren't kept.
      await table
        .getByRole("button", { name: "Trades behind ~PD, buys of 3 Jun 2026" })
        .click()
      const other = page.getByRole("dialog", { name: "Trades behind ~PD" })
      await expect(other).toContainText(
        "Buys of 29 May 2026, two trading days before the 3 Jun 2026 filed"
      )
      await expect(other).toContainText(
        "The ownership change covers all 30,000 lots PD bought that day."
      )
      await expect(other).toContainText("500 of those lots are not listed")
      await expect(other.locator("tbody tr")).toHaveText([
        "09:00:0749812,000",
        "—5002,500",
        "10:15:0050215,000",
      ])
      await other.getByRole("button", { name: "Close" }).click()
      // A reported broker opens none: the first day's are KSEI's.
      await insiderRow(page, "Dana Lestari")
        .getByRole("button", { name: /^3 transactions/ })
        .click()
      const reported = table
        .getByRole("group", { name: /^Transactions of Dana Lestari/ })
        .getByRole("row")
        .filter({ hasText: "Custodian" })
      await expect(reported).toHaveCount(1)
      await expect(
        reported.getByRole("button", { name: /^Trades behind/ })
      ).toHaveCount(0)
    })

    for (const width of [390, 1280, 1366, 5120])
      test(`the trades fit a ${width} px screen`, async ({ page }) => {
        await open(page)
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
        await page
          .getByRole("button", { name: /^5 transactions of Budi Santoso/ })
          .click()
        await page.getByRole("button", { name: /^Trades behind ~YP/ }).click()
        const dialog = page.getByRole("dialog", { name: "Trades behind ~YP" })
        await expect(dialog.locator("tbody tr")).toHaveCount(MANY_TRADES)
        const fits = () =>
          dialog.evaluate((each) => {
            const { left, right, top, bottom } = each.getBoundingClientRect()
            return {
              inside:
                left >= 0 &&
                right <= window.innerWidth &&
                top >= 0 &&
                bottom <= window.innerHeight,
              sideways: each.scrollWidth > each.clientWidth,
              page:
                document.documentElement.scrollWidth >
                document.documentElement.clientWidth,
            }
          })
        expect(await fits()).toEqual({
          inside: true,
          sideways: false,
          page: false,
        })
        // Its close button stays while it scrolls.
        await dialog.locator("tbody tr").last().scrollIntoViewIfNeeded()
        await dialog.getByRole("button", { name: "Close" }).click()
        await expect(dialog).toBeHidden()
        await page.getByRole("button", { name: /^Trades behind ~PD/ }).click()
        const other = page.getByRole("dialog", { name: "Trades behind ~PD" })
        await expect(other.locator("tbody tr")).toHaveCount(3)
      })

    test("filters to a broker found for the stock, reported or inferred, in the URL and kept on reload, shown as a chip that clears it", async ({
      page,
    }) => {
      const rows = insiderTable(page).getByRole("row")
      const select = page.getByRole("combobox", { name: "Broker" })
      const options = page.getByRole("option")
      const clear = page.getByRole("button", { name: "Clear broker filter" })
      const chosen = async (code: string) => {
        await expect(page).toHaveURL(
          new RegExp(`\\?tab=ownership-changes&broker=${code}$`),
          FAST
        )
        await expect(page.getByText(`Broker: ${code}`)).toBeVisible(FAST)
      }
      const pick = async (name: string) => {
        await select.click(FAST)
        await options.filter({ hasText: name }).click(FAST)
      }
      // Each pick reads the tab again, so it is seeded again, but the page isn't
      // loaded again: it hydrates once, however long that takes. A try starts
      // from no broker, so its picks read what it seeded.
      await open(page)
      await expect(select).toBeEnabled(HYDRATED)
      await expect(async () => {
        seed()
        await select.click(FAST)
        await expect(options).toHaveText(
          ["All brokers", "AK", "CC", "PD", "SQ", "YP"],
          FAST
        )
        await options.filter({ hasText: "All brokers" }).click(FAST)
        await pick("YP")
        await chosen("YP")
        // KSEI's record overrides Dana Lestari's YP.
        await expect(rows).toHaveCount(2, FAST)
        await expect(rows.nth(1)).toContainText("Budi Santoso", FAST)
        await expect(rows.nth(1)).toContainText("~PD~YP2 of 5 days", FAST)
        await pick("CC")
        await chosen("CC")
        await expect(rows).toHaveCount(3, FAST)
        await expect(rows.nth(1)).toContainText(
          "CCCustodian~AK2 of 3 days",
          FAST
        )
        await expect(rows.nth(2)).toContainText("Eko Prasetyo", FAST)
      }).toPass()

      await expect(async () => {
        seed()
        await page.reload()
        await expect(rows).toHaveCount(3, FAST)
      }).toPass()
      await chosen("CC")
      await expect(clear).toBeEnabled(HYDRATED)
      await expect(async () => {
        seed()
        if (await clear.isVisible()) await clear.click(FAST)
        else {
          await pick("YP")
          await clear.click(FAST)
        }
        await expect(page).toHaveURL(
          /\/stocks\/E2IB\?tab=ownership-changes$/,
          FAST
        )
        await expect(rows).toHaveCount(9, FAST)
        await expect(page.getByText("Broker: ")).toHaveCount(0, FAST)
      }).toPass()

      await page.goto(
        `${DASHBOARD}/stocks/E2IB?tab=ownership-changes&source=ksei&broker=PD`
      )
      await expect(
        page.getByText("No KSEI move matches these filters")
      ).toBeVisible()
      for (const width of [390, 1280, 1366, 5120]) {
        await page.setViewportSize({ width, height: 900 })
        await expect(clear).toBeInViewport()
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth
          )
        ).toBe(true)
      }
      await page.getByRole("button", { name: "Clear filters" }).click()
      await expect(page).toHaveURL(/\/stocks\/E2IB\?tab=ownership-changes$/)
      await expect(rows).toHaveCount(9)
    })

    test("a phone's card shows the same", async ({ page }) => {
      await open(page)
      await page.setViewportSize({ width: 390, height: 844 })
      const card = (name: string) =>
        page
          .getByRole("list", { name: "Ownership changes" })
          .getByRole("listitem")
          .filter({ hasText: name })
      await expect(card("Budi Santoso")).toContainText(
        "Brokers~PD~YP2 of 5 days"
      )
      await expect(card("Dana Lestari")).toContainText(
        "BrokersCCCustodian~AK2 of 3 days"
      )
      await expect(card("Agus Halim")).toContainText("BrokersNo match")
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth
        )
      ).toBe(true)
    })
  })
})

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

const insiderTable = (page: Page) =>
  page.getByRole("table", { name: "ownership changes and KSEI moves" })

const insiderRow = (page: Page, name: string) =>
  insiderTable(page).getByRole("row").filter({ hasText: name })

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
