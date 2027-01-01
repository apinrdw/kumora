import type { Locator, Page } from "@playwright/test"

import { expect, test } from "../support/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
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
import {
  seedClassificationMonths,
  seedInferredBrokers,
  seedKseiLines,
  seedOwnershipChanges,
  type SeededBrokerMatch,
  type SeededInsiderChange,
} from "../support/holdings"
import {
  BBCA,
  MONTHS,
  holder,
  serverCalls,
  brokerInventory,
  lensPick,
  INSIDER_TABLE_VIEWPORT,
  insiderTable,
  insiderRow,
} from "../support/stocks"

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
// SPMA over the same days: 222 until a 100:30 stock dividend's ex-date on day
// 8, then 171, IDX's own previous close for it. YP buys 1,000 lots a day.
const BONUS_DAYS: ReadonlyArray<SeededDay> = ACTION_DAYS.map((day, index) => ({
  day,
  price: index < 8 ? 222 : 171,
  flows: [
    { broker: "YP", investorType: "D", buyLots: 1_000, sellLots: 0 },
    { broker: "AK", investorType: "F", buyLots: 0, sellLots: 1_000 },
  ],
}))
const SPMA_ACTIONS: ReadonlyArray<SeededCorporateAction> = [
  {
    code: "SPMA",
    kind: "bonus",
    exDate: SPLIT_EX,
    paidOn: ACTION_DAYS[18] ?? "",
    oldShares: 100,
    newShares: 30,
    status: "applied",
    factor: 100 / 130,
  },
]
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

// The config's broker-inventory project runs this file, its one worker a test at
// a time: the last cases build days the charts before them must not show. No
// mode ties the tests together, so CI's shards can split them.
// Decision: tests, not files, run in parallel; a sequence is one group or has one worker
// (apps/e2e/docs/adr/0002-tests-not-files-are-the-unit-of-parallelism.md)
test.describe("the Broker inventory tab", () => {
  test.beforeAll(() => {
    seedBrokerTotals({
      BBCA: BROKER_DAYS,
      WBSA: SPLIT_DAYS,
      RMKE: CORPORATE_ACTION_DAYS,
      SPMA: BONUS_DAYS,
    })
    seedCorporateActions([...RMKE_ACTIONS, ...SPMA_ACTIONS])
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

  test("adjusts every day before a stock dividend from its ex-date, so the chart has no drop", async ({
    page,
  }) => {
    await page.goto(`${DASHBOARD}/stocks/SPMA`)
    const exDates = textCopy(page).getByRole("list", { name: "Ex-dates" })
    await expect(exDates.getByRole("listitem")).toHaveText([/Bonus 100:30$/])
    await expect(exDates.locator("time")).toHaveAttribute("datetime", SPLIT_EX)
    const candle = (day: string) =>
      textCopy(page)
        .getByRole("list", { name: "Candles" })
        .getByRole("listitem")
        .filter({ has: page.locator(`a[href$="day=${day}"]`) })
    // 222 × 100 ÷ 130, and 171 as traded since.
    await expect(candle(ACTION_DAYS[7] ?? "")).toHaveText(/C 170\.77$/)
    await expect(candle(SPLIT_EX)).toHaveText(/C 171$/)
    // 8 days of 1,300 of today's lots, and 12 of 1,000.
    await expect.poll(() => plottedLines(page)).toContainEqual("YP [D] +22,400")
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
    await expect(quote).toContainText(/^9,900\s*▲ 10\.00% up\s*over 3M/)
    await expect(quote).toContainText("RECORDED")
    // Until the page hydrates, a click does nothing.
    await expect(async () => {
      await rangePreset(page, "1Y").click()
      await expect(page).toHaveURL(/[?&]range=1Y/, { timeout: 1000 })
    }).toPass()
    // 1Y reaches the oldest day, which opens at 11,000.
    await expect(quote).toContainText(/^9,900\s*▼ 10\.00% down\s*over 1Y/)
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
