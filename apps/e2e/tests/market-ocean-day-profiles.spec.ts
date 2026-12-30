// The day profiles beside Market Ocean's candles (spec apinrdw/kumora#1210):
// the Volume, Delta and TPO columns on a live day and at a recorded day's
// cursor, level with the prices however the chart is moved. An index never has
// them; a phone or a plot under 480 px has only those the viewer turns on. With
// them, the day's POC and value area, on the columns and in the header line,
// and a pointed price's band and figures.
import { WibDate, type StockCode } from "@workspace/relay"
import type { Locator, Page } from "@playwright/test"

import { DAY_PROFILES_LOOK } from "../../dashboard/src/lib/day-profiles-look.ts"
import { DASHBOARD, MEMBER } from "../support/accounts"
import {
  MERGE_WINDOW,
  marketNow,
  untilMarketTime,
  wibTime,
} from "../support/clock"
import {
  bandOf,
  crosshairOf,
  profileOf,
  stripOf,
  timeAxisOf,
} from "../support/day-profiles"
import {
  freshCode,
  freshTradeNumbers,
  openIngest,
  wibToday,
} from "../support/ingest"
import { stockbitTradeToday } from "../support/stockbit"
import { untilRecorded } from "../support/recorded-day"
import { expect, test } from "../support/test"

const PAGE = "/market-ocean"
const MINUTE = 60_000
const COLUMNS = "Volume Delta TPO"

test.use({ storageState: MEMBER.storageState })

const candlesOf = (page: Page) => page.locator('[data-chart="candles"]')
const footprintOf = (page: Page) => page.locator('[data-chart="footprint"]')
const headerOf = (page: Page) =>
  page.getByRole("group", { name: "Day profiles" })
const togglesOf = (page: Page) =>
  page.getByRole("group", { name: "Day profile columns" })
const toggleOf = (page: Page, name: "Volume" | "Delta" | "TPO") =>
  togglesOf(page).getByRole("button", { name })
const blocksOf = (page: Page) =>
  page.getByRole("radiogroup", { name: "TPO block length" })
const heightsOf = (page: Page) =>
  Promise.all(
    [candlesOf(page), footprintOf(page)].map(async (chart) =>
      Math.round((await chart.boundingBox())!.height)
    )
  )

// 150 minutes, two trades each, over 500 to 555, but for the last three, up at
// 800. The two trades `one` and `two`, some 50 minutes back, past the opening
// auction, are the day's largest by far.
const MINUTES = 150
const busyDay = (code: StockCode, base: number) => {
  const last = Math.floor(marketNow() / MINUTE) * MINUTE - MINUTE
  const trades = Array.from({ length: MINUTES }, (_, index) => {
    const price =
      index >= MINUTES - 3
        ? 795
        : index === 100
          ? 525
          : index === 104
            ? 540
            : 500 + ((index * 7) % 11) * 5
    const up = index % 2 === 0
    const lots = index === 100 ? 9_000 : index === 104 ? 6_000 : 10 + index
    return [up ? price : price + 5, up ? price + 5 : price].map(
      (each, second) => ({
        seq: base + index * 2 + second + 1,
        time: wibTime(last - (MINUTES - 1 - index) * MINUTE + second * 30_000),
        ticker: code,
        price: each,
        lot: each === price ? lots : 10,
        type: up ? ("BUY" as const) : ("SELL" as const),
      })
    )
  }).flat()
  const sweepOf = (price: number, lots: number) =>
    String(trades.find((t) => t.price === price && t.lot === lots)!.seq)
  // Each price's figures, as the columns should count them: a trade of the
  // opening auction has no side, one before 09:00 is in no period, and the
  // market clock is in session 1, so every later one is in a half hour of it.
  const sided = trades.filter(({ time }) => time < "08:45" || time >= "09:00")
  const inSession = trades.filter(({ time }) => time >= "09:00")
  const halfHour = (time: string) =>
    `${time.slice(0, 2)}:${time.slice(3, 5) < "30" ? "00" : "30"}`
  const byPrice = (
    counted: typeof trades,
    figure: (at: typeof trades) => number
  ) =>
    [...new Set(trades.map(({ price }) => price))]
      .sort((a, b) => a - b)
      .map(
        (price) =>
          [
            price,
            figure(counted.filter((trade) => trade.price === price)),
          ] as const
      )
  return {
    deltas: byPrice(sided, (at) =>
      at.reduce((sum, { lot, type }) => sum + (type === "BUY" ? lot : -lot), 0)
    ),
    blocks: byPrice(
      inSession,
      (at) => new Set(at.map(({ time }) => halfHour(time))).size
    ),
    frames: trades.map((trade) => stockbitTradeToday(trade)),
    lots: trades.reduce((sum, trade) => sum + trade.lot, 0),
    one: sweepOf(525, 9_000),
    two: sweepOf(540, 6_000),
  }
}

const openBusyDay = async (page: Page, prefix: string) => {
  const relay = await openIngest()
  const code = freshCode(prefix)
  const base = freshTradeNumbers()
  const day = busyDay(code, base)
  await relay.sendStockbit(day.frames)
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
  await expect(page.getByRole("region", { name: "Footprint" })).toContainText(
    `Footprint minutes: ${MINUTES}`
  )
  const candles = candlesOf(page)
  // The largest sweeps only: the log draws just the rows in its sight.
  await page
    .getByRole("region", { name: "Chart" })
    .getByRole("button", { name: "1%", exact: true })
    .click()
  await candles.scrollIntoViewIfNeeded()
  // The scroll can bring the candles under the pointer, which points at a price.
  await page.mouse.move(0, 0)
  await expect(candles).toHaveAttribute("data-strip-columns", COLUMNS)
  return { ...day, relay, code, base, candles }
}

// A chart's visible range, as the pair marks it.
const rangeOf = async (chart: Locator) => ({
  from: Number(await chart.getAttribute("data-from")),
  to: Number(await chart.getAttribute("data-to")),
})

// The minute at the columns' left edge, as a place among the day's bars.
const edgeOf = async (candles: Locator) => {
  const { plot, strip } = await stripOf(candles)
  const { from, to } = await rangeOf(candles)
  return to - ((to - from + 1) * strip) / plot
}

// What `read` answers once two reads in a row agree: no redraw moves it on.
const settled = async <A>(read: () => Promise<A>): Promise<A> => {
  let last: A | undefined
  await expect(async () => {
    const next = await read()
    const same = JSON.stringify(next) === JSON.stringify(last)
    last = next
    expect(same).toBe(true)
  }).toPass({ intervals: [150] })
  return last!
}

const ringOf = async (candles: Locator, id: string) => {
  await expect(candles).toHaveAttribute("data-ringed-sweep", id)
  const at = await settled(() => candles.getAttribute("data-ringed-at"))
  const [x, y] = at!.split(",").map(Number)
  return { x: x!, y: y! }
}

const pick = (page: Page, id: string) =>
  page
    .getByRole("region", { name: "Sweep log" })
    .locator(`[data-sweep-id="${id}"]`)
    .click()

// A mouse drag on the candles by `dx` px. The pointer then leaves the chart: a
// price it rests at has a band over its row, which `stripOf` would misread.
const pan = async (page: Page, chart: Locator, dx: number) => {
  const box = (await chart.boundingBox())!
  const x = box.x + (dx > 0 ? 40 : 40 - dx)
  const y = box.y + box.height * 0.3
  await page.mouse.move(x, y)
  await page.mouse.down()
  // Short steps: the library starts its drag two steps late.
  await page.mouse.move(x + dx, y, { steps: 30 })
  await page.mouse.up()
  await page.mouse.move(0, 0)
}

