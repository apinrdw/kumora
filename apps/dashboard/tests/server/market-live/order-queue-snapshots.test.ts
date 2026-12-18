// How a day records the Order queue pages its viewers fetch (spec
// apinrdw/kumora#988, ADR 0178): a first page starts a snapshot, and a page
// a scroll loads joins only a snapshot it continues from that snapshot's
// last page. Viewers page one level at once, so pages come duplicated,
// interleaved and out of order; whatever comes, every recorded snapshot
// reads as one unbroken run of pages.
import { assert, describe, it } from "@effect/vitest"
import {
  OrderQueueCursor,
  StockCode,
  type FetchedOrderQueue,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"

import {
  PAGES_PER_SNAPSHOT,
  SNAPSHOTS_PER_LEVEL,
  makeOrderQueueSnapshots,
} from "@/server/market-live/order-queue-snapshots"

import { memorySql } from "./sql"

const LEVEL = { code: StockCode.make("SINI"), price: 7800 }
const OPEN = Date.parse("2026-12-17T02:30:00.000Z")

// A page of the level fetched `ms` after 09:30 WIB, of one open buy per
// order number given.
const pageOf = (
  ms: number,
  numbers: ReadonlyArray<string>
): FetchedOrderQueue => ({
  _tag: "Fetched",
  ...LEVEL,
  fetchedAt: DateTime.makeUnsafe(OPEN + ms),
  ...(numbers.length === 0
    ? {}
    : { next: OrderQueueCursor.make(numbers.at(-1)!) }),
  marketOpen: true,
  orders: numbers.map((number, k) => ({
    orderNumber: OrderQueueCursor.make(number),
    orderId: number,
    queue: k + 1,
    time: DateTime.makeUnsafe(OPEN),
    side: "buy",
    price: LEVEL.price,
    status: "open",
    open: 10,
    lot: 10,
    board: "RG",
  })),
})

const snapshots = Effect.fnUntraced(function* () {
  const recorded = yield* makeOrderQueueSnapshots(memorySql())
  // A page fetched `ms` in, after `cursor` when it continues one.
  const record = (
    ms: number,
    numbers: ReadonlyArray<string>,
    cursor?: string
  ) =>
    recorded.record(
      pageOf(ms, numbers),
      cursor === undefined ? undefined : OrderQueueCursor.make(cursor)
    )
  // Each snapshot, oldest first: when it was fetched (ms in) and its orders.
  const shown = Effect.map(recorded.snapshotsOf(LEVEL), (all) =>
    all.map((snapshot) => ({
      at: DateTime.toEpochMillis(snapshot.fetchedAt) - OPEN,
      orders: snapshot.orders.map((order): string => order.orderNumber),
    }))
  )
  return { record, shown }
})

describe("recording a level's pages", () => {
  it.effect(
    "a continuation of a page that's no longer the snapshot's last isn't recorded",
    () =>
      Effect.gen(function* () {
        const level = yield* snapshots()
        yield* level.record(0, ["A", "B"])
        yield* level.record(1, ["C", "D"], "B")
        yield* level.record(2, ["E", "F"], "D")
        // A second viewer scrolls past B again and Stockbit has moved on.
        yield* level.record(3, ["C", "X"], "B")
        assert.deepStrictEqual(yield* level.shown, [
          { at: 0, orders: ["A", "B", "C", "D", "E", "F"] },
        ])
      })
  )

  it.effect("a duplicate continuation keeps the page recorded first", () =>
    Effect.gen(function* () {
      const level = yield* snapshots()
      yield* level.record(0, ["A", "B"])
      yield* level.record(1, ["C", "D"], "B")
      yield* level.record(2, ["C", "Y"], "B")
      assert.deepStrictEqual(yield* level.shown, [
        { at: 0, orders: ["A", "B", "C", "D"] },
      ])
    })
  )

  it.effect(
    "a first page fetched at a snapshot's own time doesn't replace its first page",
    () =>
      Effect.gen(function* () {
        const level = yield* snapshots()
        yield* level.record(0, ["A", "B"])
        yield* level.record(1, ["C"], "B")
        yield* level.record(0, ["Z"])
        assert.deepStrictEqual(yield* level.shown, [
          { at: 0, orders: ["A", "B", "C"] },
        ])
      })
  )

  it.effect(
    "a continuation joins the newest snapshot that ends where it starts, then the older one",
    () =>
      Effect.gen(function* () {
        const level = yield* snapshots()
        yield* level.record(0, ["A", "B"])
        // Another viewer's Refresh: the same first page, a snapshot of its
        // own.
        yield* level.record(5, ["A", "B"])
        yield* level.record(6, ["C"], "B")
        // The first viewer's scroll, from the older snapshot's last page.
        yield* level.record(7, ["D"], "B")
        assert.deepStrictEqual(yield* level.shown, [
          { at: 0, orders: ["A", "B", "D"] },
          { at: 5, orders: ["A", "B", "C"] },
        ])
      })
  )

  it.effect(
    "a page whose cursor no recorded page ends with isn't recorded",
    () =>
      Effect.gen(function* () {
        const level = yield* snapshots()
        // Its first page is still on its way.
        yield* level.record(1, ["C"], "B")
        yield* level.record(2, ["A", "B"])
        assert.deepStrictEqual(yield* level.shown, [
          { at: 2, orders: ["A", "B"] },
        ])
      })
  )

  it.effect("a snapshot stops at its page bound, whoever scrolls", () =>
    Effect.gen(function* () {
      const level = yield* snapshots()
      yield* level.record(0, ["P0"])
      for (let k = 1; k <= PAGES_PER_SNAPSHOT; k++) {
        yield* level.record(k, [`P${k}`], `P${k - 1}`)
        // Every page is continued twice, as two viewers would.
        yield* level.record(k, [`Q${k}`], `P${k - 1}`)
      }
      assert.deepStrictEqual(yield* level.shown, [
        {
          at: 0,
          orders: Array.from({ length: PAGES_PER_SNAPSHOT }, (_, k) => `P${k}`),
        },
      ])
    })
  )

  it.effect(
    "a level stops at its snapshot bound, and a full level's newest still takes continuations",
    () =>
      Effect.gen(function* () {
        const level = yield* snapshots()
        for (let k = 0; k <= SNAPSHOTS_PER_LEVEL; k++)
          yield* level.record(k * 10, [`S${k}`])
        yield* level.record(
          SNAPSHOTS_PER_LEVEL * 10 + 1,
          ["T"],
          `S${SNAPSHOTS_PER_LEVEL}`
        )
        const shown = yield* level.shown
        assert.lengthOf(shown, SNAPSHOTS_PER_LEVEL)
        assert.deepStrictEqual(shown.at(-2), {
          at: (SNAPSHOTS_PER_LEVEL - 2) * 10,
          orders: [`S${SNAPSHOTS_PER_LEVEL - 2}`],
        })
        assert.deepStrictEqual(shown.at(-1), {
          at: SNAPSHOTS_PER_LEVEL * 10,
          orders: [`S${SNAPSHOTS_PER_LEVEL}`, "T"],
        })
      })
  )

  // Two ingest sockets (a relay replacement) bring a level's pages in any
  // order. Whatever order the same snapshots come in, each scrolled in
  // order, a full level keeps the day's first fetches and its latest
  // (ADR 0178), each with every page up to its bound.
  it.effect(
    "a level keeps the same snapshots whatever order they come in",
    () =>
      Effect.gen(function* () {
        let seed = 1004
        const next = (n: number) => {
          seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
          return seed % n
        }
        for (let round = 0; round < 40; round++) {
          // Fetch times, distinct, some rounds just past the bound.
          const count = SNAPSHOTS_PER_LEVEL + 1 + next(SNAPSHOTS_PER_LEVEL)
          const offered = Array.from({ length: count }, (_, k) => ({
            at: k * 10 + next(10),
            pages: 1 + next(PAGES_PER_SNAPSHOT + 2),
          }))
          // The policy: the first SNAPSHOTS_PER_LEVEL - 1 by fetch time and
          // the latest, each with its first PAGES_PER_SNAPSHOT pages.
          const byTime = [...offered].sort((a, b) => a.at - b.at)
          const expected = [
            ...byTime.slice(0, SNAPSHOTS_PER_LEVEL - 1),
            byTime.at(-1)!,
          ].map(({ at, pages }) => ({
            at,
            orders: Array.from(
              { length: Math.min(pages, PAGES_PER_SNAPSHOT) },
              (_, k) => `${at}-${k}`
            ),
          }))
          // Each step, the next page of a snapshot picked at random.
          const level = yield* snapshots()
          const sent = offered.map(() => 0)
          let left = offered.reduce((sum, { pages }) => sum + pages, 0)
          for (; left > 0; left--) {
            const open = offered.flatMap((snapshot, k) =>
              sent[k]! < snapshot.pages ? [k] : []
            )
            const k = open[next(open.length)]!
            const { at } = offered[k]!
            const index = sent[k]!++
            yield* level.record(
              at + index,
              [`${at}-${index}`],
              index === 0 ? undefined : `${at}-${index - 1}`
            )
          }
          assert.deepStrictEqual(yield* level.shown, expected)
        }
      })
  )

  // Many viewers paging one level, by a fixed walk: each step a Refresh or
  // a scroll from any page fetched so far, Stockbit answering with fresh
  // order numbers each time. Every snapshot recorded is one run of pages,
  // each after the one before it; and a scroll from a snapshot's last page
  // is recorded while the snapshot has room.
  it.effect("interleaved viewers only ever record unbroken snapshots", () =>
    Effect.gen(function* () {
      const level = yield* snapshots()
      // Fetched pages: their cursor ('' for a first page) and last order.
      const fetched: Array<{ cursor: string; last: string }> = []
      let seed = 988
      const next = (n: number) => {
        seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
        return seed % n
      }
      for (let step = 0; step < 400; step++) {
        const numbers = [`N${step}a`, `N${step}b`]
        const from =
          fetched.length === 0 || next(5) === 0
            ? undefined
            : fetched[next(fetched.length)]!.last
        yield* level.record(step, numbers, from)
        fetched.push({ cursor: from ?? "", last: numbers[1]! })
      }
      const cursorOf = new Map(fetched.map((page) => [page.last, page.cursor]))
      const shown = yield* level.shown
      assert.isAbove(shown.length, 1)
      for (const snapshot of shown) {
        assert.isAtMost(snapshot.orders.length, PAGES_PER_SNAPSHOT * 2)
        assert.strictEqual(cursorOf.get(snapshot.orders[1]!), "")
        for (let k = 3; k < snapshot.orders.length; k += 2)
          assert.strictEqual(
            cursorOf.get(snapshot.orders[k]!),
            snapshot.orders[k - 2]
          )
      }
      // Some snapshot was scrolled past its first page.
      assert.isTrue(shown.some((snapshot) => snapshot.orders.length > 2))
    })
  )
})

describe("rows a page left out", () => {
  it.effect(
    "a page continues from the cursor the page before named, and its snapshot counts every row its pages left out",
    () =>
      Effect.gen(function* () {
        const recorded = yield* makeOrderQueueSnapshots(memorySql())
        // B, the first page's last row, didn't read.
        yield* recorded.record(
          { ...pageOf(0, ["A"]), next: OrderQueueCursor.make("B"), unread: 2 },
          undefined
        )
        yield* recorded.record(
          { ...pageOf(1, ["C"]), unread: 3 },
          OrderQueueCursor.make("B")
        )
        // From A, the last row that read: not the snapshot's continuation.
        yield* recorded.record(pageOf(2, ["B"]), OrderQueueCursor.make("A"))
        const [snapshot, ...more] = yield* recorded.snapshotsOf(LEVEL)
        assert.lengthOf(more, 0)
        assert.deepStrictEqual(
          snapshot?.orders.map((order): string => order.orderNumber),
          ["A", "C"]
        )
        assert.strictEqual(snapshot?.unread, 5)
      })
  )
})
