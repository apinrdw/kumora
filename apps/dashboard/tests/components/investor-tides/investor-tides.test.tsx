// @vitest-environment happy-dom
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { act, useState } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, describe, expect, test, vi } from "vitest"

import { InvestorTidesPage } from "@/components/investor-tides/investor-tides"
import { ROWS_SHOWN } from "@/components/k/bounded-rows"
import type * as SegmentedControl from "@/components/k/segmented-control"
import type * as HolderCells from "@/components/stocks/holder-cells"
import type { HolderId } from "@/lib/holder-identity"
import type { MoveKind } from "@/domain/holdings"
import type { ListedPrice } from "@/domain/share-splits"
import {
  type Direction,
  type InvestorTides,
  investorTidesOf,
  type MoveFilter,
  type UnvaluedLine,
} from "@/lib/investor-tides"

// What was drawn since a test last emptied it: each stock's rows, by its link
// to Investor Harbor, and the page's and the rail's own controls, by label.
const drawn = vi.hoisted(() => new Array<string | undefined>())
vi.mock("@/components/stocks/holder-cells", async (importOriginal) => {
  const real = await importOriginal<typeof HolderCells>()
  return {
    ...real,
    OpenInvestorHarborLink: (
      props: Parameters<typeof real.OpenInvestorHarborLink>[0]
    ) => {
      drawn.push(props.search.stock)
      return real.OpenInvestorHarborLink(props)
    },
  }
})
vi.mock("@/components/k/segmented-control", async (importOriginal) => {
  const real = await importOriginal<typeof SegmentedControl>()
  const Real = real.KSegmentedControl
  return {
    ...real,
    KSegmentedControl: (props: Parameters<typeof Real>[0]) => {
      drawn.push(props.label)
      return <Real {...props} />
    },
  }
})

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const line = (
  code: string,
  name: string,
  move: UnvaluedLine["move"],
  through: ReadonlyArray<string>,
  stake: UnvaluedLine["stake"],
  shareChange?: number
): UnvaluedLine => ({
  code: StockCode.make(code),
  issuerName: `${code} TBK`,
  holder: `${name}#1` as HolderId,
  name,
  aliases: [],
  renamedFrom: undefined,
  move,
  through: through.map((each) =>
    each === "custodian" ? "custodian" : BrokerCode.make(each)
  ),
  shareChange,
  stake,
  percentageChange:
    stake.before !== undefined && stake.now !== undefined
      ? stake.now - stake.before
      : undefined,
  transfer: undefined,
  trend: [
    null,
    1000,
    move === "new" ? "in" : move === "off list" ? "out" : -500,
  ],
})

const LINES = [
  {
    ...line(
      "ENRG",
      "MAYBANK SEKURITAS INDONESIA",
      "up",
      ["ZP"],
      { before: 657, now: 658 },
      20_000
    ),
    renamedFrom: "PT MAYBANK SEKURITAS INDONESIA - REGISTRAR",
  },
  line(
    "ENRG",
    "CGS INTERNATIONAL SEKURITAS INDONESIA",
    "down",
    ["YU"],
    { before: 685, now: 684 },
    -500
  ),
  line(
    "NSSS",
    "PT SAMUEL TUMBUH BERSAMA",
    "new",
    ["IF"],
    { now: 3430 },
    8_162_940_500
  ),
  line(
    "NSSS",
    "PARADISO RESOURCES LTD",
    "off list",
    ["custodian"],
    { before: 531 },
    -1_263_800_000
  ),
]

const CLOSES = new Map([
  [StockCode.make("ENRG"), 1_000],
  [StockCode.make("NSSS"), 100],
  [StockCode.make("TRUE"), 50],
])

const STRIP: InvestorTides["strip"] = [
  {
    period: WibDate.make("2026-11-18"),
    counts: { new: 0, up: 1, down: 0, transfer: 0, offList: 0 },
    tide: undefined,
  },
  {
    period: WibDate.make("2026-11-19"),
    counts: { new: 3, up: 6, down: 3, transfer: 0, offList: 1 },
    tide: { in: 5e11, out: -2e11 },
  },
  {
    period: WibDate.make("2026-11-20"),
    counts: { new: 1, up: 1, down: 1, transfer: 0, offList: 1 },
    tide: { in: 697_320_748_250, out: -7_378_616_760 },
  },
]

