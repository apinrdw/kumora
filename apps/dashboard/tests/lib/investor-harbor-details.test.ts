// The node details read every figure of the holding a node is drawn at from
// that holding, whatever the focus and wherever the node sits (codex review
// of apinrdw/kumora#893, rounds 2 and 3).
import { describe, expect, it } from "@effect/vitest"
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { CustodianId, HolderKey, Month } from "@/domain/holdings"
import { investorHarborView } from "@/lib/investor-harbor"
import { nodeDetailsOf } from "@/lib/investor-harbor-details"
import { shownMoveOf } from "@/lib/investor-harbor-graph"
import type {
  InvestorHarborLink,
  InvestorHarborOffList,
  InvestorHarborRead,
} from "@/server/holdings/investor-harbor-schema"

const DAY = WibDate.make("2026-11-20")

const CLOSES: Record<string, number> = { TRUE: 1_000, TLKM: 500 }

const held = (
  holder: string,
  code: string,
  hundredths: number,
  more: Partial<InvestorHarborLink> = {}
): InvestorHarborLink => ({
  code: StockCode.make(code),
  band: hundredths >= 500 ? "5%" : "1%",
  holder: HolderKey.make(holder),
  name: holder,
  percentageHundredths: hundredths,
  shares: hundredths * 1_000,
  origin: "local",
  investorType: "CP",
  move: undefined,
  crossing: undefined,
  gap: false,
  ...more,
})

const left = (holder: string, code: string): InvestorHarborOffList => ({
  code: StockCode.make(code),
  band: "5%",
  holder: HolderKey.make(holder),
  name: holder,
  since: WibDate.make("2026-11-19"),
  percentageHundredths: 600,
})

const through = (
  holder: string,
  code: string,
  custodian: string,
  shares = 100_000
) => ({
  code: StockCode.make(code),
  holder: HolderKey.make(holder),
  custodian: CustodianId.make(custodian),
  broker: BrokerCode.make(custodian),
  name: `BROKER ${custodian}`,
  shares,
})

const readOf = (
  read: Pick<InvestorHarborRead, "focus" | "links"> &
    Partial<InvestorHarborRead>
): InvestorHarborRead => ({
  day: DAY,
  month: WibDate.make("2026-10-30"),
  refused: undefined,
  days: [DAY],
  hops: [],
  custodians: [],
  issuers: [],
  closes: Object.entries(CLOSES).map(([code, close]) => ({
    code: StockCode.make(code),
    close,
  })),
  offList: [],
  offListCut: false,
  registerReport: undefined,
  owners: [],
  reported: [],
  reportedCut: false,
  undrawnRows: [],
  unreadReport: undefined,
  mostHeld: [],
  dayHolderMoves: [],
  ...read,
})

const UP = { kind: "up", shareChange: 50_000, percentageChange: 8 } as const
const DOWN = {
  kind: "down",
  shareChange: -20_000,
  percentageChange: -6,
} as const

const A_TRUE = held("A", "TRUE", 700, { move: UP })
const B_TRUE = held("B", "TRUE", 200)
const A_TLKM = held("A", "TLKM", 300, { move: DOWN })
const GONE_TRUE = left("GONE", "TRUE")

const STOCK = readOf({
  focus: { kind: "stock", code: StockCode.make("TRUE"), issuerName: "TRUE" },
  links: [A_TRUE, B_TRUE],
  hops: [A_TLKM],
  offList: [GONE_TRUE],
  custodians: [through("A", "TRUE", "YP"), through("A", "TLKM", "CC")],
  registerReport: {
    period: Month.make("2026-10"),
    day: WibDate.make("2026-11-10"),
    url: "https://www.idx.id/StaticData/true.pdf",
  },
  owners: [
    {
      code: StockCode.make("TRUE"),
      holder: HolderKey.make("MEITY"),
      name: "MEITY",
      direct: true,
      through: undefined,
      route: undefined,
      percentage: "0,706 %",
      thousandths: 706,
    },
  ],
})

const AH_TRUE = held("A", "TRUE", 700, { move: UP })
const AH_TLKM = held("A", "TLKM", 300)
const X_TRUE = held("X", "TRUE", 900, {
  crossing: { kind: "up into 5%", monthHundredths: 450 },
})
const X_TLKM = held("X", "TLKM", 150, { move: DOWN })
const Y_TLKM = held("Y", "TLKM", 200, { move: UP })
const A_ASRI = left("A", "ASRI")