test("the columns grow with a live day, and stay level with the prices however the chart is moved", async ({
  page,
}) => {
  const { relay, code, base, candles, lots, deltas, blocks, one } =
    await openBusyDay(page, "DV")
  const summed = async () =>
    (await profileOf(candles, "volume")).reduce(
      (sum, [, each]) => sum + each,
      0
    )

  // At rest: the whole day, off-screen minutes and all.
  await expect.poll(summed).toBe(lots)
  const rest = await settled(() => stripOf(candles))
  expect(rest.plot).toBeGreaterThanOrEqual(480)
  const column = Math.round(Math.min(150, Math.max(38, rest.plot * 0.12)))
  expect(rest.strip).toBe(3 * column)
  const { barLeftPx, barRightPx } = DAY_PROFILES_LOOK
  const full = column - barLeftPx - barRightPx
  const heights = await heightsOf(page)
  expect(heights[0]).toBe(heights[1])

  // The picked sweep's ring marks its price, 525, whose bar is the day's
  // longest: that bar, and no other, is level with it.
  await pick(page, one)
  const level = async () => {
    const { y } = await ringOf(candles, one)
    const { bars } = await settled(() => stripOf(candles))
    const longest = bars.reduce((a, b) => (b.length > a.length ? b : a))
    expect(longest.length).toBeGreaterThan(full - 4)
    expect(Math.abs((longest.top + longest.bottom) / 2 - y)).toBeLessThan(1.5)
    return bars
  }
  const picked = await level()
  // 500 to 555, a row each: 800 traded in no minute in sight.
  expect(picked).toHaveLength(12)

  // Delta and TPO have the same rows, each as its figure says: to the side of
  // the day's stronger aggressor, and a block for each half hour.
  expect(await profileOf(candles, "delta")).toEqual(deltas)
  expect(await profileOf(candles, "tpo")).toEqual(blocks)
  const seen = await settled(() => stripOf(candles))
  const near = ({ top, bottom }: { top: number; bottom: number }) =>
    Math.round((top + bottom) / 2)
  expect(seen.blocks.map(near)).toEqual(picked.map(near))
  expect(seen.blocks.map(({ count }) => count)).toEqual(
    blocks.slice(0, 12).map(([, count]) => count)
  )
  // A price whose sides are even has no Delta bar.
  const uneven = deltas.slice(0, 12).map(([, delta]) => delta !== 0)
  expect(seen.deltas.map(near)).toEqual(
    picked.filter((_, index) => uneven[index]).map(near)
  )
  expect(seen.deltas.map(({ length }) => Math.sign(length))).toEqual(
    deltas
      .slice(0, 12)
      .filter((_, index) => uneven[index])
      .map(([, delta]) => Math.sign(delta))
  )
  // Rows outside the value area are dimmed in all three columns alike.
  const dims = picked.map(({ dim }) => dim)
  expect(new Set(dims).size).toBe(2)
  expect(seen.blocks.map(({ dim }) => dim)).toEqual(dims)
  expect(seen.deltas.map(({ dim }) => dim)).toEqual(
    dims.filter((_, index) => uneven[index])
  )
  // The day's largest fills its half.
  expect(
    Math.max(...seen.deltas.map(({ length }) => Math.abs(length)))
  ).toBeGreaterThan(full / 2 - 3)

  await pan(page, candles, 60)
  const panned = await level()
  // The bars keep their lengths through a pan.
  expect(panned.map(({ length }) => length)).toEqual(
    picked.map(({ length }) => length)
  )

  const box = (await candles.boundingBox())!
  const before = await rangeOf(candles)
  await page.mouse.move(box.x + 200, box.y + box.height * 0.3)
  await page.mouse.wheel(0, -300)
  await expect
    .poll(async () => {
      const { from, to } = await rangeOf(candles)
      return to - from
    })
    .toBeLessThan(before.to - before.from - 1)
  await page.mouse.move(0, 0)
  await level()

  // The price axis stretched: taller rows, still level.
  await page.mouse.move(box.x + box.width - 20, box.y + 200)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 20, box.y + 140, { steps: 6 })
  await page.mouse.up()
  const stretched = await level()
  const tallest = (bars: typeof picked) =>
    Math.max(...bars.map(({ top, bottom }) => bottom - top))
  expect(tallest(stretched)).toBeGreaterThan(tallest(picked))

  // Another trade: its price's rows grow.
  const row = async (of: "volume" | "delta") =>
    (await profileOf(candles, of)).find(([price]) => price === 510)![1]
  const [had, net] = [await row("volume"), await row("delta")]
  await relay.sendStockbit([
    stockbitTradeToday({
      seq: base + MINUTES * 2 + 1,
      time: wibTime(marketNow()),
      ticker: code,
      price: 510,
      lot: 777,
      type: "SELL",
    }),
  ])
  await expect.poll(() => row("volume")).toBe(had + 777)
  expect(await row("delta")).toBe(net - 777)
  relay.close()
})

test("panned back, the candles pass out of sight behind the columns, the prices fit those left of them, and they take no click", async ({
  page,
}) => {
  const { relay, candles, one, two } = await openBusyDay(page, "DP")
  const footprint = footprintOf(page)

  // The latest minutes, at 800, show: they squeeze the rest of the rows.
  const rest = await settled(() => stripOf(candles))
  const [candlesAt, footprintAt] = [
    await rangeOf(candles),
    await rangeOf(footprint),
  ]
  // Some 10 bars on, those three are under the strip and out of the fit.
  await pan(page, candles, 72)
  const back = await settled(() => stripOf(candles))
  const rowHeight = (bars: typeof rest.bars) => {
    const row = bars.reduce((a, b) => (b.length > a.length ? b : a))
    return row.bottom - row.top
  }
  expect(rowHeight(back.bars)).toBeGreaterThan(3 * rowHeight(rest.bars))
  expect(back.under).toBeGreaterThan(20)
  expect(back.left).toBeGreaterThan(20)
  expect(back.showing).toBe(0)

  // The footprint chart moved by the same minutes, and moves this one back.
  const moved = async (chart: Locator, from: { from: number }) =>
    (await rangeOf(chart)).from - from.from
  expect(await moved(candles, candlesAt)).toBeLessThan(-8)
  await expect
    .poll(async () =>
      Math.abs(
        (await moved(footprint, footprintAt)) -
          (await moved(candles, candlesAt))
      )
    )
    .toBeLessThan(0.05)
  await footprint.scrollIntoViewIfNeeded()
  const [candlesBack, footprintBack] = [
    await rangeOf(candles),
    await rangeOf(footprint),
  ]
  await pan(page, footprint, 200)
  expect(await moved(footprint, footprintBack)).toBeLessThan(-1)
  await expect
    .poll(async () =>
      Math.abs(
        (await moved(footprint, footprintBack)) -
          (await moved(candles, candlesBack))
      )
    )
    .toBeLessThan(0.05)

  // A picked sweep lands in the middle of the plot left of the columns.
  await pick(page, two)
  const second = await ringOf(candles, two)
  await candles.scrollIntoViewIfNeeded()
  const middle = (rest.plot - rest.strip) / 2
  expect(Math.abs(second.x - middle)).toBeLessThan(8)
  await pick(page, one)
  await ringOf(candles, one)

  // `two`'s bubble is four bars right of `one`'s. Under the columns, a
  // click on it picks no bubble and no minute; left of it, it does.
  const bubble = async () => {
    const { x } = await ringOf(candles, one)
    const { from, to } = await rangeOf(candles)
    return { x: x + (4 * rest.plot) / (to - from + 1), y: second.y }
  }
  await pan(page, candles, rest.plot - rest.strip / 2 - (await bubble()).x)
  const under = await bubble()
  expect(under.x).toBeGreaterThan(rest.plot - rest.strip)
  expect(under.x).toBeLessThan(rest.plot)
  const box = (await candles.boundingBox())!
  const footprintStays = await settled(() => rangeOf(footprint))
  await page.mouse.move(box.x + under.x, box.y + under.y)
  await page.mouse.click(box.x + under.x, box.y + under.y)
  // Past a click's own work, so a wrong pick would show.
  await page.waitForTimeout(700)
  const tip = page.getByRole("tooltip", { name: "Sweep brokers" })
  await expect(tip).toHaveCount(0)
  await expect(candles).toHaveAttribute("data-ringed-sweep", one)
  expect(await rangeOf(footprint)).toEqual(footprintStays)

  await pan(page, candles, -150)
  const clear = await bubble()
  expect(clear.x).toBeLessThan(rest.plot - rest.strip - 20)
  await page.mouse.click(box.x + clear.x, box.y + clear.y)
  await expect(candles).toHaveAttribute("data-ringed-sweep", two)
  await expect(tip).toHaveCount(1)
  relay.close()
})

test("panned back as far as it goes, the day's first two minutes still show left of the columns", async ({
  page,
}) => {
  const { relay, candles } = await openBusyDay(page, "DB")
  await settled(() => stripOf(candles))
  for (let drag = 0; drag < 5; drag++) await pan(page, candles, 400)
  expect(await settled(() => edgeOf(candles))).toBeCloseTo(1, 1)
  expect((await settled(() => stripOf(candles))).left).toBeGreaterThan(5)
  relay.close()
})

test("a day with fewer minutes than the columns cover opens on its latest one, left of them", async ({
  page,
}) => {
  const relay = await openIngest()
  const code = freshCode("DS")
  const base = freshTradeNumbers()
  const last = Math.floor(marketNow() / MINUTE) * MINUTE
  await relay.sendStockbit(
    Array.from({ length: 40 }, (_, index) =>
      stockbitTradeToday({
        seq: base + index + 1,
        time: wibTime(last - (39 - index) * MINUTE),
        ticker: code,
        price: 500 + (index % 5) * 5,
        lot: 10,
      })
    )
  )
  // The columns are as wide as they get: 450 px, 75 minutes.
  await page.setViewportSize({ width: 5120, height: 1440 })
  for (let load = 0; load < 4; load++) {
    await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
    const candles = candlesOf(page)
    await expect(candles).toHaveAttribute("data-strip-width", "450")
    // The footprint chart's window ends on the latest minute, and the candles
    // rest four minutes past it.
    await expect
      .poll(async () => {
        const latest = (await rangeOf(footprintOf(page))).to
        return Math.round((await edgeOf(candles)) - latest)
      })
      .toBe(4)
  }
  relay.close()
})

