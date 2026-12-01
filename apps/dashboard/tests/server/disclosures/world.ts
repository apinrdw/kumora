// A disclosure run's world for tests: a fake IDX, and the memory bucket and
// ArchiveDb its runs store into.
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"

import { RunId } from "@/server/archive/run"
import { disclosureRun } from "@/server/disclosures/archive-run"

import { localSteps } from "../archive/local-steps.ts"
import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBucket } from "../archive/memory-bucket.ts"
import { fakeIdx } from "./fake-idx.ts"

// 10:00 WIB on 26 November 2026: the run lists 20 to 26 November.
export const NOW = new Date("2026-11-26T03:00:00Z")

export const world = () => {
  const idx = fakeIdx()
  const bucket = memoryBucket()
  const db = memoryArchiveDb()
  let runs = 0
  // The clock reads the run's start, as a run's steps read it.
  const run = (startedAt = NOW, layer = idx.layer) =>
    TestClock.setTime(startedAt.getTime()).pipe(
      Effect.andThen(
        disclosureRun(
          localSteps(Layer.mergeAll(layer, bucket.layer, db.layer)),
          {
            id: RunId.make(`admin-${startedAt.getTime() + runs++}`),
            trigger: "admin",
            startedAt,
          }
        )
      )
    )
  return { idx, bucket, db, run }
}
