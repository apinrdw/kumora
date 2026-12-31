// What the Stock page's specs share, tests/stocks-*.spec.ts.
import type { Page } from "@playwright/test"

export const BBCA = "BANK CENTRAL ASIA Tbk"
export const WBSA = "BSA LOGISTICS INDONESIA Tbk"
export const BBRI = "BANK RAKYAT INDONESIA (PERSERO) Tbk"
// An issuer name with "bb" in it, under a code that doesn't start with BB.
const HOBI = "HOBBY NUSANTARA Tbk"

// The classification months. Mar and May 2026 don't split local and foreign;
// Sep and Oct do. WBSA lists in May.
export const MONTHS = {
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

export const panel = (page: Page) =>
  page.getByRole("region", { name: "Shareholders composition" })

export const holder = (page: Page, label: string) =>
  panel(page)
    .getByRole("list", { name: "Holders" })
    .getByRole("listitem")
    .filter({ hasText: label })

// The server functions the page calls from here on, by name: a dev server's
// function id is its file and export, base64url-encoded.
export const serverCalls = (page: Page) => {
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

export const brokerInventory = (page: Page) =>
  page.getByRole("region", { name: "Broker inventory" })

export const lensPick = (page: Page, group: string, label: string) =>
  brokerInventory(page)
    .getByRole("group", { name: group })
    .getByRole("button", { name: label, exact: true })

// Wide enough for the Insider tab's table: the default 1280 px shows cards.
export const INSIDER_TABLE_VIEWPORT = { width: 1440, height: 900 }

export const insiderTable = (page: Page) =>
  page.getByRole("table", { name: "ownership changes and KSEI moves" })

export const insiderRow = (page: Page, name: string) =>
  insiderTable(page).getByRole("row").filter({ hasText: name })