test("the time axis zooms about the columns' edge, and a double click on it brings back the default zoom", async ({
  page,
}) => {
  const { relay, candles } = await openBusyDay(page, "DZ")
  await settled(() => stripOf(candles))
  const widthOf = async () => {
    const { from, to } = await rangeOf(candles)
    return to - from
  }
  const opened = await widthOf()
  await pan(page, candles, 200)
  const edge = await settled(() => edgeOf(candles))
  const box = (await candles.boundingBox())!
  const axis = box.y + box.height - 10
  await page.mouse.move(box.x + 250, axis)
  await page.mouse.down()
  await page.mouse.move(box.x + 330, axis, { steps: 8 })
  await page.mouse.up()
  expect(Math.abs((await settled(widthOf)) - opened)).toBeGreaterThan(5)
  expect(Math.abs((await edgeOf(candles)) - edge)).toBeLessThan(0.1)

  const middleOf = async () => {
    const { from } = await rangeOf(candles)
    return (from + (await edgeOf(candles))) / 2
  }
  const middle = await middleOf()
  await page.mouse.dblclick(box.x + 100, axis)
  await expect.poll(widthOf).toBeCloseTo(opened, 0)
  expect(Math.abs((await middleOf()) - middle)).toBeLessThan(1)
  relay.close()
})

test("the time under the pointer shows whole beside the columns, and no time shows below them", async ({
  page,
}) => {
  const { relay, candles } = await openBusyDay(page, "DT")
  // Minutes behind the columns, whose times the axis would show there.
  await pan(page, candles, 200)
  const { plot, strip } = await settled(() => stripOf(candles))
  const { under } = await settled(() => timeAxisOf(candles))
  expect(under).toBe(0)

  const box = (await candles.boundingBox())!
  const point = (x: number) => page.mouse.move(box.x + x, box.y + 100)
  const label = async () => (await timeAxisOf(candles)).label
  const start = plot - strip
  await point(start / 2)
  await expect.poll(label).toBeDefined()
  const middle = (await label())!
  // Centred on its minute, it runs on below the columns.
  await point(start - 2)
  await expect
    .poll(async () => (await label())?.right)
    .toBeGreaterThan(start + 20)
  const beside = (await label())!
  expect(
    Math.abs(beside.right - beside.left - (middle.right - middle.left))
  ).toBeLessThan(5)

  // On the columns the pointer is at no minute.
  await point(start + strip / 2)
  await expect.poll(label).toBeUndefined()
  relay.close()
})

test("the columns show from a 480 px plot, not on a phone, and never on an index", async ({
  page,
}) => {
  const { relay, candles } = await openBusyDay(page, "DW")
  const plotAt = async (width: number) => {
    await page.setViewportSize({ width, height: 900 })
    return settled(() => stripOf(candles))
  }
  // The charts are as wide as the page here, less the same margins.
  const { plot } = await plotAt(700)
  const margins = 700 - plot
  const wide = await plotAt(480 + margins)
  expect([wide.plot, wide.strip]).toEqual([480, 3 * 58])
  await expect(candles).toHaveAttribute("data-strip-columns", COLUMNS)
  const narrow = await plotAt(479 + margins)
  // The library rounds its plot down to an even width.
  expect([narrow.plot, narrow.strip]).toEqual([478, 0])
  await expect(candles).toHaveAttribute("data-strip-columns", "")
  const phone = await plotAt(390)
  expect(phone.strip).toBe(0)
  expect(phone.left).toBeGreaterThan(20)

  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto(`${DASHBOARD}${PAGE}?code=IHSG`)
  await expect(
    page
      .getByRole("region", { name: "Chart" })
      .getByRole("heading", { name: "IHSG" })
  ).toBeVisible()
  await expect(candles).toHaveAttribute("data-strip-columns", "")
  await expect(headerOf(page)).toHaveCount(0)
  await expect(togglesOf(page)).toHaveCount(0)
  await expect(page.getByText(/^Day so far/)).toHaveCount(0)
  relay.close()
})

test("a column turned off gives its width to the candles, both charts staying on their minutes, and the choice and the block length survive a reload", async ({
  page,
}) => {
  const { relay, candles, blocks } = await openBusyDay(page, "DT")
  const footprint = footprintOf(page)
  for (const name of ["Volume", "Delta", "TPO"] as const)
    await expect(toggleOf(page, name)).toHaveAttribute("aria-pressed", "true")

  await pan(page, candles, 90)
  const whole = await settled(() => stripOf(candles))
  const edge = await settled(() => edgeOf(candles))
  const footprintAt = await rangeOf(footprint)
  await toggleOf(page, "Delta").click()
  await expect(toggleOf(page, "Delta")).toHaveAttribute("aria-pressed", "false")
  await expect(candles).toHaveAttribute("data-strip-columns", "Volume TPO")
  const less = await settled(() => stripOf(candles))
  expect(less.strip).toBeCloseTo((whole.strip * 2) / 3, 6)
  expect(less.deltas).toEqual([])
  expect(less.bars.length).toBeGreaterThan(0)
  expect(less.blocks.map(({ count }) => count)).toEqual(
    whole.blocks.map(({ count }) => count)
  )
  expect(await settled(() => edgeOf(candles))).toBeCloseTo(edge, 1)
  expect(await rangeOf(footprint)).toEqual(footprintAt)
  const heights = await heightsOf(page)
  expect(heights[0]).toBe(heights[1])

  // A pan still moves both by the same minutes.
  await candles.scrollIntoViewIfNeeded()
  const candlesAt = await rangeOf(candles)
  await pan(page, candles, 60)
  const by = async (chart: Locator, from: { from: number }) =>
    (await rangeOf(chart)).from - from.from
  expect(await by(candles, candlesAt)).toBeLessThan(-5)
  await expect
    .poll(async () =>
      Math.abs(
        (await by(footprint, footprintAt)) - (await by(candles, candlesAt))
      )
    )
    .toBeLessThan(0.05)

  // The keyboard works them too: shorter blocks, so as many or more of them.
  const total = async () =>
    (await profileOf(candles, "tpo")).reduce((sum, [, each]) => sum + each, 0)
  const halfHours = blocks.reduce((sum, [, each]) => sum + each, 0)
  expect(await total()).toBe(halfHours)
  await blocksOf(page).getByRole("radio", { checked: true }).focus()
  await page.keyboard.press("ArrowLeft")
  await page.keyboard.press("ArrowLeft")
  await expect(
    blocksOf(page).getByRole("radio", { name: "5m", exact: true })
  ).toBeChecked()
  await expect.poll(total).toBeGreaterThan(halfHours)
  const fives = await total()
  await toggleOf(page, "Volume").focus()
  await page.keyboard.press("Space")
  await expect(candles).toHaveAttribute("data-strip-columns", "TPO")

  await page.reload()
  await expect(candles).toHaveAttribute("data-strip-columns", "TPO")
  await expect(toggleOf(page, "TPO")).toHaveAttribute("aria-pressed", "true")
  await expect(toggleOf(page, "Delta")).toHaveAttribute("aria-pressed", "false")
  await expect(
    blocksOf(page).getByRole("radio", { name: "5m", exact: true })
  ).toBeChecked()
  await expect.poll(total).toBe(fives)

  // TPO, never touched, goes with the width; Delta, turned on, stays.
  await toggleOf(page, "Delta").click()
  await expect(candles).toHaveAttribute("data-strip-columns", "Delta TPO")
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(candles).toHaveAttribute("data-strip-columns", "Delta")
  await expect(blocksOf(page)).toHaveCount(0)
  relay.close()
})

test("a column toggled from the keyboard while the mouse drags the candles waits for the button to come up, whatever other button is clicked, and moves no minute of either chart", async ({
  page,
}) => {
  const { relay, candles } = await openBusyDay(page, "DJ")
  const footprint = footprintOf(page)
  const box = (await candles.boundingBox())!
  const y = box.y + box.height * 0.3
  const starts = async () => [
    await settled(() => edgeOf(candles)),
    (await settled(() => rangeOf(footprint))).from,
  ]
  for (const pressed of ["false", "true"]) {
    await page.mouse.move(box.x + 40, y)
    await page.mouse.down()
    await page.mouse.move(box.x + 130, y, { steps: 30 })
    const before = await starts()
    // The press took the focus from the toggle, so it comes back by itself.
    const delta = toggleOf(page, "Delta")
    await delta.focus()
    await page.keyboard.press("Space")
    await page.mouse.click(box.x + 130, y, { button: "right" })
    // The hand on the mouse is never quite still.
    await page.mouse.move(box.x + 131, y)
    await page.mouse.move(box.x + 130, y)
    const held = await starts()
    await page.mouse.up()
    await expect(delta).toHaveAttribute("aria-pressed", pressed)
    for (const after of [held, await starts()])
      after.forEach((at, index) => expect(at).toBeCloseTo(before[index]!, 1))
  }
  relay.close()
})

