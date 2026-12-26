// The Insider tab's whole read at its bounds (CODING_STANDARDS.md, "Bounded
// memory on a Worker"): a stock past KSEI_LINES of KSEI's record, over 20
// times the moves of the stock with the most (NSSS's 242 in seven months),
// nearly all of them moves nobody filed (apinrdw/kumora#1173), whose
// holders' reports pass FILED_ROWS and fill insider net buying's own budget,
// read beside them. No less for one whose every line and report could be
// matched, 25 million pairs.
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

const ONE_DAY = { oneName: true, holders: KSEI_LINES, days: 1 }

const custodians = (count: number) =>
  Array.from(
    { length: count },
    (_, index) => `PT BANK KUSTODIAN CONTOH ${index}`
  )

describe("the Insider tab of the most rows read", () => {
  it.live.each([
    // Each of the page's rows is read whole against KSEI's record.
    ["many reports", {}, "50 of 50 filed, 0 KSEI"],
    ["many reports, KSEI's rows", { source: "ksei" }, "0 of 0 filed, 50 KSEI"],
    // One report over FILED_ROWS is the newest: none is matched, and only the
    // other holders' moves are listed.
    [
      "one report past the budget",
      { transactions: FILED_ROWS, change: FILED_ROWS * 100 },
      "0 of 1 filed, 49 KSEI",
    ],
    // Every line of the read is of one key and one day, so each report could
    // be matched to each line: by its size, or by them all together.
    [
      "every line of the size of every report's trade",
      ONE_DAY,
      "50 of 50 filed, 0 KSEI",
    ],
    [
      "every line in the sum of every report",
      { ...ONE_DAY, bought: 100 * KSEI_LINES },
      "50 of 50 filed, 0 KSEI",
    ],
    // Text no parse bounds to what one read can hold. A line named at most 8
    // custodians, and a stock's lines held at most 9,676 characters of them,
    // by 26 Dec 2026.
    [
      "every line through 400 custodians",
      { custodians: custodians(400), source: "ksei" },
      "0 of 0 filed, 50 KSEI",
    ],
    [
      "every trade's date a page of text",
      { date: "22 Desember 2026 ".repeat(1_000) },
      "0 of 50 filed, 0 KSEI",
    ],
  ] satisfies ReadonlyArray<
    readonly [name: string, stock: Partial<InsiderTabSeed>, rows: string]
  >)(
    `fits ${HEAP_MIB} MiB: %s`,
    ([, stock, rows]: readonly [string, Partial<InsiderTabSeed>, string]) =>
      Effect.gen(function* () {
        const worker = yield* bundled(
          new URL("./insider-tab-worker.ts", import.meta.url)
        )
        const { transactions = 1 } = stock
        assert.strictEqual(
          yield* inBoundedHeap(
            worker,
            {
              holdings: HOLDINGS,
              archive: ARCHIVE,
              totals: TOTALS,
              holders: HOLDERS,
              days: KSEI_LINES / HOLDERS + 1,
              custodians: custodians(10),
              changes: Math.floor(NET_BUYING_ROWS / (2 + transactions)),
              transactions,
              bought: 100,
              change: 100,
              oneName: false,
              source: undefined,
              date: "2026-12-22",
              // As long as the disclosure index takes (disclosures/listing.ts).
              title: "Laporan – ".repeat(99),
              purpose: "Investasi ".repeat(PURPOSE_LENGTH / 10),
              ...stock,
            } satisfies InsiderTabSeed,
            HEAP_MIB
          ),
          rows
        )
      }),
    { timeout: 60_000 }
  )
})
