// A Node worker thread that seeds a memory HoldingsDb with one stock's
// above-5% days and above-1% months (above-5-at-cap.ts, above-1-at-cap.ts),
// reads its stock page and renders its Daily holders and Major holders
// panels, in a memory router, as the page's server render does (stock-page-heap.test.ts). It
// posts the periods read, what each panel's summary says and the table rows
// rendered, or the failure's message. Vite bundles it (`bundled` in
// bounded-heap.ts), so it is handed the migrations.
import { parentPort, workerData } from "node:worker_threads"

import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { StockCode } from "@workspace/relay"
import { Effect } from "effect"

import { Month } from "@/domain/holdings"
import { DailyHolders } from "@/components/stocks/daily-holders"
import { MajorHolders } from "@/components/stocks/major-holders"
import { ArchiveDb } from "@/server/archive/archive-db"
import { HoldingsDb } from "@/server/holdings/db"
import { stockPage } from "@/server/holdings/stock-page"

import { memoryD1 } from "../memory-d1.ts"
import { seedAbove1AtCap, seedAbove1Churn } from "./above-1-at-cap.ts"
import { seedAbove5AtCap, seedAbove5Churn } from "./above-5-at-cap.ts"
import { seedCompositionsAtCap } from "./composition-at-cap.ts"
import { serverRender } from "./server-render.ts"
import { workerArchiveDb, workerHoldingsDb } from "./worker-holdings-db.ts"

export interface StockPageSeed {
  readonly migrations: Record<string, string>
  // Each day's holders, of `accounts` securities accounts each; `churn`
  // gives every day holders no other day has.
  readonly days: {
    readonly dates: ReadonlyArray<string>
    readonly holders: number
    readonly accounts: number
    readonly churn: boolean
  }
  // Each month's holders, a row each; `churn` gives every month holders no
  // other month has.
  readonly months: {
    readonly dates: ReadonlyArray<string>
    readonly holders: number
    readonly churn: boolean
  }
  // The classification report's months, the stock in every classification.
  readonly compositions: ReadonlyArray<string>
}

const { migrations, days, months, compositions } = workerData as StockPageSeed
const CODE = StockCode.make("CAPS")

const db = memoryD1(migrations)
if (days.churn)
  seedAbove5Churn(db, days.dates, CODE, days.holders, days.accounts)
else seedAbove5AtCap(db, days.dates, [CODE], days.holders)
if (months.churn) seedAbove1Churn(db, months.dates, CODE, months.holders)
else seedAbove1AtCap(db, months.dates, [CODE], months.holders)
seedCompositionsAtCap(db, compositions, CODE)

// The periods read and the newest one's holders.
const read = (
  periods: ReadonlyArray<{ holders: ReadonlyArray<unknown> }>,
  unit: string
) => `${periods.length} ${unit} of ${periods.at(-1)?.holders.length ?? 0}`

Effect.runFork(
  Effect.gen(function* () {
    const page = yield* stockPage(CODE, undefined)
    // In a memory router, as the page is, so the panels' links resolve.
    const router = createRouter({
      routeTree: createRootRoute({ component: () => panels }),
      history: createMemoryHistory({ initialEntries: [`/stocks/${CODE}`] }),
    })
    const panels = (
      <>
        <DailyHolders
          code={CODE}
          days={page.dailyHolders}
          day={undefined}
          onDay={() => {}}
        />
        <MajorHolders
          code={CODE}
          months={page.majorHolders}
          holdingsMonth={Month.make("9999-12")}
          pick={{ months: [], onMonth: () => {} }}
        />
      </>
    )
    yield* Effect.promise(() => router.load())
    const { rows, found } = yield* serverRender(
      <RouterProvider router={router} />,
      {
        daily:
          /<p data-summary="daily-holders"[^>]*>(\d+ holders? holds?)[^<]*?: ([^<]*)</,
        earlier: /Earlier holders · (?:<!-- -->)?(\d+)/,
        major:
          /<p data-summary="major-holders"[^>]*>(\d+ holders? holds?)[^<]*?: ([^<]*)</,
      }
    )
    return [
      `${page.compositions.length} compositions`,
      `${read(page.dailyHolders, "days")}, ${read(page.majorHolders, "months")}`,
      `daily ${found.get("daily") ?? "none"}, ${found.get("earlier") ?? 0} earlier`,
      `major ${found.get("major") ?? "none"}`,
      `${rows} rows`,
    ].join("; ")
  }).pipe(
    Effect.catchCause((cause) => Effect.succeed(String(cause))),
    Effect.tap((message) =>
      Effect.sync(() => parentPort?.postMessage(message))
    ),
    Effect.provideService(HoldingsDb, workerHoldingsDb(db)),
    Effect.provideService(ArchiveDb, workerArchiveDb)
  )
)
