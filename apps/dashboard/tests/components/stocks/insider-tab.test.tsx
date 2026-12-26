// @vitest-environment happy-dom
// The Insider tab's catch-up note and empty states (spec apinrdw/kumora#1150,
// ticket #1153).
import { StockCode, WibDate } from "@workspace/relay"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { describe, expect, onTestFinished, test, vi } from "vitest"

import { InsiderTab } from "@/components/stocks/insider-tab"
import { HolderKey } from "@/domain/holdings"
import type { LeftOutReason } from "@/domain/net-buying"
import type { InsiderFilter } from "@/domain/ownership-changes"
import { DisclosureKey } from "@/server/disclosures/key"
import type { InsiderTabRow } from "@/server/ownership-changes/insider-tab"
import type { InsiderCatchUp } from "@/server/ownership-changes/stock-page"
import type { StockSearch } from "@/lib/stock-search"

import { mountAt } from "../../support/render-at.tsx"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const BBCA = StockCode.make("BBCA")

const ROW: InsiderTabRow = {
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
}: {
  rows?: ReadonlyArray<InsiderTabRow>
  catchUp?: InsiderCatchUp
  filter?: InsiderFilter
}) => {
  const setSearch = vi.fn<(change: StockSearch) => void>()
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  await mountAt(root, "/stocks/BBCA?tab=ownership-changes", () => (
    <InsiderTab
      code={BBCA}
      page={{ rows, older: undefined, newer: undefined, catchUp }}
      admin={false}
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

  test("no ownership change matching the filters, which Clear filters clears", async () => {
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
      expect(text).toContain("No ownership change matches these filters")
      expect(text).not.toContain("No ownership changes")
      await act(async () => button("Clear filters")?.click())
      expect(setSearch).toHaveBeenCalledWith({
        role: undefined,
        hasBuy: undefined,
        hasSell: undefined,
        holder: undefined,
        older: undefined,
        newer: undefined,
      })
    }
  })

  test("no Clear filters without a filter", async () => {
    expect((await show({})).button("Clear filters")).toBeUndefined()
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
      "Lots and prices as filed, never adjusted for corporate actions."
    )
    expect(text).not.toContain("Shares and prices")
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
  ): Pick<InsiderTabRow, "counting"> => ({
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
      "Net buying counts 2 of this report's 4 transactions. Not counted: repo, pay in shares.",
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