test("a phone starts with no column, turns one on in its width, and keeps it", async ({
  page,
}) => {
  const relay = await openIngest()
  const code = freshCode("DM")
  await relay.sendStockbit([
    stockbitTradeToday({
      seq: freshTradeNumbers() + 1,
      time: wibTime(marketNow()),
      ticker: code,
      price: 500,
      lot: 3,
    }),
  ])
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
  const candles = candlesOf(page)
  for (const name of ["Volume", "Delta", "TPO"] as const) {
    await expect(toggleOf(page, name)).toBeEnabled()
    await expect(toggleOf(page, name)).toHaveAttribute("aria-pressed", "false")
  }
  await expect(blocksOf(page)).toHaveCount(0)
  await expect(headerOf(page)).toHaveCount(0)
  expect((await settled(() => stripOf(candles))).strip).toBe(0)

  await toggleOf(page, "TPO").click()
  await expect(candles).toHaveAttribute("data-strip-columns", "TPO")
  await expect(candles).toHaveAttribute("data-strip-width", "38")
  await expect(headerOf(page)).toBeVisible()
  // The whole row stands inside the page.
  const controls = await blocksOf(page).boundingBox()
  expect(controls!.x + controls!.width).toBeLessThan(390)
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(390)

  await page.reload()
  await expect(candles).toHaveAttribute("data-strip-columns", "TPO")
  await expect(toggleOf(page, "TPO")).toHaveAttribute("aria-pressed", "true")
  relay.close()
})

test("the header line gives the live day's POC and value area, the column shows both, and the POC toggle outlines on both charts", async ({
  page,
}) => {
  const relay = await openIngest()
  const code = freshCode("DF")
  const base = freshTradeNumbers()
  // 40 at the POC, 510; 515 and 520 (25) before 505 and 500 (20), and those
  // two before 525 and 530 (3): 85 of the 100 lots from 500 to 520.
  const lots = [
    [490, 5],
    [495, 7],
    [500, 8],
    [505, 12],
    [510, 40],
    [515, 15],
    [520, 10],
    [525, 1],
    [530, 2],
  ] as const
  await relay.sendStockbit(
    lots.map(([price, lot], index) =>
      stockbitTradeToday({
        seq: base + index + 1,
        time: wibTime(marketNow()),
        ticker: code,
        price,
        lot,
      })
    )
  )
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
  const candles = candlesOf(page)
  const footprint = footprintOf(page)
  const header = headerOf(page)
  await expect(header).toHaveText(
    "Day 100 lotsPOC 510Value area 500–520Most TPOs 1"
  )
  const summary = page.getByText(/^Day so far/)
  await expect(summary).toHaveText(
    "Day so far: 100 lots, POC 510, value area 500 to 520, most TPOs 1"
  )
  const [candlesTall, footprintTall] = await heightsOf(page)
  expect(candlesTall).toBe(footprintTall)

  const dims = async () =>
    (await settled(() => stripOf(candles))).bars.map(({ dim }) => dim)
  const outside = [true, true, false, false, false, false, false, true, true]
  expect(await dims()).toEqual(outside)
  const { bars, barsAt, outline } = await settled(() => stripOf(candles))
  const poc = bars[4]!
  expect(outline).toEqual({
    left: barsAt - 1,
    right: barsAt + poc.length + 1,
    top: poc.top - 1,
    bottom: poc.bottom + 1,
  })
  await expect(footprint).toHaveAttribute("data-pocs", "1")

  // The toggle takes both outlines off, and nothing else.
  const toggle = page
    .getByRole("region", { name: "Footprint" })
    .getByRole("button", { name: "POC" })
  await toggle.click()
  await expect(footprint).toHaveAttribute("data-pocs", "0")
  await expect(candles).toHaveAttribute("data-profile-poc", "")
  expect((await settled(() => stripOf(candles))).outline).toBeUndefined()
  expect(await dims()).toEqual(outside)
  await expect(header).toContainText("POC 510")
  await toggle.click()
  await expect(footprint).toHaveAttribute("data-pocs", "1")
  await expect(candles).toHaveAttribute("data-profile-poc", "510")

  // A trade makes 530 the POC: 102 of 200, then 11 and 55 below it.
  await relay.sendStockbit([
    stockbitTradeToday({
      seq: base + lots.length + 1,
      time: wibTime(marketNow()),
      ticker: code,
      price: 530,
      lot: 100,
    }),
  ])
  await expect(header).toHaveText(
    "Day 200 lotsPOC 530Value area 510–530Most TPOs 1"
  )
  await expect(candles).toHaveAttribute("data-profile-poc", "530")
  expect(await dims()).toEqual(
    [490, 495, 500, 505, 510, 515, 520, 525, 530].map((price) => price < 510)
  )

  // No column on a phone, so no line; the words stay.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(candles).toHaveAttribute("data-strip-columns", "")
  await expect(header).toHaveCount(0)
  await expect(summary).toHaveText(
    "Day so far: 200 lots, POC 530, value area 510 to 530, most TPOs 1"
  )
  relay.close()
})

test("the header line takes its height from the plots, not from the page", async ({
  page,
}) => {
  const relay = await openIngest()
  const code = freshCode("DH")
  await relay.sendStockbit([
    stockbitTradeToday({
      seq: freshTradeNumbers() + 1,
      time: wibTime(marketNow()),
      ticker: code,
      price: 500,
      lot: 3,
    }),
  ])
  // A window tall enough to stretch the plots past their least height.
  const window = { width: 5120, height: 1440 }
  const chart = page.getByRole("region", { name: "Chart" })
  const footOf = async () => {
    const box = (await chart.boundingBox())!
    return Math.round(box.y + box.height)
  }
  // The page's bottom padding, 16 px, under the charts.
  const foot = window.height - 16
  await page.setViewportSize(window)
  await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
  await expect(headerOf(page)).toHaveText(
    "Day 3 lotsPOC 500Value area 500Most TPOs 1"
  )
  expect(await settled(footOf)).toBe(foot)
  const tall = await heightsOf(page)
  expect(tall[0]).toBe(tall[1])
  expect(tall[0]).toBeGreaterThan(420)

  // The line gone and back again adds nothing.
  await page.setViewportSize({ width: 1440, height: window.height })
  await expect(headerOf(page)).toHaveCount(0)
  await page.setViewportSize(window)
  await expect(headerOf(page)).toHaveCount(1)
  await expect.poll(() => settled(footOf)).toBe(foot)
  expect(await heightsOf(page)).toEqual(tall)
  relay.close()
})

// 500 to 530, but nothing at 515; `price`, buy and sell lots.
const POINTED = [
  [500, 8, 0],
  [505, 0, 12],
  [510, 1_030_000, 1_010_000],
  [520, 25, 0],
  [525, 0, 1],
  [530, 2, 0],
] as const

const openPointedDay = async (page: Page, prefix: string) => {
  const relay = await openIngest()
  const code = freshCode(prefix)
  const base = freshTradeNumbers()
  let seq = base
  const trade = (price: number, lot: number, type: "BUY" | "SELL") =>
    stockbitTradeToday({
      seq: ++seq,
      time: wibTime(marketNow()),
      ticker: code,
      price,
      lot,
      type,
      board: "RG",
    })
  await relay.sendStockbit(
    POINTED.flatMap(([price, buy, sell]) => [
      ...(buy > 0 ? [trade(price, buy, "BUY")] : []),
      ...(sell > 0 ? [trade(price, sell, "SELL")] : []),
    ])
  )
  await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
  const candles = candlesOf(page)
  await expect(candles).toHaveAttribute("data-strip-columns", COLUMNS)
  await expect(headerOf(page)).toContainText("POC 510")
  await candles.scrollIntoViewIfNeeded()
  const { plot, strip, bars } = await settled(() => stripOf(candles))
  expect(bars).toHaveLength(POINTED.length)
  // A traded price's row, in px from the chart's top.
  const rowOf = (price: number) =>
    bars[POINTED.findIndex(([each]) => each === price)]!
  // 530's row can reach under the columns' titles.
  const tick = (rowOf(500).top - rowOf(525).top) / 5
  const box = (await candles.boundingBox())!
  return {
    relay,
    trade,
    candles,
    plot,
    strip,
    rowOf,
    tick,
    yOf: (price: number) =>
      rowOf(500).top + tick / 2 - ((price - 500) / 5) * tick,
    point: (x: number, y: number) => page.mouse.move(box.x + x, box.y + y),
  }
}
const DAY_LINE = "Day 2,040,048 lotsPOC 510Value area 510Most TPOs 1"
const LINE_510 = "At 510Vol 2,040,000Buy 1,030,000Sell 1,010,000Δ +20,000TPO 1"

