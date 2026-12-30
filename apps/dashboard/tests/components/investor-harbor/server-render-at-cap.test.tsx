// Investor Harbor's lists of stored rows, server-rendered at the largest
// read the Worker accepts (CODING_STANDARDS.md, "Bounded memory on a
// Worker"): the server renders the first ROWS_SHOWN of each, whatever its
// length.
import { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { describe, expect, test } from "vitest"

import { ControlBar } from "@/components/investor-harbor/control-bar"
import { HolderMoves } from "@/components/investor-harbor/holder-moves"
import { HolderRows } from "@/components/investor-harbor/holder-rows"
import { ROWS_SHOWN } from "@/components/k/bounded-rows"
import { CustodianId, HolderKey } from "@/domain/holdings"
import { investorHarborView } from "@/lib/investor-harbor"
import {
  DAY_ROWS,
  type InvestorHarborRead,
} from "@/server/holdings/investor-harbor-schema"

import { renderAt } from "../../support/render-at"

const DAY = WibDate.make("2026-11-20")
const MONTH = WibDate.make("2026-10-30")

const count = (html: string, tag: string) => html.split(`<${tag}`).length - 1

const nothing = () => undefined

const TRUE = StockCode.make("TRUE")

// A stock focus's view of `holders` above-5% holders of a day, each moved,
// and `accounts` securities accounts of its first holder, each at a
// custodian of its own.
const viewAtCap = (holders: number, accounts = 0) =>
  Effect.runSync(
    investorHarborView({
      day: DAY,
      month: MONTH,
      focus: { kind: "stock", code: TRUE, issuerName: "PT" },
      links: Array.from({ length: holders }, (_, at) => ({
        code: TRUE,
        band: "5%" as const,
        holder: HolderKey.make(`HOLDER ${at}`),
        name: `HOLDER ${at}`,
        percentageHundredths: 600,
        shares: 1_000_000,
        origin: "local" as const,
        investorType: undefined,
        move: { kind: "up", shareChange: 1_000, percentageChange: 10 },
        crossing: undefined,
      })),
      hops: [],
      custodians: Array.from({ length: accounts }, (_, at) => ({
        code: TRUE,
        holder: HolderKey.make("HOLDER 0"),
        custodian: CustodianId.make(`NAME:CUSTODIAN ${at}`),
        broker: undefined,
        name: `CUSTODIAN ${at}`,
        shares: 1_000,
      })),
      issuers: [],
      closes: [],
      splits: [],
      offList: [],
      offListCut: false,
      registerReport: undefined,
      owners: [],
      reported: [],
      reportedCut: false,
      undrawnRows: [],
      unreadReport: undefined,
    } satisfies InvestorHarborRead)
  )

describe("Investor Harbor's server render at the read's cap", () => {
  test(
    "renders the first rows of a focus's holder moves",
    { timeout: 60_000 },
    async () => {
      // A stock focus's above-5% holders of a day at the cap, each moved.
      const view = viewAtCap(DAY_ROWS)
      const moves = view.focus?.moves ?? []
      expect(moves).toHaveLength(DAY_ROWS)
      const html = await renderAt("/investor-harbor", () => (
        <HolderMoves moves={moves} focus="stock" onSelect={nothing} />
      ))
      expect(count(html, "li")).toBe(ROWS_SHOWN)
    }
  )

  test(
    "draws a Control bar segment for the first 100 holders at 5% or more, and one for the rest",
    { timeout: 60_000 },
    async () => {
      const { focus } = viewAtCap(DAY_ROWS)
      if (focus?.kind !== "stock") throw new Error("TRUE is a stock")
      const html = await renderAt("/investor-harbor", () => (
        <ControlBar focus={focus} day={DAY} />
      ))
      expect(count(html, "li")).toBe(101)
    }
  )

  test(
    "renders the first securities accounts of a holder's row, its holders' rows with them",
    { timeout: 60_000 },
    async () => {
      // Every account of the day is the first holder's.
      const { focus } = viewAtCap(DAY_ROWS, DAY_ROWS)
      if (focus?.kind !== "stock") throw new Error("TRUE is a stock")
      const html = await renderAt("/investor-harbor", () => (
        <HolderRows focus={focus} nodes={new Map()} onSelect={nothing} />
      ))
      // Its holders' rows, their accounts, and Under 1%.
      expect(count(html, "li")).toBe(ROWS_SHOWN + ROWS_SHOWN + 1)
    }
  )
})
