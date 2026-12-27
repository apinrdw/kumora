// @vitest-environment happy-dom
// The Insider tab's catch-up note and empty states (spec apinrdw/kumora#1150,
// ticket #1153), its figures in lots, a KSEI move's row (apinrdw/kumora#1173)
// and what net buying left out of a row.
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { describe, expect, onTestFinished, test, vi } from "vitest"

import { InsiderTab } from "@/components/stocks/insider-tab"
import { HolderKey } from "@/domain/holdings"
import type { LeftOutReason } from "@/domain/net-buying"
import {
  type InsiderFilter,
  KseiMoveKey,
  type PageKey,
} from "@/domain/ownership-changes"
import { DisclosureKey } from "@/server/disclosures/key"
import type { KseiMoveRow } from "@/server/ownership-changes/ksei-moves"
import type {
  FiledTabRow,
  InsiderTabRow,
} from "@/server/ownership-changes/insider-tab"
import type { InsiderCatchUp } from "@/server/ownership-changes/stock-page"
import type { StockSearch } from "@/lib/stock-search"

import { mountAt } from "../../support/render-at.tsx"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const BBCA = StockCode.make("BBCA")

const ROW: FiledTabRow = {
  kind: "filed",
  disclosure: DisclosureKey.make("20261110093000-0001"),
  number: 1,
  day: WibDate.make("2026-11-10"),
  publishedAt: "2026-11-10T02:30:00.000Z",
  holder: "Budi Santoso",
  holderKey: HolderKey.make("budi santoso"),
  role: "director-or-commissioner",
  sharesBefore: 1000,
  sharesAfter: 1500,
  percentBefore: 1,
  percentAfter: 1.5,
  netChange: 500,
  buys: 1,
  sells: 0,
  others: 0,
  averageBuyPrice: 9000,
  averageSellPrice: undefined,
  firstDay: "2026-11-05",
  lastDay: "2026-11-05",
  purposes: ["Investasi"],
  indirect: false,
  addsUp: true,
  correction: false,
  sources: [{ label: "IDX", url: "https://www.idx.id/a.pdf" }],
  ksei: undefined,
  brokers: { brokers: [], days: 0, named: 0, reasons: [] },
  transactions: [],
  counting: { reasons: [], counted: 1, replacedOn: undefined },
}

const CATCHING_UP: InsiderCatchUp = {
  caughtUp: false,
  readBack: WibDate.make("2024-03-05"),
}

const show = async ({
  rows = [],
  catchUp = CATCHING_UP,
  filter = {},
  brokers = [],
  newer,
}: {
  rows?: ReadonlyArray<InsiderTabRow>
  catchUp?: InsiderCatchUp
  filter?: InsiderFilter
  brokers?: ReadonlyArray<BrokerCode>
  newer?: PageKey
}) => {
  const setSearch = vi.fn<(change: StockSearch) => void>()
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  await mountAt(root, "/stocks/BBCA?tab=ownership-changes", () => (
    <InsiderTab
      code={BBCA}
      page={{ rows, older: undefined, newer, catchUp, brokers }}
      built={{ earliest: null, newest: null }}
      admin={false}
      readTrades={() => Effect.never}
      filter={filter}
      holder={filter.holder}
      setSearch={setSearch}
    />
  ))
  onTestFinished(async () => {
    await act(async () => root.unmount())
    container.remove()
  })
  const button = (name: string) =>
    [...container.querySelectorAll("button")].find(
      (each) => each.textContent === name
    )
  return { text: container.textContent, setSearch, button }
}

// ui-sdk opens a tooltip on focus only when a key moved it.
const focusByKey = (trigger: HTMLElement | undefined) =>
  act(async () => {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true })
    )
    trigger?.focus()
  })

const tooltips = () =>
  [...document.querySelectorAll('[role="tooltip"]')].map(
    ({ textContent }) => textContent
  )

const NOTE =
  "Read back to 5 March 2024; older ownership changes are still being read."

