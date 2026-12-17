// The Order queues a day recorded (spec apinrdw/kumora#988, ticket #993):
// every page a viewer's fetch brought, grouped in snapshots. A first page
// starts a snapshot, keyed by its fetch time; a page loaded by scrolling
// joins the snapshot whose last page it continues. A replay time reads the
// latest snapshot of the level at or before it, every page of it. The day's
// move takes each level's snapshots to the archive (cold-days.ts), which
// answers a replay time from them as the day did.
import {
  ORDER_QUEUE_PAGE_SIZE,
  StockCode,
  decodeOrderQueueAnswer,
  encodeOrderQueueAnswer,
  type FetchedOrderQueue,
  type OrderQueueAnswer,
  type OrderQueueCursor,
  type OrderQueueResource,
  type OrderQueueSnapshot,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"

import type { Sql } from "./day-store.ts"

// One price level of one code.
export type Level = Pick<OrderQueueResource, "code" | "price">

// A snapshot's pages past the 10th (1,000 orders) answer the viewer but
// aren't recorded; a level's 21st snapshot replaces its newest. A level then
// holds at most 20,000 orders, about 3 MB as JSON, which the day's replay,
// its move and the archive's read each hold whole (cold-day.test.ts moves
// and reads a level that full).
// Decision: a day records only the Order queues viewers fetch
// (apps/dashboard/docs/adr/0178-a-day-records-only-the-order-queues-viewers-fetch.md)
export const PAGES_PER_SNAPSHOT = 10
export const SNAPSHOTS_PER_LEVEL = 20
export const ORDERS_PER_LEVEL =
  PAGES_PER_SNAPSHOT * SNAPSHOTS_PER_LEVEL * ORDER_QUEUE_PAGE_SIZE

// A level's answer at a replay time, from its snapshots oldest first: the
// latest at or before `at`, or none recorded; either way with when the next
// snapshot was fetched, before which the answer holds.
export const snapshotAt = (
  snapshots: ReadonlyArray<OrderQueueSnapshot>,
  at: DateTime.Utc
) =>
  Effect.sync((): OrderQueueAnswer => {
    const next = snapshots.findIndex((snapshot) =>
      DateTime.isGreaterThan(snapshot.fetchedAt, at)
    )
    const latest = snapshots[(next === -1 ? snapshots.length : next) - 1]
    const until = next === -1 ? {} : { until: snapshots[next]!.fetchedAt }
    return latest === undefined
      ? { _tag: "NotRecorded", ...until }
      : { ...latest, ...until }
  })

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

  // The snapshot a page belongs to: its own fetch time for a first page,
  // else the newest whose last page ends with its cursor, while that one
  // holds fewer than PAGES_PER_SNAPSHOT pages; none when it can't join.
  const snapshotOf = (page: FetchedOrderQueue, cursor: string | undefined) =>
    Effect.sync(() => {
      if (cursor === undefined) return DateTime.toEpochMillis(page.fetchedAt)
      const joined = sql.exec(
        `SELECT snapshot,
           (SELECT COUNT(*) FROM order_queue_pages AS kept
            WHERE kept.code = pages.code AND kept.price = pages.price
              AND kept.snapshot = pages.snapshot) AS pages
         FROM order_queue_pages AS pages
         WHERE code = ? AND price = ? AND last = ?
         ORDER BY snapshot DESC LIMIT 1`,
        page.code,
        page.price,
        cursor
      )[0]
      return joined === undefined || Number(joined.pages) >= PAGES_PER_SNAPSHOT
        ? undefined
        : Number(joined.snapshot)
    })

  // A full level makes room for a new snapshot by dropping its newest.
  const makeRoom = ({ code, price }: Level) =>
    Effect.sync(() => {
      const held = Number(
        sql.exec(
          `SELECT COUNT(DISTINCT snapshot) AS held FROM order_queue_pages
           WHERE code = ? AND price = ?`,
          code,
          price
        )[0]?.held ?? 0
      )
      if (held < SNAPSHOTS_PER_LEVEL) return
      sql.exec(
        `DELETE FROM order_queue_pages WHERE code = ? AND price = ?
           AND snapshot = (SELECT MAX(snapshot) FROM order_queue_pages
                           WHERE code = ? AND price = ?)`,
        code,
        price,
        code,
        price
      )
    })

  // Stores a fetched page, after `cursor` when one was asked: a first page
  // starts a snapshot, a later one joins the newest snapshot whose last
  // page ends with its cursor. A later page that continues none, or one
  // past a full snapshot, is left out: without the pages before it, it
  // can't answer the level.
  const record = Effect.fnUntraced(function* (
    page: FetchedOrderQueue,
    cursor: OrderQueueCursor | undefined
  ) {
    const snapshot = yield* snapshotOf(page, cursor)
    if (snapshot === undefined) return
    if (cursor === undefined) yield* makeRoom(page)
    // Decision: a recorded Order queue is stored in the route's answer encoding
    // (packages/relay/docs/adr/0033-a-recorded-order-queue-is-stored-in-the-route-s-answer-encoding.md)
    const text = yield* Effect.orDie(encodeOrderQueueAnswer(page))
    sql.exec(
      "INSERT OR REPLACE INTO order_queue_pages VALUES (?, ?, ?, ?, ?, ?, ?)",
      page.code,
      page.price,
      snapshot,
      cursor ?? "",
      DateTime.toEpochMillis(page.fetchedAt),
      page.orders.at(-1)?.orderNumber ?? "",
      text
    )
  })

  // The level's snapshots, oldest first.
  const snapshotsOf = Effect.fnUntraced(function* ({ code, price }: Level) {
    const pages = sql.exec(
      `SELECT snapshot, page FROM order_queue_pages
       WHERE code = ? AND price = ?
       ORDER BY snapshot, fetched_at`,
      code,
      price
    )
    const snapshots = new Map<number, OrderQueueSnapshot>()
    for (const row of pages) {
      const page = yield* Effect.orDie(decodeOrderQueueAnswer(row.page))
      if (page._tag !== "Fetched") continue
      const key = Number(row.snapshot)
      const joined = snapshots.get(key)
      snapshots.set(
        key,
        joined === undefined
          ? {
              _tag: "Recorded",
              code,
              price,
              fetchedAt: DateTime.makeUnsafe(key),
              marketOpen: page.marketOpen,
              orders: page.orders,
            }
          : { ...joined, orders: [...joined.orders, ...page.orders] }
      )
    }
    return [...snapshots.values()]
  })

  // The levels with a snapshot past `after`, by code then price, at most
  // `limit`.
  const levels = (after: Level | undefined, limit: number) =>
    Effect.sync(() =>
      sql
        .exec(
          `SELECT DISTINCT code, price FROM order_queue_pages
           WHERE ? IS NULL OR (code, price) > (?, ?)
           ORDER BY code, price LIMIT ?`,
          after?.code ?? null,
          after?.code ?? null,
          after?.price ?? null,
          limit
        )
        .map((row): Level => ({
          code: StockCode.make(String(row.code)),
          price: Number(row.price),
        }))
    )

  // The level's answer at a replay time.
  const answerAt = (level: Level, at: DateTime.Utc) =>
    Effect.flatMap(snapshotsOf(level), (snapshots) => snapshotAt(snapshots, at))

  return { record, answerAt, snapshotsOf, levels }
})
