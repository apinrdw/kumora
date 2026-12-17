// The Order queues a day recorded (spec apinrdw/kumora#988, ticket #993):
// every page a viewer's fetch brought, grouped in snapshots. A first page
// starts a snapshot, keyed by its fetch time; a page loaded by scrolling
// joins the snapshot whose last page it continues. A replay time reads the
// latest snapshot of the level at or before it, every page of it.
import {
  decodeOrderQueueAnswer,
  encodeOrderQueueAnswer,
  type OrderQueueAnswer,
  type QueueOrder,
  type StockCode,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"

import type { Sql } from "./day-store.ts"

type Fetched = Extract<OrderQueueAnswer, { _tag: "Fetched" }>

// One row a page. `snapshot` is the snapshot's first fetch time (epoch ms),
// `cursor` the order number the page follows ('' for a first page), `last`
// the order number a page after it names as its cursor, and `page` the
// page's decoded answer as JSON: a field the answer gains joins without a
// migration. Keyed by level first, so a snapshot's pages read together and
// the day's move to the archive can read them a level at a time.
// Decision: a day records only the Order queues viewers fetch
// (apps/dashboard/docs/adr/0178-a-day-records-only-the-order-queues-viewers-fetch.md)
const SCHEMA = `CREATE TABLE IF NOT EXISTS order_queue_pages (
  code TEXT NOT NULL,
  price REAL NOT NULL,
  snapshot INTEGER NOT NULL,
  cursor TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  last TEXT NOT NULL,
  page TEXT NOT NULL,
  PRIMARY KEY (code, price, snapshot, cursor)
) WITHOUT ROWID`

export const makeOrderQueueSnapshots = Effect.fnUntraced(function* (sql: Sql) {
  yield* Effect.sync(() => sql.exec(SCHEMA))

  // Stores a fetched page, after `cursor` when one was asked: a first page
  // starts a snapshot, a later one joins the newest snapshot whose last
  // page ends with its cursor. A later page that continues none is left
  // out: without its first page it can't answer the level.
  const record = Effect.fnUntraced(function* (
    page: Fetched,
    cursor: string | undefined
  ) {
    const fetchedAt = DateTime.toEpochMillis(page.fetchedAt)
    const snapshot =
      cursor === undefined
        ? fetchedAt
        : Number(
            sql.exec(
              `SELECT snapshot FROM order_queue_pages
               WHERE code = ? AND price = ? AND last = ?
               ORDER BY snapshot DESC LIMIT 1`,
              page.code,
              page.price,
              cursor
            )[0]?.snapshot ?? Number.NaN
          )
    if (Number.isNaN(snapshot)) return
    const text = yield* Effect.orDie(encodeOrderQueueAnswer(page))
    sql.exec(
      "INSERT OR REPLACE INTO order_queue_pages VALUES (?, ?, ?, ?, ?, ?, ?)",
      page.code,
      page.price,
      snapshot,
      cursor ?? "",
      fetchedAt,
      page.orders.at(-1)?.orderNumber ?? "",
      text
    )
  })

  // The level's answer at a replay time: its latest snapshot at or before
  // `at`, or none recorded; either way with when the next snapshot was
  // fetched, before which the answer holds.
  const answerAt = Effect.fnUntraced(function* (
    code: StockCode,
    price: number,
    at: DateTime.Utc
  ) {
    const millis = DateTime.toEpochMillis(at)
    const [row] = sql.exec(
      `SELECT
         (SELECT MAX(snapshot) FROM order_queue_pages
          WHERE code = ? AND price = ? AND snapshot <= ?) AS latest,
         (SELECT MIN(snapshot) FROM order_queue_pages
          WHERE code = ? AND price = ? AND snapshot > ?) AS next`,
      code,
      price,
      millis,
      code,
      price,
      millis
    )
    const until =
      row?.next == null ? {} : { until: DateTime.makeUnsafe(Number(row.next)) }
    if (row?.latest == null)
      return { _tag: "NotRecorded", ...until } satisfies OrderQueueAnswer
    const pages = sql.exec(
      `SELECT page FROM order_queue_pages
       WHERE code = ? AND price = ? AND snapshot = ?
       ORDER BY fetched_at`,
      code,
      price,
      row.latest
    )
    const orders: Array<QueueOrder> = []
    // The first page's flag: whether its orders carry broker codes.
    let marketOpen: boolean | undefined
    for (const { page } of pages) {
      const answer = yield* Effect.orDie(decodeOrderQueueAnswer(page))
      if (answer._tag !== "Fetched") continue
      marketOpen ??= answer.marketOpen
      orders.push(...answer.orders)
    }
    return {
      _tag: "Recorded",
      code,
      price,
      fetchedAt: DateTime.makeUnsafe(Number(row.latest)),
      ...until,
      marketOpen: marketOpen ?? true,
      orders,
    } satisfies OrderQueueAnswer
  })

  return { record, answerAt }
})
