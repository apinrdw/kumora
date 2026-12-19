// @vitest-environment happy-dom
import { StockCode } from "@workspace/relay"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, describe, expect, test } from "vitest"

import { Month } from "@/domain/holdings"
import { MajorHolders } from "@/components/stocks/major-holders"
import type {
  Above1Holder,
  MajorHoldersMonth,
} from "@/server/holdings/stock-page"

import { mountAt } from "../../support/render-at"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

type Row = Above1Holder["rows"][number]

const row = (name: string, total: number, hundredths: number): Row => ({
  name,
  classification: "corporate",
  type: "CP",
  origin: "local",
  domicile: "INDONESIA",
  controller: undefined,
  total,
  percentageHundredths: hundredths,
})

const holder = (key: string, rows: ReadonlyArray<Row>): Above1Holder => {
  const total = rows.reduce((sum, each) => sum + each.total, 0)
  return {
    key,
    scripless: total,
    scrip: 0,
    total,
    percentageHundredths: rows.reduce(
      (sum, each) => sum + each.percentageHundredths,
      0
    ),
    rows,
  }
}

const month = (
  dataDate: string,
  holders: ReadonlyArray<Above1Holder>
): MajorHoldersMonth => ({ dataDate, holders })

// Jul has no rows for the stock. Aug: Adaro 41%, Gamma 2%, Delta 1.5%.
// Sep: Adaro up, Gamma off, Delta down, Paraga new on two rows. Oct: Adaro
// the same, Gamma back, Delta off, Paraga up.
const MONTHS = [
  month("2026-07-31", []),
  month("2026-08-31", [
    holder("ADARO", [row("ADARO STRATEGIC INVESTMENTS", 3_200, 4100)]),
    holder("GAMMA", [row("GAMMA CAPITAL", 200, 200)]),
    holder("DELTA", [row("DELTA FUND", 150, 150)]),
  ]),
  month("2026-09-30", [
    holder("DELTA", [row("DELTA FUND", 120, 120)]),
    holder("ADARO", [row("ADARO STRATEGIC INVESTMENTS", 3_210, 4110)]),
    holder("PARAGA", [
      row("PARAGA ARTAMIDA, PT", 100, 130),
      row("PT PARAGA ARTAMIDA", 300, 390),
    ]),
  ]),
  month("2026-10-30", [
    holder("ADARO", [row("ADARO STRATEGIC INVESTMENTS", 3_210, 4110)]),
    holder("PARAGA", [row("PT PARAGA ARTAMIDA", 450, 600)]),
    holder("GAMMA", [row("GAMMA CAPITAL", 250, 250)]),
  ]),
]

const container = document.createElement("div")
document.body.append(container)
const root = createRoot(container)
afterEach(() => act(() => root.render(null)))

// Every report month of MONTHS a Holdings month.
const EVERY = ["2026-07", "2026-08", "2026-09", "2026-10"].map((each) =>
  Month.make(each)
)

const panel = (
  months: ReadonlyArray<MajorHoldersMonth>,
  holdingsMonth: string,
  onMonth: (month: string) => void,
  holdingsMonths: ReadonlyArray<Month>
) => (
  <MajorHolders
    code={StockCode.make("AADI")}
    months={months}
    holdingsMonth={Month.make(holdingsMonth)}
    pick={{ months: holdingsMonths, onMonth }}
  />
)

const render = (
  holdingsMonth: string,
  months: ReadonlyArray<MajorHoldersMonth> = MONTHS,
  onMonth: (month: string) => void = () => {},
  holdingsMonths: ReadonlyArray<Month> = EVERY
) =>
  mountAt(root, "/stocks/AADI", () =>
    panel(months, holdingsMonth, onMonth, holdingsMonths)
  )

const table = (within: ParentNode = container) =>
  within.querySelector('table[aria-label="Major holders"]')

const header = () =>
  [...(table()?.querySelectorAll("thead th[data-month]") ?? [])].map(
    (th) => th.textContent
  )

// Each row's holder name, then its month cells.
const rows = (within: ParentNode = container) =>
  [...(table(within)?.querySelectorAll("tbody tr") ?? [])].map((tr) => [
    tr.querySelector("[data-holder-name]")?.textContent,
    ...[...tr.querySelectorAll("td[data-month]")].map(
      (cell) => cell.textContent
    ),
  ])

