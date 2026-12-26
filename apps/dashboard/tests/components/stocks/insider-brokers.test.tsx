// @vitest-environment happy-dom
// The brokers of an Insider tab's row and transactions (tickets
// apinrdw/kumora#1179 and #1180): plain or with a `~`, the count, each reason,
// and what their tooltips say on keyboard focus.
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, onTestFinished, test, vi } from "vitest"

import { InsiderTab } from "@/components/stocks/insider-tab"
import { HolderKey } from "@/domain/holdings"
import { DisclosureKey } from "@/server/disclosures/key"
import type { UnnamedReason } from "@/server/inferred-brokers/read"
import type {
  InsiderTransaction,
  RowBrokers,
} from "@/server/ownership-changes/transactions"

import { mountAt } from "../../support/render-at.tsx"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const YP = BrokerCode.make("YP")
const CC = BrokerCode.make("CC")
const EARLIER = WibDate.make("2026-11-03")

const NO_BROKERS: RowBrokers = { brokers: [], days: 0, named: 0, reasons: [] }

const show = async (
  brokers: RowBrokers,
  each: ReadonlyArray<InsiderTransaction["broker"]> = []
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
            disclosure: DisclosureKey.make("20261110093000-0001"),
            number: 1,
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
            buys: each.length,
            sells: 0,
            others: 0,
            averageBuyPrice: undefined,
            averageSellPrice: undefined,
            firstDay: "2026-11-05",
            lastDay: "2026-11-05",
            purposes: [],
            indirect: false,
            addsUp: true,
            correction: false,
            sources: [],
            ksei: undefined,
            brokers,
            counting: undefined,
            transactions: each.map((broker) => ({
              kind: "buy",
              shares: undefined,
              price: undefined,
              day: "2026-11-05",
              purpose: undefined,
              broker,
            })),
          },
        ],
        older: undefined,
        newer: undefined,
        catchUp: { caughtUp: true },
        brokers: [],
      }}
      admin={false}
      readTrades={() => Effect.never}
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
  return {
    // The Brokers cell of the table's row, and the card's field.
    row: container.querySelectorAll("tbody td")[5] as HTMLElement,
    card: [...container.querySelectorAll("li dt")].find(
      ({ textContent }) => textContent === "Brokers"
    )?.nextElementSibling as HTMLElement,
    transactions: [
      ...container.querySelectorAll<HTMLElement>(
        'td [role="group"] tbody tr td:nth-child(5)'
      ),
    ],
  }
}

// The tooltip of the button of `within` that says `text`, reached by a key.
const tooltipOf = async (within: HTMLElement | undefined, text: string) => {
  const trigger = [...(within?.querySelectorAll("button") ?? [])].find(
    ({ textContent }) => textContent === text
  )
  expect(trigger, `a button saying ${text}`).toBeDefined()
  await act(async () => {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true })
    )
    trigger?.focus()
  })
  return await vi.waitFor(() => {
    const tooltip = document.getElementById(
      trigger?.getAttribute("aria-describedby") ?? ""
    )
    expect(tooltip?.hidden).toBe(false)
    return tooltip?.textContent
  })
}

const INFERRED = "Matched from running trades. It can be wrong."

test("a transaction's reported broker is plain, an inferred one has its ~ and a tooltip naming another day it was matched on, and each reason has its own", async () => {
  const unnamed = (reason: UnnamedReason) =>
    ({ _tag: "Unnamed", reason }) as const
  const { transactions } = await show(NO_BROKERS, [
    { _tag: "Reported", brokers: [CC, "custodian"] },
    {
      _tag: "Inferred",
      broker: YP,
      matchedDay: WibDate.make("2026-11-05"),
    },
    { _tag: "Inferred", broker: CC, matchedDay: EARLIER },
    unnamed("several"),
    unnamed("none"),
    unnamed("no-data"),
    unnamed("not-matched"),
    undefined,
  ])
  expect(transactions.map(({ textContent }) => textContent)).toEqual([
    "CCCustodian",
    "~YP",
    "~CC",
    "Several possible",
    "No match",
    "No broker data",
    "Not matched yet",
    "—",
  ])
  expect(transactions[0]?.querySelector("button")).toBeNull()
  expect(await tooltipOf(transactions[1], "~YP")).toBe(INFERRED)
  expect(await tooltipOf(transactions[2], "~CC")).toBe(
    `${INFERRED}\nFiled for 5 Nov 2026, matched on 3 Nov 2026, two trading days earlier.`
  )
  for (const [index, label, detail] of [
    [3, "Several possible", "more than one broker"],
    [4, "No match", "No broker's running trades"],
    [5, "No broker data", "aren't held"],
    [6, "Not matched yet", "yet"],
  ] as const)
    expect(await tooltipOf(transactions[index], label)).toContain(detail)
})

test("a row lists its brokers in order, then how many of its days have one where some have none, in the table and on the card", async () => {
  const { row, card } = await show({
    brokers: [
      {
        broker: YP,
        inferred: {
          otherDays: Array.from({ length: 7 }, (_, index) => ({
            day: `2026-11-0${index + 1}`,
            matchedDay: EARLIER,
          })),
        },
      },
      { broker: CC, inferred: undefined },
      { broker: "custodian", inferred: undefined },
    ],
    days: 12,
    named: 9,
    reasons: ["none", "no-data"],
  })
  for (const each of [row, card]) {
    expect(each.textContent).toBe("~YPCCCustodian9 of 12 days")
    expect(each.querySelectorAll("button")).toHaveLength(2)
  }
  const inferred = (await tooltipOf(row, "~YP"))?.split("\n") ?? []
  expect(inferred).toHaveLength(7)
  expect(inferred.at(-1)).toBe("And 2 more filed days.")
  expect(await tooltipOf(card, "9 of 12 days")).toContain(
    "No match, No broker data"
  )
})

test.each([
  [
    "no count where every day has one",
    {
      brokers: [{ broker: CC, inferred: undefined }],
      days: 2,
      named: 2,
      reasons: [],
    },
    "CC",
  ],
  [
    "the reason its days share where none has one",
    { ...NO_BROKERS, days: 3, reasons: ["several"] },
    "Several possible",
  ],
  [
    "None named where the reasons differ",
    { ...NO_BROKERS, days: 3, reasons: ["several", "no-data"] },
    "None named",
  ],
  ["a dash where it has no day to match", NO_BROKERS, "—"],
] satisfies ReadonlyArray<[string, RowBrokers, string]>)(
  "a row shows %s",
  async (_, brokers, text) => {
    const { row, card } = await show(brokers)
    expect(row.textContent).toBe(text)
    expect(card.textContent).toBe(text)
  }
)

test("None named says which reasons its days have", async () => {
  const { row } = await show({
    ...NO_BROKERS,
    days: 3,
    reasons: ["several", "no-data"],
  })
  expect(await tooltipOf(row, "None named")).toContain(
    "Several possible, No broker data"
  )
})
