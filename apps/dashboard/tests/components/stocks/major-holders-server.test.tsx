import { StockCode } from "@workspace/relay"
import { expect, test } from "vitest"

import { Month } from "@/domain/holdings"
import { MajorHolders } from "@/components/stocks/major-holders"
import type {
  Above1Holder,
  MajorHoldersMonth,
} from "@/server/holdings/stock-page"

import { renderAt } from "../../support/render-at"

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

// In Node, as the page's server render runs: under happy-dom ui-sdk sees a
// document and renders portals, which a server render refuses.
test("the Major holders table server-renders as many rows as fit 6,000 month cells", async () => {
  // 100 months of 2 holders no other month has: 200 rows of 100 cells.
  const months = Array.from({ length: 100 }, (_, at) =>
    month(new Date(Date.UTC(2020, at, 28)).toISOString().slice(0, 10), [
      holder(`A${at}`, [row(`ALPHA ${at}`, 300, 300)]),
      holder(`B${at}`, [row(`BETA ${at}`, 200, 200)]),
    ])
  )
  const html = await renderAt("/stocks/AADI", () => (
    <MajorHolders
      code={StockCode.make("AADI")}
      months={months}
      holdingsMonth={Month.make("2028-04")}
      pick={{ months: [], onMonth: () => {} }}
    />
  ))
  const table = /<table aria-label="Major holders"[\s\S]*?<\/table>/.exec(html)
  expect(
    table?.[0].match(/<tbody[\s\S]*<\/tbody>/)?.[0].split("<tr").length
  ).toBe(61)
  expect(html).toContain("ALPHA 99")
})