describe("the catch-up note", () => {
  test("says how far back the list is read while catching up", async () => {
    expect((await show({ rows: [ROW] })).text).toContain(NOTE)
  })

  test("is gone once caught up", async () => {
    const { text } = await show({ rows: [ROW], catchUp: { caughtUp: true } })
    expect(text).not.toContain("still being read")
  })

  test("names no day before any read", async () => {
    const { text } = await show({
      rows: [ROW],
      catchUp: { caughtUp: false, readBack: undefined },
    })
    expect(text).toContain("Ownership changes are still being read.")
    expect(text).not.toContain("Read back to")
  })
})

describe("an empty tab says why", () => {
  test("nothing read back to the day read so far, while catching up", async () => {
    const { text } = await show({})
    expect(text).toContain(
      "No ownership changes read for BBCA back to 5 March 2024"
    )
    // Said once, by the empty state.
    expect(text).not.toContain(NOTE)
  })

  // Not that there is none: a stock whose every ownership change failed to
  // parse has none read either.
  test("nothing read since the archive's first month, once caught up", async () => {
    const { text } = await show({ catchUp: { caughtUp: true } })
    expect(text).toContain("No ownership changes read for BBCA since July 2023")
    expect(text).not.toContain("No director")
    expect(text).not.toContain("still being read")
  })

  test("nothing read yet, before any read", async () => {
    const { text } = await show({
      catchUp: { caughtUp: false, readBack: undefined },
    })
    expect(text).toContain("No ownership changes read for BBCA yet")
  })

  test("no KSEI move either, unfiltered", async () => {
    for (const catchUp of [CATCHING_UP, { caughtUp: true } as const])
      expect((await show({ catchUp })).text).toContain(
        "There is no KSEI move since 6 December 2023 either."
      )
  })

  test.each([
    [undefined, "No ownership change or KSEI move matches these filters"],
    ["filed", "No ownership change matches these filters"],
    ["ksei", "No KSEI move matches these filters"],
  ] as const)(
    "no row of the source %s matching its filter, which Clear filters clears",
    async (source, title) => {
      const { text, button, setSearch } = await show({
        filter: { source, holder: HolderKey.make("budi santoso") },
      })
      expect(text).toContain(title)
      expect(text).not.toContain("There is no KSEI move")
      await act(async () => button("Clear filters")?.click())
      expect(setSearch).toHaveBeenCalledWith(
        expect.objectContaining({ source: undefined, holder: undefined })
      )
    }
  )

  test("nothing matching the filters, which Clear filters clears", async () => {
    for (const catchUp of [CATCHING_UP, { caughtUp: true } as const]) {
      const { text, button, setSearch } = await show({
        catchUp,
        filter: {
          role: "director-or-commissioner",
          hasBuy: true,
          hasSell: true,
          holder: HolderKey.make("budi santoso"),
        },
      })
      expect(text).toContain("matches these filters")
      expect(text).not.toContain("No ownership changes")
      await act(async () => button("Clear filters")?.click())
      expect(setSearch).toHaveBeenCalledWith({
        source: undefined,
        role: undefined,
        hasBuy: undefined,
        hasSell: undefined,
        holder: undefined,
        broker: undefined,
        older: undefined,
        newer: undefined,
      })
    }
  })

  // Older ownership changes the filters keep can still be unread.
  test("nothing matching the filters so far, while catching up", async () => {
    const filter = { source: "filed", hasBuy: true } as const
    expect((await show({ filter })).text).toContain(NOTE)
    expect(
      (await show({ filter, catchUp: { caughtUp: true } })).text
    ).not.toContain("still being read")
  })

  // Its last move can have folded into a row on a newer page, and a filter may
  // keep rows there.
  test.each([
    ["caught up", { catchUp: { caughtUp: true } }],
    ["catching up", {}],
    ["filtered", { filter: { source: "ksei", hasBuy: true } }],
  ] as const)(
    "a link's page with no row: only that, and the way to the newest page, %s",
    async (_, world) => {
      const { text, button, setSearch } = await show({ ...world, newer: {} })
      expect(text).toContain("Nothing on this page")
      expect(text).not.toMatch(
        /No ownership change|There is no KSEI move|matches these filters/
      )
      expect(button("Clear filters")).toBeUndefined()
      await act(async () => button("Newest page")?.click())
      expect(setSearch).toHaveBeenCalledWith({
        older: undefined,
        newer: undefined,
      })
    }
  )

  test("no Clear filters without a filter", async () => {
    expect((await show({})).button("Clear filters")).toBeUndefined()
  })
})