const HOLDER = readOf({
  focus: { kind: "holder", key: HolderKey.make("A"), name: "A", of: undefined },
  links: [AH_TRUE, AH_TLKM],
  // X is drawn once, at its largest: TRUE's.
  hops: [X_TLKM, X_TRUE, Y_TLKM],
  offList: [A_ASRI],
  custodians: [
    through("A", "TRUE", "YP"),
    through("X", "TLKM", "PD"),
    through("X", "TRUE", "CC"),
  ],
})

const AC_TRUE = held("A", "TRUE", 700, { move: UP })
const AC_TLKM = held("A", "TLKM", 600, { move: DOWN })
const BC_TRUE = held("B", "TRUE", 800, { move: DOWN })
const GONE_ASRI = left("GONE", "ASRI")

const CUSTODIAN = readOf({
  focus: {
    kind: "custodian",
    id: CustodianId.make("YP"),
    broker: BrokerCode.make("YP"),
    name: "MIRAE",
  },
  // A is drawn once, at its largest: TRUE's.
  links: [AC_TLKM, AC_TRUE, BC_TRUE],
  offList: [GONE_ASRI],
  custodians: [
    through("A", "TRUE", "YP"),
    through("A", "TLKM", "YP"),
    through("B", "TRUE", "YP"),
    through("B", "TRUE", "CC"),
  ],
})

type Source =
  | { readonly holding: InvestorHarborLink }
  | { readonly left: InvestorHarborOffList }
  | { readonly none: { readonly shares: number | undefined } }

interface Row {
  readonly focus: string
  readonly position: string
  readonly read: InvestorHarborRead
  readonly node: string
  readonly source: Source
  readonly where: string
  // Its securities accounts' custodians.
  readonly accounts: ReadonlyArray<string>
}

const ROWS: ReadonlyArray<Row> = [
  {
    focus: "stock",
    position: "5% band holder",
    read: STOCK,
    node: "holder:A",
    source: { holding: A_TRUE },
    where: "5% and above in TRUE",
    accounts: ["YP"],
  },
  {
    focus: "stock",
    position: "1% band holder",
    read: STOCK,
    node: "holder:B",
    source: { holding: B_TRUE },
    where: "1% to 5% in TRUE",
    accounts: [],
  },
  {
    focus: "stock",
    position: "Off list",
    read: STOCK,
    node: "holder:GONE",
    source: { left: GONE_TRUE },
    where: "Off list in TRUE",
    accounts: [],
  },
  {
    focus: "stock",
    position: "second-hop stock",
    read: STOCK,
    node: "stock:TLKM",
    source: { none: { shares: undefined } },
    where: "A hop beyond the bands",
    accounts: [],
  },
  {
    focus: "stock",
    position: "owner",
    read: STOCK,
    node: "holder:MEITY",
    source: { none: { shares: undefined } },
    where: "No stake on the map",
    accounts: [],
  },
  {
    focus: "stock",
    position: "custodian",
    read: STOCK,
    node: "custodian:YP",
    source: { none: { shares: 100_000 } },
    where: "A hop beyond the bands",
    accounts: [],
  },
  {
    focus: "holder",
    position: "5% band stock",
    read: HOLDER,
    node: "stock:TRUE",
    source: { holding: AH_TRUE },
    where: "5% and above held by A",
    accounts: ["YP"],
  },
  {
    focus: "holder",
    position: "1% band stock",
    read: HOLDER,
    node: "stock:TLKM",
    source: { holding: AH_TLKM },
    where: "1% to 5% held by A",
    accounts: [],
  },
  {
    focus: "holder",
    position: "Off list",
    read: HOLDER,
    node: "stock:ASRI",
    source: { left: A_ASRI },
    where: "Off list held by A",
    accounts: [],
  },
  {
    focus: "holder",
    position: "second-hop satellite at its largest",
    read: HOLDER,
    node: "holder:X",
    source: { holding: X_TRUE },
    where: "5% and above in TRUE",
    accounts: ["CC"],
  },
  {
    focus: "holder",
    position: "second-hop satellite",
    read: HOLDER,
    node: "holder:Y",
    source: { holding: Y_TLKM },
    where: "1% to 5% in TLKM",
    accounts: [],
  },
  {
    focus: "holder",
    position: "custodian",
    read: HOLDER,
    node: "custodian:CC",
    source: { none: { shares: 100_000 } },
    where: "A hop beyond the bands",
    accounts: [],
  },
  {
    focus: "custodian",
    position: "holder at its largest",
    read: CUSTODIAN,
    node: "holder:A",
    source: { holding: AC_TRUE },
    where: "5% and above in TRUE through MIRAE",
    accounts: ["YP"],
  },
  {
    focus: "custodian",
    position: "holder",
    read: CUSTODIAN,
    node: "holder:B",
    source: { holding: BC_TRUE },
    where: "5% and above in TRUE through MIRAE",
    accounts: ["YP", "CC"],
  },
  {
    focus: "custodian",
    position: "Off list",
    read: CUSTODIAN,
    node: "holder:GONE",
    source: { left: GONE_ASRI },
    where: "Off list in ASRI through MIRAE",
    accounts: [],
  },
  {
    focus: "custodian",
    position: "second-hop stock",
    read: CUSTODIAN,
    node: "stock:TRUE",
    source: { none: { shares: undefined } },
    where: "A hop beyond the bands",
    accounts: [],
  },
  {
    focus: "custodian",
    position: "other custodian",
    read: CUSTODIAN,
    node: "custodian:CC",
    source: { none: { shares: 100_000 } },
    where: "A hop beyond the bands",
    accounts: [],
  },
]

