// Insider net buying's read at its bound (CODING_STANDARDS.md, "Bounded
// memory on a Worker"): a stock whose ownership changes fill NET_BUYING_ROWS.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { PURPOSE_READ } from "@/server/ownership-changes/net-buying"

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
    {
      of: "100 changes of the longest purposes",
      changes: 101,
      transactions: 198,
      expected: "1 unread, 0 with no value, 0 replaced",
    },
    {
      of: "the most changes, each a correction of the one before",
      changes: 6_667,
      transactions: 1,
      corrections: true,
      expected: "1 unread, 0 with no value, 6665 replaced",
    },
    // Its key drops every SE, so the name can be longer. Its one buy states
    // again that of the change 330 before it.
    {
      of: "the most changes, of a misread holder's name",
      changes: 6_667,
      transactions: 1,
      holder: `${"Budi ".repeat(51)}${"SE ".repeat(8_000)}`,
      holderKey: "BUDI ".repeat(51).trim(),
      expected: "1 unread, 0 with no value, 6336 replaced",
    },
  ])(
    `fits ${HEAP_MIB} MiB and leaves the oldest change past them unread: $of`,
    ({
      changes,
      transactions,
      corrections = false,
      holder = "Budi Santoso",
      holderKey = "BUDI SANTOSO",
      expected,
    }) =>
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
              changes,
              transactions,
              corrections,
              holder,
              holderKey,
              purpose: "Investasi ".repeat(PURPOSE_READ / 10),
            } satisfies NetBuyingSeed,
            HEAP_MIB
          ),
          expected
        )
      }),
    { timeout: 30_000 }
  )
})
