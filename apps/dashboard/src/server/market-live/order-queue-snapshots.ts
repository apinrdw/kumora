// The Order queues a day recorded (spec apinrdw/kumora#988, ticket #993):
// every page a viewer's fetch brought, grouped in snapshots. A first page
// starts a snapshot, keyed by its fetch time; a page loaded by scrolling
// joins only a snapshot whose last page it continues. A replay time reads the
// latest snapshot of the level at or before it, every page of it. The day's
// move takes each level's snapshots to the archive (cold-days.ts), which
// answers a replay time from them as the day did.
import {
  ORDER_QUEUE_PAGE_SIZE,
  StockCode,
  decodeOrderQueueAnswer,
  encodeOrderQueueAnswer,
  joinOrderQueuePage,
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

// A snapshot's pages past PAGES_PER_SNAPSHOT answer the viewer but aren't
// recorded; a level keeps its latest snapshot and, of the rest, the
// SNAPSHOTS_PER_LEVEL - 1 first by fetch time, whatever order they come in.
// A level then holds at most ORDERS_PER_LEVEL orders (about 3 MB as JSON at
// these limits), which the day's replay, its move and the archive's read each hold
// whole (cold-day.test.ts moves and reads a level that full).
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
// `page_index` the page's place in it (0 for its first page), `last` the
// cursor a page after it names (the page's `next`, Stockbit's last row
// whether it read or not; empty on a last page), and `page` the page's
// decoded answer as JSON: a field the answer gains joins without a
// migration. Keyed by level first, so a snapshot's pages read together and
// the day's move to the archive can read them a level at a time. A
// snapshot's page indexes run 0, 1, 2… with no gap, each continuing the one
// before: a page joins only after a snapshot's last page, so no page is
// ever replaced or skipped over.
// Decision: a day records only the Order queues viewers fetch
// (apps/dashboard/docs/adr/0178-a-day-records-only-the-order-queues-viewers-fetch.md)
//
// Decision: day store tables are keyed WITHOUT ROWID; trades are the tape's
// (apps/dashboard/docs/adr/0078-day-store-tables-are-keyed-without-rowid.md)
const SCHEMA = `CREATE TABLE IF NOT EXISTS order_queue_snapshot_pages (
  code TEXT NOT NULL,
  price REAL NOT NULL,
  snapshot INTEGER NOT NULL,
  page_index INTEGER NOT NULL,
  last TEXT NOT NULL,
  page TEXT NOT NULL,
  PRIMARY KEY (code, price, snapshot, page_index)
) WITHOUT ROWID`

export const makeOrderQueueSnapshots = Effect.fnUntraced(function* (sql: Sql) {
  yield* Effect.sync(() => sql.exec(SCHEMA))

  // Whether a level has room for a snapshot first fetched at `snapshot`,
  // made by dropping one when it is full. A full level keeps the day's
  // first fetches and its latest: a snapshot newer than every one held
  // replaces the latest, one older than the last of the first fetches
  // replaces that one, and one between them, or at a time already held, is
  // left out. What a level keeps is then the same whatever order its first
  // pages come in.
  const roomFor = ({ code, price }: Level, snapshot: number) =>
    Effect.sync(() => {
      const held = sql
        .exec(
          `SELECT DISTINCT snapshot FROM order_queue_snapshot_pages
           WHERE code = ? AND price = ? ORDER BY snapshot DESC`,
          code,
          price
        )
        .map((row) => Number(row.snapshot))
      if (held.includes(snapshot)) return false
      if (held.length < SNAPSHOTS_PER_LEVEL) return true
      const [latest = 0, lastFirst = 0] = held
      const dropped =
        snapshot > latest
          ? latest
          : snapshot < lastFirst
            ? lastFirst
            : undefined
      if (dropped === undefined) return false
      sql.exec(
        `DELETE FROM order_queue_snapshot_pages
         WHERE code = ? AND price = ? AND snapshot = ?`,
        code,
        price,
        dropped
      )
      return true
    })

  // Where a first page goes: a snapshot of its own at its fetch time, when
  // the level has room for it.
  const firstPlace = Effect.fnUntraced(function* (page: FetchedOrderQueue) {
    const snapshot = DateTime.toEpochMillis(page.fetchedAt)
    return (yield* roomFor(page, snapshot)) ? { snapshot, index: 0 } : undefined
  })

  // Where a later page goes: after the last page of the newest snapshot
  // that ends with its cursor, while that one has room. None when it can't:
  // a continuation of a page another one already continued, of a page not
  // recorded, or past a full snapshot.
  const laterPlace = (page: FetchedOrderQueue, cursor: OrderQueueCursor) =>
    Effect.sync(() => {
      const tail = sql.exec(
        `SELECT snapshot, page_index FROM order_queue_snapshot_pages AS tail
         WHERE code = ? AND price = ? AND last = ?
           AND page_index = (SELECT MAX(page_index) FROM order_queue_snapshot_pages
                       WHERE code = tail.code AND price = tail.price
                         AND snapshot = tail.snapshot)
         ORDER BY snapshot DESC LIMIT 1`,
        page.code,
        page.price,
        cursor
      )[0]
      if (tail === undefined) return undefined
      const index = Number(tail.page_index) + 1
      return index < PAGES_PER_SNAPSHOT
        ? { snapshot: Number(tail.snapshot), index }
        : undefined
    })

  // Stores a fetched page, after `cursor` when one was asked. A page with
  // no place is left out, though it still answers its viewer.
  const record = Effect.fnUntraced(function* (
    page: FetchedOrderQueue,
    cursor: OrderQueueCursor | undefined
  ) {
    // Encoded before a place is made, so a page that can't be stored drops
    // no snapshot to make room for it.
    // Decision: a recorded Order queue is stored in the route's answer encoding
    // (packages/relay/docs/adr/0033-a-recorded-order-queue-is-stored-in-the-route-s-answer-encoding.md)
    const text = yield* Effect.orDie(encodeOrderQueueAnswer(page))
    const place =
      cursor === undefined
        ? yield* firstPlace(page)
        : yield* laterPlace(page, cursor)
    if (place === undefined) return
    // Decision: nothing is worked out past an Order queue row that doesn't read
    // (packages/relay/docs/adr/0034-nothing-is-worked-out-past-an-order-queue-row-that-doesn-t-read.md)
    sql.exec(
      "INSERT INTO order_queue_snapshot_pages VALUES (?, ?, ?, ?, ?, ?)",
      page.code,
      page.price,
      place.snapshot,
      place.index,
      page.next ?? "",
      text
    )
  })

  // The level's snapshots, oldest first.
  const snapshotsOf = Effect.fnUntraced(function* ({ code, price }: Level) {
    const pages = sql.exec(
      `SELECT snapshot, page FROM order_queue_snapshot_pages
       WHERE code = ? AND price = ?
       ORDER BY snapshot, page_index`,
      code,
      price
    )
    const snapshots = new Map<number, OrderQueueSnapshot>()
    for (const row of pages) {
      const page = yield* Effect.orDie(decodeOrderQueueAnswer(row.page))
      if (page._tag !== "Fetched") continue
      const key = Number(row.snapshot)
      const joined = snapshots.get(key) ?? {
        _tag: "Recorded",
        code,
        price,
        fetchedAt: DateTime.makeUnsafe(key),
        marketOpen: page.marketOpen,
        orders: [],
      }
      snapshots.set(key, {
        ...joined,
        ...(yield* joinOrderQueuePage(joined, page)),
      })
    }
    return [...snapshots.values()]
  })

  // The levels with a snapshot past `after`, by code then price, at most
  // `limit`.
  const levels = (after: Level | undefined, limit: number) =>
    Effect.sync(() =>
      sql
        .exec(
          `SELECT DISTINCT code, price FROM order_queue_snapshot_pages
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