test("pointing at a price on the candles or a column puts a band across both and its exact figures in the header line", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  const day = await openPointedDay(page, "DQ")
  const { candles, plot, strip } = day
  const header = headerOf(page)
  await expect(header).toHaveText(DAY_LINE)
  const rest = await stripOf(candles)
  const tall = async () => (await header.boundingBox())!.height
  const [headerTall, heights] = [await tall(), await heightsOf(page)]

  // Left of the candles, and in each column's margin, left of its bars.
  const column = strip / 3
  const start = plot - strip
  const xs = [30, ...[0, 1, 2].map((index) => start + index * column + 3)]
  const spans = () => settled(() => bandOf(candles, xs))
  const covers = async (price: number) => {
    const bands = await spans()
    const middle = day.yOf(price)
    expect(bands).not.toContain(undefined)
    for (const band of bands) {
      expect(Math.abs(band!.top - (middle - day.tick / 2))).toBeLessThan(1.6)
      expect(Math.abs(band!.bottom - (middle + day.tick / 2))).toBeLessThan(1.6)
    }
  }
  expect(await spans()).toEqual(xs.map(() => undefined))
  // The same price's own figures, on the columns, some 60 px wide here: too
  // narrow for seven digits.
  const figures = (text: string) =>
    expect(candles).toHaveAttribute("data-pointed-figures", text)

  // On the candles, then on each column.
  for (const x of [120, ...[0, 1, 2].map((i) => start + (i + 0.5) * column)]) {
    await day.point(x, day.yOf(510))
    await expect(header).toHaveText(LINE_510)
    await covers(510)
    await figures("2M +20,000 1")
    await day.point(x, day.yOf(505))
    await expect(header).toHaveText("At 505Vol 12Buy 0Sell 12Δ −12TPO 1")
    await covers(505)
    await figures("12 −12 1")
    await day.point(x, day.yOf(515))
    await expect(header).toHaveText("At 515No trades at this price")
    await covers(515)
    await figures("")
  }
  expect(await tall()).toBe(headerTall)
  expect(await heightsOf(page)).toEqual(heights)

  // The figures grow under a pointer that rests.
  await day.point(120, day.yOf(505))
  await expect(header).toContainText("Vol 12")
  await day.relay.sendStockbit([day.trade(505, 88, "BUY")])
  await expect(header).toHaveText("At 505Vol 100Buy 88Sell 12Δ +76TPO 1")
  await figures("100 +76 1")

  // Off the prices, over the volume, and off the chart: the day's line again.
  const box = (await candles.boundingBox())!
  await day.point(120, box.height - 50)
  await expect(header).toContainText("Day 2,040,136 lots")
  await figures("")
  await day.point(120, day.yOf(505))
  await expect(header).toContainText("At 505")
  await day.point(120, -30)
  await expect(header).toContainText("Day 2,040,136 lots")
  expect(await spans()).toEqual(xs.map(() => undefined))
  expect((await stripOf(candles)).bars).toHaveLength(rest.bars.length)

  // The footprint chart's pointer sets this chart's crosshair, and points at
  // no price here, also when a trade redraws both.
  const footprint = footprintOf(page)
  await footprint.hover({ position: { x: 200, y: 100 } })
  await day.relay.sendStockbit([day.trade(505, 100, "BUY")])
  await expect(header).toContainText("Day 2,040,236 lots")
  await expect(candles).toHaveAttribute("data-pointed-price", "")
  await figures("")
  day.relay.close()
})

test("on a phone the header line keeps its two lines' height while a price is pointed at, and the columns shorten its figures", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  const day = await openPointedDay(page, "DN")
  const { candles } = day
  // Turned off and on again, a column is chosen: it stays at any width.
  for (const name of ["Volume", "Delta", "TPO"] as const) {
    await toggleOf(page, name).click()
    await expect(toggleOf(page, name)).toHaveAttribute("aria-pressed", "false")
    await toggleOf(page, name).click()
    await expect(toggleOf(page, name)).toHaveAttribute("aria-pressed", "true")
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(candles).toHaveAttribute("data-strip-width", "114")
  await candles.scrollIntoViewIfNeeded()
  const header = headerOf(page)
  const { bars } = await settled(() => stripOf(candles))
  const poc = bars.reduce((a, b) => (b.length > a.length ? b : a))
  const box = await settled(async () => (await candles.boundingBox())!)
  const sizes = async () => [
    (await header.boundingBox())!.height,
    ...(await heightsOf(page)),
    (await candles.boundingBox())!.y,
  ]
  await expect(header).toHaveText(DAY_LINE)
  const rest = await sizes()
  expect(rest[0]).toBe(34)
  const middle = (poc.top + poc.bottom) / 2
  await page.mouse.move(box.x + 60, box.y + middle)
  await expect(header).toHaveText(LINE_510)
  await expect(candles).toHaveAttribute("data-pointed-figures", "2M +20K 1")
  expect(await sizes()).toEqual(rest)
  // 515, a row up, has no trades.
  await page.mouse.move(box.x + 60, box.y + middle - (poc.bottom - poc.top))
  await expect(header).toHaveText("At 515No trades at this price")
  expect(await sizes()).toEqual(rest)
  day.relay.close()
})

test("a pointed price gives the figures of the columns that show, its TPO by the block length, and none with every column off", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  const { relay, candles, blocks, lots } = await openBusyDay(page, "DK")
  const header = headerOf(page)
  await expect(header).toContainText(`Day ${lots.toLocaleString("en-US")} lots`)
  // The candles' prices move with the columns' room, so find 525, the POC,
  // each time.
  const pointAtPoc = async () => {
    await page.mouse.move(0, 0)
    const { bars } = await settled(() => stripOf(candles))
    const poc = bars.reduce((a, b) => (b.length > a.length ? b : a))
    const box = (await candles.boundingBox())!
    await page.mouse.move(box.x + 60, box.y + (poc.top + poc.bottom) / 2)
  }
  const halfHours = blocks.find(([price]) => price === 525)![1]
  await toggleOf(page, "Delta").click()
  await expect(candles).toHaveAttribute("data-strip-columns", "Volume TPO")
  await pointAtPoc()
  await expect(header).toHaveText(
    new RegExp(`^At 525Vol [\\d,]+TPO ${halfHours}$`)
  )
  await expect(candles).toHaveAttribute(
    "data-pointed-figures",
    new RegExp(`^[\\d,]+ ${halfHours}$`)
  )

  // Five-minute blocks: more of them, as the TPO column draws.
  await blocksOf(page).getByRole("radio", { name: "5m", exact: true }).click()
  const fives = async () =>
    (await profileOf(candles, "tpo")).find(([price]) => price === 525)![1]
  await expect.poll(fives).toBeGreaterThan(halfHours)
  await pointAtPoc()
  await expect(header).toHaveText(
    new RegExp(`^At 525Vol [\\d,]+TPO ${await fives()}$`)
  )

  await toggleOf(page, "Volume").click()
  await toggleOf(page, "TPO").click()
  await expect(candles).toHaveAttribute("data-strip-columns", "")
  const box = (await candles.boundingBox())!
  await page.mouse.move(box.x + 60, box.y + 120)
  // Past the paint the move asks for.
  await page.waitForTimeout(300)
  await expect(header).toHaveCount(0)
  await expect(candles).toHaveAttribute("data-pointed-price", "")
  relay.close()
})

test("a price in a merged row gives its own figures, and the band covers the row", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  const { relay, candles } = await openBusyDay(page, "DG")
  // The crosshair, which the axis labels with its price, is at the pointer,
  // not on the minute's close.
  const at = (await candles.boundingBox())!
  for (const y of [100, 160, 220]) {
    await page.mouse.move(at.x + 60, at.y + y)
    await expect
      .poll(async () => Math.abs(((await crosshairOf(candles)) ?? 0) - y))
      .toBeLessThan(2)
  }

  // The price axis squeezed until 500 and 505 share a row.
  const axis = (await candles.boundingBox())!
  await page.mouse.move(axis.x + axis.width - 20, axis.y + 100)
  await page.mouse.down()
  await page.mouse.move(axis.x + axis.width - 20, axis.y + 200, { steps: 10 })
  await page.mouse.up()
  await page.mouse.move(0, 0)
  expect((await profileOf(candles, "volume")).length).toBeLessThan(13)
  const { bars, plot, strip } = await settled(() => stripOf(candles))
  const bottom = bars[0]!
  const box = (await candles.boundingBox())!
  const header = headerOf(page)
  const read = new Map<string, unknown>()
  const lines = new Set<string | null>()
  for (let y = bottom.top - 4; y < bottom.bottom + 1; y += 0.5) {
    await page.mouse.move(box.x + 60, box.y + y)
    const price = (await settled(() =>
      candles.getAttribute("data-pointed-price")
    ))!
    if (read.has(price)) continue
    await expect(header).toContainText(`At ${price}`)
    // The columns' figures are the price's own too, not the merged row's.
    const line = (await header.textContent())!
    const [, lots, delta, tpo] =
      /Vol ([\d,]+)Buy.*Δ (\S+)TPO (\d+)$/.exec(line) ?? []
    await expect(candles).toHaveAttribute(
      "data-pointed-figures",
      lots === undefined ? "" : `${lots} ${delta} ${tpo}`
    )
    const [band] = await settled(() => bandOf(candles, [plot - strip + 3]))
    read.set(price, band)
    lines.add(await header.textContent())
  }
  // 500 and 505 share the lowest row, each with its own lots.
  expect([...read.keys()]).toEqual(expect.arrayContaining(["500", "505"]))
  expect(lines.size).toBe(read.size)
  expect(read.get("505")).toEqual(read.get("500"))
  const band = read.get("500") as { top: number; bottom: number }
  expect(band.top).toBe(bottom.top)
  expect(band.bottom - band.top).toBeGreaterThanOrEqual(3)
  relay.close()
})