const daily = (
  lines: ReadonlyArray<UnvaluedLine> = LINES,
  closes: ReadonlyMap<StockCode, ListedPrice> | "not read" = CLOSES,
  uncounted: ReadonlyMap<StockCode, WibDate> = new Map()
) =>
  Effect.runSync(
    investorTidesOf(
      {
        kind: "daily",
        period: WibDate.make("2026-11-20"),
        against: WibDate.make("2026-11-19"),
        strip: STRIP,
      },
      lines,
      closes,
      uncounted
    )
  )

const MOVES = daily()

const container = document.createElement("div")
document.body.append(container)
const root = createRoot(container)
afterEach(() => act(() => root.render(null)))

// The page in a memory router, so its links resolve, holding the filters,
// the search and the picked stock as the route's URL would; each period and
// kind picked is recorded.
const render = async (
  moves: InvestorTides | undefined,
  kind: MoveKind = moves?.kind ?? "daily"
) => {
  const picked: Array<string> = []
  function Stateful() {
    const [direction, setDirection] = useState<Direction>("all")
    const [filter, setFilter] = useState<MoveFilter>("all")
    const [search, setSearch] = useState("")
    const [stock, setStock] = useState<StockCode>()
    return (
      <>
        <InvestorTidesPage
          kind={kind}
          moves={moves}
          direction={direction}
          filter={filter}
          search={search}
          stock={stock}
          onDirection={setDirection}
          onFilter={setFilter}
          onSearch={setSearch}
          onPeriod={(period) => picked.push(period)}
          onKind={(next) => picked.push(next)}
          onStock={setStock}
        />
      </>
    )
  }
  const router = createRouter({
    routeTree: createRootRoute({ component: Stateful }),
    history: createMemoryHistory({ initialEntries: ["/investor-tides"] }),
  })
  await act(() => router.load())
  await act(async () => root.render(<RouterProvider router={router} />))
  return picked
}

const text = () => container.textContent ?? ""

// The headline's lines, under the title.
const headline = () =>
  [
    ...(container.querySelector("h1")?.parentElement?.nextElementSibling
      ?.children ?? []),
  ].map((each) => each.textContent)

// The rows of the rail's panel named `title`.
const panel = (title: string) =>
  [
    ...container.querySelectorAll(
      `[role="region"][aria-label="${title} list"] li`
    ),
  ].map((each) => each.textContent)

// Each stock's line: its code, issuer, crossings, links and tide.
const stocks = () =>
  [...container.querySelectorAll("tbody[data-stock]")].map(
    (tbody) => tbody.querySelector('th[scope="rowgroup"]')?.textContent
  )

// Each mover's cells but its Trend.
const rows = () =>
  [...container.querySelectorAll("tbody tr[data-move]")].map((tr) =>
    [...tr.querySelectorAll(":scope > td, :scope > th")]
      .filter((cell) => cell.querySelector("svg") === null)
      .map((cell) =>
        cell.hasAttribute("data-through")
          ? [...cell.querySelectorAll("[data-chip]")]
              .map((chip) => chip.textContent)
              .join(" ")
          : cell.textContent
      )
  )

const button = (name: string) => {
  const found = [...container.querySelectorAll("button")].find(
    (each) =>
      each.getAttribute("aria-label") === name ||
      each.textContent?.startsWith(name)
  )
  expect(found).toBeDefined()
  return found as HTMLButtonElement
}

const radios = (group: string) =>
  [
    ...container.querySelectorAll<HTMLButtonElement>(
      `[role="radiogroup"][aria-label="${group}"] button[role="radio"]`
    ),
  ].map((each) => ({
    label: each.textContent,
    checked: each.getAttribute("aria-checked") === "true",
    click: () => act<void>(() => each.click()),
  }))