describe("the broker filter", () => {
  const [CC, YP, ZP] = ["CC", "YP", "ZP"].map((code) => BrokerCode.make(code))
  const select = () =>
    [...document.querySelectorAll<HTMLButtonElement>('[role="combobox"]')].find(
      (each) => each.labels[0]?.textContent === "Broker"
    )
  const options = async () => {
    await act(async () => select()?.click())
    return [...document.querySelectorAll<HTMLElement>('[role="option"]')]
  }

  test("offers the brokers found for the stock, and one picked opens the newest page of its rows", async () => {
    const { setSearch, text } = await show({
      rows: [ROW],
      brokers: [CC!, YP!],
    })
    expect(text).not.toContain("Broker: ")
    expect(select()?.textContent).toBe("All brokers")
    const offered = await options()
    expect(offered.map(({ textContent }) => textContent)).toEqual([
      "All brokers",
      "CC",
      "YP",
    ])
    await act(async () => offered[2]?.click())
    expect(setSearch.mock.calls).toEqual([
      [{ broker: YP, older: undefined, newer: undefined }],
    ])
  })

  test("shows the chosen one as a chip that clears it, as All brokers does", async () => {
    const { setSearch, text } = await show({
      rows: [ROW],
      brokers: [CC!, YP!],
      filter: { broker: YP },
    })
    expect(text).toContain("Broker: YP")
    expect(select()?.textContent).toBe("YP")
    const cleared = { broker: undefined, older: undefined, newer: undefined }
    await act(async () =>
      document
        .querySelector<HTMLElement>('[aria-label="Clear broker filter"]')
        ?.click()
    )
    expect(setSearch.mock.calls).toEqual([[cleared]])
    await act(async () => (await options())[0]?.click())
    expect(setSearch.mock.calls).toEqual([[cleared], [cleared]])
  })

  test("names a chosen one found on no row, and says why the list is empty", async () => {
    const { text } = await show({ brokers: [CC!], filter: { broker: ZP } })
    expect(text).toContain("Broker: ZP")
    expect(select()?.textContent).toBe("ZP")
    expect(text).toContain("matches these filters")
  })

  test("is left out where no broker is found and none is chosen", async () => {
    await show({ rows: [ROW] })
    expect(select()).toBeUndefined()
  })
})

describe("holdings in lots", () => {
  // The table's cell, and the card's line, of the one row.
  const holdings = () => {
    const found = [
      document.querySelector("td:nth-child(3)"),
      document.querySelector("li > :nth-child(2)"),
    ]
    return found.map((each) => each?.textContent)
  }

  test("an odd lot shows its hundredths, in the table and on the card", async () => {
    await show({
      rows: [
        { ...ROW, sharesBefore: 1000, sharesAfter: 15_754, netChange: 14_754 },
      ],
    })
    expect(holdings()).toEqual([
      "1.00% → 1.50%10 → 157.54 lots▲ 147.54 lots",
      "1.00% → 1.50%10 → 157.54 lots▲ 147.54 lots",
    ])
  })

  test("focus shows the shares as filed, from one tab stop in each row", async () => {
    await show({
      rows: [
        { ...ROW, sharesBefore: 15_754, sharesAfter: 1000, netChange: -14_754 },
      ],
    })
    const stops = document.querySelectorAll<HTMLElement>("td:nth-child(3) *")
    const focusable = [...stops].filter(({ tabIndex }) => tabIndex >= 0)
    expect(focusable).toHaveLength(1)
    await focusByKey(focusable[0])
    await vi.waitFor(() =>
      expect(tooltips()).toContain(
        "15,754 → 1,000 shares as filed\nNet change ▼ 14,754 shares"
      )
    )
  })

  test("an unstated side has no figure, and no net change", async () => {
    await show({
      rows: [{ ...ROW, sharesBefore: undefined, netChange: undefined }],
    })
    expect(holdings()[0]).toBe("1.00% → 1.50%— → 15 lots—")
  })

  test("with neither side stated there are no shares to show", async () => {
    await show({
      rows: [
        {
          ...ROW,
          sharesBefore: undefined,
          sharesAfter: undefined,
          netChange: undefined,
        },
      ],
    })
    expect(holdings()[0]).toBe("1.00% → 1.50%— → ——")
    expect(document.querySelector("td:nth-child(3) button")).toBeNull()
  })

  test("the note says lots, not shares", async () => {
    const { text } = await show({ rows: [ROW] })
    expect(text).toContain(
      "Lots and prices as filed, a KSEI move's lots as KSEI lists them, never adjusted for corporate actions."
    )
    expect(text).not.toContain("Shares and prices")
  })
})

