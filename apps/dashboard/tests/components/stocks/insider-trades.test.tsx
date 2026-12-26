// @vitest-environment happy-dom
// The trades behind an inferred broker on the Insider tab (ticket
// apinrdw/kumora#1181): which transactions open them, what the heading says
// beside the list, and the loading, failed and changed states.
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Deferred, Effect } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { beforeEach, expect, onTestFinished, test, vi } from "vitest"

import { InsiderTab } from "@/components/stocks/insider-tab"
import type { ReadTrades } from "@/components/stocks/insider-trades"
import { HolderKey } from "@/domain/holdings"
import { DisclosureKey } from "@/server/disclosures/key"
import type { BrokerTrades } from "@/server/inferred-brokers/trades"
import type { InsiderTransaction } from "@/server/ownership-changes/transactions"

import { mountAt } from "../../support/render-at.tsx"

const read = vi.fn<ReadTrades>()

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const YP = BrokerCode.make("YP")
const DAY = WibDate.make("2026-11-05")
const EARLIER = WibDate.make("2026-11-03")
const DISCLOSURE = DisclosureKey.make("20261110093000-0001")

const NINE = Date.parse(`${DAY}T02:00:00.000Z`)

const TRADES: BrokerTrades = {
  broker: YP,
  matchedDay: DAY,
  fit: "price",
  filedLots: 1_000,
  brokerLots: 1_200,
  keptLots: 1_200,
  count: 2,
  trades: [
    { time: NINE + 7_000, price: 9_000, lots: 500 },
    { time: NINE + 61_000, price: 9_025, lots: 700 },
  ],
}

beforeEach(() => {
  read.mockReset()
})

const show = async (
  broker: InsiderTransaction["broker"],
  kind: "buy" | "sell" = "buy"
) => {
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  await mountAt(root, "/stocks/BBCA?tab=ownership-changes", () => (
    <InsiderTab
      code={StockCode.make("BBCA")}
      page={{
        rows: [
          {
            kind: "filed",
            disclosure: DISCLOSURE,
            number: 2,
            day: WibDate.make("2026-11-10"),
            publishedAt: "2026-11-10T02:30:00.000Z",
            holder: "Budi",
            holderKey: HolderKey.make("BUDI"),
            role: "neither",
            sharesBefore: undefined,
            sharesAfter: undefined,
            percentBefore: undefined,
            percentAfter: undefined,
            netChange: undefined,
            buys: 1,
            sells: 0,
            others: 0,
            averageBuyPrice: undefined,
            averageSellPrice: undefined,
            firstDay: DAY,
            lastDay: DAY,
            purposes: [],
            indirect: false,
            addsUp: true,
            correction: false,
            sources: [],
            ksei: undefined,
            brokers: { brokers: [], days: 1, named: 0, reasons: [] },
            counting: undefined,
            transactions: [
              {
                kind,
                shares: 100_000,
                price: 9_000,
                day: DAY,
                purpose: undefined,
                broker,
              },
            ],
          },
        ],
        older: undefined,
        newer: undefined,
        catchUp: { caughtUp: true },
        brokers: [],
      }}
      built={{ earliest: null, newest: null }}
      admin={false}
      readTrades={read}
      filter={{}}
      holder={undefined}
      setSearch={() => {}}
    />
  ))
  onTestFinished(async () => {
    await act(async () => root.unmount())
    container.remove()
  })
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>('button[aria-label*=" transaction"]')
      ?.click()
  )
  return [
    ...container.querySelectorAll<HTMLButtonElement>(
      'td button[aria-label^="Trades behind"]'
    ),
  ]
}

const inferred = (matchedDay = DAY) =>
  ({ _tag: "Inferred", broker: YP, matchedDay }) as const

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')

// The dialog once it says `text`.
const says = (text: string) =>
  vi.waitFor(async () => {
    await act(async () => {})
    expect(dialog()?.textContent).toContain(text)
    return dialog()!
  })

const press = (button: HTMLElement | undefined) =>
  act(async () => button?.click())

const lines = () =>
  [...(dialog()?.querySelectorAll("tbody tr") ?? [])].map((line) =>
    [...line.children].map(({ textContent }) => textContent).join("|")
  )

