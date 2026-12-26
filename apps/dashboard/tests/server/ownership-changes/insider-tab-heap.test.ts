// The Insider tab's whole read at its bounds (CODING_STANDARDS.md, "Bounded
// memory on a Worker"): a stock past KSEI_LINES of KSEI's record, over 20
// times the moves of the stock with the most (BSML's 205 in seven months),
// nearly all of them moves nobody filed (apinrdw/kumora#1173), whose
// holders' reports pass FILED_ROWS and fill insider net buying's own budget,
// read beside them. The broker filter's read of the whole stock's inferred
// brokers is held to the same, with the filter off and on.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { FILED_ROWS, KSEI_LINES } from "@/server/ownership-changes/ksei-moves"
import {
  NET_BUYING_ROWS,
  PURPOSE_LENGTH,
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
// The transactions of each change where a page's together fill
// NET_BUYING_ROWS: 19,900 sent, where the busiest stock had filed about 2,500 in all
// (CYBR, 26 Dec 2026).
const LONG = NET_BUYING_ROWS / PAGE - 2

describe("the Insider tab of the most rows read", () => {
  it.live.each([
    // Each of the page's rows is read whole against KSEI's record.
    [
      "many reports",
      1,
      1,
      {},
      "50 of 50 filed, 0 KSEI, 50 transactions, 0 inferred",
    ],
    [
      "many reports, KSEI's rows",
      1,
      1,
      { source: "ksei" },
      "0 of 0 filed, 50 KSEI, 0 transactions, 0 inferred",
    ],
    // One report over FILED_ROWS is the newest: none is matched, and only the
    // other holders' moves are listed.
    [
      "one report past the budget",
      FILED_ROWS,
      1,
      {},
      `0 of 1 filed, 49 KSEI, ${FILED_ROWS} transactions, ${FILED_ROWS} inferred`,
    ],
    [
      "a page of long reports",
      LONG,
      1,
      {},
      `${Math.floor(FILED_ROWS / (1 + LONG))} of ${PAGE} filed, 0 KSEI, ${PAGE * LONG} transactions, ${LONG * (PAGE - Math.floor(FILED_ROWS / (1 + LONG)))} inferred`,
    ],
    // Every transaction on a day of its own, so each has a stored match.
    [
      "a page of long reports, a trade day each transaction",
      LONG,
      LONG,
      {},
      `0 of ${PAGE} filed, 0 KSEI, ${PAGE * LONG} transactions, ${PAGE * LONG} inferred`,
    ],
    // The named matches of every change are read, in batches, for each page.
    // KSEI's brokers stand over the inferred one on the newest changes, so
    // the filter keeps older ones.
    [
      "many reports, by an inferred broker",
      1,
      1,
      { broker: "YP" },
      "0 of 50 filed, 0 KSEI, 50 transactions, 50 inferred",
    ],
    [
      "a page of long reports, a trade day each transaction, by a broker inferred on them all",
      LONG,
      LONG,
      { broker: "YP" },
      `0 of ${PAGE} filed, 0 KSEI, ${PAGE * LONG} transactions, ${PAGE * LONG} inferred`,
    ],
  ] as const)(
    `fits ${HEAP_MIB} MiB: %s`,
    ([, transactions, tradeDays, filter, rows]) =>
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
              tradeDays,
              source: "source" in filter ? filter.source : undefined,
              broker: "broker" in filter ? filter.broker : undefined,
              purpose: "Investasi ".repeat(PURPOSE_LENGTH / 10),
            } satisfies InsiderTabSeed,
            HEAP_MIB
          ),
          rows
        )
      }),
    { timeout: 60_000 }
  )
})
