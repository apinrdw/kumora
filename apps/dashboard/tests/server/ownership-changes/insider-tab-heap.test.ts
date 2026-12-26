// The Insider tab's whole read at its bounds (CODING_STANDARDS.md, "Bounded
// memory on a Worker"): a stock past KSEI_LINES of KSEI's record, over 20
// times the moves of the stock with the most (NSSS's 242 in seven months),
// nearly all of them moves nobody filed (apinrdw/kumora#1173), whose
// holders' reports pass FILED_ROWS and fill insider net buying's own budget,
// read beside them. The broker filter's read of the whole stock's inferred
// brokers is held to the same, with the filter off and on. No less for a stock
// whose every line and report could be matched, 25 million pairs.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { EXCHANGE_MEMBERS } from "@/lib/exchange-members"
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
// The changes of that size that fit FILED_ROWS.
const MATCHED = Math.floor(FILED_ROWS / (1 + LONG))

const ONE_DAY = { oneName: true, holders: KSEI_LINES, days: 1 }

const custodians = (count: number) =>
  Array.from(
    { length: count },
    (_, index) => `PT BANK KUSTODIAN CONTOH ${index}`
  )

// Ten with a broker code, whose names in every line fit the read's text.
const MEMBERS = EXCHANGE_MEMBERS.slice(0, 10).map(([, name]) => name)
const MEMBER = EXCHANGE_MEMBERS[0]?.[0]

describe("the Insider tab of the most rows read", () => {
  it.live.each([
    // Each of the page's rows is read whole against KSEI's record.
    ["many reports", {}, "50 of 50 filed, 0 KSEI, 50 transactions, 0 inferred"],
    [
      "many reports, KSEI's rows",
      { source: "ksei" },
      "0 of 0 filed, 50 KSEI, 0 transactions, 0 inferred",
    ],
    // One report over FILED_ROWS is the newest: none is matched, and only the
    // other holders' moves are listed.
    [
      "one report past the budget",
      { transactions: FILED_ROWS, change: FILED_ROWS * 100 },
      `0 of 1 filed, 49 KSEI, ${FILED_ROWS} transactions, ${FILED_ROWS} inferred`,
    ],
    [
      "a page of long reports",
      { transactions: LONG, change: LONG * 100 },
      `${MATCHED} of ${PAGE} filed, 0 KSEI, ${PAGE * LONG} transactions, ${LONG * (PAGE - MATCHED)} inferred`,
    ],
    // Every transaction on a day of its own, so each has a stored match.
    [
      "a page of long reports, a trade day each transaction",
      { transactions: LONG, tradeDays: LONG, change: LONG * 100 },
      `0 of ${PAGE} filed, 0 KSEI, ${PAGE * LONG} transactions, ${PAGE * LONG} inferred`,
    ],
    // The named matches of every change are read, in batches, for each page.
    // KSEI's brokers stand over the inferred one on the newest changes, so
    // the filter keeps older ones.
    [
      "many reports, by an inferred broker",
      { broker: "YP" },
      "0 of 50 filed, 0 KSEI, 50 transactions, 50 inferred",
    ],
    [
      "a page of long reports, a trade day each transaction, by a broker inferred on them all",
      {
        transactions: LONG,
        tradeDays: LONG,
        change: LONG * 100,
        broker: "YP",
      },
      `0 of ${PAGE} filed, 0 KSEI, ${PAGE * LONG} transactions, ${PAGE * LONG} inferred`,
    ],
    // Every line of the read is of one key and one day, so each report could
    // be matched to each line: by its size, or by them all together.
    [
      "every line of the size of every report's trade",
      ONE_DAY,
      "50 of 50 filed, 0 KSEI, 50 transactions, 0 inferred",
    ],
    [
      "every line in the sum of every report",
      { ...ONE_DAY, bought: 100 * KSEI_LINES },
      "50 of 50 filed, 0 KSEI, 50 transactions, 0 inferred",
    ],
    // Reported brokers in place of inferred ones: each day's by a move of its
    // own, on the days whose lines are all read, then every report's by one
    // sum they share, with the filter on.
    [
      "a page of long reports, a KSEI move through ten brokers each trade day",
      { transactions: LONG, tradeDays: LONG, custodians: MEMBERS },
      `${MATCHED} of ${PAGE} filed, 0 KSEI, ${PAGE * LONG} transactions, ${LONG * PAGE - MATCHED * (KSEI_LINES / HOLDERS - 1)} inferred`,
    ],
    [
      "every line in the sum of every report, by one of its ten brokers",
      {
        ...ONE_DAY,
        bought: 100 * KSEI_LINES,
        custodians: MEMBERS,
        broker: MEMBER,
      },
      "50 of 50 filed, 0 KSEI, 50 transactions, 0 inferred",
    ],
    // Text no parse bounds to what one read can hold. A line named at most 8
    // custodians, and a stock's lines held at most 9,676 characters of them,
    // by 26 Dec 2026.
    [
      "every line through 400 custodians",
      { custodians: custodians(400), source: "ksei" },
      "0 of 0 filed, 50 KSEI, 0 transactions, 0 inferred",
    ],
    [
      "every trade's date a page of text",
      { date: "22 Desember 2026 ".repeat(1_000) },
      "0 of 50 filed, 0 KSEI, 50 transactions, 0 inferred",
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
              tradeDays: 1,
              bought: 100,
              change: 100,
              oneName: false,
              source: undefined,
              broker: undefined,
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
