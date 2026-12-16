// Ticket apinrdw/kumora#976 of spec #974, layout A's day figures: every
// watched book and the selected code's Order book show the code's Day state
// as a grid of label/value pairs above their levels, Open, High, Low and
// Last tinted against the previous close. The Order book's grid adds Last; a
// watched book keeps it in its header. 3 columns in a 20rem watched book, 2
// in Market Ocean's 217 px book column.
import type { Locator, Page } from "@playwright/test"

import { DASHBOARD, MEMBER } from "../support/accounts"
import { freshCode, openIngest, storeRecordedCodeList } from "../support/ingest"
import {
  stockbitIndexFrameNow,
  stockbitLivePriceFrameNow,
} from "../support/stockbit"
import { expect, test } from "../support/test"
import { WATCHLIST_KEY } from "../support/watchlist"

test.use({ storageState: MEMBER.storageState })

test.beforeEach(({ request }) => storeRecordedCodeList(request))

// Watches `codes` and opens the page on `selected`, hydrated: its viewer
// socket opens from an effect.
async function open(page: Page, selected: string, codes: Array<string>) {
  await page.addInitScript(
    ([key, seeded]) => window.localStorage.setItem(key, JSON.stringify(seeded)),
    [WATCHLIST_KEY, codes] as const
  )
  const live = page.waitForEvent("websocket", (socket) =>
    socket.url().endsWith("/market-live/live")
  )
  await page.goto(`${DASHBOARD}/market-ocean?code=${selected}`)
  await live
}

const watched = (page: Page, code: string) =>
  page
    .getByRole("region", { name: "Watchlist" })
    .locator(`article[data-code="${code}"]`)

const figuresOf = (scope: Locator) => scope.getByLabel("Day figures")

// The grid's labels and texts, in reading order.
const pairs = (figures: Locator) =>
  figures.evaluate((list) =>
    [...list.querySelectorAll("dt")].map((term) => [
      term.textContent,
      term.nextElementSibling?.textContent,
    ])
  )

// How many label/value columns the grid lays out.
const columns = (figures: Locator) =>
  figures.evaluate(
    (list) => getComputedStyle(list).gridTemplateColumns.split(" ").length / 2
  )

// The figures that run past their own box or the grid's.
const clipped = (figures: Locator) =>
  figures.evaluate((list) => {
    const box = list.getBoundingClientRect()
    return [...list.querySelectorAll("dt, dd")]
      .filter((cell) => {
        const rect = cell.getBoundingClientRect()
        return (
          cell.scrollWidth > cell.clientWidth + 1 ||
          rect.left < box.left - 1 ||
          rect.right > box.right + 1
        )
      })
      .map((cell) => cell.textContent)
  })

const DASHES = (labels: ReadonlyArray<string>) =>
  labels.map((label) => [label, "—"])

const WATCHED_LABELS = ["Open", "High", "Low", "Prev", "Val", "Vol", "Freq"]

test("a watched book and the Order book show dashes, then the code's day figures tinted against the previous close, and IHSG's with Prev a dash", async ({
  page,
}) => {
  await page.setViewportSize({ width: 2560, height: 1440 })
  const relay = await openIngest()
  // A code of its own: today's object keeps every code's figures.
  const code = freshCode("DF")
  await open(page, code, [code, "IHSG"])
  const card = watched(page, code)
  const book = page.getByRole("region", { name: "Order book" })
  await expect
    .poll(() => pairs(figuresOf(card)))
    .toEqual(DASHES(WATCHED_LABELS))
  await expect
    .poll(() => pairs(figuresOf(book)))
    .toEqual(DASHES([...WATCHED_LABELS, "Last"]))

  // Up from a previous close of 1,000: the open, high, low and last are all
  // 1,050, so green.
  await relay.sendStockbit([stockbitLivePriceFrameNow(code, 1_050, 1_000)])
  await expect(card.getByLabel("Last price")).toHaveText("1,050")
  const shown = await pairs(figuresOf(book))
  expect(shown.slice(0, 4)).toEqual([
    ["Open", "1,050"],
    ["High", "1,050"],
    ["Low", "1,050"],
    ["Prev", "1,000"],
  ])
  expect(shown.at(-1)).toEqual(["Last", "1,050"])
  for (const label of ["Open", "High", "Low", "Last"])
    await expect(
      figuresOf(book).locator("dt", { hasText: label }).locator("+ dd")
    ).toHaveClass(/\btext-up\b/)
  await expect(
    figuresOf(book).locator("dt", { hasText: "Prev" }).locator("+ dd")
  ).not.toHaveClass(/\btext-(up|down|warning|neutral)\b/)
  await expect
    .poll(() => pairs(figuresOf(card)))
    .toEqual(shown.slice(0, WATCHED_LABELS.length))

  // Down to the previous close: Amber.
  await relay.sendStockbit([stockbitLivePriceFrameNow(code, 1_000, 1_000)])
  await expect(
    figuresOf(card).locator("dt", { hasText: "Open" }).locator("+ dd")
  ).toHaveClass(/\btext-warning\b/)

  // An index has no previous close: its prices neutral, Prev a dash.
  await relay.sendStockbit([stockbitIndexFrameNow(7_243.18)])
  const ihsg = figuresOf(watched(page, "IHSG"))
  await expect(
    ihsg.locator("dt", { hasText: "Open" }).locator("+ dd")
  ).toHaveText("7,243.18")
  await expect(
    ihsg.locator("dt", { hasText: "Open" }).locator("+ dd")
  ).toHaveClass(/\btext-neutral\b/)
  await expect(
    ihsg.locator("dt", { hasText: "Prev" }).locator("+ dd")
  ).toHaveText("—")
  relay.close()
})

for (const width of [2560, 5120])
  test(`at ${width} px a watched book's grid has 3 columns and the Order book's 2 below 15rem, none clipping a figure`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1440 })
    const relay = await openIngest()
    const code = freshCode("DFW")
    await open(page, code, [code])
    // Wide figures: a five-digit price and value in the trillions.
    await relay.sendStockbit([stockbitLivePriceFrameNow(code, 48_975, 49_000)])
    const card = figuresOf(watched(page, code))
    const book = figuresOf(page.getByRole("region", { name: "Order book" }))
    await expect(
      card.locator("dt", { hasText: "Open" }).locator("+ dd")
    ).toHaveText("48,975")
    expect(await columns(card)).toBe(3)
    const bookWidth = await book.evaluate((list) => list.clientWidth)
    // Market Ocean's book column is 217 px at 2560 px.
    if (width === 2560) expect(bookWidth).toBeLessThan(240)
    expect(await columns(book)).toBe(bookWidth < 240 ? 2 : 3)
    expect(await clipped(card)).toEqual([])
    expect(await clipped(book)).toEqual([])
    relay.close()
  })