// Where a chart is once it rests: its visible range and, in CSS px, its plot and
// the columns over that plot's right edge.
const restOf = (chart: Locator) =>
  chart.evaluate(async (host) => {
    const read = () => ({
      from: Number(host.dataset.from),
      to: Number(host.dataset.to),
      strip: Number(host.dataset.stripWidth ?? 0),
      plot: Math.max(
        ...[...host.querySelectorAll("canvas")].map(
          (canvas) => canvas.getBoundingClientRect().width
        )
      ),
    })
    let last = read()
    for (let still = 0; still < 4;) {
      await new Promise(requestAnimationFrame)
      const next = read()
      still = JSON.stringify(next) === JSON.stringify(last) ? still + 1 : 0
      last = next
    }
    return last
  })
type Rest = Awaited<ReturnType<typeof restOf>>
const spacingOf = ({ from, to, plot }: Rest) => plot / (to - from + 1)
// The bar `x` px into the plot, as a place among the day's bars, by Lightweight
// Charts' own count: its plot ends a px short of its width.
const barAt = (rest: Rest, x: number) =>
  rest.to - (rest.plot - 1 - x) / spacingOf(rest)
// The bar at the columns' left edge, or at the plot's with none.
const edgeBar = (rest: Rest) => barAt(rest, rest.plot - 1 - rest.strip)

// The fingers of a touch screen, each at a place on the page.
const fingersOn = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page)
  return (
    type: "touchStart" | "touchMove" | "touchEnd",
    ...touchPoints: ReadonlyArray<{ x: number; y: number }>
  ) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: touchPoints.map((at, id) => ({ ...at, id })),
    })
}
// Two fingers, one above the other about a place, `from` px from it to `to`.
const pinch = async (
  page: Page,
  { x, y }: { x: number; y: number },
  from: number,
  to: number
) => {
  const touch = await fingersOn(page)
  const both = (gap: number) =>
    [
      { x, y: y - gap },
      { x, y: y + gap },
    ] as const
  await touch("touchStart", both(from)[0])
  await touch("touchStart", ...both(from))
  for (let step = 1; step <= 5; step++)
    await touch("touchMove", ...both(from + ((to - from) * step) / 5))
  await touch("touchEnd")
}

