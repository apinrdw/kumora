// Investor Harbor's lists of stored rows, server-rendered at the largest
// read the Worker accepts (CODING_STANDARDS.md, "Bounded memory on a
// Worker"): the server renders the first ROWS_SHOWN of each, whatever its
// length.
import { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { describe, expect, test } from "vitest"

import { HolderMoves } from "@/components/investor-harbor/holder-moves"
import { StartPage } from "@/components/investor-harbor/start-page"
import { ROWS_SHOWN } from "@/components/k/bounded-rows"
import { HolderKey } from "@/domain/holdings"
import { investorHarborView } from "@/lib/investor-harbor"
import {
  DAY_ROWS,
  type InvestorHarborDayHolderMove,
} from "@/server/holdings/investor-harbor-schema"

import { renderAt } from "../../support/render-at"

const DAY = WibDate.make("2026-11-20")
const MONTH = WibDate.make("2026-10-30")

const count = (html: string, tag: string) => html.split(`<${tag}`).length - 1

const nothing = () => undefined

describe("Investor Harbor's server render at the read's cap", () => {
  test(
    "renders the first rows of the start page's Day's holder moves",
    { timeout: 60_000 },
    async () => {
      // The read's budget: the day's lines and its leavings.
      const moves = Array.from(
        { length: 2 * DAY_ROWS },
        (_, at): InvestorHarborDayHolderMove => ({
          code: StockCode.make(`S${at % 2_000}`),
          issuerName: "PT EMITEN",
          holder: `HOLDER ${at}`,
          name: `HOLDER ${at}`,
          origin: "local",
          move: "up",
          shareChange: 1_000,
          percentageChange: 10,
          stakeBefore: 500,
          stakeNow: 510,
          valueChange: 1_000_000,
          crossing: undefined,
        })
      )
      const html = await renderAt("/investor-harbor", () => (
        <StartPage
          map={{
            day: DAY,
            month: MONTH,
            refused: undefined,
            days: [DAY],
            focus: undefined,
            mostHeld: [],
            dayHolderMoves: moves,
          }}
          list={{ _tag: "Loading" }}
          onDay={nothing}
          onRefocus={nothing}
        >
          {null}
        </StartPage>
      ))
      // Its header and the first rows.
      expect(count(html, "tr")).toBe(1 + ROWS_SHOWN)
    }
  )

  test(
    "renders the first rows of a focus's holder moves",
    { timeout: 60_000 },
    async () => {
      // A stock focus's above-5% holders of a day at the cap, each moved.
      const view = Effect.runSync(
        investorHarborView({
          day: DAY,
          month: MONTH,
          refused: undefined,
          days: [DAY],
          focus: {
            kind: "stock",
            code: StockCode.make("TRUE"),
            issuerName: "PT",
          },
          links: Array.from({ length: DAY_ROWS }, (_, at) => ({
            code: StockCode.make("TRUE"),
            band: "5%" as const,
            holder: HolderKey.make(`HOLDER ${at}`),
            name: `HOLDER ${at}`,
            percentageHundredths: 600,
            shares: 1_000_000,
            origin: "local" as const,
            investorType: undefined,
            move: { kind: "up", shareChange: 1_000, percentageChange: 10 },
            gap: false,
            crossing: undefined,
          })),
          hops: [],
          custodians: [],
          issuers: [],
          closes: [],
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
        })
      )
      const moves = view.focus?.moves ?? []
      expect(moves).toHaveLength(DAY_ROWS)
      const html = await renderAt("/investor-harbor", () => (
        <HolderMoves moves={moves} focus="stock" onSelect={nothing} />
      ))
      expect(count(html, "li")).toBe(ROWS_SHOWN)
    }
  )
})
