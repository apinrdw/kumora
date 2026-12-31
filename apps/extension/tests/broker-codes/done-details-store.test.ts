// The Done Details walk's IndexedDB store, over fake-indexeddb: each test
// starts from an empty IndexedDB of its own.
import { afterEach, assert, describe, it, vi } from "@effect/vitest"
import { BrokerCode, StockCode, TradeNumber, WibDate } from "@workspace/relay"
import { Effect, Option } from "effect"
import { IDBFactory, IDBKeyRange } from "fake-indexeddb"

import { doneDetailsStore } from "../../src/worker/broker-codes/done-details-store.ts"
import type {
  DetailRow,
  KeptTrade,
} from "../../src/worker/broker-codes/done-details-walk.ts"

const DAY = WibDate.make("2026-11-20")
const HOPE = StockCode.make("HOPE")
const TRADE: KeptTrade = {
  _tag: "Kept",
  number: TradeNumber.make("1"),
  code: HOPE,
  second: "10:23:18",
  board: "RG",
  price: 100,
  lots: 5,
  codes: {
    buyer: BrokerCode.make("YP"),
    buyerType: "D",
    seller: BrokerCode.make("PD"),
    sellerType: "F",
  },
}

const emptyIndexedDB = Effect.sync(() => {
  vi.stubGlobal("indexedDB", new IDBFactory())
  vi.stubGlobal("IDBKeyRange", IDBKeyRange)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

// A store of an older version (its names as `done-details-store.ts` defines
// them), holding DAY's walk with one tape trade.
const olderStore = Effect.callback<void>((resume) => {
  const request = indexedDB.open("brokerCodesDoneDetails", 4)
  request.onupgradeneeded = () => {
    const db = request.result
    db.createObjectStore("trades").put(TRADE, Number(TRADE.number))
    db.createObjectStore("meta").put(DAY, "day")
  }
  request.onsuccess = () => {
    request.result.close()
    resume(Effect.void)
  }
})

describe("the Done Details store", () => {
  it.effect("drops an older version's walk whole, then keeps the day's", () =>
    Effect.gen(function* () {
      yield* emptyIndexedDB
      yield* olderStore
      const store = yield* doneDetailsStore
      assert.deepStrictEqual(yield* store.position(DAY), Option.none())
      assert.deepStrictEqual(yield* store.codes(DAY), [])
      yield* store.keep(DAY, [TRADE])
      assert.deepStrictEqual(yield* store.trades(DAY, HOPE), [TRADE])
    })
  )

  it.effect(
    "answers a code's rows in the order its pages gave them, not by offset",
    () =>
      Effect.gen(function* () {
        yield* emptyIndexedDB
        const store = yield* doneDetailsStore
        yield* store.keep(DAY, [TRADE])
        const unread = (offset: number): DetailRow => ({
          _tag: "Unread",
          offset,
        })
        yield* store.page(
          DAY,
          { _tag: "Walking", code: HOPE, pass: "first", page: 1 },
          []
        )
        yield* store.page(
          DAY,
          { _tag: "Walking", code: HOPE, pass: "first", page: 2 },
          [unread(5), unread(2)]
        )
        yield* store.page(
          DAY,
          { _tag: "Walking", code: HOPE, pass: "second", page: 1 },
          [unread(9), unread(0)]
        )
        assert.deepStrictEqual(yield* store.rows(DAY, HOPE), [
          unread(5),
          unread(2),
          unread(9),
          unread(0),
        ])
      })
  )
})