// What the details show of `source`, at the closes of `CLOSES`.
const expectedOf = Effect.fnUntraced(function* (source: Source) {
  if ("holding" in source) {
    const { holding } = source
    const close = CLOSES[holding.code]
    const valued = (shares: number | undefined) =>
      close === undefined || shares === undefined ? undefined : shares * close
    return {
      holding: {
        code: holding.code,
        holder: holding.holder,
        band: holding.band,
        percentageHundredths: holding.percentageHundredths,
        shares: holding.shares,
        move: holding.move,
        shownMove: yield* shownMoveOf(holding),
        value: valued(holding.shares),
        moveValue: valued(holding.move?.shareChange),
      },
      left: undefined,
      stake: {
        hundredths: holding.percentageHundredths,
        value: valued(holding.shares),
        shares: holding.shares,
      },
    }
  }
  if ("left" in source)
    return {
      holding: undefined,
      left: source.left,
      stake: {
        hundredths: source.left.percentageHundredths,
        value: undefined,
        shares: undefined,
      },
    }
  return {
    holding: undefined,
    left: undefined,
    stake: {
      hundredths: undefined,
      value: undefined,
      shares: source.none.shares,
    },
  }
})

describe("nodeDetailsOf", () => {
  it.effect.each(ROWS)(
    "a $focus focus's $position ($node) shows its own holding",
    (row) =>
      Effect.gen(function* () {
        const { focus } = yield* investorHarborView(row.read)
        if (focus === undefined) return yield* Effect.die("no focus")
        const details = yield* nodeDetailsOf(focus, row.node)
        const expected = yield* expectedOf(row.source)
        expect(details?.node.id).toBe(row.node)
        expect(
          details?.holding === undefined
            ? undefined
            : {
                code: details.holding.code,
                holder: details.holding.holder,
                band: details.holding.band,
                percentageHundredths: details.holding.percentageHundredths,
                shares: details.holding.shares,
                move: details.holding.move,
                shownMove: details.holding.shownMove,
                value: details.holding.value,
                moveValue: details.holding.moveValue,
              }
        ).toEqual(expected.holding)
        expect(details?.left).toEqual(expected.left)
        expect(details?.where).toBe(row.where)
        expect(details?.stake).toEqual(expected.stake)
        expect(details?.accounts.map(({ custodian }) => custodian)).toEqual(
          row.accounts
        )
        // Each account is of the very holding shown.
        for (const account of details?.accounts ?? [])
          expect([account.code, account.holder]).toEqual([
            details?.holding?.code,
            details?.holding?.holder,
          ])
      })
  )

  it.effect.each([
    {
      focus: "stock",
      read: STOCK,
      node: "holder:A",
      others: [["stock:TLKM", "down"]],
    },
    {
      focus: "holder",
      read: HOLDER,
      node: "holder:X",
      others: [["stock:TLKM", "down"]],
    },
    {
      focus: "custodian",
      read: CUSTODIAN,
      node: "holder:A",
      others: [["stock:TLKM", "down"]],
    },
  ])(
    "a $focus focus's $node lists its other holdings with their own moves",
    ({ read, node, others }) =>
      Effect.gen(function* () {
        const { focus } = yield* investorHarborView(read)
        if (focus === undefined) return yield* Effect.die("no focus")
        const details = yield* nodeDetailsOf(focus, node)
        expect(
          details?.others.map((other) => [other.node.id, other.move])
        ).toEqual(others)
      })
  )
})
