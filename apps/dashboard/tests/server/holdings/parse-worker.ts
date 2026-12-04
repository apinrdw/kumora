// A Node worker thread that parses the report it is given, KSEI's or one of
// IDX's, and posts the number of stocks parsed or the parse's
// failure message. It runs in plain Node, outside Vitest's aliases, so it
// resolves `@/` to src/ itself (src-alias.ts).
import "./src-alias.ts"

import { parentPort, workerData } from "node:worker_threads"

import { Effect } from "effect"

import { HoldingsDb } from "../../../src/server/holdings/db.ts"
import type { Report } from "./bounded-heap.ts"

const { report, bytes } = workerData as {
  readonly report: Report
  readonly bytes: Uint8Array
}

type Parse = (
  date: string,
  sha256: string,
  bytes: Uint8Array,
  parsedAt: string
) => Effect.Effect<number | "empty", { readonly message: string }, HoldingsDb>

// A Deep backfill probe's read of a Securities holdings file.
const { isEmptyHoldingsReport } =
  await import("../../../src/server/holdings/ksei.ts")
const probeRead: Parse = (_date, _sha256, file) =>
  isEmptyHoldingsReport(file).pipe(Effect.map((empty) => (empty ? "empty" : 0)))

const parse: Parse =
  report === "ksei-probe"
    ? probeRead
    : report === "ksei"
      ? (await import("../../../src/server/holdings/ksei.ts")).parseKseiMonth
      : report === "classification"
        ? (await import("../../../src/server/holdings/classification.ts"))
            .parseClassificationMonth
        : report === "investor-type"
          ? (await import("../../../src/server/holdings/investor-type.ts"))
              .parseInvestorTypeMonth
          : report === "above-1"
            ? (await import("../../../src/server/holdings/above-1.ts"))
                .parseAbove1Month
            : (await import("../../../src/server/holdings/above-5.ts"))
                .parseAbove5Day

Effect.runFork(
  parse("2026-10-30", "sha", bytes, "2026-11-15T00:00:00Z").pipe(
    Effect.match({
      onSuccess: (stocks) =>
        stocks === "empty"
          ? "An empty holdings report"
          : `Parsed ${stocks} stocks`,
      onFailure: (error) => error.message,
    }),
    Effect.tap((message) =>
      Effect.sync(() => parentPort?.postMessage(message))
    ),
    Effect.provideService(HoldingsDb, { batch: () => Effect.succeed([]) })
  )
)