describe("a KSEI move's row", () => {
  const MOVE: KseiMoveRow = {
    kind: "ksei",
    key: KseiMoveKey.make("KSEI:2026-11-09:DANA LESTARI#1"),
    day: WibDate.make("2026-11-09"),
    holder: "PT Dana Lestari",
    holderKey: HolderKey.make("DANA LESTARI"),
    role: undefined,
    move: "up",
    percentBefore: 6.11,
    percentAfter: 6.12,
    sharesBefore: 9_000_000,
    sharesAfter: 9_001_054,
    netChange: 1_054,
    ksei: { day: WibDate.make("2026-11-09"), brokers: ["custodian"] },
  }
  const cells = () =>
    [...document.querySelectorAll("td")].map(({ textContent }) => textContent)
  const card = () => document.querySelector("li")?.textContent

  test("states the stake, the net change in lots, the broker and the link, and a dash for what KSEI doesn't", async () => {
    const { text } = await show({ rows: [MOVE] })
    expect(cells()).toEqual([
      "9 Nov 2026—",
      "PT Dana LestariUp",
      "6.11% → 6.12%90,000 → 90,010.54 lots▲ 10.54 lots",
      "—",
      "——",
      "Custodian",
      "—",
      "KSEI",
    ])
    expect(card()).toBe(
      "PT Dana LestariUp6.11% → 6.12%90,000 → 90,010.54 lots▲ 10.54 lots" +
        "KSEI day9 Nov 2026Buys · Sells · Other—Avg buy—Avg sell—" +
        "Transactions—BrokersCustodianSourceKSEIPurpose—"
    )
    expect(text).not.toMatch(/Role not stated|Not counted|undefined|NaN/)
  })

  test("with no broker in KSEI's record shows a dash for it", async () => {
    await show({ rows: [{ ...MOVE, ksei: { ...MOVE.ksei, brokers: [] } }] })
    expect(cells()[5]).toBe("—")
    expect(card()).toContain("Brokers—Source")
  })

  test("with no holding stated shows a dash for it, and the exact net change on focus", async () => {
    await show({
      rows: [{ ...MOVE, sharesBefore: undefined, sharesAfter: undefined }],
    })
    expect(cells()[2]).toBe("6.11% → 6.12%— → —▲ 10.54 lots")
    await focusByKey(
      document.querySelector<HTMLElement>("td:nth-child(3) button") ?? undefined
    )
    await vi.waitFor(() =>
      expect(tooltips()).toContain("Net change ▲ 1,054 shares")
    )
  })

  test("tags a director or commissioner, and says on focus which report the role comes from, in the table and on the card", async () => {
    await show({ rows: [{ ...MOVE, role: "director-or-commissioner" }] })
    expect(cells()[1]).toBe("PT Dana LestariUpDirector/commissioner")
    for (const at of ["td:nth-child(2) button", "li > :first-child button"]) {
      const tag = document.querySelector<HTMLElement>(at)
      expect(tag?.textContent).toBe("Director/commissioner")
      await focusByKey(tag ?? undefined)
      await vi.waitFor(() =>
        expect(tooltips()).toContain(
          "Role as stated in the holder's newest ownership change for this stock. KSEI's record states none."
        )
      )
    }
  })

  test.each([undefined, "neither"] as const)(
    "has no role tag for the role %s",
    async (role) => {
      await show({ rows: [{ ...MOVE, role }] })
      expect(cells()[1]).toBe("PT Dana LestariUp")
    }
  )

  test("shows the exact shares on focus, in the table and on the card", async () => {
    await show({ rows: [MOVE] })
    for (const at of ["td:nth-child(3) button", "li > :nth-child(2)"]) {
      await focusByKey(document.querySelector<HTMLElement>(at) ?? undefined)
      await vi.waitFor(() =>
        expect(tooltips()).toContain(
          "9,000,000 → 9,001,054 shares in KSEI's record\nNet change ▲ 1,054 shares"
        )
      )
    }
  })

  test.each([
    [
      "new",
      { percentAfter: 5.12, sharesAfter: 5_200_054 },
      "New",
      "below 5% → 5.12%— → 52,000.54 lots—",
      "— → 5,200,054 shares in KSEI's record",
    ],
    [
      "off list",
      { percentBefore: 5.03, sharesBefore: 5_100_000 },
      "Off list",
      "5.03% → below 5%51,000 → — lots—",
      "5,100,000 → — shares in KSEI's record",
    ],
  ] as const)(
    "%s: the side KSEI doesn't list is below the threshold, and no net change",
    async (move, side, tag, stake, exact) => {
      await show({
        rows: [
          {
            ...MOVE,
            move,
            percentBefore: undefined,
            percentAfter: undefined,
            sharesBefore: undefined,
            sharesAfter: undefined,
            netChange: undefined,
            ...side,
          },
        ],
      })
      expect(cells()[1]).toBe(`PT Dana Lestari${tag}`)
      expect(cells()[2]).toBe(stake)
      await focusByKey(
        document.querySelector<HTMLElement>("td:nth-child(3) button") ??
          undefined
      )
      await vi.waitFor(() => expect(tooltips()).toContain(exact))
    }
  )

  test("a name with no holder key links to no holder", async () => {
    await show({ rows: [{ ...MOVE, holder: "PT", holderKey: undefined }] })
    expect(document.querySelector("td:nth-child(2) a")).toBeNull()
    expect(cells()[1]).toBe("PTUp")
  })

  test("the tab says from when and for whom KSEI's record is, with rows and without", async () => {
    for (const rows of [[MOVE], []])
      expect((await show({ rows })).text).toContain(
        "KSEI moves start on 6 December 2023 and cover only holders above 5%."
      )
  })

  test("the source filter picks All, Filed or KSEI from the newest page", async () => {
    const { setSearch } = await show({ rows: [MOVE] })
    const options = [
      ...document.querySelectorAll<HTMLElement>('[role="radio"]'),
    ]
    expect(options.map(({ textContent }) => textContent)).toEqual([
      "All",
      "Filed",
      "KSEI",
    ])
    await act(async () => options[2]?.click())
    expect(setSearch).toHaveBeenCalledWith({
      source: "ksei",
      older: undefined,
      newer: undefined,
    })
  })
})