test.describe("by touch", () => {
  test.use({ hasTouch: true })

  test("a pinch or a slanted wheel on the columns zooms about their edge, and one left of them about its own place", async ({
    page,
  }) => {
    const { relay, candles } = await openBusyDay(page, "DG")
    const footprint = footprintOf(page)
    await pan(page, candles, 150)
    const box = (await candles.boundingBox())!
    const y = box.y + box.height * 0.3
    const first = await restOf(candles)
    const [on, left] = [first.plot - first.strip / 2, 120]
    const gestures = {
      pinch: (x: number) => pinch(page, { x: box.x + x, y }, 30, 60),
      "pinch in": (x: number) => pinch(page, { x: box.x + x, y }, 60, 30),
      wheel: async (x: number, dx = 0) => {
        await page.mouse.move(box.x + x, y)
        await page.mouse.wheel(dx, -100)
        await page.mouse.move(0, 0)
      },
      // So little sideways that all it does is zoom.
      "slanted wheel": (x: number) => gestures.wheel(x, 1),
    }
    const jumps: Array<{ gesture: string; at: number; px: number }> = []
    const drifts: Array<{ gesture: string; at: number; minutes: number }> = []
    for (const [gesture, make] of Object.entries(gestures))
      for (const at of [on, left]) {
        const before = await restOf(candles)
        const footprintAt = await restOf(footprint)
        await make(at)
        const after = await restOf(candles)
        expect(
          Math.abs(spacingOf(after) / spacingOf(before) - 1)
        ).toBeGreaterThan(0.05)
        const about = Math.min(at, before.plot - 1 - before.strip)
        jumps.push({
          gesture,
          at,
          px: (barAt(before, about) - barAt(after, about)) * spacingOf(after),
        })
        drifts.push({
          gesture,
          at,
          minutes: (await restOf(footprint)).from - footprintAt.from,
        })
      }
    expect(jumps.filter(({ px }) => Math.abs(px) > 2)).toEqual([])
    // A zoom moves no minute of the other chart, though Lightweight Charts
    // takes a pinch's end for a tap too.
    expect(drifts.filter(({ minutes }) => minutes !== 0)).toEqual([])
    relay.close()
  })

  test("wherever on the candle chart a gesture is made, whatever interrupts it, a zoom keeps the minute at its place, or at the columns' edge for one on them or past them, a pan is a pan, and neither leaves the footprint chart's ladder", async ({
    page,
  }) => {
    test.setTimeout(180_000)
    const { relay, candles } = await openBusyDay(page, "DX")
    const footprint = footprintOf(page)
    const ladder = page.getByRole("tooltip", { name: "Footprint ladder" })
    const touch = await fingersOn(page)
    // Two fingers of which the chart makes no zoom would zoom the page.
    await page.addStyleTag({
      content: "html { touch-action: pan-x pan-y }",
    })
    // Any seed holds; mulberry32.
    let seed = 1210
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0
      let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
    }
    const between = (least: number, most: number) =>
      least + Math.floor(random() * (most - least + 1))
    const oneOf = <A>(all: ReadonlyArray<A>) => all[between(0, all.length - 1)]!
    const chance = () => random() < 0.5
    // Either way, and far enough to be no click.
    const drag = (least: number, most: number) =>
      between(least, most) * (chance() ? 1 : -1)

    // The rows of pixels a gesture is made at: the candles, their top, clear of
    // the bubbles a tap would pick, the volumes, and the time axis, its first
    // and last rows too.
    const rows = [
      "candles",
      "top",
      "volumes",
      "first",
      "times",
      "last",
    ] as const
    type Row = (typeof rows)[number]
    const placed = async () => {
      await candles.scrollIntoViewIfNeeded()
      return candles.evaluate((host) => {
        const [prices, , volumes, times] = [...host.querySelectorAll("tr")].map(
          (row) => row.getBoundingClientRect()
        )
        return {
          left: Math.ceil(host.getBoundingClientRect().left),
          width: host.clientWidth,
          y: {
            candles: Math.round(prices!.top + prices!.height * 0.3),
            top: Math.ceil(prices!.top) + 3,
            volumes: Math.round(volumes!.top + volumes!.height / 2),
            first: Math.ceil(times!.top),
            times: Math.round(times!.top + times!.height / 2),
            last: Math.ceil(times!.bottom) - 1,
          },
        }
      })
    }
    const partOf = (row: Row, x: number, plot: number) => {
      const onTimes = row === "first" || row === "times" || row === "last"
      if (x >= plot) return onTimes ? "corner" : "price axis"
      return onTimes ? "time axis" : "plot"
    }
    // Anywhere on the chart, its axes included. An axis' drag from beside the
    // plot's right edge would zoom it a hundredfold.
    const pointOn = async (plot: number, among: ReadonlyArray<Row> = rows) => {
      const box = await placed()
      const row = oneOf(among)
      const x = between(2, box.width - 4)
      const part = partOf(row, x, plot)
      const at = part === "time axis" ? Math.min(x, plot - 80) : x
      return {
        x: at,
        part,
        name: `${row} ${at}`,
        at: { x: box.left + at, y: box.y[row] },
      }
    }
    const wheel = async (plot: number, dx: number, dy: number) => {
      const point = await pointOn(plot)
      await page.mouse.move(point.at.x, point.at.y)
      await page.mouse.wheel(dx, dy)
      await page.mouse.move(0, 0)
      return point
    }
    // A finger the chart was held still by leaves the library's crosshair, and
    // the next would move that. The mouse takes it away.
    const letGo = async () => {
      const box = await placed()
      await touch("touchEnd")
      for (const row of ["top", "volumes"] as const)
        await page.mouse.move(box.left + 40, box.y[row])
      await page.mouse.move(0, 0)
    }
    const toggle = async (how: "click" | "key") => {
      const button = toggleOf(page, oneOf(["Volume", "Delta", "TPO"] as const))
      if (how === "click") return button.click()
      await button.focus()
      await page.keyboard.press("Space")
    }
    // How far a sideways wheel scrolls the chart, px for each of its own.
    await pan(page, candles, 100)
    const unscrolled = await restOf(candles)
    await wheel(unscrolled.plot, 100, 0)
    const wheeled = await restOf(candles)
    const perWheel =
      ((wheeled.from - unscrolled.from) * spacingOf(wheeled)) / 100
    expect(Math.abs(perWheel)).toBeGreaterThan(0.1)

    // What each gesture did: the bar that kept its place, `about`, the px the
    // chart scrolled besides, at least and at most, whether the footprint chart
    // goes along, and whether the library takes it for a tap or a click too,
    // which picks a minute for the footprint chart.
    type Said = {
      readonly gesture: string
      readonly about?: number
      readonly scrolled?: readonly [number, number]
      // The widest the bars got meanwhile, times what they were.
      readonly widest?: number
      readonly pairs?: boolean
      readonly taps?: boolean
    }
    // A drag by `dx` px from a point of the chart, of which the library takes
    // up all but the first `late` px at most.
    const dragged = (
      gesture: string,
      { part, name }: { part: string; name: string },
      plot: number,
      dx: number,
      late: number,
      widest = 1
    ): Said => {
      const said = { gesture: `${gesture} ${dx} from ${name}` }
      // The library stretches the time axis from the plot's right edge.
      if (part === "time axis") return { ...said, about: plot - 1, widest }
      if (part !== "plot") return said
      const least = Math.max(0, Math.abs(dx) - late) * Math.sign(dx)
      return {
        ...said,
        scrolled: [Math.min(-dx, -least), Math.max(-dx, -least)],
        pairs: true,
      }
    }
    // What can come between a drag's steps, none or some of them, in any order.
    const someOf = <A>(all: ReadonlyArray<A>) =>
      all
        .filter(chance)
        .map((each) => ({ each, order: random() }))
        .sort((a, b) => a.order - b.order)
        .map(({ each }) => each)
    const gestures: ReadonlyArray<(before: Rest) => Promise<Said>> = [
      async ({ plot }) => {
        const dy = drag(100, 100)
        const { x, name } = await wheel(plot, 0, dy)
        return { gesture: `wheel ${dy} at ${name}`, about: x }
      },
      async ({ plot }) => {
        const [dx, dy] = [between(-80, 80), drag(100, 100)]
        const { x, name } = await wheel(plot, dx, dy)
        const by = dx * perWheel
        return {
          gesture: `wheel ${dx}, ${dy} at ${name}`,
          about: x,
          scrolled: [by, by],
        }
      },
      async ({ plot }) => {
        const dx = between(20, 100)
        const { name } = await wheel(plot, dx, 0)
        const by = dx * perWheel
        return {
          gesture: `sideways wheel ${dx} at ${name}`,
          scrolled: [by, by],
          pairs: true,
        }
      },
      // Two fingers, each anywhere, the second going away from the first or
      // nearer. The library pinches when it is the plot the second lands on,
      // and one on the time axis stretches that.
      async ({ plot, strip }) => {
        const still = rows.filter((row) => row !== "candles")
        const one = await pointOn(plot, still)
        let two = await pointOn(plot, still)
        while (Math.hypot(two.at.x - one.at.x, two.at.y - one.at.y) < 80)
          two = await pointOn(plot, still)
        const apart = Math.hypot(two.at.x - one.at.x, two.at.y - one.at.y)
        const far = drag(20, 50)
        const to = (px: number) =>
          two.part === "plot"
            ? {
                x: two.at.x + ((two.at.x - one.at.x) / apart) * px,
                y: two.at.y + ((two.at.y - one.at.y) / apart) * px,
              }
            : { x: two.at.x + px, y: two.at.y }
        // The library lets a pane that a lone finger was dragged on pinch again
        // only once a lone finger has come down on it.
        if (two.part === "plot") {
          await touch("touchStart", two.at)
          await touch("touchEnd")
        }
        await touch("touchStart", one.at)
        await touch("touchStart", one.at, two.at)
        if (two.part === "plot" || two.part === "time axis")
          for (let step = 1; step <= 5; step++)
            await touch("touchMove", one.at, to((far * step) / 5))
        await letGo()
        const about =
          two.part === "plot"
            ? { about: (one.x + two.x) / 2 }
            : two.part === "time axis"
              ? { about: plot - 1 }
              : {}
        return {
          gesture: `fingers at ${one.name} and ${two.name}, ${far} px on`,
          ...about,
          // The lone finger's tap picks a minute, the two fingers' end none.
          taps: two.part === "plot" && two.x < plot - strip,
        }
      },
      async ({ plot }) => {
        const point = await pointOn(plot)
        const dx = drag(8, point.part === "time axis" ? 50 : 100)
        const steps = 30
        const x = (step: number) => point.at.x + (dx * step) / steps
        const { y } = point.at
        const meanwhile = someOf(["toggle", "right button", "window"] as const)
        const when = between(18, steps - 1)
        await page.mouse.move(x(0), y)
        await page.mouse.down()
        for (let step = 1; step <= steps; step++) {
          await page.mouse.move(x(step), y)
          if (step !== when) continue
          for (const each of meanwhile)
            if (each === "toggle") await toggle("key")
            else if (each === "right button")
              await page.mouse.click(x(step), y, { button: "right" })
            else {
              await page.mouse.move(-30, y)
              await restOf(candles)
            }
        }
        await page.mouse.up()
        await page.mouse.move(0, 0)
        return dragged(
          `drag (${meanwhile.join(", ")} at ${when})`,
          point,
          plot,
          dx,
          12,
          // The library counts a place off the plot as its left edge.
          meanwhile.includes("window") ? plot / (plot - point.x) : 1
        )
      },
      async ({ plot }) => {
        const point = await pointOn(plot)
        const dx = drag(60, point.part === "time axis" ? 70 : 120)
        const at = (step: number) => ({
          x: point.at.x + (dx * step) / 10,
          y: point.at.y,
        })
        const meanwhile = someOf(["toggle", "finger"] as const)
        const second = {
          x: point.at.x - point.x + between(2, plot - 2),
          y: point.at.y + 8,
        }
        await touch("touchStart", at(0))
        for (let step = 1; step <= 10; step++) {
          await touch("touchMove", at(step))
          if (step !== 6) continue
          for (const each of meanwhile)
            if (each === "toggle") await toggle("key")
            else if (point.part === "plot") {
              await touch("touchStart", at(step), second)
              await touch("touchMove", at(step))
            }
        }
        // Held still, so the chart doesn't coast on.
        await page.waitForTimeout(100)
        await letGo()
        return dragged(`finger (${meanwhile.join(", ")})`, point, plot, dx, 40)
      },
      async ({ plot, strip }) => {
        const point = await pointOn(
          plot,
          rows.filter((row) => row !== "candles")
        )
        await page.mouse.dblclick(point.at.x, point.at.y)
        await page.mouse.move(0, 0)
        const gesture = `double click at ${point.name}`
        // The time axis' default zoom, about the middle of what shows left of
        // the columns, to a bar.
        if (point.part === "time axis")
          return {
            gesture,
            about: (plot - 1 - strip) / 2,
            scrolled: [-9, 9],
          }
        return {
          gesture,
          taps: point.part === "plot" && point.x < plot - strip,
        }
      },
      async () => {
        await toggle("click")
        await page.mouse.move(0, 0)
        return { gesture: "toggle" }
      },
    ]
    const broken: Array<string> = []
    const made = new Set<number>()
    // Where the pans take the footprint chart. It stops short of that at the
    // day's ends, two of its minutes showing, and goes on from there.
    let paired = (await restOf(footprint)).from
    for (let step = 0; step < 100; step++) {
      const before = await restOf(candles)
      const kind = between(0, gestures.length - 1)
      made.add(kind)
      const { gesture, about, scrolled, pairs, taps, widest } =
        await gestures[kind]!(before)
      const after = await restOf(candles)
      const spacing = spacingOf(after)
      // The bar that should be at the columns' edge now: the one that was, or
      // for a zoom the one that keeps its place there, then the scroll.
      const pinned = Math.min(
        about ?? before.plot,
        before.plot - 1 - before.strip
      )
      const goes =
        about === undefined
          ? edgeBar(before)
          : barAt(before, pinned) +
            (before.plot - 1 - before.strip - pinned) / spacing
      // Two of the day's minutes always show: its last in the plot, which holds
      // a zoom before the scroll of the same wheel, and a drag at its widest
      // and before the columns that waited for it, and its first left of the
      // columns.
      const ahead = (bar: number, { plot, strip }: Rest, at = spacing) =>
        Math.min(bar, MINUTES - 1 + (plot - strip) / at - 2)
      const kept = ahead(goes, before)
      // Off the window, if the browser tells the library of it there.
      const held = ahead(
        goes,
        before,
        Math.min(before.plot / 2, spacingOf(before) * (widest ?? 0)) || spacing
      )
      const reached = (scrolled ?? [0, 0]).map((px, index) =>
        ahead(
          (index === 0 ? Math.min(kept, held) : kept) + px / spacing,
          before
        )
      )
      const [least, most] = reached.map((bar) =>
        Math.max(1, ahead(bar, after))
      ) as [number, number]
      const edge = edgeBar(after)
      const off = Math.max(least - edge, edge - most, 0) * spacing
      if (off > 1.5)
        broken.push(
          `${step} ${gesture}: ${off.toFixed(1)} px off, of ${JSON.stringify(before)}`
        )
      if (about === undefined && Math.abs(spacing - spacingOf(before)) > 0.05)
        broken.push(`${step} ${gesture}: zoomed`)
      if ((await ladder.count()) > 0)
        broken.push(`${step} ${gesture}: a ladder`)
      // A tap past an end of the day takes the footprint chart past its own, so
      // a click on the minute nearest the day's middle in sight follows one.
      const clickMinute = async () => {
        const box = await placed()
        const middle = after.plot - 1 - (after.to - MINUTES / 2) * spacing
        const last = after.plot - after.strip - 3
        await page.mouse.click(
          box.left + Math.round(Math.min(Math.max(3, middle), last)),
          box.y.volumes
        )
        await page.mouse.move(0, 0)
        return (await restOf(footprint)).from
      }
      if (taps === true) paired = await clickMinute()
      const { from, to } = await restOf(footprint)
      // The pan's own part: the columns' room is no pan. Where that room took
      // the candles to the day's end, they no longer tell how far the pan went.
      const roomless =
        pairs === true &&
        after.strip > before.strip &&
        edge > ahead(Infinity, after) - 0.1
      const went = (
        roomless ? reached : pairs === true ? [edge, edge] : []
      ).map((bar) => Math.max(1, bar) - edgeBar(before))
      const [first, final] = [went[0] ?? 0, went[1] ?? 0].map((by) =>
        Math.min(Math.max(paired + by, 1 - (to - from)), MINUTES - 2)
      ) as [number, number]
      if (from < first - 0.1 || from > final + 0.1)
        broken.push(
          `${step} ${gesture}: the footprint chart is at ${from}, not ${first.toFixed(2)} to ${final.toFixed(2)}`
        )
      paired = roomless ? await clickMinute() : paired + (went[0] ?? 0)
    }
    expect(made.size).toBe(gestures.length)
    expect(broken).toEqual([])
    relay.close()
  })

  test("a column toggled while a finger drags the candles waits for it to lift, and moves no minute of either chart, a second finger's touch or not", async ({
    page,
  }) => {
    const { relay, candles } = await openBusyDay(page, "DK")
    const footprint = footprintOf(page)
    const box = (await candles.boundingBox())!
    const y = box.y + box.height * 0.3
    const touch = await fingersOn(page)
    const at = (dx: number, dy = 0) => ({ x: box.x + 40 + dx, y: y + dy })
    const second = { x: box.x + 250, y: y + 40 }
    for (const pressed of ["false", "true"]) {
      const start = await restOf(candles)
      await touch("touchStart", at(0))
      // Steps long enough that the finger isn't taken for one held still.
      for (let dx = 10; dx <= 90; dx += 10) await touch("touchMove", at(dx))
      const dragged = await restOf(candles)
      const edge = edgeBar(dragged)
      expect(edgeBar(start) - edge).toBeGreaterThan(5)
      const footprintAt = await restOf(footprint)
      const delta = toggleOf(page, "Delta")
      await delta.focus()
      await page.keyboard.press("Space")
      // How far the charts are from where a drag `dx` px on leaves them.
      const off = async (dx: number) =>
        [
          edgeBar(await restOf(candles)) - edge,
          (await restOf(footprint)).from - footprintAt.from,
        ].map((bars) => Math.abs(Math.round(bars * spacingOf(dragged) + dx)))
      expect(await off(0)).toEqual([0, 0])
      await touch("touchMove", at(92))
      await touch("touchMove", at(120))
      expect(await off(30)).toEqual([0, 0])
      await touch("touchStart", at(120), second)
      await touch("touchMove", at(130), second)
      // Down the page too, where the browser could take the finger over.
      for (let dy = 10; dy <= 60; dy += 10)
        await touch("touchMove", at(130, dy), second)
      expect(await off(40)).toEqual([0, 0])
      await touch("touchEnd")
      await expect(delta).toHaveAttribute("aria-pressed", pressed)
      expect(await off(40)).toEqual([0, 0])
    }
    relay.close()
  })

  test("a tap or a drag leaves no price pointed at", async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 })
    const day = await openPointedDay(page, "DT")
    const { candles } = day
    const box = (await candles.boundingBox())!
    const header = headerOf(page)
    const none = async () => {
      // Past the mouse events a browser makes up after a touch.
      await page.waitForTimeout(700)
      await expect(header).toHaveText(DAY_LINE)
      expect(await bandOf(candles, [30])).toEqual([undefined])
    }
    const [x, y] = [box.x + 150, box.y + day.yOf(510)]
    await page.touchscreen.tap(x, y)
    await none()
    const cdp = await page.context().newCDPSession(page)
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", dx = 0) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x: x + dx, y }],
      })
    await touch("touchStart")
    for (let step = 1; step <= 10; step++) await touch("touchMove", step * 8)
    await touch("touchEnd")
    await none()
    // A finger held still points, and the next tap lets go.
    await touch("touchStart")
    await expect(header).toHaveText(LINE_510)
    await touch("touchEnd")
    await page.touchscreen.tap(x, y)
    await none()
    // The mouse's button comes up on the price axis.
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width - 20, y, { steps: 8 })
    await page.mouse.up()
    await none()
    day.relay.close()
  })
})

