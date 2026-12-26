// Insider net buying's read at its bound (CODING_STANDARDS.md, "Bounded
// memory on a Worker"): a stock whose ownership changes fill NET_BUYING_ROWS.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import {
  NET_BUYING_ROWS,
  PURPOSE_READ,
} from "@/server/ownership-changes/net-buying"

import { MIGRATIONS as ARCHIVE } from "../archive/memory-archive-db.ts"
import { MIGRATIONS as TOTALS } from "../broker-totals/memory-broker-totals-db.ts"
import { bundled, inBoundedHeap } from "../holdings/bounded-heap.ts"
import { MIGRATIONS as HOLDINGS } from "../holdings/memory-holdings-db.ts"
import type { NetBuyingSeed } from "./net-buying-worker.ts"

// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
const HEAP_MIB = 96

describe("insider net buying of the most rows read", () => {
  it.live.each([
    ["100 changes of the longest purposes", 198, false, 0],
    ["the most changes, each a correction of the one before", 1, true, 6_665],
  ] as const)(
    `fits ${HEAP_MIB} MiB and leaves the oldest change past them unread: %s`,
    ([, transactions, corrections, replaced]) =>
      Effect.gen(function* () {
        const worker = yield* bundled(
          new URL("./net-buying-worker.ts", import.meta.url)
        )
        assert.strictEqual(
          yield* inBoundedHeap(
            worker,
            {
              holdings: HOLDINGS,
              archive: ARCHIVE,
              totals: TOTALS,
              changes: Math.floor(NET_BUYING_ROWS / (2 + transactions)) + 1,
              transactions,
              corrections,
              purpose: "Investasi ".repeat(PURPOSE_READ / 10),
            } satisfies NetBuyingSeed,
            HEAP_MIB
          ),
          `1 unread, 0 with no value, ${replaced} replaced`
        )
      }),
    { timeout: 30_000 }
  )
})
