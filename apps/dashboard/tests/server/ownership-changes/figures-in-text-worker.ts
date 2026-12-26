// Looks for a share figure in `text` in this worker thread, whose heap
// figures-in-text-heap.test.ts bounds, and posts whether it is found. Vite
// bundles it, as it does ../holdings/parse-worker.ts.
import { parentPort, workerData } from "node:worker_threads"

import { Effect, Option } from "effect"

import { missingFigure } from "@/server/ownership-changes/figures-in-text"

const { figure, text } = workerData as { figure: number; text: string }

const missing = await Effect.runPromise(
  missingFigure(
    [
      {
        holder: "PT Contoh",
        stock_code: null,
        is_director_or_commissioner: null,
        shares_before: figure,
        shares_after: null,
        voting_pct_before: null,
        voting_pct_after: null,
        transactions: [],
      },
    ],
    text
  )
)
parentPort?.postMessage(Option.isNone(missing) ? "found" : "missing")
