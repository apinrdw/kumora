// @vitest-environment happy-dom
// An Insider tab's row opened to its transactions (ticket
// apinrdw/kumora#1178), in the table and on the card, which share which rows
// are open.
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { act, useState } from "react"
import { createRoot } from "react-dom/client"
import { expect, onTestFinished, test, vi } from "vitest"

import { InsiderTab } from "@/components/stocks/insider-tab"
import { HolderKey } from "@/domain/holdings"
import { KseiMoveKey } from "@/domain/ownership-changes"
import { DisclosureKey } from "@/server/disclosures/key"
import type { InsiderTabRow } from "@/server/ownership-changes/insider-tab"
import type { InsiderTransaction } from "@/server/ownership-changes/transactions"

import { mountAt } from "../../support/render-at.tsx"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const BUY: InsiderTransaction = {
  kind: "buy",
  shares: 1_054,
  price: 9_000,
  day: "2026-11-05",
  purpose: 0,
  broker: {
    _tag: "Reported",
    brokers: [BrokerCode.make("CC"), "custodian"],
  },
}

const rowOf = (
  holder: string,
  transactions: ReadonlyArray<InsiderTransaction>
): InsiderTabRow => ({
  kind: "filed",
  disclosure: DisclosureKey.make(`20261110093000-${holder}`),
  number: 1,
  day: WibDate.make("2026-11-10"),
  publishedAt: "2026-11-10T02:30:00.000Z",
  holder,
  holderKey: HolderKey.make(holder),
  role: "neither",
  sharesBefore: 1000,
  sharesAfter: 1500,
  percentBefore: 1,
  percentAfter: 1.5,
  netChange: 500,
  buys: transactions.length,
  sells: 0,
  others: 0,
  averageBuyPrice: 9000,
  averageSellPrice: undefined,
  firstDay: "2026-11-05",
  lastDay: "2026-11-05",
  purposes: ["Investasi", "Hibah"],
  indirect: false,
  addsUp: true,
  correction: false,
  sources: [],
  ksei: undefined,
  brokers: { brokers: [], days: 0, named: 0, reasons: [] },
  counting: undefined,
  transactions,
})

const show = async (rows: ReadonlyArray<InsiderTabRow>) => {
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  let setShown: (shown: { code: string; admin: boolean }) => void = () => {}
  function Tab() {
    const [{ code, admin }, set] = useState({ code: "BBCA", admin: false })
    setShown = set
    return (
      <InsiderTab
        code={StockCode.make(code)}
        page={{
          rows,
          older: undefined,
          newer: undefined,
          catchUp: { caughtUp: true },
          brokers: [],
        }}
        built={{ earliest: null, newest: null }}
        admin={admin}
        readTrades={() => Effect.never}
        filter={{}}
        holder={undefined}
        setSearch={() => {}}
      />
    )
  }
  await mountAt(root, "/stocks/BBCA?tab=ownership-changes", () => <Tab />)
  onTestFinished(async () => {
    await act(async () => root.unmount())
    container.remove()
  })
  const all = <E extends HTMLElement>(at: string) => [
    ...container.querySelectorAll<E>(at),
  ]
  return {
    all,
    // The same rows for another stock or admin state.
    showAs: (code: string, admin: boolean) =>
      act(async () => setShown({ code, admin })),
    // The table's button of each row that has one, then the cards'.
    buttons: () => all<HTMLButtonElement>('button[aria-label*=" transaction"]'),
    // Each list's lines, a cell's text apart, by its place: "td" under a
    // table's row, "li" on a card.
    lists: (within: "td" | "li") =>
      all(`${within} [role="group"]`).map((group) => ({
        name: group.ariaLabel ?? group.getAttribute("aria-label"),
        tables: [...group.querySelectorAll("table")].map((table) => ({
          name: table.getAttribute("aria-label"),
          lines: [...table.querySelectorAll("tr")].map((line) =>
            [...line.children].map(({ textContent }) => textContent).join("|")
          ),
        })),
      })),
  }
}

const press = (button: HTMLElement | undefined) =>
  act(async () => button?.click())

const HEADER = "Day|Side|Lots|Price|Broker|Purpose"

test("a row opens to its transactions in the order filed, what it doesn't state a dash, and closes, in the table and on the card alike", async () => {
  const { buttons, lists } = await show([
    rowOf("Budi", [
      BUY,
      {
        ...BUY,
        kind: "sell",
        price: 812.5,
        day: "2026-11-03",
        broker: undefined,
      },
      {
        kind: "other",
        shares: undefined,
        price: undefined,
        day: undefined,
        purpose: undefined,
        broker: undefined,
      },
      // A date that isn't real shows as filed.
      { ...BUY, day: "2026-13-05", purpose: 1 },
    ]),
  ])
  expect(buttons().map((each) => each.getAttribute("aria-label"))).toEqual([
    "4 transactions of Budi, 10 Nov 2026",
    "4 transactions of Budi, 10 Nov 2026",
  ])
  expect(lists("td")).toEqual([])
  await press(buttons()[0])
  const list = [
    {
      name: "Transactions of Budi, 10 Nov 2026",
      tables: [
        {
          name: "Transactions 1 to 4",
          lines: [
            HEADER,
            "5 Nov 2026|Buy|10.54|9,000|CCCustodian|Investasi",
            "3 Nov 2026|Sell|10.54|812.50|—|Investasi",
            "—|Other|—|—|—|—",
            "2026-13-05|Buy|10.54|9,000|CCCustodian|Hibah",
          ],
        },
      ],
    },
  ]
  expect(lists("td")).toEqual(list)
  expect(lists("li")).toEqual(list)
  const expanded = () =>
    buttons().map((each) => each.getAttribute("aria-expanded"))
  expect(expanded()).toEqual(["true", "true"])
  await press(buttons()[1])
  expect(expanded()).toEqual(["false", "false"])
  expect([...lists("td"), ...lists("li")]).toEqual([])
})

