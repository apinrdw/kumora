// A Node worker thread that reads the register report it is given, and posts
// how many rows it has or the read's failure message. It runs in plain Node,
// outside Vitest's aliases, as parse-worker.ts does.
import "./src-alias.ts"

import { parentPort, workerData } from "node:worker_threads"

import { Effect } from "effect"

const { readRegisterReport } =
  await import("../../../src/server/holdings/register-report.ts")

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
