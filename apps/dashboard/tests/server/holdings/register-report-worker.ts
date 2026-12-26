// A Node worker thread that reads the register report it is given, and posts
// how many rows it has or the read's failure message. Vite bundles
// it, as it does parse-worker.ts.
import { parentPort, workerData } from "node:worker_threads"

import { Effect } from "effect"

import { readRegisterReport } from "@/server/holdings/register-report"

Effect.runFork(
  readRegisterReport((workerData as { readonly bytes: Uint8Array }).bytes).pipe(
    Effect.match({
      onSuccess: (read) =>
        read._tag === "Report" ? `Read ${read.rows.length} rows` : read._tag,
      onFailure: (error) => error.message,
    }),
    Effect.tap((message) => Effect.sync(() => parentPort?.postMessage(message)))
  )
)
