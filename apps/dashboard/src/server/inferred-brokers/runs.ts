// The inferred broker runs on the shared run machinery (src/server/archive/):
// a row each in ArchiveDb, one in progress at a time. They are a run kind of
// the disclosure archive, whose ownership changes they match and whose bucket
// the cutover import lists: it never held a record of one, so the import only
// marks the kind imported.
import { type ArchiveSource, hourlyRunIdAt } from "../archive/run.ts"
import { writeRunRow } from "../archive/run-rows.ts"
import { scheduledRun } from "../archive/runs.ts"
import {
  InferredBrokerResult,
  InferredBrokerTrigger,
  runningInferredBrokerResult,
} from "./run-result.ts"

const INFERRED_BROKER_RUNS = {
  runName: "Inferred broker run",
  archive: "disclosure",
  runKind: "match-inferred-brokers",
  runsPrefix: "inferred-broker-runs/",
  triggers: InferredBrokerTrigger.literals,
  runIdAt: hourlyRunIdAt,
  result: InferredBrokerResult,
  summary: InferredBrokerResult,
  summaryCounts: {},
  readersPastRetention: {},
  running: runningInferredBrokerResult,
} satisfies ArchiveSource<
  InferredBrokerTrigger,
  InferredBrokerResult,
  InferredBrokerResult
>

export const writeInferredBrokerRun = (result: InferredBrokerResult) =>
  writeRunRow(INFERRED_BROKER_RUNS, result)

// What the cron's firing runs (cron.ts): a run named after its hour, unless a
// run is still in progress. Two at once would write the same matches, each
// deleting what the other stores.
export const scheduledInferredBrokerRun = (scheduledTime: number) =>
  scheduledRun(INFERRED_BROKER_RUNS, scheduledTime)