test.describe("on a recorded day", () => {
  test.use({ hasTouch: true })

  test("the columns follow the replay cursor, which a tap moves and a pinch leaves", async ({
    page,
  }) => {
    const code = freshCode("DR")
    const base = freshTradeNumbers()
    const day = WibDate.make(wibToday())
    const late = Math.floor(marketNow() / MINUTE) * MINUTE
    const early = late - 3 * MINUTE
    const relay = await openIngest()
    await relay.sendStockbit([
      stockbitTradeToday({
        seq: base + 1,
        time: wibTime(early),
        ticker: code,
        price: 500,
        lot: 30,
        type: "SELL",
      }),
      stockbitTradeToday({
        seq: base + 2,
        time: wibTime(late),
        ticker: code,
        price: 505,
        lot: 20,
        type: "BUY",
      }),
    ])
    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.goto(`${DASHBOARD}${PAGE}?code=${code}`)
    const candles = candlesOf(page)
    const shows = async (volume: string, delta: string, tpo: string) => {
      await expect(candles).toHaveAttribute("data-volume-profile", volume)
      await expect(candles).toHaveAttribute("data-delta-profile", delta)
      await expect(candles).toHaveAttribute("data-tpo-profile", tpo)
    }
    const whole = ["500:30 505:20", "500:-30 505:20", "500:1 505:1"] as const
    await shows(...whole)
    // Closed once the trades left the merge window: the close flushes them.
    await page.waitForTimeout(untilMarketTime(marketNow() + MERGE_WINDOW))
    relay.close()
    await untilRecorded(page, day, code, 50)

    await page.goto(`${DASHBOARD}${PAGE}?code=${code}&day=${day}`)
    await expect(
      page.getByRole("group", { name: "Market conditions" })
    ).toContainText("RECORDED")
    await shows(...whole)
    const header = headerOf(page)
    await expect(header).toHaveText(
      "Day 50 lotsPOC 500Value area 500–505Most TPOs 1"
    )
    const scrubber = page.getByRole("slider", { name: "Replay cursor" })
    await scrubber.fill(String(late - MINUTE))
    await shows("500:30", "500:-30", "500:1")
    await expect(header).toHaveText(
      "Day 30 lotsPOC 500Value area 500Most TPOs 1"
    )
    await scrubber.fill(String(early - MINUTE))
    await shows("", "", "")
    await expect(header).toHaveText("Day 0 lotsPOC —Value area —Most TPOs —")
    await scrubber.fill(String(late + 1_000))
    await shows(...whole)

    // Two fingers over an earlier minute's volume, then one.
    await candles.scrollIntoViewIfNeeded()
    const box = (await candles.boundingBox())!
    const at = { x: box.x + 100, y: box.y + box.height * 0.8 }
    const cursor = await scrubber.inputValue()
    const unzoomed = spacingOf(await restOf(candles))
    await pinch(page, at, 10, 20)
    expect(spacingOf(await restOf(candles))).toBeGreaterThan(unzoomed * 1.05)
    await expect(scrubber).toHaveValue(cursor)
    // So soon after the pinch the library would take a tap for a double one.
    await page.waitForTimeout(500)
    await page.touchscreen.tap(at.x, at.y)
    await expect(scrubber).not.toHaveValue(cursor)
  })
})