describe("the Major holders table's month columns", () => {
  test("give each holder of any month its summed % in every month", async () => {
    await render("2026-10")
    expect(header()).toEqual(["Jul 26", "Aug 26", "Sep 26", "Oct 26"])
    expect(rows()).toEqual([
      ["ADARO STRATEGIC INVESTMENTS", "·", "41.00", "41.10▲", "41.10"],
      ["PT PARAGA ARTAMIDA", "·", "·", "5.20", "6.00▲"],
      ["GAMMA CAPITAL", "·", "2.00", "·", "2.50•"],
      ["DELTA FUND", "·", "1.50", "1.20▼", "·"],
    ])
  })
  test("marks a holder back on the list with a small dot, not one listed for the first time", async () => {
    await render("2026-10")
    const marks = [
      ...(table()?.querySelectorAll("tbody td[data-month] span") ?? []),
    ].map((mark) => [mark.textContent, mark.getAttribute("title")])
    expect(marks).toContainEqual(["•", "New, back after a month not listed"])
    expect(marks.filter(([text]) => text === "•")).toHaveLength(1)
  })
  test("renders every row once hydrated, past the server's 60 of 100 months", async () => {
    // 100 months, the newest 61 each with a holder no other month has.
    const months = Array.from({ length: 100 }, (_, at) =>
      month(
        new Date(Date.UTC(2020, at, 28)).toISOString().slice(0, 10),
        at < 39 ? [] : [holder(`A${at}`, [row(`ALPHA ${at}`, 300, 300)])]
      )
    )
    await render("2028-04", months)
    expect(rows()[0]?.[0]).toBe("ALPHA 99")
    expect(rows()).toHaveLength(61)
  })
  test("shades every cell the lightest when every holder holds 0%", async () => {
    await render("2026-10", [
      month("2026-10-30", [holder("ZERO", [row("ZERO", 1, 0)])]),
    ])
    const cell = table()?.querySelector<HTMLElement>("tbody td[data-month]")
    expect(cell?.style.getPropertyValue("--shade")).toBe("8%")
  })
  test("outline the shown month, and list a holder listed only later last, greyed, from its first month", async () => {
    await render("2026-08")
    expect(
      table()?.querySelector('thead th[aria-current="true"]')?.textContent
    ).toBe("Aug 26")
    expect(rows().map(([name, ...cells]) => [name, cells[1]])).toEqual([
      ["ADARO STRATEGIC INVESTMENTS", "41.00"],
      ["GAMMA CAPITAL", "2.00"],
      ["DELTA FUND", "1.50"],
      ["PT PARAGA ARTAMIDA", "·"],
    ])
    const later = table()?.querySelector("tbody tr[data-later]")
    expect(later?.textContent).toContain(
      "PT PARAGA ARTAMIDAFirst listed Sep 2026"
    )
    // Only the Aug column is outlined, one cell per row.
    const outlined = [...(table()?.querySelectorAll("tbody tr") ?? [])].map(
      (tr) =>
        [...tr.querySelectorAll("td[data-month]")].findIndex((cell) =>
          cell.hasAttribute("data-selected")
        )
    )
    expect(outlined).toEqual([1, 1, 1, 1])
  })
  test("set the Holdings month from a month's header", async () => {
    const picked: Array<string> = []
    await render("2026-10", MONTHS, (picks) => picked.push(picks))
    for (const button of table()?.querySelectorAll<HTMLButtonElement>(
      "thead th[data-month] button"
    ) ?? [])
      await act<void>(() => button.click())
    expect(picked).toEqual(["2026-07", "2026-08", "2026-09", "2026-10"])
  })
  test("offer only the Holdings months: another month's header is plain text", async () => {
    // Jul has no rows for the stock, so no report makes it a Holdings month.
    const picked: Array<string> = []
    await render(
      "2026-10",
      MONTHS,
      (picks) => picked.push(picks),
      EVERY.slice(1)
    )
    const jul = table()?.querySelector<HTMLElement>(
      'thead th[data-month="2026-07-31"]'
    )
    expect(jul?.textContent).toBe("Jul 26")
    expect(jul?.querySelector("button, [tabindex]")).toBeNull()
    expect(jul?.outerHTML).not.toContain("cursor-pointer")
    await act<void>(() => jul?.click())
    for (const button of table()?.querySelectorAll<HTMLButtonElement>(
      "thead th[data-month] button"
    ) ?? [])
      await act<void>(() => button.click())
    expect(picked).toEqual(["2026-08", "2026-09", "2026-10"])
  })
})
