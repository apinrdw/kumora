// A Node worker thread that holds an Investor Tides read of `lines` lines, each
// a New or Off-list holder with the longest texts a parse keeps (ADR 0045)
// and a full Trend, and renders the Investor Tides page from it as the
// server render does (investor-tides-heap.test.ts). It posts the lines the
// page counts and the table rows rendered, or the failure's message. Vite
// bundles it (`bundled` in bounded-heap.ts).
import { parentPort, workerData } from "node:worker_threads"

import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { StockCode, WibDate } from "@workspace/relay"
import { TooltipProvider } from "@workspace/ui/components/tooltip"
import { Effect } from "effect"

import { InvestorTidesPage } from "@/components/investor-tides/investor-tides"
import { type MoveKind, TREND_PERIODS } from "@/domain/holdings"
import { investorTidesView } from "@/lib/investor-tides"
import type { InvestorTidesRead } from "@/server/holdings/investor-tides"

import { serverRender } from "./server-render.ts"

const { kind, lines } = workerData as {
  readonly kind: MoveKind
  readonly lines: number
}

const padded = (text: string, length: number) => text.padEnd(length, "X")

const PERIOD = WibDate.make("2026-11-25")
const AGAINST = WibDate.make("2026-11-24")
const counts = {
  new: lines / 2,
  up: 0,
  down: 0,
  transfer: 0,
  offList: lines / 2,
}

// 50 stocks, as the derivation's test at the caps has.
const read: InvestorTidesRead = {
  kind,
  periods: [AGAINST, PERIOD],
  period: PERIOD,
  against: AGAINST,
  lines: Array.from({ length: lines }, (_, at) => {
    const entered = at % 2 === 0
    return {
      code: StockCode.make(`S${String(at % 50).padStart(3, "0")}`),
      issuerName: padded(`ISSUER ${at % 50}`, 128),
      holder: padded(`HOLDER ${at}`, 128),
      name: padded(`HOLDER ${at}`, 256),
      aliases: [],
      renamedFrom: undefined,
      move: entered ? "new" : "off list",
      custodians: kind === "daily" ? [padded(`CUSTODIAN ${at}`, 128)] : [],
      shareChange: entered ? 1_000_000 + at : -1_000_000 - at,
      stake: entered ? { now: 500 + (at % 100) } : { before: 500 + (at % 100) },
      percentageChange: undefined,
      transfer: undefined,
      trend: Array.from({ length: TREND_PERIODS }, (_period, cell) =>
        cell === TREND_PERIODS - 1 ? (entered ? "in" : "out") : at + cell
      ),
    }
  }),
  // Every stock with a close, so each has a tide and a tile.
  closes: Array.from({ length: 50 }, (_, at) => ({
    code: StockCode.make(`S${String(at).padStart(3, "0")}`),
    close: 1_000 + at,
  })),
  strip: [{ period: PERIOD, counts, tide: { in: 1e12, out: -1e12 } }],
}

function Page() {
  const moves = Effect.runSync(investorTidesView(read))
  return (
    <TooltipProvider>
      <InvestorTidesPage
        kind={kind}
        moves={moves}
        direction="all"
        filter="all"
        search=""
        stock={undefined}
        onDirection={() => {}}
        onStock={() => {}}
        onFilter={() => {}}
        onSearch={() => {}}
        onPeriod={() => {}}
        onKind={() => {}}
      />
    </TooltipProvider>
  )
}

const router = createRouter({
  routeTree: createRootRoute({ component: Page }),
  history: createMemoryHistory({ initialEntries: ["/investor-tides"] }),
})

Effect.runFork(
  Effect.gen(function* () {
    yield* Effect.promise(() => router.load())
    const { rows, found } = yield* serverRender(
      <RouterProvider router={router} />,
      {
        moved: /(\d+ holders above \d% moved)/,
        crossed: /(\d+ in · \d+ out)/,
      }
    )
    return `${found.get("moved") ?? "none"}, crossings ${found.get("crossed") ?? "none"}; ${rows} rows`
  }).pipe(
    Effect.catchCause((cause) => Effect.succeed(String(cause))),
    Effect.tap((message) => Effect.sync(() => parentPort?.postMessage(message)))
  )
)