describe("what net buying left out of a row", () => {
  // The tooltip triggers among the row's tags, in the table and on the card.
  const tags = () =>
    ["td:nth-child(2) button", "li > :first-child button"].map((at) =>
      [...document.querySelectorAll<HTMLElement>(at)].map(
        ({ textContent }) => textContent
      )
    )
  const detail = async () => {
    await focusByKey(
      document.querySelector<HTMLElement>("td:nth-child(2) button") ?? undefined
    )
    // Beside the info tip's.
    await vi.waitFor(() => expect(tooltips()).toHaveLength(2))
    return tooltips().find((text) => text !== "About Insider")
  }
  const counting = (
    counted: number,
    reasons: ReadonlyArray<LeftOutReason>,
    replacedOn?: string
  ): Pick<FiledTabRow, "counting"> => ({
    counting: {
      counted,
      reasons,
      replacedOn:
        replacedOn === undefined ? undefined : WibDate.make(replacedOn),
    },
  })

  test.each([
    [
      "all of it, for one reason",
      counting(0, ["repo"]),
      "Not counted Repo",
      "Net buying doesn't count this report: repo.",
    ],
    [
      "all of it, for several",
      counting(0, ["share-lending", "other-transaction"]),
      "Not counted Share lending, other transaction",
      "Net buying doesn't count this report: share lending, other transaction.",
    ],
    [
      "a rights issue",
      counting(0, ["share-offer"]),
      "Not counted Tender, rights, buyback or similar",
      "Net buying doesn't count this report: tender, rights, buyback or similar.",
    ],
    [
      "all of it, as a later report states it again",
      counting(0, ["replaced"], "2026-11-12"),
      "Not counted Replaced by the report of 12 Nov 2026",
      "Net buying doesn't count this report: replaced by the report of 12 Nov 2026.",
    ],
    [
      "some of its transactions",
      { ...counting(2, ["repo", "pay-in-shares"]), buys: 3, sells: 1 },
      "Some not counted Repo, pay in shares",
      "Insider trades: 2 of this report's 4 transactions. Not counted: repo, pay in shares.",
    ],
  ])(
    "%s: a tag with the reason, the detail on focus",
    async (_, row, tag, text) => {
      await show({ rows: [{ ...ROW, ...row }] })
      expect(tags()).toEqual([[tag], [tag]])
      expect(await detail()).toBe(text)
    }
  )

  test("nothing, or a report nothing judged: no tag", async () => {
    await show({ rows: [ROW] })
    expect(tags()).toEqual([[], []])
    await show({ rows: [{ ...ROW, counting: undefined }] })
    expect(tags()).toEqual([[], []])
  })

  test.each([
    [
      "its shares wrong",
      counting(0, ["not-adding-up"]),
      "The ownership change's shares don't reconcile. Its figures are shown as filed.\nIts shares don't count toward net buying.",
    ],
    [
      "only a date wrong",
      counting(1, []),
      "A transaction's date in the ownership change doesn't reconcile. Its figures are shown as filed.\nIts shares count toward net buying, which covers the last year.",
    ],
    [
      "a date wrong, and a repo",
      counting(0, ["repo"]),
      "A transaction's date in the ownership change doesn't reconcile. Its figures are shown as filed.\nNet buying doesn't count this report: repo.",
    ],
    [
      "nothing judged",
      { counting: undefined },
      "The ownership change's shares or dates don't reconcile. Its figures are shown as filed.",
    ],
  ])(
    "a row not adding up, %s: its one badge says whether its shares count",
    async (_, row, text) => {
      await show({ rows: [{ ...ROW, addsUp: false, ...row }] })
      expect(tags()).toEqual([["Not adding up"], ["Not adding up"]])
      expect(await detail()).toBe(text)
    }
  )
})

// The parser keeps a date that isn't real as filed, its row not adding up.
test("a transaction day that isn't a real date shows as filed", async () => {
  const { text } = await show({
    rows: [
      { ...ROW, firstDay: "2026-13-05", lastDay: "not a date", addsUp: false },
    ],
  })
  expect(text).toContain("2026-13-05 – not a date")
  expect(text).not.toMatch(/undefined|NaN/)
})

test("the info tip says an ownership change waiting to be read, or that couldn't be, isn't listed", async () => {
  await show({ rows: [ROW], catchUp: { caughtUp: true } })
  const about = document.querySelector<HTMLButtonElement>(
    'button[aria-label^="About"]'
  )
  await act(async () => about?.click())
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain(
      "One still waiting to be read, or whose figures couldn't be read, isn't listed."
    )
  )
})
