// A Node worker thread that parses the report it is given, KSEI's or one of
// IDX's, and posts the number of stocks parsed or the parse's
// failure message. Vite bundles it (`atParseHeap` in bounded-heap.ts).
import { parentPort, workerData } from "node:worker_threads"

import { Effect } from "effect"

import { parseAbove1Month } from "@/server/holdings/above-1"
import { parseAbove5Day } from "@/server/holdings/above-5"
import { parseClassificationMonth } from "@/server/holdings/classification"
import { HoldingsDb } from "@/server/holdings/db"
import { parseInvestorTypeMonth } from "@/server/holdings/investor-type"
import { isEmptyHoldingsReport, parseKseiMonth } from "@/server/holdings/ksei"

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
const probeRead: Parse = (_date, _sha256, file) =>
  isEmptyHoldingsReport(file).pipe(Effect.map((empty) => (empty ? "empty" : 0)))

const parses: Readonly<Record<Report, Parse>> = {
  ksei: parseKseiMonth,
  "ksei-probe": probeRead,
  classification: parseClassificationMonth,
  "investor-type": parseInvestorTypeMonth,
  "above-1": parseAbove1Month,
  "above-5": parseAbove5Day,
}

Effect.runFork(
  parses[report]("2026-10-30", "sha", bytes, "2026-11-15T00:00:00Z").pipe(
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
