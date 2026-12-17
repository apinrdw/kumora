import { DASHBOARD, MEMBER } from "../support/accounts"
import { marketNow, wibTime } from "../support/clock"
import {
  ajaibTradeToday,
  freshCode,
  freshTradeNumbers,
  openIngest,
} from "../support/ingest"
import { BUY_FIRST_NOTE, recordNotes } from "../support/sweep-sound"
import { expect, test } from "../support/test"
import { WATCHLIST_KEY } from "../support/watchlist"

const PAGE = "/market-ocean"

test.use({ storageState: MEMBER.storageState })

// The sweeps a side holds before it can alert, as `WARM_UP` in
// apps/dashboard/src/server/market-live/sweep-alerts.ts.
const WARM_UP = 100
// The warm-up's trades: a sweep each, the sides in turn.
const WARMING = WARM_UP * 2

test("a sweep that reaches its code's top-1% cutoff marks its rows on the live tape and its Watchlist sweeps row, and plays one buy sound, though another code is selected, and is marked again silently after a reload, where an alert before the first click never plays", async ({
  page,
}) => {
  const relay = await openIngest()
  const base = freshTradeNumbers()
  // A code of its own: today's object ranks every code's sweeps all day.
  const code = freshCode("SL")
  await page.addInitScript(recordNotes)
  // Watched, so Watchlist sweeps lists its sweeps.
  await page.addInitScript(
    ([key, watched]) =>
      window.localStorage.setItem(key, JSON.stringify(watched)),
    [WATCHLIST_KEY, [code]] as const
  )
  await page.goto(`${DASHBOARD}${PAGE}?pane=tape`)
  const codeTabs = page.getByRole("tablist", { name: "Code", exact: true })
  const showTab = (name: string) =>
    codeTabs.getByRole("tab", { name, exact: true }).click()
  const tape = page.getByRole("region", { name: "Running trades" })
  const row = (seq: number) =>
    tape.locator(`tr[data-trade-number="${base + seq}"]`)
  // A live alert reaches only an open socket: another code's trade shows
  // first, so the page is live before the sweeps go out.
  await relay.sendAjaib([
    ajaibTradeToday({
      seq: base + 1_000,
      time: wibTime(marketNow()),
      ticker: freshCode("SQ"),
      price: 500,
      lot: 1,
    }),
  ])
  await expect(row(1_000)).toBeVisible()
  // Sound is off until the member turns it on, in the strip. The live row
  // says the page has hydrated, so the click reaches the toggle.
  const speaker = page.getByRole("button", { name: "Sweep alert sound" })
  await expect(speaker).toHaveAttribute("aria-pressed", "false")
  await speaker.click()
  await expect(speaker).toHaveAttribute("aria-pressed", "true")

  // Three seconds in a row on the market clock: the warm-up's, the big
  // sweep's, and a later trade's, which closes the big sweep's second.
  const now = marketNow()
  const [warmAt, bigAt, laterAt] = [now - 2_000, now - 1_000, now].map(wibTime)
  // The warm-up, in one-lot sweeps: alternate sides, so each trade is a
  // sweep.
  const warm = Array.from({ length: WARMING }, (_, index) =>
    ajaibTradeToday({
      seq: base + index + 1,
      time: warmAt!,
      ticker: code,
      price: 500,
      lot: 1,
      type: index % 2 === 0 ? "BUY" : "SELL",
    })
  )
  // A buy sweep of two trades: 30 lots against a cutoff of 1.
  const bigSeqs = [WARMING + 1, WARMING + 2]
  const big = bigSeqs.map((seq) =>
    ajaibTradeToday({
      seq: base + seq,
      time: bigAt!,
      ticker: code,
      price: 505,
      lot: 15,
      type: "BUY",
    })
  )
  const later = ajaibTradeToday({
    seq: base + WARMING + 3,
    time: laterAt!,
    ticker: code,
    price: 500,
    lot: 1,
    type: "SELL",
  })
  await relay.sendAjaib([...warm, ...big, later])

  const marked = async () => {
    for (const seq of bigSeqs) {
      await expect(row(seq)).toHaveAttribute("data-sweep-alert", "buy")
      const mark = row(seq).locator("td").first().locator("[data-sweep-alert]")
      await expect(mark).toHaveText("▲")
      await expect(mark).toHaveClass(/text-up/)
    }
    // The warm-up's last sweeps alert nothing: each had one too few
    // earlier.
    for (const seq of [WARMING - 1, WARMING])
      await expect(row(seq)).not.toHaveAttribute("data-sweep-alert")
  }
  // The buy-alerted sweeps' Watchlist sweeps rows, `alerts` of them, carry
  // the alert's mark and the top-1% level every alert has; the oldest of
  // them is the big sweep's. The later sells can alert too, as on the tape.
  const watchedMarked = async (alerts: number) => {
    const alerted = page
      .getByRole("region", { name: "Watchlist sweeps" })
      .locator(`button[data-code="${code}"][data-sweep-alert="buy"]`)
    await expect(alerted).toHaveCount(alerts)
    const bigRow = alerted.last()
    await expect(bigRow).toContainText("buy sweep alert")
    await expect(bigRow).toContainText("30 @ 505")
    await expect(bigRow).toHaveAttribute("data-level", "1")
    await expect(bigRow.getByLabel("Top 1%")).toHaveText("1%")
    await expect(bigRow.getByText("▲")).toHaveClass(/text-up/)
  }
  // The buy sounds since the page loaded. The later sell trade can alert
  // too, once another spec's trade closes its second, so only buys count.
  const buys = () =>
    page.evaluate(
      (buy) => window.__notes?.filter((hz) => hz === buy).length,
      BUY_FIRST_NOTE
    )
  await marked()
  // The big buy sweep sounded once.
  await expect.poll(buys).toBe(1)
  await showTab("Watchlist sweeps")
  await watchedMarked(1)
  // Back to the tape before the reload: a click after it would wake the
  // sound this spec checks stays asleep.
  await showTab("Running trades")

  // A reload starts the page over from a snapshot, which carries the alert.
  await page.reload()
  await marked()
  // The toggle is remembered, and the snapshot's alert stays silent.
  await expect(speaker).toHaveAttribute("aria-pressed", "true")
  expect(await buys()).toBe(0)

  // Before the reloaded page's first click its sound is suspended: a new
  // alert marks its rows but plays neither then nor at the first key press.
  const [againAt, closedAt] = [marketNow() - 1_000, marketNow()].map(wibTime)
  await relay.sendAjaib([
    ...[301, 302].map((seq) =>
      ajaibTradeToday({
        seq: base + seq,
        time: againAt!,
        ticker: code,
        price: 505,
        lot: 15,
        type: "BUY",
      })
    ),
    ajaibTradeToday({
      seq: base + 303,
      time: closedAt!,
      ticker: code,
      price: 500,
      lot: 1,
      type: "SELL",
    }),
  ])
  await expect(row(301)).toHaveAttribute("data-sweep-alert", "buy")
  expect(await buys()).toBe(0)
  await page.keyboard.press("Shift")
  expect(await buys()).toBe(0)
  // The reloaded page's Watchlist sweeps rows are marked too, the snapshot's
  // alert and the new one.
  await showTab("Watchlist sweeps")
  await watchedMarked(2)
  relay.close()
})