const radio = (group: string, label: string) => {
  const found = radios(group).find((each) => each.label?.startsWith(label))
  expect(found).toBeDefined()
  return found as NonNullable<typeof found>
}

// The stocks lit in the list.
const lit = () =>
  [...container.querySelectorAll("tbody[data-lit]")].map((each) =>
    each.getAttribute("data-stock")
  )

const listed = (code: string) => {
  const found = container.querySelector(`tbody[data-stock="${code}"]`)
  expect(found).not.toBeNull()
  return found as Element
}

// Moves the pointer from one element to another; null is off the page. React
// makes its enter and leave events of these two.
const movePointer = (
  from: Element | null,
  to: Element | null,
  pointerType = "mouse"
) =>
  act<void>(() => {
    from?.dispatchEvent(
      new PointerEvent("pointerout", {
        bubbles: true,
        pointerType,
        relatedTarget: to,
      })
    )
    to?.dispatchEvent(
      new PointerEvent("pointerover", {
        bubbles: true,
        pointerType,
        relatedTarget: from,
      })
    )
  })

const typeSearch = (value: string) =>
  act<void>(() => {
    const input = container.querySelector(
      'input[aria-label="Search stock, holder or broker"]'
    ) as HTMLInputElement
    // The prototype's setter, so React sees the value change.
    Reflect.set(HTMLInputElement.prototype, "value", value, input)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })

describe("Investor Tides", () => {
  test("heads the day's moves and biggest tides, and lists its stocks by stock code", async () => {
    await render(MOVES)
    expect(headline()).toEqual([
      "4 holder moves in 2 stocks, 20 Nov 2026 vs 19 Nov",
      "Biggest in NSSS ▲ Rp689.92 B",
    ])
    expect(text()).toContain("IDX above-5% report·Valued at the day's close")
    expect(stocks()).toEqual([
      "ENRGENRG TBKInvestor Harbor▲ Rp19.5 M naik",
      "NSSSNSSS TBKCrossings 1 in · 1 outInvestor Harbor▲ Rp689.92 B naik",
    ])
    // Within a stock, the largest value first.
    expect(rows()).toEqual([
      [
        "MAYBANK SEKURITAS INDONESIARenamed from PT MAYBANK SEKURITAS INDONESIA - REGISTRAR",
        "Up",
        "ZP",
        "▲ Rp20 M naik",
        "▲ 200 naik",
        "6.57% → 6.58%▲ 0.01% naik",
      ],
      [
        "CGS INTERNATIONAL SEKURITAS INDONESIA",
        "Down",
        "YU",
        "▼ Rp500 K turun",
        "▼ 5 turun",
        "6.85% → 6.84%▼ 0.01% turun",
      ],
      [
        "PT SAMUEL TUMBUH BERSAMA",
        "New",
        "IF",
        "at least▲ Rp697.3 B naik",
        "▲ 81,629,405 naik",
        "under 5% → 34.30%",
      ],
      [
        "PARADISO RESOURCES LTD",
        "Off list",
        "Custodian",
        "at least▼ Rp7.38 B turun",
        "▼ 12,638,000 turun",
        "5.31% → under 5%",
      ],
    ])
    // A stake's change takes its direction's color.
    expect(
      [...container.querySelectorAll("tbody tr[data-move] td div > span")]
        .filter((each) => each.textContent?.startsWith("▲") ?? false)
        .map((each) => each.className)
    ).toEqual([expect.stringContaining("text-up")])
  })

  test("lights the stock under the pointer, on the list or the rail", async () => {
    await render(MOVES)
    expect(lit()).toEqual([])
    await movePointer(null, listed("ENRG"))
    expect(lit()).toEqual(["ENRG"])
    await movePointer(listed("ENRG"), listed("NSSS"))
    expect(lit()).toEqual(["NSSS"])
    const ranked = button("ENRG tide +Rp19.5 M")
    await movePointer(listed("NSSS"), ranked)
    expect(lit()).toEqual(["ENRG"])
    // A holder's move in a panel lights its stock.
    const move = button("PT SAMUEL TUMBUH BERSAMA")
    await movePointer(ranked, move)
    expect(lit()).toEqual(["NSSS"])
    await movePointer(move, null)
    expect(lit()).toEqual([])
  })

  test("keeps the picked stock lit while the pointer is on no stock", async () => {
    await render(MOVES)
    const ranked = button("ENRG tide +Rp19.5 M")
    await act<void>(() => ranked.click())
    expect(lit()).toEqual(["ENRG"])
    await movePointer(null, listed("NSSS"))
    expect(lit()).toEqual(["NSSS"])
    expect(listed("ENRG").hasAttribute("data-picked")).toBe(true)
    await movePointer(listed("NSSS"), null)
    expect(lit()).toEqual(["ENRG"])
    await act<void>(() => ranked.click())
    expect(lit()).toEqual([])
  })

  test("leaves the stock a finger tapped lit, not the one it last touched", async () => {
    await render(MOVES)
    const ranked = button("NSSS tide +Rp689.92 B")
    await movePointer(null, ranked, "touch")
    expect(lit()).toEqual(["NSSS"])
    await movePointer(ranked, null, "touch")
    await act<void>(() => ranked.click())
    expect(lit()).toEqual(["NSSS"])
    await movePointer(null, listed("ENRG"), "touch")
    await movePointer(listed("ENRG"), null, "touch")
    expect(lit()).toEqual(["NSSS"])
  })

  test("draws only the stocks a move of the pointer lights and unlights", async () => {
    const codes = Array.from(
      { length: 12 },
      (_, at) => `AAA${"ABCDEFGHIJKL"[at]}`
    )
    await render(
      daily(
        codes.map((code) =>
          line(code, "HOLDER", "up", ["ZP"], { before: 600, now: 610 }, 1_000)
        )
      )
    )
    const drawnBy = async (from: Element | null, to: Element | null) => {
      drawn.length = 0
      await movePointer(from, to)
      return [...drawn]
    }
    expect(await drawnBy(null, listed("AAAC"))).toEqual(["AAAC"])
    expect(await drawnBy(listed("AAAC"), listed("AAAD"))).toEqual([
      "AAAC",
      "AAAD",
    ])
    // Another part of the same stock.
    const within = listed("AAAD").querySelector("tr[data-move]")
    expect(await drawnBy(listed("AAAD"), within)).toEqual([])
    expect(await drawnBy(within, null)).toEqual(["AAAD"])
    await act<void>(() =>
      listed("AAAA").querySelector<HTMLElement>("button")?.click()
    )
    expect(lit()).toEqual(["AAAA"])
    expect(await drawnBy(null, listed("AAAC"))).toEqual(["AAAA", "AAAC"])
  })

  test("ranks each stock's tide, in to the right", async () => {
    await render(MOVES)
    expect(
      [
        ...container.querySelectorAll(
          "button[aria-label$=' M'], button[aria-label$=' B']"
        ),
      ]
        .map((each) => each.getAttribute("aria-label"))
        .filter((label) => label?.includes(" tide "))
    ).toEqual(["NSSS tide +Rp689.92 B", "ENRG tide +Rp19.5 M"])
  })

  test("filters by move, its options counting each", async () => {
    await render(MOVES)
    expect(radios("Move").map(({ label }) => label)).toEqual([
      "All 4",
      "New 1",
      "Up 1",
      "Down 1",
      "Transfer 0",
      "Off list 1",
    ])
    await radio("Move", "Off list").click()
    expect(radio("Move", "Off list").checked).toBe(true)
    expect(rows().map((row) => row[0])).toEqual(["PARADISO RESOURCES LTD"])
    // A stock keeps its whole tide while its rows narrow.
    expect(stocks()).toEqual([
      "NSSSNSSS TBKCrossings 1 in · 1 outInvestor Harbor▲ Rp689.92 B naik",
    ])
  })

  test("keeps only the stocks whose tide ran in, or out", async () => {
    await render(
      daily([
        ...LINES,
        line("TRUE", "DJONI", "down", ["YP"], { before: 900, now: 880 }, -1e6),
      ])
    )
    await radio("Direction", "Out").click()
    expect(stocks()).toEqual(["TRUETRUE TBKInvestor Harbor▼ Rp50 M turun"])
    await radio("Direction", "In").click()
    expect(stocks().map((each) => each?.slice(0, 4))).toEqual(["ENRG", "NSSS"])
  })

  // CMNP on 24 Nov 2026: Hamka's 290,000,000 shares left HSBC for
  // Profindo (RG), his total unchanged.
  test("shows a Transfer's brokers from and to, the lots that moved, and no tide", async () => {
    const hamka: UnvaluedLine = {
      ...line(
        "CMNP",
        "MOHAMMAD JUSUF HAMKA",
        "transfer",
        ["RG", "custodian"],
        { before: 922, now: 922 },
        0
      ),
      transfer: {
        from: ["custodian"],
        to: [BrokerCode.make("RG")],
        shares: 290_000_000,
      },
      trend: [null, "transfer"],
    }
    await render(daily([...LINES, hamka]))
    expect(radio("Move", "All").label).toBe("All 5")
    await radio("Move", "Transfer").click()
    expect(stocks()).toEqual([
      "CMNPCMNP TBKInvestor HarborNo tide · Transfer only",
    ])
    expect(rows()).toEqual([
      [
        "MOHAMMAD JUSUF HAMKA",
        "Transfer",
        "Custodian RG",
        "—",
        "2,900,000",
        "9.22% → 9.22%0.00% tidak berubah",
      ],
    ])
    expect(container.querySelector("[data-through]")?.textContent).toBe(
      "Custodian→RG"
    )
    expect(text()).toContain("No tide: 1 stock (transfer only 1)")
  })

  test("gives a stock without a close no tide, and its values none", async () => {
    await render(daily(LINES, new Map([[StockCode.make("ENRG"), 1_000]])))
    expect(stocks()).toEqual([
      "ENRGENRG TBKInvestor Harbor▲ Rp19.5 M naik",
      "NSSSNSSS TBKCrossings 1 in · 1 outInvestor HarborNo tide · No close",
    ])
    expect(rows().map((row) => row[3])).toEqual([
      "▲ Rp20 M naik",
      "▼ Rp500 K turun",
      "—",
      "—",
    ])
    expect(text()).toContain("No tide: 1 stock (no close 1)")
  })

  test("says a stock's split is held, not that it has no close", async () => {
    await render(
      daily(
        LINES,
        new Map<StockCode, ListedPrice>([
          [StockCode.make("ENRG"), 1_000],
          [StockCode.make("NSSS"), "split held"],
        ])
      )
    )
    expect(stocks()[1]).toBe(
      "NSSSNSSS TBKCrossings 1 in · 1 outInvestor HarborNo tide · Split held"
    )
    expect(text()).toContain("No tide: 1 stock (split held 1)")
  })

  test("says when no stock has a close", async () => {
    await render(daily(LINES, new Map()))
    expect(headline()).toEqual([
      "4 holder moves in 2 stocks, 20 Nov 2026 vs 19 Nov",
      "No stock has a close for it, so no tide.",
    ])
  })

  test("blames no close for none but the stocks without one", async () => {
    await render(
      daily(
        LINES,
        new Map<StockCode, ListedPrice>([
          [StockCode.make("ENRG"), "split held"],
        ])
      )
    )
    expect(headline()?.[1]).toBe("No stock has a tide.")
    expect(text()).toContain("No tide: 2 stocks (no close 1, split held 1)")
  })

  test("says the closes couldn't be read, not that there were none", async () => {
    await render(daily(LINES, "not read"))
    expect(headline()).toEqual([
      "4 holder moves in 2 stocks, 20 Nov 2026 vs 19 Nov",
      "The closes couldn't be read, so no values.",
    ])
    expect(stocks()).toEqual([
      "ENRGENRG TBKInvestor HarborNo tide · Closes not read",
      "NSSSNSSS TBKCrossings 1 in · 1 outInvestor HarborNo tide · Closes not read",
    ])
    expect(text()).toContain("No tide: 2 stocks (closes not read 2)")
    expect(text()).not.toMatch(/no close/i)
  })

  test("says a stock's list counts the shares from before its split", async () => {
    await render(
      daily(
        LINES,
        CLOSES,
        new Map([[StockCode.make("ENRG"), WibDate.make("2026-11-19")]])
      )
    )
    expect(stocks()).toEqual([
      "ENRGENRG TBKInvestor Harbor▲ Rp19.5 M naikKSEI's list still counts the shares from before the split of 19 Nov 2026.",
      "NSSSNSSS TBKCrossings 1 in · 1 outInvestor Harbor▲ Rp689.92 B naik",
    ])
  })

  test("picks a stock from its tide, and again to drop it", async () => {
    await render(MOVES)
    const nsss = () => container.querySelector('tbody[data-stock="NSSS"]')
    await act<void>(() => button("▲ Rp689.92 B naik").click())
    expect(nsss()?.hasAttribute("data-picked")).toBe(true)
    await act<void>(() => button("▲ Rp689.92 B naik").click())
    expect(nsss()?.hasAttribute("data-picked")).toBe(false)
  })

  test("lists the shown stocks' largest moves, brokers, stake changes and crossings", async () => {
    await render(MOVES)
    expect(panel("Largest holder moves")).toEqual([
      "PT SAMUEL TUMBUH BERSAMANSSS · Newat least▲ Rp697.3 B naik",
      "PARADISO RESOURCES LTDNSSS · Off listat least▼ Rp7.38 B turun",
      "MAYBANK SEKURITAS INDONESIAENRG · Up▲ Rp20 M naik",
      "CGS INTERNATIONAL SEKURITAS INDONESIAENRG · Down▼ Rp500 K turun",
    ])
    // Each move's whole value counts toward its first broker.
    expect(panel("Brokers")).toEqual([
      "IF1 move▲ Rp697.3 B naik",
      "Custodian1 move▼ Rp7.38 B turun",
      "ZP1 move▲ Rp20 M naik",
      "YU1 move▼ Rp500 K turun",
    ])
    expect(panel("Biggest stake changes")).toEqual([
      "MAYBANK SEKURITAS INDONESIAENRG · 6.57% → 6.58%▲ 0.01% naik",
      "CGS INTERNATIONAL SEKURITAS INDONESIAENRG · 6.85% → 6.84%▼ 0.01% turun",
    ])
    expect(panel("Crossings")).toEqual([
      "PT SAMUEL TUMBUH BERSAMANSSS · Newat least▲ Rp697.3 B naik",
      "PARADISO RESOURCES LTDNSSS · Off listat least▼ Rp7.38 B turun",
    ])
    // A row picks its stock.
    await act<void>(() => button("PARADISO RESOURCES LTD").click())
    expect(
      container
        .querySelector('tbody[data-stock="NSSS"]')
        ?.hasAttribute("data-picked")
    ).toBe(true)
  })

  test("picks the one panel shown where the rail is one column", async () => {
    await render(MOVES)
    // Which panels the picker hides at 100rem to 160rem.
    const off = () =>
      [...container.querySelectorAll("section[data-off] h2")].map(
        (each) => each.textContent
      )
    expect(
      radios("Panel").map(({ label, checked }) => [label, checked])
    ).toEqual([
      ["Largest moves", true],
      ["Brokers", false],
      ["Stakes", false],
      ["Crossings", false],
    ])
    expect(off()).toEqual(["Brokers", "Biggest stake changes", "Crossings"])
    await radio("Panel", "Brokers").click()
    expect(off()).toEqual([
      "Largest holder moves",
      "Biggest stake changes",
      "Crossings",
    ])
  })

  test("has no brokers in a month, whose report lists no accounts", async () => {
    await render(MONTHLY)
    expect(panel("Brokers")).toEqual([])
    expect(text()).toContain(
      "The above-1% report lists no accounts, so a month has no brokers."
    )
  })

  test("searches stock, issuer, holder and broker code", async () => {
    await render(MOVES)
    await typeSearch("zp")
    expect(rows().map((row) => row[0])).toEqual([
      "MAYBANK SEKURITAS INDONESIARenamed from PT MAYBANK SEKURITAS INDONESIA - REGISTRAR",
    ])
    await typeSearch("nsss")
    expect(rows()).toHaveLength(2)
    await typeSearch("paradiso")
    expect(stocks().map((each) => each?.slice(0, 4))).toEqual(["NSSS"])
    await typeSearch("no such holder")
    expect(rows()).toEqual([])
    expect(text()).toContain("No holder matches. Clear the search or pick All.")
  })

  test("renders every move of a period longer than the server renders, and filters and searches them all", async () => {
    // One move past the server's bound, in few stocks: each stock's links cost
    // more to render than its moves.
    const count = ROWS_SHOWN + 1
    const lines = Array.from({ length: count }, (_, at) =>
      line(
        `S${String(at % 10).padStart(3, "0")}`,
        `HOLDER ${String(at).padStart(3, "0")}`,
        "new",
        ["ZP"],
        { now: 9000 - at },
        1_000
      )
    )
    await render(daily(lines))
    expect(rows()).toHaveLength(count)
    expect(radio("Move", "New").label).toBe(`New ${count}`)
    await typeSearch(`holder ${ROWS_SHOWN}`)
    expect(rows().map((row) => row[0])).toEqual([`HOLDER ${ROWS_SHOWN}`])
    await typeSearch("")
    expect(rows()).toHaveLength(count)
  })

  test("links each stock to its Daily holders on the day and to Investor Harbor", async () => {
    await render(MOVES)
    expect(
      [...container.querySelectorAll("tbody[data-stock] a")].map((link) =>
        link.getAttribute("href")
      )
    ).toEqual([
      "/stocks/ENRG?tab=holdings&holdersDay=2026-11-20#daily-holders",
      "/investor-harbor?stock=ENRG",
      "/stocks/NSSS?tab=holdings&holdersDay=2026-11-20#daily-holders",
      "/investor-harbor?stock=NSSS",
    ])
  })

  test("tapes the last days' tides, picking one on click", async () => {
    const picked = await render(MOVES)
    expect(text()).toContain("Last 3 trading days")
    expect(
      button("18 Nov 2026: no tide, 1 holder moves").getAttribute(
        "aria-pressed"
      )
    ).toBe("false")
    const day = button(
      "19 Nov 2026: in +Rp500 B, out −Rp200 B, 13 holder moves"
    )
    expect(
      button(
        "20 Nov 2026: in +Rp697.32 B, out −Rp7.38 B, 4 holder moves"
      ).getAttribute("aria-pressed")
    ).toBe("true")
    await act<void>(() => day.click())
    expect(picked).toEqual(["2026-11-19"])
  })

  test("says when nothing moved, or nothing is compared", async () => {
    await render(daily([]))
    expect(headline()).toEqual([
      "0 holder moves in 0 stocks, 20 Nov 2026 vs 19 Nov",
    ])
    expect(text()).toContain("No holder above 5% moved on 20 Nov 2026.")
    await render({
      ...daily([]),
      period: WibDate.make("2026-06-11"),
      against: undefined,
      strip: [],
    })
    expect(text()).toContain(
      "11 Jun 2026 is the first day parsed, so nothing to compare it with."
    )
  })

  test("says so before any day is parsed", async () => {
    await render(undefined)
    expect(text()).toContain("No day of IDX's above-5% report is parsed yet.")
    expect(container.querySelector("table")).toBeNull()
  })

  test("toggles between Daily and Monthly", async () => {
    const picked = await render(MOVES)
    expect(
      radios("Kind").map(({ label, checked }) => [label, checked])
    ).toEqual([
      ["Daily", true],
      ["Monthly", false],
    ])
    await radio("Kind", "Monthly").click()
    expect(picked).toEqual(["monthly"])
  })

  test("offers the toggle before a month is parsed", async () => {
    const picked = await render(undefined, "monthly")
    expect(text()).toContain("No month of IDX's above-1% report is parsed yet.")
    await radio("Kind", "Daily").click()
    expect(picked).toEqual(["daily"])
  })
})