test("an inferred broker opens its trades, read only then, headed by the ownership change's share of the broker's lots", async () => {
  read.mockReturnValue(Effect.succeed(TRADES))
  const [button] = await show(inferred())
  expect(button?.getAttribute("aria-label")).toBe(
    "Trades behind ~YP, buys of 5 Nov 2026"
  )
  expect(read).not.toHaveBeenCalled()
  await press(button)
  const opened = await says(
    "The ownership change covers 1,000 of the 1,200 lots YP bought at the filed prices."
  )
  expect(read.mock.calls).toEqual([
    ["BBCA", { disclosure: DISCLOSURE, number: 2, side: "buy", day: DAY }],
  ])
  expect(opened.textContent).toContain("Trades behind ~YP")
  expect(opened.textContent).toContain("Buys of 5 Nov 2026")
  expect(opened.textContent).toContain("may be for YP's other clients")
  expect(lines()).toEqual(["09:00:07|9,000|500", "09:01:01|9,025|700"])
  expect(opened.textContent).not.toContain("not listed")
})

test("the heading speaks of the whole day for an exact fit, names the day matched, and says what the list lacks", async () => {
  read.mockReturnValue(
    Effect.succeed({
      ...TRADES,
      fit: "exact",
      matchedDay: EARLIER,
      filedLots: 1_000,
      brokerLots: 1_000,
      keptLots: 990,
      count: 2_001,
      trades: [{ time: undefined, price: 9_000, lots: 990 }],
    })
  )
  const [button] = await show(inferred(EARLIER), "sell")
  await press(button)
  const { textContent } = await says(
    "The ownership change covers all 1,000 lots YP sold that day."
  )
  expect(textContent).toContain(
    "Sells of 3 Nov 2026, two trading days before the 5 Nov 2026 filed"
  )
  expect(textContent).toContain(
    "10 of those lots are not listed: their trades weren't kept."
  )
  expect(textContent).toContain("Only the first 1 of 2,001 trades are listed.")
  expect(textContent).toContain("A dash is a time that wasn't kept.")
  expect(lines()).toEqual(["—|9,000|990"])
})

test("an ownership change a little over the broker's lots isn't said to cover them", async () => {
  read.mockReturnValue(Effect.succeed({ ...TRADES, filedLots: 1_200.5 }))
  const [button] = await show(inferred())
  await press(button)
  expect((await says("The ownership change states")).textContent).toContain(
    "The ownership change states 1,200.5 lots, and YP bought 1,200 at the filed prices."
  )
})

test("it loads, fails with a way to try again, and says when the match has changed", async () => {
  const answer = Deferred.makeUnsafe<undefined, never>()
  read.mockReturnValueOnce(Deferred.await(answer))
  const [button] = await show(inferred())
  await press(button)
  expect(dialog()?.querySelector('[role="status"]')).not.toBeNull()
  await act(async () => {
    Effect.runSync(Deferred.die(answer, new Error("offline")))
  })
  const failed = await says("The trades didn't load.")
  read.mockReturnValueOnce(Effect.succeed(undefined))
  await press(
    [...failed.querySelectorAll("button")].find(
      ({ textContent }) => textContent === "Try again"
    )
  )
  await says("This match has changed since the page loaded.")
})

test.each([
  ["broker", { broker: BrokerCode.make("CC") }],
  ["day", { matchedDay: EARLIER }],
])(
  "trades of another %s than the page shows are not listed under it",
  async (_, other) => {
    read.mockReturnValue(Effect.succeed({ ...TRADES, ...other }))
    const [button] = await show(inferred())
    await press(button)
    await says("This match has changed since the page loaded.")
    expect(lines()).toEqual([])
  }
)

test.each([
  [{ _tag: "Reported", brokers: [YP] }],
  [{ _tag: "Unnamed", reason: "several" }],
  [undefined],
] satisfies ReadonlyArray<[InsiderTransaction["broker"]]>)(
  "nothing opens for %j",
  async (broker) => {
    expect(await show(broker)).toEqual([])
  }
)
