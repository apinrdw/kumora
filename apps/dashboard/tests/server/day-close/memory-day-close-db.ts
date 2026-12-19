// The Day close DB for tests: a memory D1 (../memory-d1.ts) with
// day-close-migrations/ applied, behind the DayCloseDb service the code uses.
import { Effect, Layer } from "effect"

import { DayCloseDb, DayCloseDbError } from "@/server/day-close/db"

import { memoryD1, type MemoryD1 } from "../memory-d1.ts"

const MIGRATIONS = import.meta.glob<string>(
  "../../../day-close-migrations/*.sql",
  { query: "?raw", import: "default", eager: true }
)

export interface MemoryDayCloseDb extends MemoryD1 {
  readonly layer: Layer.Layer<DayCloseDb>
}

export const memoryDayCloseDb = (): MemoryDayCloseDb => {
  const db = memoryD1(MIGRATIONS)
  return Object.assign(db, {
    layer: Layer.succeed(
      DayCloseDb,
      DayCloseDb.of({
        batch: (statements) =>
          db
            .batch(statements)
            .pipe(Effect.mapError((cause) => new DayCloseDbError({ cause }))),
      })
    ),
  })
}