const MONTHLY = Effect.runSync(
  investorTidesOf(
    {
      kind: "monthly",
      period: WibDate.make("2026-08-31"),
      against: WibDate.make("2026-04-30"),
      strip: [
        {
          period: WibDate.make("2026-04-30"),
          counts: { new: 3, up: 3, down: 5, transfer: 0, offList: 6 },
          tide: undefined,
        },
        {
          period: WibDate.make("2026-08-31"),
          counts: { new: 1, up: 1, down: 0, transfer: 0, offList: 1 },
          tide: { in: 1e12, out: -1e11 },
        },
      ],
    },
    [
      {
        ...line("TLKM", "DANANTARA", "new", [], { now: 5157 }, 5_000_000_000),
        trend: [null, "out", "in"],
      },
      line(
        "TLKM",
        "THE BANK OF NEW YORK MELLON",
        "up",
        [],
        { before: 594, now: 631 },
        362_889_000
      ),
      line("TRUE", "DJONI", "off list", [], { before: 509 }, -200_000_000),
    ],
    new Map([
      [StockCode.make("TLKM"), 3_000],
      [StockCode.make("TRUE"), 50],
    ]),
    new Map()
  )
)

describe("Investor Tides, Monthly", () => {
  test("heads the month's ≥1% moves, with no Through column", async () => {
    await render(MONTHLY)
    expect(headline()).toEqual([
      "3 holder moves in 2 stocks, Aug 2026 vs Apr",
      "Biggest in TLKM ▲ Rp15,797.8 B · Biggest out TRUE ▼ Rp8.04 B",
    ])
    expect(
      [...container.querySelectorAll("thead th")].map((th) => th.textContent)
    ).toEqual(["Holder", "Move", "Value", "Lots", "Stake", "Trend"])
    expect(rows()).toEqual([
      [
        "DANANTARA",
        "New",
        "at least▲ Rp14,709.13 B naik",
        "▲ 50,000,000 naik",
        "under 1% → 51.57%",
      ],
      [
        "THE BANK OF NEW YORK MELLON",
        "Up",
        "▲ Rp1,088.67 B naik",
        "▲ 3,628,890 naik",
        "5.94% → 6.31%▲ 0.37% naik",
      ],
      [
        "DJONI",
        "Off list",
        "at least▼ Rp8.04 B turun",
        "▼ 2,000,000 turun",
        "5.09% → under 1%",
      ],
    ])
    expect(
      container
        .querySelector("tbody tr[data-move] svg")
        ?.getAttribute("aria-label")
    ).toBe("DANANTARA: change in lots on each of the last 3 months")
  })

  test("links each stock to its Major holders in the month, and Investor Harbor", async () => {
    await render(MONTHLY)
    expect(
      [...container.querySelectorAll("tbody[data-stock] a")].map((link) =>
        link.getAttribute("href")
      )
    ).toEqual([
      "/stocks/TLKM?tab=holdings&month=2026-08#major-holders",
      "/investor-harbor?stock=TLKM",
      "/stocks/TRUE?tab=holdings&month=2026-08#major-holders",
      "/investor-harbor?stock=TRUE",
    ])
  })

  test("tapes the last months' tides, picking one on click", async () => {
    const picked = await render(MONTHLY)
    expect(text()).toContain("Last 2 months")
    await act<void>(() => button("Apr 2026: no tide, 17 holder moves").click())
    expect(picked).toEqual(["2026-04-30"])
  })

  test("says when the month is the first parsed", async () => {
    await render({
      ...MONTHLY,
      period: WibDate.make("2026-02-27"),
      against: undefined,
      lines: [],
      stocks: [],
      strip: [],
    })
    expect(text()).toContain(
      "Feb 2026 is the first month parsed, so nothing to compare it with."
    )
  })
})