test("one transaction opens too, a row without any has no button, and each row opens alone", async () => {
  const { buttons, lists } = await show([
    rowOf("Budi", [BUY]),
    rowOf("Sari", []),
    rowOf("Agus", [BUY, BUY]),
  ])
  expect(
    buttons()
      .slice(0, 2)
      .map((each) => each.getAttribute("aria-label"))
  ).toEqual([
    "1 transaction of Budi, 10 Nov 2026",
    "2 transactions of Agus, 10 Nov 2026",
  ])
  await press(buttons()[1])
  expect(lists("td").map(({ name }) => name)).toEqual([
    "Transactions of Agus, 10 Nov 2026",
  ])
  await press(buttons()[0])
  expect(lists("td")).toHaveLength(2)
})

test("a KSEI move beside a filed row has no button and no list, in the table or on its card", async () => {
  const { buttons, lists } = await show([
    {
      kind: "ksei",
      key: KseiMoveKey.make("KSEI:2026-11-09:AGUS#1"),
      day: WibDate.make("2026-11-09"),
      holder: "Agus",
      role: undefined,
      holderKey: HolderKey.make("AGUS"),
      move: "up",
      percentBefore: 6,
      percentAfter: 6.1,
      sharesBefore: 1000,
      sharesAfter: 1100,
      netChange: 100,
      ksei: {
        day: WibDate.make("2026-11-09"),
        brokers: [BrokerCode.make("CC")],
      },
    },
    rowOf("Budi", [BUY]),
  ])
  expect(buttons().map((each) => each.getAttribute("aria-label"))).toEqual(
    Array.from({ length: 2 }, () => "1 transaction of Budi, 10 Nov 2026")
  )
  await press(buttons()[0])
  for (const within of ["td", "li"] as const)
    expect(lists(within).map(({ name }) => name)).toEqual([
      "Transactions of Budi, 10 Nov 2026",
    ])
})

test("a long list is split into tables of 20, each with its header, in order", async () => {
  const { buttons, lists } = await show([
    rowOf(
      "Budi",
      Array.from({ length: 45 }, (_, index) => ({ ...BUY, price: index }))
    ),
  ])
  await press(buttons()[0])
  const tables = lists("td")[0]?.tables ?? []
  expect(tables.map(({ name }) => name)).toEqual([
    "Transactions 1 to 20",
    "Transactions 21 to 40",
    "Transactions 41 to 45",
  ])
  expect(tables.map(({ lines }) => lines[0])).toEqual([HEADER, HEADER, HEADER])
  expect(
    tables.flatMap(({ lines }) =>
      lines.slice(1).map((line) => Number(line.split("|")[3]))
    )
  ).toEqual(Array.from({ length: 45 }, (_, index) => index))
})

test("focus on a transaction's lots shows its exact shares", async () => {
  const { buttons } = await show([rowOf("Budi", [BUY])])
  await press(buttons()[0])
  // ui-sdk opens a tooltip on focus only when a key moved it.
  await act(async () => {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true })
    )
    document.querySelector<HTMLElement>('td [role="group"] button')?.focus()
  })
  await vi.waitFor(() =>
    expect(
      [...document.querySelectorAll('[role="tooltip"]')].map(
        ({ textContent }) => textContent
      )
    ).toContain("1,054 shares as filed")
  )
})

test("opening one row draws no row's figures again, though the table draws", async () => {
  // Each time a cell reads a row's stake to draw it, that row's holder.
  const drawn: Array<string> = []
  const counted = (holder: string) =>
    Object.defineProperty(rowOf(holder, [BUY]), "percentBefore", {
      enumerable: true,
      get: () => {
        drawn.push(holder)
        return 1
      },
    })
  const { buttons, lists } = await show(["Budi", "Sari", "Agus"].map(counted))
  expect(new Set(drawn)).toEqual(new Set(["Budi", "Sari", "Agus"]))
  drawn.length = 0
  await press(buttons()[1])
  expect(lists("td").map(({ name }) => name)).toEqual([
    "Transactions of Sari, 10 Nov 2026",
  ])
  expect(drawn).toEqual([])
})

test("the table's cells follow the stock and the admin state while the rows hold", async () => {
  const { all, showAs } = await show([rowOf("Budi", [BUY])])
  const disclosureOf = () =>
    all<HTMLAnchorElement>('td a[aria-label^="Disclosure of"]').map((link) =>
      new URL(link.href).searchParams.get("stockCode")
    )
  expect(disclosureOf()).toEqual([])
  await showAs("BBCA", true)
  expect(disclosureOf()).toEqual(["BBCA"])
  await showAs("BBRI", true)
  expect(disclosureOf()).toEqual(["BBRI"])
  await showAs("BBRI", false)
  expect(disclosureOf()).toEqual([])
})
