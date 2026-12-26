// The Insider tab's whole read at its bounds (CODING_STANDARDS.md, "Bounded
// memory on a Worker"): a stock past KSEI_LINES of KSEI's record, whose
// holders' reports pass FILED_ROWS and fill insider net buying's own budget,
// read beside them.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { FILED_ROWS, KSEI_LINES } from "@/server/ownership-changes/ksei-moves"
import {
  NET_BUYING_ROWS,
  PURPOSE_READ,
} from "@/server/ownership-changes/net-buying"

import { MIGRATIONS as ARCHIVE } from "../archive/memory-archive-db.ts"
import { MIGRATIONS as TOTALS } from "../broker-totals/memory-broker-totals-db.ts"
import { bundled, inBoundedHeap } from "../holdings/bounded-heap.ts"
import { MIGRATIONS as HOLDINGS } from "../holdings/memory-holdings-db.ts"
import type { InsiderTabSeed } from "./insider-tab-worker.ts"

// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
const HEAP_MIB = 96

const HOLDERS = 20
const PAGE = 50
// So each of the page's changes fills NET_BUYING_ROWS with the others: 19,900
// transactions sent, where the busiest stock had filed about 2,500 in all
// (CYBR, 26 Dec 2026).
const LONG = NET_BUYING_ROWS / PAGE - 2

describe("the Insider tab of the most rows read", () => {
  it.live.each([
    // Each of the page's rows is read whole against KSEI's record.
    ["many reports", 1, PAGE],
    // One report over FILED_ROWS is the newest: none is matched.
    ["one report past the budget", FILED_ROWS, 0],
    ["a page of long reports", LONG, Math.floor(FILED_ROWS / (1 + LONG))],
  ] as const)(
    `fits ${HEAP_MIB} MiB: %s`,
    ([, transactions, matched]) =>
      Effect.gen(function* () {
        const worker = yield* bundled(
          new URL("./insider-tab-worker.ts", import.meta.url)
        )
        const changes = Math.floor(NET_BUYING_ROWS / (2 + transactions))
        assert.strictEqual(
          yield* inBoundedHeap(
            worker,
            {
              holdings: HOLDINGS,
              archive: ARCHIVE,
              totals: TOTALS,
              holders: HOLDERS,
              days: KSEI_LINES / HOLDERS + 1,
              custodians: Array.from(
                { length: 10 },
                (_, index) => `PT BANK KUSTODIAN CONTOH ${index}`
              ),
              changes,
              transactions,
              purpose: "Investasi ".repeat(PURPOSE_READ / 10),
            } satisfies InsiderTabSeed,
            HEAP_MIB
          ),
          `${matched} of ${Math.min(changes, PAGE)}, ${Math.min(changes, PAGE) * transactions} transactions`
        )
      }),
    { timeout: 60_000 }
  )
})
